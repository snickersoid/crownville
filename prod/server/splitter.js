import db from './db.js';
import { getWalletBalance, sendTonBatch, getGameWalletAddress } from './wallet.js';

const POLL_INTERVAL = 5 * 60 * 1000; // 5 minutes

const DEFAULT_SPLIT_CONFIG = {
  enabled: false,
  threshold: 50,    // min TON balance to trigger split
  minReserve: 0.5,  // always keep on game wallet for fees
  recipients: [
    { label: 'Team',                      commentEn: 'Crownville Revenue — Team',                        address: '', percent: 20 },
    { label: 'Referral Rewards',          commentEn: 'Crownville Revenue — Referral Rewards',            address: '', percent: 10 },
    { label: 'Marketing & Liquidity',     commentEn: 'Crownville Revenue — Marketing & Liquidity',       address: '', percent: 30 },
    { label: "King's Treasury",           commentEn: "Crownville Revenue — King's Treasury",              address: '', percent: 10 },
    { label: 'Payouts',                   commentEn: 'Crownville Revenue — Player Payouts',              address: '', percent: 30 },
  ],
};

let running = false;
let splitPollCount = 0;

export function getSplitConfig() {
  const saved = db.getSplitConfig();
  if (!saved) return { ...DEFAULT_SPLIT_CONFIG };
  return { ...DEFAULT_SPLIT_CONFIG, ...saved };
}

export function saveSplitConfig(config) {
  const totalPct = (config.recipients || []).reduce((s, r) => s + (parseFloat(r.percent) || 0), 0);
  if (Math.abs(totalPct - 100) > 0.01) {
    throw new Error(`Share total ${totalPct}% != 100%`);
  }
  for (const r of config.recipients || []) {
    if (!r.address || !r.label) throw new Error(`Each recipient must have an address and label`);
    if ((parseFloat(r.percent) || 0) <= 0) throw new Error(`Share must be > 0%`);
  }
  return db.saveSplitConfig({
    enabled: !!config.enabled,
    threshold: Math.max(1, parseFloat(config.threshold) || 10),
    minReserve: Math.max(0.1, parseFloat(config.minReserve) || 0.5),
    recipients: config.recipients.map(r => ({
      label: r.label.trim(),
      address: r.address.trim(),
      percent: parseFloat(r.percent) || 0,
      commentEn: (r.commentEn || '').trim() || `Crownville Revenue — ${r.label.trim()}`,
    })),
  });
}

export async function runSplit(manual = false) {
  if (running) {
    console.log('[splitter] Already running, skip');
    return { skipped: true, reason: 'already_running' };
  }
  running = true;

  try {
    const walletAddr = getGameWalletAddress();
    if (!walletAddr) return { skipped: true, reason: 'wallet_not_init' };

    const config = getSplitConfig();
    if (!config.enabled && !manual) {
      console.log('[splitter] Skipped: split is disabled (enable via admin panel)');
      return { skipped: true, reason: 'disabled' };
    }

    const validRecipients = (config.recipients || []).filter(r => r.address && r.percent > 0);
    if (!validRecipients.length) {
      console.log('[splitter] Skipped: no recipients with addresses configured');
      return { skipped: true, reason: 'no_recipients' };
    }

    await new Promise(r => setTimeout(r, 2000));
    const balance = await getWalletBalance();

    if (balance < config.threshold && !manual) {
      return { skipped: true, reason: 'below_threshold', balance, threshold: config.threshold };
    }

    const splitAmount = Math.max(0, balance - config.minReserve);
    if (splitAmount < 0.01) {
      return { skipped: true, reason: 'nothing_to_split', balance, minReserve: config.minReserve };
    }

    const transfers = validRecipients.map(r => ({
      to: r.address,
      amount: +(splitAmount * r.percent / 100).toFixed(9),
      comment: r.commentEn || `Crownville Revenue — ${r.label} (${r.percent}%)`,
    }));

    // WalletV4 supports max 4 messages, split into batches if needed
    const batches = [];
    for (let i = 0; i < transfers.length; i += 4) {
      batches.push(transfers.slice(i, i + 4));
    }

    const results = [];
    for (const batch of batches) {
      const result = await sendTonBatch(batch);
      results.push(result);
      if (batches.length > 1) {
        await new Promise(resolve => setTimeout(resolve, 10000));
      }
    }

    const logEntry = {
      manual,
      balanceBefore: balance,
      splitAmount,
      recipients: transfers.map(t => ({ to: t.to, amount: t.amount, comment: t.comment })),
      totalSent: transfers.reduce((s, t) => s + t.amount, 0),
      results,
      status: 'completed',
    };
    db.addSplitLog(logEntry);

    console.log(`[splitter] Distributed ${logEntry.totalSent.toFixed(4)} TON to ${transfers.length} recipients`);
    return { success: true, ...logEntry };
  } catch (err) {
    console.error('[splitter] Error:', err.message);

    db.addSplitLog({
      manual,
      status: 'failed',
      error: err.message,
    });

    return { success: false, error: err.message };
  } finally {
    running = false;
  }
}

async function checkAndSplit() {
  splitPollCount++;
  try {
    const result = await runSplit(false);
    if (result.skipped && result.reason === 'below_threshold') {
      console.log(`[splitter] Poll #${splitPollCount}: ${result.balance.toFixed(2)} TON < ${result.threshold} threshold, waiting`);
    } else if (result.success) {
      console.log(`[splitter] Poll #${splitPollCount}: distributed ${result.totalSent.toFixed(2)} TON to ${result.recipients.length} wallets`);
    }
  } catch (err) {
    console.error('[splitter] Poll error:', err.message);
  }
}

export function startSplitPoller() {
  const walletAddr = getGameWalletAddress();
  if (!walletAddr) {
    console.warn('[splitter] Wallet not initialized — splitter disabled');
    return;
  }
  console.log(`[splitter] Starting poller (every ${POLL_INTERVAL / 1000}s)`);
  setTimeout(checkAndSplit, 30000);
  setInterval(checkAndSplit, POLL_INTERVAL);
}

export function getSplitStatus() {
  const config = getSplitConfig();
  const logs = db.getSplitLogs(20);
  return { config, logs };
}
