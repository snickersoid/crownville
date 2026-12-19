import { Router } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  getUpgradeConfig,
  saveUpgradeConfig,
  getUiIcons,
  saveUiIcons,
  saveBuildingOverrides,
  BUILDING_CONFIG,
  BUILDING_ORDER,
  RESOURCE_SOURCE,
} from '../game.js';
import { RESEARCH_TREE, SLOT_COSTS, saveResearchOverrides } from '../research.js';
import { getFairDemandStats } from '../fair.js';
import { snapshotTreasury, getTreasuryDaily } from '../treasury-daily.js';
import { HERO_CONFIG, saveHeroOverrides } from '../heroes.js';
import { ARTIFACT_CONFIG, newArtifactInstance } from '../artifacts.js';
import {
  TASKS_SETTINGS_KEY,
  CHEST_TIERS,
  getChestTiers,
  saveChestTiers,
  getAllChestLootTables,
  saveChestLootTables,
  rollChest,
  DEFAULT_CHEST_TIERS,
  DEFAULT_CHEST_LOOT_TABLES,
} from '../tasks.js';
import db from '../db.js';
import { getGameWalletAddress, getWalletBalance, getPayoutWalletAddress, getRefPayoutWalletAddress, getPayoutWalletBalance, getRefPayoutWalletBalance, getExplorerBase } from '../wallet.js';
import { executeWithdrawalSend } from '../auto-payout.js';
import { getSplitConfig, saveSplitConfig, runSplit, getSplitStatus } from '../splitter.js';
import { createAmbassadorLinks } from '../ambassador-links.js';
import {
  getMMStatus, getOrderbook, mmBuyOrder, mmCreateSellOrder, mmCancelOrder,
  calcPriceImpact, getMMStats, getAutoConfig, setAutoConfig, runAutoOnce,
  VALID_PAIRS as MM_PAIRS, stopSelloff, getSelloffConfig,
} from '../mm-engine.js';
import { adminBulkBuyGoldTon } from './market.js';
import { getReliktSaleRequestsAdmin, approveReliktSale, rejectReliktSale, syncHydraHoldings } from './hero.js';
import {
  startTournament,
  endTournament,
  cancelTournament,
  updatePrizes,
  getLeaderboard as getTournamentLeaderboard,
  getTournamentHistory,
  forceAutoGenerate as forceTournamentAutoGen,
  getDefaultPrizes,
  TOURNAMENT_CONFIG,
  setAnnouncement as setTournamentAnnouncement,
  clearAnnouncement as clearTournamentAnnouncement,
  getAnnouncement as getTournamentAnnouncement,
  recalculateTournamentRatings,
  optInToTournament,
} from '../tournament.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = path.join(__dirname, '..', 'data', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path.basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .substring(0, 60);
    const stamp = Date.now().toString(36);
    cb(null, `${base}-${stamp}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const allowed = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  },
});

const router = Router();

// 2026-05-21: Single source of truth for "real player" filtering across all
// admin endpoints. Before this, several /stats fields (totalTonInGame,
// totalPlayers, withWallet, top* leaderboards, gold/wood/ore aggregates,
// rebalance metrics) used a partial filter that excluded only `npc_*` /
// `bot_*` prefixes but kept the synthetic `SYSTEM` market-seed account.
// SYSTEM holds ~1,000,004,145 TON as the market liquidity pool, which made
// the dashboard show "1 000 004 566 TON in game" — Oleg flagged this on
// 2026-05-21 thinking real player TON had ballooned. Real player total is
// ~421 TON. Now every aggregation goes through this helper.
function isRealPlayer(p) {
  if (!p) return false;
  const id = String(p.id || p.telegramId || '');
  if (!id) return false;
  if (id.startsWith('npc_') || id.startsWith('bot_')) return false;
  if (id === 'SYSTEM') return false;
  if (p.isBot) return false;
  return true;
}

const ADMIN_PASS = process.env.ADMIN_PASS;
if (!ADMIN_PASS) {
  console.warn('[admin] WARNING: ADMIN_PASS not set in env — admin login disabled');
}
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const tokens = new Map();

const loginAttempts = new Map();
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function cleanExpiredTokens() {
  const now = Date.now();
  for (const [t, exp] of tokens) {
    if (now > exp) tokens.delete(t);
  }
}

function authMiddleware(req, res, next) {
  cleanExpiredTokens();
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(403).json({ error: 'Authorization required' });
  }
  const token = auth.slice(7);
  const exp = tokens.get(token);
  if (!exp || Date.now() > exp) {
    tokens.delete(token);
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
  next();
}

router.post('/login', (req, res) => {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  const entry = loginAttempts.get(ip);
  if (entry && entry.count >= MAX_LOGIN_ATTEMPTS && (Date.now() - entry.lastAttempt) < LOGIN_LOCKOUT_MS) {
    const waitMin = Math.ceil((LOGIN_LOCKOUT_MS - (Date.now() - entry.lastAttempt)) / 60000);
    return res.status(429).json({ error: `Too many attempts. Wait ${waitMin} min.` });
  }

  const { password } = req.body;
  if (!ADMIN_PASS || password !== ADMIN_PASS) {
    const e = loginAttempts.get(ip) || { count: 0, lastAttempt: 0 };
    e.count++;
    e.lastAttempt = Date.now();
    loginAttempts.set(ip, e);
    return res.status(403).json({ error: 'Incorrect password' });
  }

  loginAttempts.delete(ip);
  const token = generateToken();
  tokens.set(token, Date.now() + TOKEN_TTL_MS);
  res.json({ success: true, token });
});

router.get('/config', authMiddleware, (req, res) => {
  res.json({
    upgradeConfig: getUpgradeConfig(),
    buildingConfig: BUILDING_CONFIG,
    buildingOrder: BUILDING_ORDER,
    resourceSource: RESOURCE_SOURCE,
    uiIcons: getUiIcons(),
    researchTree: RESEARCH_TREE,
    heroConfig: HERO_CONFIG,
  });
});

router.get('/ui-icons', authMiddleware, (req, res) => {
  res.json({ uiIcons: getUiIcons() });
});

router.post('/ui-icons', authMiddleware, (req, res) => {
  try {
    const icons = req.body;
    if (!icons || typeof icons !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    saveUiIcons(icons);
    res.json({ success: true, uiIcons: getUiIcons() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/config', authMiddleware, (req, res) => {
  try {
    const config = req.body;
    if (!config || typeof config !== 'object') {
      return res.status(400).json({ error: 'Invalid configuration format' });
    }
    saveUpgradeConfig(config);
    res.json({ success: true, upgradeConfig: getUpgradeConfig() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/building-overrides', authMiddleware, (req, res) => {
  try {
    const overrides = req.body;
    if (!overrides || typeof overrides !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    saveBuildingOverrides(overrides);
    res.json({ success: true, buildingConfig: BUILDING_CONFIG });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/research-overrides', authMiddleware, (req, res) => {
  try {
    const overrides = req.body;
    if (!overrides || typeof overrides !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    saveResearchOverrides(overrides);
    res.json({ success: true, researchTree: RESEARCH_TREE });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/hero-overrides', authMiddleware, (req, res) => {
  try {
    const overrides = req.body;
    if (!overrides || typeof overrides !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    saveHeroOverrides(overrides);
    res.json({ success: true, heroConfig: HERO_CONFIG });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/upload', authMiddleware, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'File not uploaded or invalid format' });
  }
  const newHash = crypto.createHash('md5').update(fs.readFileSync(req.file.path)).digest('hex');
  const existing = fs.readdirSync(UPLOADS_DIR).filter(f => f !== req.file.filename && !f.startsWith('.'));
  for (const f of existing) {
    const fp = path.join(UPLOADS_DIR, f);
    const fHash = crypto.createHash('md5').update(fs.readFileSync(fp)).digest('hex');
    if (fHash === newHash) {
      fs.unlinkSync(req.file.path);
      return res.json({ url: `/uploads/${f}`, filename: f, duplicate: true });
    }
  }
  res.json({ url: `/uploads/${req.file.filename}`, filename: req.file.filename });
});

router.get('/uploads', authMiddleware, (req, res) => {
  try {
    const files = fs.readdirSync(UPLOADS_DIR)
      .filter(f => !f.startsWith('.'))
      .map(f => {
        const stat = fs.statSync(path.join(UPLOADS_DIR, f));
        return { filename: f, url: `/uploads/${f}`, size: stat.size, createdAt: stat.mtimeMs };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
    res.json({ files });
  } catch {
    res.json({ files: [] });
  }
});

router.delete('/uploads/:filename', authMiddleware, (req, res) => {
  const filePath = path.join(UPLOADS_DIR, path.basename(req.params.filename));
  try {
    fs.unlinkSync(filePath);
    res.json({ success: true });
  } catch {
    res.status(404).json({ error: 'File not found' });
  }
});

// --- Withdrawal settings ---

router.get('/withdrawal-settings', authMiddleware, (req, res) => {
  res.json({ settings: db.getWithdrawalSettings() });
});

router.post('/withdrawal-settings', authMiddleware, (req, res) => {
  try {
    const updates = req.body;
    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    const allowed = ['autoWithdrawLimit', 'houseMoneyFreeTon', 'minWithdraw', 'maxWithdraw', 'gasFee', 'cooldownSec', 'dailyLimitPerUser', 'requireMinDeposit', 'enabled'];
    const clean = {};
    for (const key of allowed) {
      if (updates[key] !== undefined) {
        clean[key] = key === 'enabled' ? !!updates[key] : parseFloat(updates[key]) || 0;
      }
    }
    const saved = db.saveWithdrawalSettings(clean);
    res.json({ success: true, settings: saved });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/referral-withdrawal-settings', authMiddleware, (req, res) => {
  res.json({ settings: db.getReferralWithdrawalSettings() });
});

router.post('/referral-withdrawal-settings', authMiddleware, (req, res) => {
  try {
    const updates = req.body;
    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'Invalid format' });
    }
    const allowed = ['minWithdraw', 'maxWithdraw', 'gasFee', 'cooldownSec', 'enabled'];
    const clean = {};
    for (const key of allowed) {
      if (updates[key] !== undefined) {
        clean[key] = key === 'enabled' ? !!updates[key] : parseFloat(updates[key]) || 0;
      }
    }
    const saved = db.saveReferralWithdrawalSettings(clean);
    res.json({ success: true, settings: saved });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Withdrawal management ---

router.get('/withdrawals', authMiddleware, (req, res) => {
  // 20.10.2026: раньше здесь обогащались все ~4000 заявок за всю историю
  // (17 с синхронной работы и мегабайт ответа), админка на слабой сети не
  // открывалась. Теперь: все незакрытые + последние WD_HISTORY_LIMIT закрытых
  // каждого типа; ?all=1 вернёт всё. Данные игрока считаются один раз на игрока.
  const WD_HISTORY_LIMIT = 300;
  const OPEN = new Set(['pending', 'queued', 'processing']);
  const src = db.getAllWithdrawals();
  let all = src;
  if (req.query.all !== '1') {
    const keep = new Set();
    const seen = { player: 0, referral: 0 };
    for (let i = src.length - 1; i >= 0; i--) {
      const w = src[i];
      const t = (w.withdrawType || 'player') === 'referral' ? 'referral' : 'player';
      if (OPEN.has(w.status)) { keep.add(i); continue; }
      if (seen[t] < WD_HISTORY_LIMIT) { seen[t]++; keep.add(i); }
    }
    all = src.filter((_, i) => keep.has(i));
  }
  const infoCache = new Map();

  const enriched = all.map(w => {
    const player = db.getPlayer(w.telegramId);
    if (!player) return { ...w, playerInfo: null };
    const cachedInfo = infoCache.get(String(w.telegramId));
    if (cachedInfo) return { ...w, playerInfo: cachedInfo };

    const wh = player.walletHistory || [];
    let totalDeposited = 0, totalWithdrawn = 0, depositCount = 0, withdrawCount = 0, packDeposited = 0;
    for (const h of wh) {
      if (h.type === 'deposit' && h.status === 'completed') { totalDeposited += (h.amount || 0); depositCount++; }
      if (h.type === 'pack_purchase' && h.amount) { packDeposited += h.amount; }
      if (h.type === 'withdraw' && (h.status === 'completed' || h.status === 'pending')) { totalWithdrawn += (h.amount || 0); withdrawCount++; }
    }

    const packsBought = wh.filter(h => h.type === 'pack_buy_ingame' || h.type === 'pack_purchase').length;
    const marketSpend = wh.filter(h => h.type === 'market_buy').reduce((s, h) => s + (h.amount || 0), 0);
    const marketCancelFees = wh.filter(h => h.type === 'market_cancel_fee').reduce((s, h) => s + (h.amount || 0), 0);
    const marketEarnings = player.marketTonEarned || 0;
    const totalIncome = totalDeposited + packDeposited + (player.referralTonEarned || 0) + marketEarnings + (player.ambassadorTotalPaid || 0) + (player.ambassadorPendingPayout || 0);

    const playerBuildings = db.getPlayerBuildings(w.telegramId);
    const buildingSummary = playerBuildings.map(b => `${b.type}(${b.level || 1})`);
    const heroes = player.heroes || {};
    const heroSummary = Object.entries(heroes).map(([id, h]) => `${id}(${h.level || 1})`);

    const research = player.research || {};
    const researchSummary = Object.entries(research)
      .filter(([, v]) => v && (v.level || v.completed))
      .map(([id, v]) => `${id}(${v.level || 1})`);

    const packs = player.purchasedPacks || {};
    const packList = Object.keys(packs);

    const res_ = player.resources || {};

    const playerInfo = {
        username: player.username || player.name || '-',
        firstName: player.firstName || player.displayName || '',
        currentTons: +(player.tons || 0).toFixed(4),
        totalDeposited: +totalDeposited.toFixed(4),
        packDeposited: +packDeposited.toFixed(4),
        totalWithdrawn: +totalWithdrawn.toFixed(4),
        depositCount,
        withdrawCount,
        packsBought,
        marketEarnings: +marketEarnings.toFixed(4),
        marketSpend: +marketSpend.toFixed(4),
        marketCancelFees: +marketCancelFees.toFixed(4),
        referralTonEarned: +(player.referralTonEarned || 0).toFixed(4),
        ambassador: !!player.ambassador,
        ambassadorPendingPayout: +(player.ambassadorPendingPayout || 0).toFixed(4),
        ambassadorTotalPaid: +(player.ambassadorTotalPaid || 0).toFixed(4),
        battlesTotal: player.battlesTotal || 0,
        wins: player.wins || 0,
        registeredAt: player.registeredAt || player.createdAt || null,
        totalIncome: +totalIncome.toFixed(4),
        referredBy: player.referredBy || null,
        referralCount: player.referralCount || 0,
        freeSpinTonWon: +(player.freeSpinTonWon || 0).toFixed(4),
        autoWithdrawTrusted: !!player.autoWithdrawTrusted,
        autoWithdrawTrustedAt: player.autoWithdrawTrustedAt || null,
        withdrawBlocked: !!player.withdrawBlocked,
        buildings: buildingSummary,
        buildingCount: playerBuildings.length,
        heroes: heroSummary,
        heroCount: Object.keys(heroes).length,
        research: researchSummary,
        researchCount: researchSummary.length,
        packs: packList,
        resources: {
          gold: Math.floor(res_.gold || 0),
          food: Math.floor(res_.food || 0),
          wood: Math.floor(res_.wood || 0),
          ore: Math.floor(res_.ore || 0),
        },
        totalResources: Math.floor((res_.gold || 0) + (res_.food || 0) + (res_.wood || 0) + (res_.ore || 0)),
    };
    infoCache.set(String(w.telegramId), playerInfo);
    return { ...w, playerInfo };
  });

  res.json({ withdrawals: enriched.slice().reverse(), total: src.length, truncated: all.length < src.length });
});

router.get('/wallet-info', authMiddleware, async (req, res) => {
  try {
    const address = getGameWalletAddress();
    const balance = address ? await getWalletBalance() : 0;
    const payoutAddr = getPayoutWalletAddress();
    const refPayoutAddr = getRefPayoutWalletAddress();
    const [payoutBal, refPayoutBal] = await Promise.all([
      payoutAddr ? getPayoutWalletBalance() : 0,
      refPayoutAddr ? getRefPayoutWalletBalance() : 0,
    ]);
    res.json({
      address, balance, network: process.env.TON_NETWORK || 'testnet',
      payoutWallet: { address: payoutAddr || null, balance: payoutBal },
      refPayoutWallet: { address: refPayoutAddr || null, balance: refPayoutBal },
    });
  } catch (err) {
    res.json({ address: null, balance: 0, error: err.message });
  }
});

router.post('/withdraw/approve', authMiddleware, async (req, res) => {
  const { id } = req.body;
  if (!id) return res.status(400).json({ error: 'id required' });

  const w = db.updateWithdrawal(id, {});
  if (!w || w.status !== 'pending') {
    return res.status(400).json({ error: 'Withdrawal not found or not pending' });
  }

  executeWithdrawalSend(id, 'admin');
  res.json({ ok: true, queued: true });
});

let _batchRunning = false;
router.post('/withdraw/approve-all', authMiddleware, async (req, res) => {
  if (_batchRunning) return res.status(409).json({ error: 'Batch already running' });
  _batchRunning = true;

  const pending = (db.data.pendingWithdrawals || []).filter(w => w.status === 'pending');
  if (!pending.length) {
    _batchRunning = false;
    return res.json({ ok: true, processed: 0, message: 'No pending withdrawals' });
  }

  res.json({ ok: true, total: pending.length, message: 'Batch processing started' });

  for (const w of pending) {
    executeWithdrawalSend(w.id, 'batch');
  }

  _batchRunning = false;
});

router.post('/withdraw/reject', authMiddleware, (req, res) => {
  const { id } = req.body;
  const w = db.updateWithdrawal(id, {});
  if (!w || w.status !== 'pending') {
    return res.status(400).json({ error: 'Withdrawal not found or not pending' });
  }

  db.updateWithdrawal(id, { status: 'rejected', rejectedAt: Math.floor(Date.now() / 1000) });

  const player = db.getPlayer(w.telegramId);
  if (player) {
    const newHistory = (player.walletHistory || []).map(h =>
      h.withdrawalId === id ? { ...h, status: 'rejected' } : h
    );
    db.updatePlayer(w.telegramId, {
      tons: +(player.tons + w.amount).toFixed(4),
      walletHistory: newHistory,
    });
  }

  res.json({ ok: true, refunded: w.amount });
});

// ── HydraNFT: кто держит ончейн-индекс и ручной перенос на другой аккаунт (общий кошелёк у двух аккаунтов) ──
// GET  /api/admin/hydra/owner?index=92          → { index, owner:{tid,wallet}|null }
// POST /api/admin/hydra/reassign {index, tid}   → закрепить индекс за tid (кошелёк берётся у игрока) и сразу
//                                                  синхронизировать нового и прежнего владельца.
router.get('/hydra/owner', authMiddleware, (req, res) => {
  const idx = Number(req.query.index);
  if (!Number.isFinite(idx)) return res.status(400).json({ error: 'index required' });
  let m = {}; try { m = db.getSetting('hydraIndexOwner') || {}; } catch (_) {}
  const v = m[String(idx)];
  res.json({ index: idx, owner: v ? (typeof v === 'object' ? v : { tid: String(v), wallet: '' }) : null });
});
router.post('/hydra/reassign', authMiddleware, async (req, res) => {
  const idx = Number(req.body.index); const tid = String(req.body.tid || '');
  if (!Number.isFinite(idx) || !tid) return res.status(400).json({ error: 'index and tid required' });
  const np = db.getPlayer(tid);
  if (!np) return res.status(404).json({ error: 'player not found' });
  if (!np.walletAddress) return res.status(400).json({ error: 'player has no wallet' });
  let m = {}; try { m = db.getSetting('hydraIndexOwner') || {}; } catch (_) {}
  if (!m || typeof m !== 'object') m = {};
  const cur = m[String(idx)]; const prevTid = (cur && typeof cur === 'object') ? String(cur.tid || '') : String(cur || '');
  m[String(idx)] = { tid, wallet: String(np.walletAddress) };
  try { db.setSetting('hydraIndexOwner', m); } catch (e) { return res.status(500).json({ error: e.message }); }
  console.log(`[hydra-admin] индекс ${idx}: ${prevTid || '-'} → ${tid}`);
  try {
    await syncHydraHoldings(np, tid);
    if (prevTid && prevTid !== tid) { const pp = db.getPlayer(prevTid); if (pp) await syncHydraHoldings(pp, prevTid); }
  } catch (e) { console.error('[hydra-admin] sync:', e.message); }
  const has = (p) => !!(p && (p.artifactInventory || []).some((a) => a && a.hydraNft && a.onchain && Number(a.onchain.index) === idx));
  res.json({ ok: true, index: idx, prevTid: prevTid || null, tid, newOwnerHasItem: has(db.getPlayer(tid)), prevOwnerHasItem: prevTid ? has(db.getPlayer(prevTid)) : null });
});

// ── Reopen falsely-reconciled withdrawal (Olegka 2026-09-05) ──────────────────
// Reconcile-сверка могла ЛОЖНО пометить повтор-вывод completed (note
// 'reconciled-onchain-already-paid'), зачтя его на СТАРУЮ идентичную выплату,
// БЕЗ реальной отправки TON (случай #3560, id 5351850379, 8.99 TON). Этот
// эндпоинт возвращает такую заявку в 'pending', чтобы её можно было ГЕНУИННО
// доотправить. Guard: только заявки с этим note и БЕЗ seqno (т.е. реально
// НЕ уходившие ончейн) — иначе отказ, чтобы не переоткрыть честно оплаченную.
router.post('/withdraw/reopen', authMiddleware, (req, res) => {
  const id = Number(req.body.id);
  const w = db.updateWithdrawal(id, {});
  if (!w) return res.status(400).json({ error: 'Withdrawal not found' });
  if (w.seqno) return res.status(400).json({ error: 'Has seqno — really sent onchain; refusing to reopen' });
  if (w.note !== 'reconciled-onchain-already-paid') {
    return res.status(400).json({ error: 'Only falsely-reconciled withdrawals can be reopened' });
  }
  db.updateWithdrawal(id, { status: 'pending', note: null, reconciledAt: null, retryCount: 0, autoApproved: false });
  const player = db.getPlayer(w.telegramId);
  if (player) {
    const nh = (player.walletHistory || []).map((h) =>
      h.withdrawalId === id ? { ...h, status: 'pending' } : h
    );
    db.updatePlayer(w.telegramId, { walletHistory: nh });
  }
  res.json({ ok: true, reopened: id, amount: w.sendAmount });
});

// ── Продажа NFT Relikt: ручное подтверждение сделок владельцем (Olegka 2026-08-19) ──
router.get('/relikt-sales', authMiddleware, (req, res) => {
  try {
    res.json({ ok: true, ...getReliktSaleRequestsAdmin() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/relikt-sale/approve', authMiddleware, (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id required' });
  const r = approveReliktSale(id);
  if (r.error) return res.status(r.code || 400).json({ error: r.error });
  res.json(r);
});

router.post('/relikt-sale/reject', authMiddleware, (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id required' });
  const r = rejectReliktSale(id);
  if (r.error) return res.status(r.code || 400).json({ error: r.error });
  res.json(r);
});

// Флаг «доверенный игрок» — обходит блокировку auto-payout по freeSpinTonWon.
// Не влияет на withdrawBlocked и лимит 10 TON (ручной контроль сохраняется).
router.post('/player/auto-withdraw-trust', authMiddleware, (req, res) => {
  const { telegramId, trusted, reason } = req.body || {};
  if (!telegramId) return res.status(400).json({ error: 'telegramId required' });
  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const now = Math.floor(Date.now() / 1000);
  const upd = {
    autoWithdrawTrusted: !!trusted,
    autoWithdrawTrustedAt: trusted ? now : null,
    autoWithdrawTrustedReason: trusted ? (reason || 'admin') : null,
  };
  db.updatePlayer(String(telegramId), upd);
  console.log(`[auto-payout-trust] ${telegramId} trusted=${!!trusted} reason="${reason || ''}"`);
  res.json({ ok: true, trusted: !!trusted });
});

// --- Revenue Splitter ---

router.get('/split-status', authMiddleware, async (req, res) => {
  try {
    const status = getSplitStatus();
    const balance = await getWalletBalance();
    const walletAddress = getGameWalletAddress() || '';
    res.json({ ...status, walletBalance: balance, walletAddress });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/split-config', authMiddleware, (req, res) => {
  res.json({ config: getSplitConfig() });
});

router.post('/split-config', authMiddleware, (req, res) => {
  try {
    const saved = saveSplitConfig(req.body);
    res.json({ success: true, config: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/split-run', authMiddleware, async (req, res) => {
  try {
    const result = await runSplit(true);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- TON Prices overview ---

router.get('/ton-prices', authMiddleware, (req, res) => {
  const prices = {};

  // 1) Building slot costs
  prices.slots = {};
  for (const [type, cfg] of Object.entries(BUILDING_CONFIG)) {
    prices.slots[type] = { name: cfg.name, costs: cfg.slotCosts || [] };
  }

  // 2) Building upgrade tonCost
  const upgCfg = getUpgradeConfig();
  prices.upgrades = {};
  for (const [type, cfg] of Object.entries(upgCfg)) {
    const levels = {};
    for (const [lvl, lc] of Object.entries(cfg.levels || {})) {
      levels[lvl] = lc.tonCost || 0;
    }
    prices.upgrades[type] = { name: BUILDING_CONFIG[type]?.name || type, levels };
  }

  // 3) Research TON costs
  prices.research = {};
  for (const [key, tech] of Object.entries(RESEARCH_TREE)) {
    const tonLevels = {};
    (tech.costs || []).forEach((c, i) => {
      if (c.ton) tonLevels[i + 1] = c.ton;
    });
    if (Object.keys(tonLevels).length > 0) {
      prices.research[key] = { name: tech.name, levels: tonLevels };
    }
  }

  // 4) Research slot costs
  prices.researchSlots = {};
  for (const [slot, cost] of Object.entries(SLOT_COSTS)) {
    prices.researchSlots[slot] = cost.ton || 0;
  }

  // 5) Hero TON costs
  prices.heroes = {};
  for (const [key, hero] of Object.entries(HERO_CONFIG)) {
    const tonLevels = {};
    (hero.costs || []).forEach((c, i) => {
      if (c.ton) tonLevels[i + 1] = c.ton;
    });
    if (Object.keys(tonLevels).length > 0) {
      prices.heroes[key] = { name: hero.name, levels: tonLevels };
    }
  }

  res.json(prices);
});

router.post('/ton-prices', authMiddleware, (req, res) => {
  try {
    const { upgrades, slots, research, researchSlots, heroes } = req.body;

    if (upgrades) {
      const cfg = getUpgradeConfig();
      for (const [type, data] of Object.entries(upgrades)) {
        if (!cfg[type]) continue;
        for (const [lvl, ton] of Object.entries(data.levels || {})) {
          if (cfg[type].levels[lvl]) {
            cfg[type].levels[lvl].tonCost = parseFloat(ton) || 0;
          }
        }
      }
      saveUpgradeConfig(cfg);
    }

    if (slots) {
      for (const [type, data] of Object.entries(slots)) {
        if (BUILDING_CONFIG[type] && Array.isArray(data.costs)) {
          BUILDING_CONFIG[type].slotCosts = data.costs.map(v => parseFloat(v) || 0);
        }
      }
      const slotOverrides = {};
      for (const [type, cfg] of Object.entries(BUILDING_CONFIG)) {
        slotOverrides[type] = { slotCosts: cfg.slotCosts };
      }
      const slotPath = path.join(__dirname, '..', 'data', 'slot-overrides.json');
      fs.writeFileSync(slotPath, JSON.stringify(slotOverrides, null, 2), 'utf-8');
    }

    if (research) {
      for (const [key, data] of Object.entries(research)) {
        if (!RESEARCH_TREE[key]) continue;
        for (const [lvl, ton] of Object.entries(data.levels || {})) {
          const idx = parseInt(lvl) - 1;
          if (RESEARCH_TREE[key].costs[idx]) {
            RESEARCH_TREE[key].costs[idx].ton = parseFloat(ton) || 0;
          }
        }
      }
      const rOverrides = {};
      for (const [key, tech] of Object.entries(RESEARCH_TREE)) {
        rOverrides[key] = { costs: tech.costs };
      }
      saveResearchOverrides(rOverrides);
    }

    if (researchSlots) {
      for (const [slot, ton] of Object.entries(researchSlots)) {
        if (SLOT_COSTS[slot]) {
          SLOT_COSTS[slot].ton = parseFloat(ton) || 0;
        }
      }
    }

    if (heroes) {
      for (const [key, data] of Object.entries(heroes)) {
        if (!HERO_CONFIG[key]) continue;
        for (const [lvl, ton] of Object.entries(data.levels || {})) {
          const idx = parseInt(lvl) - 1;
          if (HERO_CONFIG[key].costs[idx]) {
            HERO_CONFIG[key].costs[idx].ton = parseFloat(ton) || 0;
          }
        }
      }
      const hOverrides = {};
      for (const [key, hero] of Object.entries(HERO_CONFIG)) {
        hOverrides[key] = { costs: hero.costs };
      }
      saveHeroOverrides(hOverrides);
    }

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Market Seed (admin-only, no telegramAuth) ---

router.post('/market-seed', authMiddleware, (req, res) => {
  const NPC_NAMES = [
    'Martin', 'Fritz', 'Emil', 'Ozan', 'Tokito', 'Silvia',
    'Alfred', 'Carla V.', 'Naga Raj', 'Vicky K.', 'Tom Garza', 'Pamela L.',
    'Jim L.', 'Charles L.', 'Arda', 'Kerem S.', 'Kushagra S.', 'Nate P.',
    'Misty S.', 'Bill C.',
  ];
  const ORDERS_PER_PAIR = 50;
  const PAIR_CONFIGS = {
    food_gold: { basePrice: 10,    spread: 0.15, minAmt: 100, maxAmt: 2000 },
    wood_gold: { basePrice: 10,    spread: 0.15, minAmt: 100, maxAmt: 2000 },
    ore_gold:  { basePrice: 10,    spread: 0.15, minAmt: 100, maxAmt: 2000 },
  };

  const rand = (min, max) => Math.random() * (max - min) + min;
  const randInt = (min, max) => Math.floor(rand(min, max));
  const pick = (arr) => arr[randInt(0, arr.length)];

  for (const o of db.getAllOrders()) {
    if (o.status === 'active' && String(o.playerId || '').startsWith('npc_')) {
      db.updateOrder(o.id, { status: 'cancelled' });
    }
  }

  let created = 0;
  for (const [pair, cfg] of Object.entries(PAIR_CONFIGS)) {
    for (let i = 0; i < ORDERS_PER_PAIR; i++) {
      const name = pick(NPC_NAMES);
      const fakeId = `npc_${name.toLowerCase()}_${randInt(1000, 9999)}`;
      db.getOrCreatePlayer(fakeId, name);

      const amount = Math.round(rand(cfg.minAmt, cfg.maxAmt) / 100) * 100;
      const deviation = rand(-cfg.spread, cfg.spread);
      const rawPrice = cfg.basePrice * (1 + deviation);
      const price = pair === 'gold_ton'
        ? +(rawPrice.toFixed(4))
        : +(rawPrice.toFixed(2));

      db.createOrder(fakeId, pair, amount, price);
      created++;
    }
  }
  res.json({ success: true, created });
});

// --- Reset all player data ---

router.post('/reset-data', authMiddleware, async (req, res) => {
  try {
    const keepNpc = req.body.keepNpc || false;
    await db.resetData(keepNpc);
    res.json({ success: true, message: 'Data reset complete' });
  } catch (err) {
    console.error('[admin] Reset error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// --- Speed Boost ---

router.post('/speed-boost', authMiddleware, (req, res) => {
  const { multiplier, hours, instantComplete } = req.body;

  const now = Math.floor(Date.now() / 1000);
  let completedBuildings = 0;
  let completedResearch = 0;

  if (instantComplete) {
    for (const b of db.getAllBuildings()) {
      const pid = String(b.playerId || '');
      if (pid.startsWith('npc_') || pid.startsWith('bot_')) continue;
      if (b.upgradingTo && b.upgradeFinishAt) {
        const updates = {
          level: b.upgradingTo,
          upgradingTo: null,
          upgradeStartedAt: null,
          upgradeFinishAt: null,
        };
        if (b.type === 'hut' || b.type === 'townhall') {
          updates.lastPopulationUpdate = now;
        }
        db.updateBuilding(b.id, updates);
        completedBuildings++;
      }
    }

    const realPlayers = db.getAllPlayers().filter(isRealPlayer);
    for (const p of realPlayers) {
      if (!p.research) continue;
      let changed = false;
      const newResearch = { ...p.research };
      for (const [resId, st] of Object.entries(newResearch)) {
        if (st && st.researching && st.finishAt) {
          newResearch[resId] = { ...st, level: (st.level || 0) + 1, researching: false, startedAt: null, finishAt: null };
          completedResearch++;
          changed = true;
        }
      }
      if (changed) db.updatePlayer(p.id, { research: newResearch });
    }
  }

  if (multiplier && hours) {
    db.setSetting('globalSpeedBoost', {
      multiplier: Number(multiplier),
      expiresAt: now + Math.round(Number(hours) * 3600),
      activatedAt: now,
    });
  }

  const boost = db.getSetting('globalSpeedBoost');
  res.json({
    success: true,
    completedBuildings,
    completedResearch,
    boost: boost ? {
      multiplier: boost.multiplier,
      remainingSec: Math.max(0, boost.expiresAt - now),
      expiresAt: new Date(boost.expiresAt * 1000).toISOString(),
    } : null,
  });
});

// --- Dashboard Stats ---

router.get('/stats', authMiddleware, (req, res) => {
  const players = db.getAllPlayers();
  const now = Math.floor(Date.now() / 1000);
  const day = 86400;

  const realPlayers = players.filter(isRealPlayer);

  const totalPlayers = realPlayers.length;
  const withWallet = realPlayers.filter(p => p.walletAddress).length;
  const totalReferrals = realPlayers.filter(p => p.referredBy).length;
  const totalTonInGame = realPlayers.reduce((s, p) => s + (p.tons || 0), 0);

  // Olegka 2026-08-16: реальные TON-обязательства перед игроками — не только
  // свободный баланс (tons), но и TON, запертый в БАНКОВСКИХ ВКЛАДАХ (resource
  // === 'tons'); всё это игрок может затребовать/вывести. Раньше totalTonInGame
  // учитывал только tons и занижал обязательства. Ничего не двигаем — только считаем.
  //
  // Olegka 2026-08-17: амбассадорские выплаты БОЛЬШЕ НЕ считаем обязательством.
  // Реф-бонус амбассадора начисляется СРАЗУ в свободный баланс (referral.js:
  // updates.tons += bonus), а ambassadorPendingPayout — лишь дублирующий счётчик
  // (processAmbassadorPayout нигде не вызывается). Учитывать его отдельно = двойной
  // счёт уже выплаченного. Долгов перед амбассадорами нет.
  let bankTonLocked = 0;
  for (const p of realPlayers) {
    for (const bd of (p.bankDeposits || [])) {
      if (bd.resource === 'tons') bankTonLocked += (bd.amount || 0) + (bd.interest || 0);
    }
  }
  const pendingWithdrawTon = (db.getPendingWithdrawals() || [])
    .filter(w => !['completed', 'rejected'].includes(w.status))
    .reduce((s, w) => s + (w.amount || 0), 0);
  const tonObligations = {
    freeBalance: +totalTonInGame.toFixed(2),
    bankDeposits: +bankTonLocked.toFixed(2),
    pendingWithdrawals: +pendingWithdrawTon.toFixed(2),
    total: +(totalTonInGame + bankTonLocked + pendingWithdrawTon).toFixed(2),
  };

  const today = realPlayers.filter(p => p.createdAt && (now - p.createdAt) < day).length;
  const last7d = realPlayers.filter(p => p.createdAt && (now - p.createdAt) < 7 * day).length;
  const last30d = realPlayers.filter(p => p.createdAt && (now - p.createdAt) < 30 * day).length;

  // Active market orders
  const allOrdersList = db.getAllOrders();
  const activeOrders = allOrdersList.filter(o => o.status === 'active' && isRealPlayer({ id: o.playerId })).length;
  const npcOrders = allOrdersList.filter(o => o.status === 'active' && String(o.playerId || '').startsWith('npc_')).length;

  // Referral leaders
  const refLeaders = realPlayers
    .filter(p => (p.referralCount || 0) > 0)
    .sort((a, b) => (b.referralCount || 0) - (a.referralCount || 0))
    .slice(0, 10)
    .map(p => ({
      id: p.id,
      username: p.username,
      referralCount: p.referralCount || 0,
      referralTonEarned: p.referralTonEarned || 0,
    }));

  // Daily registrations (last 14 days)
  const dailyRegs = [];
  for (let i = 13; i >= 0; i--) {
    const dayStart = now - (i + 1) * day;
    const dayEnd = now - i * day;
    const count = realPlayers.filter(p => p.createdAt >= dayStart && p.createdAt < dayEnd).length;
    const date = new Date((dayEnd) * 1000).toISOString().slice(0, 10);
    dailyRegs.push({ date, count });
  }

  // Pending withdrawals
  const pendingWithdrawals = db.getPendingWithdrawals().length;

  // --- Detailed resource economy stats ---
  const resourceTotals = { gold: 0, food: 0, wood: 0, ore: 0 };
  const resourceMin = { gold: Infinity, food: Infinity, wood: Infinity, ore: Infinity };
  const resourceMax = { gold: 0, food: 0, wood: 0, ore: 0 };
  let totalTroops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  let totalBuildings = 0;
  const buildingCounts = {};
  const thLevelDistribution = {};
  let totalBattles = 0, totalBattlesWon = 0;

  for (const p of realPlayers) {
    const r = p.resources || {};
    for (const res of ['gold', 'food', 'wood', 'ore']) {
      const v = r[res] || 0;
      resourceTotals[res] += v;
      if (v < resourceMin[res]) resourceMin[res] = v;
      if (v > resourceMax[res]) resourceMax[res] = v;
    }
    const t = p.troops || {};
    for (const tt of ['infantry', 'archers', 'cavalry', 'catapults']) {
      totalTroops[tt] += (t[tt] || 0);
    }
    totalBattles += (p.battlesTotal || 0);
    totalBattlesWon += (p.battlesWon || 0);
  }

  const cnt = realPlayers.length || 1;
  const resourceAvg = {};
  for (const res of ['gold', 'food', 'wood', 'ore']) {
    resourceAvg[res] = Math.round(resourceTotals[res] / cnt);
    if (!Number.isFinite(resourceMin[res]) || resourceMin[res] === Infinity) resourceMin[res] = 0;
  }

  // Building stats
  const allBuildingsList = db.getAllBuildings();
  const playerBuildings = allBuildingsList.filter(b => isRealPlayer({ id: b.playerId }));
  totalBuildings = playerBuildings.length;
  for (const b of playerBuildings) {
    buildingCounts[b.type] = (buildingCounts[b.type] || 0) + 1;
    if (b.type === 'townhall') {
      const lv = b.level || 1;
      thLevelDistribution[lv] = (thLevelDistribution[lv] || 0) + 1;
    }
  }

  // Deposit/withdrawal totals
  let totalDeposited = 0, totalWithdrawn = 0, depositCount = 0, withdrawCount = 0;
  for (const p of realPlayers) {
    for (const h of (p.walletHistory || [])) {
      if (h.type === 'deposit' && h.status === 'completed') { totalDeposited += (h.amount || 0); depositCount++; }
      if (h.type === 'withdraw' && h.status === 'completed') { totalWithdrawn += (h.amount || 0); withdrawCount++; }
    }
  }

  // Market volume (filled orders)
  const filledOrders = allOrdersList.filter(o => o.status === 'filled' && isRealPlayer({ id: o.playerId }));
  let marketVolume = { trades: filledOrders.length, goldVolume: 0, tonVolume: 0 };
  for (const o of filledOrders) {
    const total = (o.amount || 0) * (o.pricePerUnit || 0);
    if (o.pair === 'gold_ton') marketVolume.tonVolume += total;
    else marketVolume.goldVolume += total;
  }

  // Top resource holders
  const topGold = [...realPlayers].sort((a, b) => (b.resources?.gold || 0) - (a.resources?.gold || 0)).slice(0, 5).map(p => ({ id: p.id, username: p.username, value: Math.floor(p.resources?.gold || 0) }));
  const topTon = [...realPlayers].sort((a, b) => (b.tons || 0) - (a.tons || 0)).slice(0, 5).map(p => ({ id: p.id, username: p.username, value: +(p.tons || 0).toFixed(2) }));

  // Research stats
  let researchStarted = 0;
  for (const p of realPlayers) {
    for (const [, st] of Object.entries(p.research || {})) {
      if (st.level > 0) researchStarted++;
    }
  }

  res.json({
    totalPlayers, withWallet, totalReferrals, totalTonInGame: +totalTonInGame.toFixed(2),
    tonObligations,
    registrations: { today, last7d, last30d },
    dailyRegs,
    market: { activeOrders, npcOrders, ...marketVolume },
    refLeaders,
    pendingWithdrawals,
    economy: {
      resources: {
        totals: { gold: Math.floor(resourceTotals.gold), food: Math.floor(resourceTotals.food), wood: Math.floor(resourceTotals.wood), ore: Math.floor(resourceTotals.ore) },
        avg: resourceAvg,
        min: { gold: Math.floor(resourceMin.gold), food: Math.floor(resourceMin.food), wood: Math.floor(resourceMin.wood), ore: Math.floor(resourceMin.ore) },
        max: { gold: Math.floor(resourceMax.gold), food: Math.floor(resourceMax.food), wood: Math.floor(resourceMax.wood), ore: Math.floor(resourceMax.ore) },
      },
      troops: totalTroops,
      totalTroopsCount: Object.values(totalTroops).reduce((s, v) => s + v, 0),
      buildings: { total: totalBuildings, byType: buildingCounts, thLevels: thLevelDistribution },
      battles: { total: totalBattles, won: totalBattlesWon },
      deposits: { total: +totalDeposited.toFixed(2), count: depositCount },
      withdrawals: { total: +totalWithdrawn.toFixed(2), count: withdrawCount },
      researchStarted,
    },
    topGold,
    topTon,
    // Спрос на ярмарке: сколько людей открывало каждое развлечение и покупало вход.
    fairDemand: getFairDemandStats(),
    // Бинарка ОТС: ввод/вывод средств (золото). Виден только владельцу в админке.
    binaryFlow: db.getSetting('binaryFlow') || { totalBetGold: 0, totalPayoutGold: 0, betCount: 0, winCount: 0, updatedAt: 0 },
    // PvP TON-дроп: сколько TON выпало игрокам за победы в PvP-атаках (всего/дни/меч). Только для нас.
    pvpTonDrops: db.getSetting('pvpTonDrops') || { totalTon: 0, dropCount: 0, swordTon: 0, swordCount: 0, byDay: {}, updatedAt: 0 },
    // TON за победы в ОБОРОНЕ (высшие лиги, копится в складе грабежа, ~2 TON/сут). Только для нас.
    defenseTonDrops: db.getSetting('defenseTonDrops') || { totalTon: 0, dropCount: 0, byDay: {}, updatedAt: 0 },
    // Внутренний счётчик сожжённых яиц Basilisk (зима/ярмарка/удержания). Только для нас.
    eggsBurned: db.getSetting('basiliskEggsBurned') || { total: 0, byReason: {}, updatedAt: 0 },
    // Казна яиц Василиска: яйца, перенесённые в казну (зимний очаг и т.д.) — добыча
    // будущего квеста «Спящий Василиск». Оседают на SYSTEM.basiliskEggs.
    treasuryEggPool: db.getSetting('treasuryEggPool') || { total: 0, byReason: {}, updatedAt: 0 },
    // Казна игры (SYSTEM): приток/дельта за сегодня + текущий баланс. snapshot()
    // фиксирует свежий close перед чтением, чтобы «сегодня» было актуальным.
    treasuryToday: (snapshotTreasury(), getTreasuryDaily()),
  });
});

// --- Player list with search ---

router.get('/players', authMiddleware, (req, res) => {
  const { search, sort, dir, limit, offset } = req.query;
  let filtered = db.getAllPlayers().filter(isRealPlayer);

  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(p =>
      (p.username || '').toLowerCase().includes(q) ||
      String(p.id).includes(q) ||
      (p.walletAddress || '').toLowerCase().includes(q)
    );
  }

  const sortDir = dir === 'asc' ? 1 : -1;
  const sortField = sort || 'createdAt';
  filtered.sort((a, b) => {
    const av = a[sortField] ?? 0;
    const bv = b[sortField] ?? 0;
    return sortDir * (typeof av === 'string' ? av.localeCompare(bv) : av - bv);
  });

  const total = filtered.length;
  const lim = Math.min(Math.max(parseInt(limit) || 50, 1), 200);
  const off = Math.max(parseInt(offset) || 0, 0);
  const paged = filtered.slice(off, off + lim);

  const result = paged.map(p => {
    const playerBuildings = db.getPlayerBuildings(p.id);
    const townhall = playerBuildings.find(b => b.type === 'townhall');
    return {
      id: p.id,
      username: p.username || '',
      tons: p.tons || 0,
      resources: p.resources || {},
      walletAddress: p.walletAddress || null,
      referredBy: p.referredBy || null,
      referralCount: p.referralCount || 0,
      referralTonEarned: p.referralTonEarned || 0,
      createdAt: p.createdAt || 0,
      townhallLevel: townhall?.level || (playerBuildings.length > 0 ? 1 : 0),
      buildingCount: playerBuildings.length,
      battlesTotal: p.battlesTotal || 0,
      battlesWon: p.battlesWon || 0,
      troops: p.troops || {},
    };
  });

  res.json({ players: result, total, limit: lim, offset: off });
});

// --- Player detail ---

router.get('/player/:id', authMiddleware, (req, res) => {
  const player = db.getPlayer(req.params.id);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  const buildings = db.getPlayerBuildings(req.params.id);
  const orders = db.getPlayerOrders(req.params.id);

  // Find all referrals of this player
  const referrals = db.getPlayerReferrals(req.params.id);

  // Referrer info
  let referrer = null;
  if (player.referredBy) {
    const ref = db.getPlayer(player.referredBy);
    if (ref) referrer = { id: ref.id, username: ref.username };
  }

  res.json({
    player: { ...player, battleHistory: undefined },
    buildings: buildings.map(b => ({ id: b.id, type: b.type, level: b.level })),
    orders: orders.slice(0, 50),
    referrals,
    referrer,
    walletHistory: (player.walletHistory || []).slice(-50),
    battleHistory: (player.battleHistory || []).slice(-20),
  });
});

router.post('/ambassador', authMiddleware, (req, res) => {
  const { playerId, enabled } = req.body;
  if (!playerId) return res.status(400).json({ error: 'playerId required' });
  const player = db.getPlayer(playerId);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  db.updatePlayer(playerId, {
    ambassador: !!enabled,
    ambassadorSince: enabled ? (player.ambassadorSince || Date.now()) : player.ambassadorSince,
    ambassadorPendingPayout: player.ambassadorPendingPayout || 0,
    ambassadorTotalPaid: player.ambassadorTotalPaid || 0,
  });

  console.log(`[admin] Ambassador ${enabled ? 'enabled' : 'disabled'} for ${player.username || playerId}`);

  if (enabled) {
    createAmbassadorLinks(playerId).catch(e =>
      console.error(`[admin] Failed to create amb links for ${playerId}:`, e.message)
    );
  }

  res.json({ ok: true, playerId, ambassador: !!enabled });
});

// Only count real in-game TON spends (exclude gold/resource entries mis-tagged in history).
const AMB_TON_SPEND_TYPES = new Set([
  'building_buy', 'building_upgrade', 'boost_upgrade', 'boost_repair', 'name_change',
  'research_start', 'boost_research', 'research_slot', 'hero_upgrade', 'boost_hero',
  'boost_training', 'boost_fortress', 'pack_buy_ingame', 'artifact_shop',
  'clan_create', 'clan_upgrade', 'clan_rename', 'clan_avatar', 'army_lend',
  'trader_buy', 'fair_spin', 'fair_rolls', 'shop_pack', 'tournament_pack_ton',
  'tournament_power_boost', 'dome_buy', 'spin_pack',
]);

function sumAmbassadorTonSpent(history) {
  let sum = 0;
  for (const h of (history || [])) {
    if (h.status === 'rejected') continue;
    if (!AMB_TON_SPEND_TYPES.has(h.type)) continue;
    const a = h.amount || 0;
    if (a > 0) sum += a;
  }
  return sum;
}

router.get('/ambassadors', authMiddleware, (req, res) => {
  const all = db.getAllPlayers();
  const isReal = (id) => !String(id).startsWith('npc_') && !String(id).startsWith('bot_') && id !== 'SYSTEM';

  // Индекс количества зданий по playerId — одним проходом по всем зданиям.
  const buildingCountByPlayer = new Map();
  for (const b of Object.values(db.data.buildings || {})) {
    if (!b || !b.playerId) continue;
    buildingCountByPlayer.set(b.playerId, (buildingCountByPlayer.get(b.playerId) || 0) + 1);
  }

  // Одним проходом собираем агрегаты рефералов по каждому «родителю» (referredBy).
  const refStats = new Map(); // ambId → { count, activeCount, deposited, withdrawn, spent, totalTons }
  function refBucket(id) {
    let b = refStats.get(id);
    if (!b) {
      b = {
        count: 0, activeCount: 0,
        deposited: 0, depositCount: 0,
        withdrawnDone: 0, withdrawnPending: 0, withdrawCount: 0,
        spent: 0, spendCount: 0,
        currentTons: 0,
        lastActivity: 0,
      };
      refStats.set(id, b);
    }
    return b;
  }
  for (const p of all) {
    if (!isReal(p.id)) continue;
    if (!p.referredBy) continue;
    const b = refBucket(p.referredBy);
    b.count++;
    const buildings = buildingCountByPlayer.get(p.id) || 0;
    if (buildings > 1) b.activeCount++;
    b.currentTons += +(p.tons || 0);
    if (p.lastSeenAt && p.lastSeenAt > b.lastActivity) b.lastActivity = p.lastSeenAt;
    for (const h of (p.walletHistory || [])) {
      if (h.type === 'deposit' && h.status === 'completed') { b.deposited += h.amount || 0; b.depositCount++; }
      else if (h.type === 'withdraw' && h.status === 'completed') { b.withdrawnDone += h.amount || 0; b.withdrawCount++; }
      else if (h.type === 'withdraw' && h.status === 'pending') { b.withdrawnPending += h.amount || 0; }
      else if (AMB_TON_SPEND_TYPES.has(h.type) && h.status !== 'rejected') {
        const a = h.amount || 0;
        if (a > 0) { b.spent += a; b.spendCount++; }
      }
    }
  }

  const ambs = all
    .filter(p => p.ambassador && isReal(p.id))
    .map(p => {
      const r = refStats.get(p.id) || {};
      // Собственная активность амбассадора (чтобы отличать фейковые реги)
      let ownDeposited = 0, ownWithdrawn = 0, ownSpent = 0;
      for (const h of (p.walletHistory || [])) {
        if (h.type === 'deposit' && h.status === 'completed') ownDeposited += h.amount || 0;
        else if (h.type === 'withdraw' && h.status === 'completed') ownWithdrawn += h.amount || 0;
        else if (AMB_TON_SPEND_TYPES.has(h.type) && h.status !== 'rejected') {
          ownSpent += h.amount || 0;
        }
      }
      return {
        id: p.id,
        username: p.username || null,
        name: p.name || null,
        walletAddress: p.walletAddress || null,
        ambassadorSince: p.ambassadorSince || null,
        ambassadorChannelLink: p.ambassadorChannelLink || null,
        ambassadorChatLink: p.ambassadorChatLink || null,
        ambassadorPendingPayout: +(p.ambassadorPendingPayout || 0).toFixed(4),
        ambassadorTotalPaid: +(p.ambassadorTotalPaid || 0).toFixed(4),
        referralTonEarned: +(p.referralTonEarned || 0).toFixed(4),
        referralCount: p.referralCount || r.count || 0,
        tons: +(p.tons || 0).toFixed(4),
        registeredAt: p.registeredAt || p.createdAt || null,
        lastSeenAt: p.lastSeenAt || null,
        ownDeposited: +ownDeposited.toFixed(4),
        ownWithdrawn: +ownWithdrawn.toFixed(4),
        ownSpent: +ownSpent.toFixed(4),
        // агрегат по рефералам
        refs: {
          total: r.count || 0,
          active: r.activeCount || 0,
          deposited: +((r.deposited || 0).toFixed(4)),
          depositCount: r.depositCount || 0,
          withdrawnDone: +((r.withdrawnDone || 0).toFixed(4)),
          withdrawnPending: +((r.withdrawnPending || 0).toFixed(4)),
          withdrawCount: r.withdrawCount || 0,
          spent: +((r.spent || 0).toFixed(4)),
          spendCount: r.spendCount || 0,
          currentTons: +((r.currentTons || 0).toFixed(4)),
          lastActivity: r.lastActivity || 0,
        },
      };
    })
    .sort((a, b) => (b.referralTonEarned + b.refs.deposited) - (a.referralTonEarned + a.refs.deposited));

  res.json({
    count: ambs.length,
    totals: {
      refs: ambs.reduce((s, a) => s + a.refs.total, 0),
      activeRefs: ambs.reduce((s, a) => s + a.refs.active, 0),
      deposited: +ambs.reduce((s, a) => s + a.refs.deposited, 0).toFixed(4),
      withdrawnDone: +ambs.reduce((s, a) => s + a.refs.withdrawnDone, 0).toFixed(4),
      spent: +ambs.reduce((s, a) => s + a.refs.spent, 0).toFixed(4),
      refTonEarned: +ambs.reduce((s, a) => s + a.referralTonEarned, 0).toFixed(4),
      pendingPayout: +ambs.reduce((s, a) => s + a.ambassadorPendingPayout, 0).toFixed(4),
      totalPaid: +ambs.reduce((s, a) => s + a.ambassadorTotalPaid, 0).toFixed(4),
    },
    ambassadors: ambs,
  });
});

// Детальный список рефералов конкретного амбассадора
router.get('/ambassador/:id/referrals', authMiddleware, (req, res) => {
  const ambId = String(req.params.id);
  const all = db.getAllPlayers();
  const isReal = (id) => !String(id).startsWith('npc_') && !String(id).startsWith('bot_') && id !== 'SYSTEM';
  const buildingCount = new Map();
  for (const b of Object.values(db.data.buildings || {})) {
    if (!b || !b.playerId) continue;
    buildingCount.set(b.playerId, (buildingCount.get(b.playerId) || 0) + 1);
  }
  const refs = all.filter(p => isReal(p.id) && p.referredBy === ambId).map(p => {
    let deposited = 0, withdrawn = 0, spent = 0, depositCount = 0, withdrawCount = 0;
    for (const h of (p.walletHistory || [])) {
      if (h.type === 'deposit' && h.status === 'completed') { deposited += h.amount || 0; depositCount++; }
      else if (h.type === 'withdraw' && h.status === 'completed') { withdrawn += h.amount || 0; withdrawCount++; }
      else if (h.type !== 'pack_purchase' && h.status !== 'rejected' && h.type !== 'withdraw') {
        spent += h.amount || 0;
      }
    }
    return {
      id: p.id,
      username: p.username || null,
      name: p.name || null,
      registeredAt: p.registeredAt || p.createdAt || null,
      lastSeenAt: p.lastSeenAt || null,
      buildingCount: buildingCount.get(p.id) || 0,
      battlesTotal: p.battlesTotal || 0,
      tons: +(p.tons || 0).toFixed(4),
      deposited: +deposited.toFixed(4),
      depositCount,
      withdrawn: +withdrawn.toFixed(4),
      withdrawCount,
      spent: +spent.toFixed(4),
    };
  }).sort((a, b) => (b.deposited + b.spent) - (a.deposited + a.spent));
  res.json({ ambassadorId: ambId, count: refs.length, referrals: refs });
});

// ─── Financial Health Check ───
router.get('/financial-health', authMiddleware, (req, res) => {
  const players = db.data.players;
  const isReal = (id) => !String(id).startsWith('npc_') && !String(id).startsWith('bot_') && id !== 'SYSTEM';

  let totalDeposited = 0, totalWithdrawnDone = 0, totalWithdrawnPending = 0;
  let totalRefEarned = 0, totalMktEarned = 0, totalSpent = 0;
  let totalPlayerTons = 0, totalBankLocked = 0;
  let negativeCount = 0, negativeTons = 0;
  const spendByType = {};
  const alerts = [];

  for (const [id, p] of Object.entries(players)) {
    if (!isReal(id)) continue;
    const tons = p.tons || 0;
    totalPlayerTons += tons;
    if (tons < 0) { negativeCount++; negativeTons += tons; }

    totalRefEarned += p.referralTonEarned || 0;
    totalMktEarned += p.marketTonEarned || 0;

    for (const bd of (p.bankDeposits || [])) {
      if (bd.resource === 'tons') totalBankLocked += (bd.amount || 0) + (bd.interest || 0);
    }

    let pDep = 0, pWdDone = 0, pWdPend = 0, pSpent = 0;
    for (const h of (p.walletHistory || [])) {
      if (h.type === 'deposit' && h.status === 'completed') { totalDeposited += h.amount || 0; pDep += h.amount || 0; }
      else if (h.type === 'withdraw' && h.status === 'completed') { totalWithdrawnDone += h.amount || 0; pWdDone += h.amount || 0; }
      else if (h.type === 'withdraw' && h.status === 'pending') { totalWithdrawnPending += h.amount || 0; pWdPend += h.amount || 0; }
      else if (h.type !== 'pack_purchase' && h.status !== 'rejected') {
        const a = h.amount || 0;
        if (a > 0) { totalSpent += a; pSpent += a; spendByType[h.type] = (spendByType[h.type] || 0) + a; }
      }
    }

    const ref = p.referralTonEarned || 0;
    const mkt = p.marketTonEarned || 0;
    const wd = pWdDone + pWdPend;
    if (wd > pDep + ref + mkt + 5) {
      alerts.push({ type: 'withdraw_exceeds_income', player: p.username || id, id, withdrawn: +wd.toFixed(2), sources: +(pDep + ref + mkt).toFixed(2) });
    }
  }

  const clanTons = Object.values(db.data.clans || {}).reduce((s, c) => s + (c.treasury?.tons || 0), 0);
  const wdPipeline = {};
  for (const w of (db.data.pendingWithdrawals || [])) {
    const s = w.status || 'other';
    wdPipeline[s] = (wdPipeline[s] || 0) + 1;
  }

  const trackedIn = totalDeposited + totalRefEarned;
  const trackedOut = totalWithdrawnDone + totalWithdrawnPending + totalSpent;
  const expectedBalance = +(trackedIn - trackedOut).toFixed(4);

  res.json({
    timestamp: new Date().toISOString(),
    summary: {
      totalPlayerTons: +totalPlayerTons.toFixed(4),
      totalDeposited: +totalDeposited.toFixed(4),
      totalWithdrawnCompleted: +totalWithdrawnDone.toFixed(4),
      totalWithdrawnPending: +totalWithdrawnPending.toFixed(4),
      totalReferralCreated: +totalRefEarned.toFixed(4),
      totalMarketEarned: +totalMktEarned.toFixed(4),
      totalInGameSpent: +totalSpent.toFixed(4),
      totalBankLocked: +totalBankLocked.toFixed(4),
      clanTreasuryTons: +clanTons.toFixed(4),
      negativeBalances: { count: negativeCount, total: +negativeTons.toFixed(4) },
    },
    reconciliation: {
      expectedBalance,
      actualBalance: +totalPlayerTons.toFixed(4),
      discrepancy: +(totalPlayerTons - expectedBalance).toFixed(4),
      note: 'Discrepancy explained by: market sell income, bank returns, clan distributes, rolls wins, debt adjustments, market commissions',
    },
    spendBreakdown: Object.fromEntries(Object.entries(spendByType).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, +v.toFixed(4)])),
    withdrawalPipeline: wdPipeline,
    alerts,
  });
});

// ─── Broadcast ───

let _broadcastRunning = false;

const RU_LANGS = new Set(['ru', 'uk', 'be', 'kk', 'ky', 'tg', 'uz']);
const LANG_MAP = {
  ru: 'ru', uk: 'uk', be: 'ru', kk: 'ru', ky: 'ru', tg: 'ru', uz: 'ru',
  es: 'es', pt: 'pt', 'pt-br': 'pt', tr: 'tr', ar: 'ar',
};

function isRuPlayer(playerId) {
  const p = db.getPlayer(String(playerId));
  if (!p) return false;
  if (p.languageCode) return RU_LANGS.has(p.languageCode.split('-')[0].toLowerCase());
  if (p.username && /[а-яёА-ЯЁ]/.test(p.username)) return true;
  return false;
}

function getPlayerLang(playerId) {
  const p = db.getPlayer(String(playerId));
  if (!p) return 'en';
  const code = (p.languageCode || '').split('-')[0].toLowerCase();
  if (LANG_MAP[code]) return LANG_MAP[code];
  if (RU_LANGS.has(code)) return 'ru';
  if (p.username && /[а-яёА-ЯЁ]/.test(p.username)) return 'ru';
  return 'en';
}

router.post('/broadcast', authMiddleware, async (req, res) => {
  if (_broadcastRunning) return res.status(409).json({ error: 'Broadcast already running' });

  const { text, textRu, textEn, texts, parseMode, testIds, photo, photoRu, photoEn, buttons, buttonsRu, buttonsEn, buttonText, buttonTexts, buttonUrl, filter } = req.body;
  const hasMultiLang = texts && typeof texts === 'object' && Object.keys(texts).length > 0;
  if (!text && !textRu && !hasMultiLang) return res.status(400).json({ error: 'text, textRu, or texts required' });

  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return res.status(500).json({ error: 'BOT_TOKEN not configured' });

  let targets;
  if (testIds && Array.isArray(testIds) && testIds.length > 0) {
    targets = testIds.map(String);
  } else {
    let pool = Object.values(db.data.players)
      .filter(p => p.telegramId && !p.isBot && !String(p.id).startsWith('npc_') && !String(p.id).startsWith('bot_') && String(p.id) !== 'SYSTEM');

    if (filter === 'zero') {
      pool = pool.filter(p => {
        if (Object.keys(p.purchasedPacks || {}).length > 0) return false;
        if ((p.walletHistory || []).some(e => e.type === 'deposit' || e.type === 'pack_purchase')) return false;
        return true;
      });
    } else if (filter === 'paid') {
      pool = pool.filter(p => Object.keys(p.purchasedPacks || {}).length > 0);
    }

    targets = pool.map(p => String(p.telegramId));
  }

  _broadcastRunning = true;
  res.json({ ok: true, total: targets.length, message: 'Broadcast started' });

  let sent = 0, failed = 0, blocked = 0;
  const DELAY_MS = 40;

  for (const chatId of targets) {
    try {
      let msgText, msgPhoto, msgButtons;

      if (hasMultiLang) {
        const lang = getPlayerLang(chatId);
        msgText = texts[lang] || texts.en || texts.ru || text;
        msgPhoto = photo;
        const btnLabel = buttonTexts ? (buttonTexts[lang] || buttonTexts.en || buttonText) : buttonText;
        msgButtons = btnLabel && buttonUrl ? [[{ text: btnLabel, web_app: { url: buttonUrl } }]] : buttons;
      } else {
        const isRu = (textRu && textEn) ? isRuPlayer(chatId) : true;
        msgText = (textRu && textEn) ? (isRu ? textRu : textEn) : (text || textRu);
        msgPhoto = (photoRu && photoEn) ? (isRu ? photoRu : photoEn) : photo;
        msgButtons = (buttonsRu && buttonsEn) ? (isRu ? buttonsRu : buttonsEn) : buttons;
      }

      const usePhoto = !!msgPhoto;
      const method = usePhoto ? 'sendPhoto' : 'sendMessage';

      const body = usePhoto
        ? { chat_id: chatId, photo: msgPhoto, caption: msgText, parse_mode: parseMode || 'HTML' }
        : { chat_id: chatId, text: msgText, parse_mode: parseMode || 'HTML', disable_web_page_preview: true };

      const kbd = msgButtons || (buttonText && buttonUrl ? [[{ text: buttonText, web_app: { url: buttonUrl } }]] : null);
      if (kbd) {
        body.reply_markup = JSON.stringify({ inline_keyboard: kbd });
      }

      const r = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json();

      if (data.ok) {
        sent++;
      } else if (data.error_code === 403) {
        blocked++;
      } else {
        failed++;
        console.error(`[broadcast] Failed to send to ${chatId}:`, data.description);
      }
    } catch (err) {
      failed++;
      console.error(`[broadcast] Error sending to ${chatId}:`, err.message);
    }

    if (DELAY_MS > 0) await new Promise(r => setTimeout(r, DELAY_MS));
  }

  console.log(`[broadcast] Done: ${sent} sent, ${blocked} blocked, ${failed} failed out of ${targets.length}`);
  _broadcastRunning = false;
});

// ─── Market Maker ───

router.get('/mm/status', authMiddleware, (req, res) => {
  try { res.json(getMMStatus()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/mm/orderbook', authMiddleware, (req, res) => {
  try {
    const { pair } = req.query;
    if (pair && !MM_PAIRS.includes(pair)) return res.status(400).json({ error: 'Invalid pair' });
    if (pair) return res.json({ [pair]: getOrderbook(pair) });
    const result = {};
    for (const p of MM_PAIRS) result[p] = getOrderbook(p);
    res.json(result);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/mm/price-impact', authMiddleware, (req, res) => {
  try {
    const { pair, targetMultiplier } = req.query;
    if (!pair) return res.status(400).json({ error: 'pair required' });
    res.json(calcPriceImpact(pair, parseFloat(targetMultiplier) || 2));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.get('/mm/stats', authMiddleware, (req, res) => {
  try { res.json(getMMStats()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/mm/buy', authMiddleware, (req, res) => {
  try {
    const { order_id } = req.body;
    if (!order_id) return res.status(400).json({ error: 'order_id required' });
    res.json(mmBuyOrder(order_id));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/mm/sell', authMiddleware, (req, res) => {
  try {
    const { pair, amount, pricePerUnit } = req.body;
    if (!pair || !amount || !pricePerUnit) return res.status(400).json({ error: 'pair, amount, pricePerUnit required' });
    res.json(mmCreateSellOrder(pair, Number(amount), Number(pricePerUnit)));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/mm/cancel', authMiddleware, (req, res) => {
  try {
    const { order_id } = req.body;
    if (!order_id) return res.status(400).json({ error: 'order_id required' });
    res.json(mmCancelOrder(order_id));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/mm/auto-run', authMiddleware, (req, res) => {
  try { res.json(setAutoConfig(req.body)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/mm/run-once', authMiddleware, (req, res) => {
  try { res.json({ results: runAutoOnce() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Olegka 2026-09-14 (task): «Выключи мой ММ и отмени все мои лоты, верни все
// ресурсы/голду/тоны/яйца которые сейчас в лотах на аккаунт.» One-shot:
//  1) durably disable Oleg's sell-only MM (settings + stop timer),
//  2) cancel EVERY active order of <ADMIN_TG_ID> (resource/egg/gold sell lots,
//     any buy bids, and item/artifact lots) returning the escrow to his balance.
// Refund semantics mirror the player-facing cancel routes exactly.
router.post('/mm/oleg-cancel-all', authMiddleware, (req, res) => {
  try {
    const PID = String((req.body && req.body.playerId) || '<ADMIN_TG_ID>');
    const nowSec = Math.floor(Date.now() / 1000);
    const SELL_ASSET = { food_gold: 'food', wood_gold: 'wood', ore_gold: 'ore' };

    // 1) Turn off Oleg's sell-only MM durably (survives restart) + stop timer.
    let selloffDisabled = false;
    try {
      const cur = db.getSetting('mm_selloff_config') || getSelloffConfig() || {};
      db.setSetting('mm_selloff_config', { ...cur, enabled: false });
      stopSelloff();
      selloffDisabled = true;
    } catch (e) { console.error('[oleg-cancel-all] selloff off:', e.message); }

    // 2) Cancel every active order for PID and return escrow.
    const returned = { food: 0, wood: 0, ore: 0, gold: 0, eggs: 0, ton: 0, artifacts: 0, items: 0 };
    const cancelled = [];
    const orders = Object.values(db.data.orders || {})
      .filter((o) => o && o.playerId === PID && o.status === 'active');

    for (const o of orders) {
      const p = db.getOrCreatePlayer(PID);
      if (o.kind === 'item') {
        if (o.category === 'artifact') {
          const inst = { instanceId: o.instanceId, kind: o.meta && o.meta.kind, acquiredAt: nowSec, source: 'market_return' };
          db.updatePlayer(PID, { artifactInventory: [...(p.artifactInventory || []), inst] });
          returned.artifacts += 1;
        } else {
          const inv = { ...(p.inventory || {}) };
          inv[o.itemId] = (Number(inv[o.itemId]) || 0) + (Number(o.amount) || 0);
          db.updatePlayer(PID, { inventory: inv });
          returned.items += Number(o.amount) || 0;
        }
        db.updateOrder(o.id, { status: 'cancelled', cancelledAt: nowSec, cancelReason: 'oleg-mm-off' });
        cancelled.push(o.id);
        continue;
      }
      if (o.side === 'buy') {
        const escrow = Number(o.escrow) || 0;
        if (o.escrowCurrency === 'ton') {
          db.updatePlayer(PID, { tons: +((Number(p.tons) || 0) + escrow).toFixed(4) });
          returned.ton += escrow;
        } else {
          const r = { ...p.resources }; r.gold = +((Number(r.gold) || 0) + escrow).toFixed(1);
          db.updatePlayer(PID, { resources: r }); returned.gold += escrow;
        }
        db.updateOrder(o.id, { status: 'cancelled', escrow: 0, cancelledAt: nowSec, cancelReason: 'oleg-mm-off' });
        cancelled.push(o.id);
        continue;
      }
      // Sell lot: remaining escrow == current amount (originalAmount only set when != amount).
      const amt = Number(o.originalAmount || o.amount) || 0;
      if (o.pair === 'eggs_gold' || o.pair === 'eggs_ton') {
        db.updatePlayer(PID, { basiliskEggs: Math.max(0, Math.floor(Number(p.basiliskEggs) || 0) + amt) });
        returned.eggs += amt;
      } else if (o.pair === 'gold_ton') {
        const r = { ...p.resources }; r.gold = +((Number(r.gold) || 0) + amt).toFixed(1);
        db.updatePlayer(PID, { resources: r }); returned.gold += amt;
      } else {
        const asset = SELL_ASSET[o.pair];
        if (asset) {
          const r = { ...p.resources }; r[asset] = +((Number(r[asset]) || 0) + amt).toFixed(1);
          db.updatePlayer(PID, { resources: r }); returned[asset] += amt;
        }
      }
      db.updateOrder(o.id, { status: 'cancelled', cancelledAt: nowSec, cancelReason: 'oleg-mm-off' });
      cancelled.push(o.id);
    }

    console.log(`[oleg-cancel-all] PID=${PID} selloffDisabled=${selloffDisabled} cancelled=${cancelled.length} returned=${JSON.stringify(returned)}`);
    res.json({ ok: true, playerId: PID, selloffDisabled, cancelledCount: cancelled.length, returned });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Full market report for gold_ton
router.get('/market-diag', authMiddleware, (req, res) => {
  const active = db.getActiveOrders('gold_ton');
  const activeRaw = Object.values(db.data.orders || {}).filter(o => o.pair === 'gold_ton' && o.status === 'active');
  
  const MM_ID = '<ADMIN_TG_ID>';
  const playerOrders = activeRaw.filter(o => o.playerId !== MM_ID && !String(o.playerId).startsWith('npc_') && o.playerId !== 'SYSTEM');
  const mmOrders = activeRaw.filter(o => o.playerId === MM_ID);
  
  playerOrders.sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  
  let totalGold = 0, totalTon = 0;
  const list = playerOrders.map(o => {
    const cost = +(o.amount * o.pricePerUnit).toFixed(4);
    totalGold += o.amount;
    totalTon += cost;
    const p = db.getPlayer(o.playerId);
    return { id: o.id, amount: o.amount, price: o.pricePerUnit, cost, name: p?.username || p?.displayName || o.playerId };
  });

  let mmGold = 0, mmTon = 0;
  for (const o of mmOrders) { mmGold += o.amount; mmTon += o.amount * o.pricePerUnit; }

  const me = db.getPlayer(MM_ID);
  res.json({
    dbMethod: active.length,
    rawFilter: activeRaw.length,
    playerOrders: playerOrders.length,
    mmOrders: mmOrders.length,
    playerGold: totalGold,
    playerTon: +totalTon.toFixed(4),
    mmGold,
    mmTon: +mmTon.toFixed(4),
    myGold: Math.floor(me?.resources?.gold || 0),
    myTon: me?.tons || 0,
    orders: list,
  });
});

// One-shot helper for ops: bulk-buy the cheapest gold_ton orders for a given
// buyer (telegram id), capped by a TON budget. Body: { buyerId, tonBudget,
// pair? = 'gold_ton', skipEconomyCap? }. Returns a summary of fills + reason
// the loop stopped (budget_exhausted | no_more_orders | warehouse_full | …).
router.post('/market-buy-cheapest-as', authMiddleware, (req, res) => {
  const buyerId = String(req.body.buyerId || '').trim();
  const tonBudget = Number(req.body.tonBudget);
  const pair = String(req.body.pair || 'gold_ton');
  const skipEconomyCap = !!req.body.skipEconomyCap;

  if (!buyerId) return res.status(400).json({ error: 'buyerId required' });
  if (!Number.isFinite(tonBudget) || tonBudget <= 0) {
    return res.status(400).json({ error: 'tonBudget must be a positive number' });
  }
  if (pair !== 'gold_ton') {
    return res.status(400).json({ error: 'only gold_ton supported for now' });
  }
  const buyer = db.getPlayer(buyerId);
  if (!buyer) return res.status(404).json({ error: 'buyer not found' });

  const summary = adminBulkBuyGoldTon(buyerId, tonBudget, { skipEconomyCap });
  res.json({
    success: true,
    buyer: { id: buyerId, username: buyer.username || null },
    budget: tonBudget,
    ...summary,
  });
});

router.get('/market-all', authMiddleware, (req, res) => {
  const MM_ID = '<ADMIN_TG_ID>';
  const pairs = ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton'];
  const result = {};

  for (const pair of pairs) {
    const active = db.getActiveOrders(pair);
    const real = active.filter(o => !String(o.playerId).startsWith('npc_') && o.playerId !== 'SYSTEM');
    const playerOrds = real.filter(o => o.playerId !== MM_ID);
    const mmOrds = real.filter(o => o.playerId === MM_ID);
    const npcOrds = active.filter(o => String(o.playerId).startsWith('npc_') || o.playerId === 'SYSTEM');

    playerOrds.sort((a, b) => a.pricePerUnit - b.pricePerUnit);

    const isGoldTon = pair === 'gold_ton';
    const unit = isGoldTon ? 'TON' : 'gold';
    const resName = pair.split('_')[0];

    let pAmt = 0, pVal = 0;
    for (const o of playerOrds) { pAmt += o.amount; pVal += o.amount * o.pricePerUnit; }
    let mAmt = 0, mVal = 0;
    for (const o of mmOrds) { mAmt += o.amount; mVal += o.amount * o.pricePerUnit; }
    let nAmt = 0, nVal = 0;
    for (const o of npcOrds) { nAmt += o.amount; nVal += o.amount * o.pricePerUnit; }

    const top15 = playerOrds.slice(0, 15).map(o => {
      const p = db.getPlayer(o.playerId);
      return {
        id: o.id,
        seller: p?.username || p?.displayName || o.playerId,
        amount: o.amount,
        price: o.pricePerUnit,
        cost: +(o.amount * o.pricePerUnit).toFixed(4),
      };
    });

    const sellerMap = {};
    for (const o of [...playerOrds, ...mmOrds]) {
      const id = o.playerId;
      if (!sellerMap[id]) sellerMap[id] = { count: 0, amt: 0, val: 0 };
      sellerMap[id].count++;
      sellerMap[id].amt += o.amount;
      sellerMap[id].val += o.amount * o.pricePerUnit;
    }
    const sellers = Object.entries(sellerMap)
      .sort((a, b) => b[1].amt - a[1].amt)
      .slice(0, 20)
      .map(([id, s]) => {
        const p = db.getPlayer(id);
        return {
          name: p?.username || p?.displayName || id,
          isMM: id === MM_ID,
          orders: s.count,
          amount: s.amt,
          value: +s.val.toFixed(4),
        };
      });

    result[pair] = {
      unit, resName,
      playerOrders: playerOrds.length, playerAmount: pAmt, playerValue: +pVal.toFixed(4),
      mmOrders: mmOrds.length, mmAmount: mAmt, mmValue: +mVal.toFixed(4),
      npcOrders: npcOrds.length, npcAmount: nAmt, npcValue: +nVal.toFixed(4),
      floorPrice: playerOrds.length > 0 ? playerOrds[0].pricePerUnit : null,
      top15,
      sellers,
    };
  }

  res.json(result);
});

// Restore orders that were incorrectly filled by external script
router.post('/restore-script-orders', authMiddleware, (req, res) => {
  try {
    const allOrders = Object.values(db.data.orders || {});
    // Script-filled orders: status=filled, no filledBy, filledAt between 21:25 and 21:40 UTC on Apr 5
    const scriptTime = Math.floor(new Date('2026-04-05T21:25:00Z').getTime() / 1000);
    const scriptEnd = Math.floor(new Date('2026-04-05T21:40:00Z').getTime() / 1000);

    const damaged = allOrders.filter(o =>
      o.status === 'filled' &&
      !o.filledBy &&
      o.filledAt >= scriptTime &&
      o.filledAt <= scriptEnd
    );

    const restored = [];
    for (const o of damaged) {
      db.updateOrder(o.id, {
        status: 'active',
        filledAt: undefined,
        filled: 0,
        filledBy: undefined,
        buyerName: undefined,
        sellerName: undefined,
        buyerCommission: undefined,
        sellerCommission: undefined,
        totalCost: undefined,
      });
      restored.push({ id: o.id, pair: o.pair, amount: o.amount, price: o.pricePerUnit, player: o.playerId });
    }

    res.json({ restoredCount: restored.length, restored });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Temporary: full market & referral audit
router.get('/market-audit', authMiddleware, (req, res) => {
  try {
    const allOrders = Object.values(db.data.orders || {});
    const players = db.getAllPlayers().filter(p =>
      !p.id?.startsWith('npc_') && !p.id?.startsWith('bot_') && p.id !== 'SYSTEM'
    );

    const noFilledBy = allOrders.filter(o => o.status === 'filled' && !o.filledBy);

    const suspicious = [];
    for (const p of players) {
      const wh = p.walletHistory || [];
      const marketSells = wh.filter(e => e.type === 'market_sell');
      const totalSellTon = marketSells.reduce((s, e) => s + (e.amount || 0), 0);
      const refBonuses = wh.filter(e => e.type === 'referral_bonus');
      const totalRefTon = refBonuses.reduce((s, e) => s + (e.amount || 0), 0);
      const deposits = wh.filter(e => e.type === 'deposit' || e.type === 'direct_deposit').reduce((s, e) => s + (e.amount || 0), 0);

      const dupes = [];
      for (let i = 0; i < marketSells.length; i++) {
        for (let j = i + 1; j < marketSells.length; j++) {
          if (marketSells[i].note === marketSells[j].note &&
              marketSells[i].amount === marketSells[j].amount &&
              Math.abs((marketSells[i].timestamp || 0) - (marketSells[j].timestamp || 0)) < 5) {
            dupes.push({ amount: marketSells[i].amount, note: marketSells[i].note, ts: marketSells[i].timestamp });
          }
        }
      }

      if (dupes.length > 0 || (p.tons || 0) > 1) {
        suspicious.push({
          id: p.telegramId,
          name: p.username || p.displayName || p.telegramId,
          tons: +(p.tons || 0),
          deposited: +deposits.toFixed(4),
          marketEarned: +(p.marketTonEarned || 0),
          refEarned: +(p.referralTonEarned || 0),
          totalSellHistory: +totalSellTon.toFixed(4),
          totalRefHistory: +totalRefTon.toFixed(4),
          dupes: dupes.length,
          dupeDetails: dupes.slice(0, 5),
          sellCount: marketSells.length,
        });
      }
    }
    suspicious.sort((a, b) => b.tons - a.tons);

    const sixHoursAgo = Math.floor(Date.now() / 1000) - 21600;
    const recentFills = allOrders.filter(o => o.status === 'filled' && o.pair === 'gold_ton' && (o.filledAt || 0) > sixHoursAgo);
    const recentFillDetails = recentFills.map(o => {
      const seller = db.getPlayer(o.playerId);
      return {
        id: o.id, amount: o.amount, price: o.pricePerUnit,
        cost: +(o.amount * o.pricePerUnit).toFixed(4),
        seller: seller?.username || o.playerId,
        buyer: o.filledBy || '?',
        at: o.filledAt ? new Date(o.filledAt * 1000).toISOString() : null,
      };
    });

    const refLast24h = [];
    const dayAgo = Math.floor(Date.now() / 1000) - 86400;
    for (const p of players) {
      const refs = (p.walletHistory || []).filter(e => e.type === 'referral_bonus' && (e.timestamp || 0) > dayAgo);
      if (refs.length > 0) {
        refLast24h.push({
          id: p.telegramId, name: p.username || p.telegramId,
          count: refs.length, total: +refs.reduce((s, e) => s + (e.amount || 0), 0).toFixed(4),
          entries: refs.slice(-5),
        });
      }
    }

    res.json({
      scriptArtifacts: noFilledBy.length,
      suspiciousPlayers: suspicious.slice(0, 30),
      recentGoldTonFills: recentFillDetails.length,
      recentFillsTotalTon: +recentFillDetails.reduce((s, f) => s + f.cost, 0).toFixed(4),
      recentFills: recentFillDetails.slice(0, 30),
      referralLast24h: refLast24h,
      totalPlayers: players.length,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Tournament admin ───

router.get('/tournament/state', authMiddleware, (_req, res) => {
  const state = db.getSetting('tournament:current') || null;
  const participants = db.getSetting('tournament:participants') || {};
  res.json({
    state,
    participantCount: Object.keys(participants).length,
    config: TOURNAMENT_CONFIG,
    defaultPrizes: getDefaultPrizes(),
  });
});

router.post('/tournament/start', authMiddleware, (req, res) => {
  const { durationDays, prizes, createdBy } = req.body || {};
  const r = startTournament({ durationDays, prizes, createdBy });
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/tournament/end', authMiddleware, (_req, res) => {
  const r = endTournament();
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/tournament/cancel', authMiddleware, (req, res) => {
  const { reason } = req.body || {};
  const r = cancelTournament(reason);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/tournament/prizes', authMiddleware, (req, res) => {
  const { prizes } = req.body || {};
  const r = updatePrizes(prizes);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.get('/tournament/leaderboard', authMiddleware, (req, res) => {
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
  res.json({ leaderboard: getTournamentLeaderboard(limit) });
});

router.get('/tournament/history', authMiddleware, (_req, res) => {
  res.json({ history: getTournamentHistory() });
});

router.post('/tournament/auto-gen', authMiddleware, (_req, res) => {
  const r = forceTournamentAutoGen();
  res.json(r);
});

router.post('/tournament/recalculate', authMiddleware, (_req, res) => {
  const r = recalculateTournamentRatings();
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

// ─── Announcement (таймер до старта турнира) ───
router.get('/tournament/announcement', authMiddleware, (_req, res) => {
  res.json({ announcement: getTournamentAnnouncement() });
});
router.post('/tournament/announcement', authMiddleware, (req, res) => {
  const { hoursAhead, startsAt, message, title } = req.body || {};
  const r = setTournamentAnnouncement({ hoursAhead, startsAt, message, title });
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
router.delete('/tournament/announcement', authMiddleware, (_req, res) => {
  const r = clearTournamentAnnouncement();
  res.json(r);
});

// ─── Tournament simulation (stage only): create/remove dummy participants ───
router.post('/tournament/seed-dummies', authMiddleware, (req, res) => {
  const count = Math.min(50, Math.max(1, Number(req.body?.count) || 15));
  const prefix = 'sim_';
  const created = [];
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < count; i++) {
    const id = `${prefix}${Date.now()}_${i}`;
    // Разброс силы армии по трём тирам (слабые/средние/сильные)
    const tier = i % 3;
    const scale = tier === 0 ? 1 : tier === 1 ? 3 : 7;
    const troops = {
      infantry: 40 * scale + Math.floor(Math.random() * 20 * scale),
      archers:  30 * scale + Math.floor(Math.random() * 15 * scale),
      cavalry:  15 * scale + Math.floor(Math.random() * 10 * scale),
      catapults: 3 * scale + Math.floor(Math.random() *  3 * scale),
    };
    const resources = { gold: 5000 + Math.floor(Math.random() * 20000), food: 3000, wood: 2000, ore: 1500 };
    const player = db.createPlayer(id, `SimBot${i + 1}`, null, {
      troops,
      resources,
      domeExpiresAt: 0,
      createdAt: now - 7 * 86400,
      lastCollectedAt: now,
      research: { atkInfantry: 3, defInfantry: 2, atkArchers: 3, atkCavalry: 3, hpInfantry: 2 },
    });
    created.push({ id, name: player.username, power: Object.values(troops).reduce((s, v) => s + v, 0) });
  }
  // Если турнир активен — распределим по 10 вызовов сразу.
  const state = db.getSetting('tournament:current');
  let autoGen = null;
  if (state?.status === 'active') {
    autoGen = forceTournamentAutoGen();
  }
  res.json({ created: created.length, players: created, autoGen });
});

router.post('/tournament/clear-dummies', authMiddleware, async (req, res) => {
  const prefix = 'sim_';
  const ids = Object.keys(db.data.players || {}).filter(id => id.startsWith(prefix));
  let removed = 0;
  for (const id of ids) {
    delete db.data.players[id];
    try {
      await db.pool.query('DELETE FROM players WHERE id = $1', [id]);
      removed++;
    } catch (e) {
      console.error(`[sim-clear] failed to delete ${id}:`, e.message);
    }
  }
  // Почистим участников турнира от удалённых ID
  const participants = db.getSetting('tournament:participants') || {};
  let cleanedParticipants = 0;
  for (const pid of Object.keys(participants)) {
    if (pid.startsWith(prefix)) { delete participants[pid]; cleanedParticipants++; }
  }
  if (cleanedParticipants > 0) db.setSetting('tournament:participants', participants);
  // И вызовы
  const challenges = db.getSetting('tournament:challenges') || {};
  let cleanedChallenges = 0;
  for (const pid of Object.keys(challenges)) {
    if (pid.startsWith(prefix)) { delete challenges[pid]; cleanedChallenges++; continue; }
    const filtered = (challenges[pid] || []).filter(ch => !(ch.fromId || '').startsWith(prefix) && !(ch.toId || '').startsWith(prefix));
    if (filtered.length !== (challenges[pid] || []).length) { cleanedChallenges++; challenges[pid] = filtered; }
  }
  if (cleanedChallenges > 0) db.setSetting('tournament:challenges', challenges);
  res.json({ removed, cleanedParticipants, cleanedChallenges });
});

// ── Artifacts: admin grant / revoke ──────────────────────────────────────────
// List available artifact kinds for the admin UI dropdown.
router.get('/artifacts/catalog', authMiddleware, (req, res) => {
  const list = Object.values(ARTIFACT_CONFIG).map((a) => ({
    kind: a.kind,
    name: a.name,
    rarity: a.rarity,
    slot: a.slot,
    heroTypes: a.heroTypes,
    icon: a.icon,
    setId: a.setId || null,
  }));
  res.json({ artifacts: list });
});

// Grant one or more artifacts of a given kind to a player.
// Body: { playerId, kind, count? }
router.post('/artifacts/grant', authMiddleware, (req, res) => {
  const { playerId, kind, count = 1 } = req.body || {};
  if (!playerId || !kind) return res.status(400).json({ error: 'playerId, kind required' });
  const player = db.getPlayer(String(playerId));
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (!ARTIFACT_CONFIG[kind]) return res.status(400).json({ error: 'Unknown artifact kind' });
  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  const created = [];
  const n = Math.max(1, Math.min(20, Number(count) || 1));
  for (let i = 0; i < n; i++) {
    const inst = newArtifactInstance(kind, 'admin');
    player.artifactInventory.push(inst);
    created.push(inst);
  }
  db._writePlayer(String(playerId));
  res.json({ ok: true, granted: created, total: player.artifactInventory.length });
});

// Revoke an artifact instance from a player's inventory (unequips if needed).
// Body: { playerId, instanceId }
router.post('/artifacts/revoke', authMiddleware, (req, res) => {
  const { playerId, instanceId } = req.body || {};
  if (!playerId || !instanceId) return res.status(400).json({ error: 'playerId, instanceId required' });
  const player = db.getPlayer(String(playerId));
  if (!player) return res.status(404).json({ error: 'Player not found' });
  // Unequip if currently worn
  for (const h of Object.values(player.heroes || {})) {
    if (h?.artifacts) {
      for (const [slotId, inst] of Object.entries(h.artifacts)) {
        if (inst === instanceId) delete h.artifacts[slotId];
      }
    }
  }
  player.artifactInventory = (player.artifactInventory || []).filter((i) => i.instanceId !== instanceId);
  db._writePlayer(String(playerId));
  res.json({ ok: true, inventory: player.artifactInventory });
});

// Inspect a player's artifact inventory + equipped layout.
router.get('/artifacts/player/:id', authMiddleware, (req, res) => {
  const pid = String(req.params.id);
  const player = db.getPlayer(pid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const equipped = {};
  for (const [hid, h] of Object.entries(player.heroes || {})) {
    equipped[hid] = h?.artifacts || {};
  }
  res.json({
    playerId: pid,
    inventory: player.artifactInventory || [],
    equipped,
  });
});

// ─── Partner Tasks (admin CRUD) ───────────────────────────────────────────
// Tasks are stored in `settings` table under key `partner_tasks` as
// { tasks: [<PartnerTask>, ...] }. See server/tasks.js for the shape.

function _tasksReadAll() {
  const raw = db.getSetting(TASKS_SETTINGS_KEY);
  if (!raw || !Array.isArray(raw.tasks)) return [];
  return raw.tasks;
}

function _tasksWriteAll(tasks) {
  db.setSetting(TASKS_SETTINGS_KEY, { tasks });
}

function _validateTask(t, { allowMissing = false } = {}) {
  const errs = [];
  const REQUIRED = ['id', 'partnerId', 'title', 'description', 'refUrl', 'verifyUrl', 'chestTier'];
  if (!allowMissing) {
    for (const k of REQUIRED) if (!t[k] || String(t[k]).trim() === '') errs.push(`missing:${k}`);
  }
  if (t.id !== undefined && !/^[a-z0-9_-]{2,40}$/i.test(String(t.id))) errs.push('id_format');
  if (t.chestTier !== undefined && !CHEST_TIERS.includes(t.chestTier)) errs.push('chest_tier_invalid');
  if (t.durationHours !== undefined && (!Number.isFinite(+t.durationHours) || +t.durationHours <= 0)) errs.push('duration_invalid');
  if (t.expectedStatus !== undefined && (!Number.isFinite(+t.expectedStatus))) errs.push('expected_status_invalid');
  if (t.verifyMethod !== undefined && !['GET', 'POST'].includes(String(t.verifyMethod).toUpperCase())) errs.push('method_invalid');
  return errs;
}

router.get('/tasks', authMiddleware, (req, res) => {
  res.json({ tasks: _tasksReadAll() });
});

router.post('/tasks', authMiddleware, (req, res) => {
  const incoming = req.body || {};
  const errs = _validateTask(incoming);
  if (errs.length) return res.status(400).json({ error: 'validation_failed', details: errs });

  const existing = _tasksReadAll();
  if (existing.some(t => t.id === incoming.id)) {
    return res.status(409).json({ error: 'duplicate_id' });
  }

  const task = {
    id: String(incoming.id),
    partnerId: String(incoming.partnerId),
    title: String(incoming.title),
    description: String(incoming.description),
    imageUrl: incoming.imageUrl || null,
    refUrl: String(incoming.refUrl),
    verifyUrl: String(incoming.verifyUrl),
    verifyMethod: String(incoming.verifyMethod || 'GET').toUpperCase(),
    expectedStatus: Number(incoming.expectedStatus || 200),
    verifyHeaders: incoming.verifyHeaders && typeof incoming.verifyHeaders === 'object' ? incoming.verifyHeaders : undefined,
    chestTier: incoming.chestTier,
    durationHours: Number(incoming.durationHours || 24),
    requiresPayment: !!incoming.requiresPayment,
    paymentNote: String(incoming.paymentNote || ''),
    enabled: incoming.enabled !== false,
    sortOrder: Number(incoming.sortOrder || 0),
    createdAt: Math.floor(Date.now() / 1000),
  };

  _tasksWriteAll([...existing, task]);
  console.log(`[admin] Task created: ${task.id} (${task.partnerId}, ${task.chestTier})`);
  res.json({ ok: true, task });
});

router.put('/tasks/:id', authMiddleware, (req, res) => {
  const id = req.params.id;
  const incoming = req.body || {};
  const errs = _validateTask(incoming, { allowMissing: true });
  if (errs.length) return res.status(400).json({ error: 'validation_failed', details: errs });

  const existing = _tasksReadAll();
  const idx = existing.findIndex(t => t.id === id);
  if (idx === -1) return res.status(404).json({ error: 'task_not_found' });

  const merged = { ...existing[idx], ...incoming, id }; // id immutable
  existing[idx] = merged;
  _tasksWriteAll(existing);
  console.log(`[admin] Task updated: ${id}`);
  res.json({ ok: true, task: merged });
});

router.delete('/tasks/:id', authMiddleware, (req, res) => {
  const id = req.params.id;
  const existing = _tasksReadAll();
  const next = existing.filter(t => t.id !== id);
  if (next.length === existing.length) return res.status(404).json({ error: 'task_not_found' });
  _tasksWriteAll(next);
  console.log(`[admin] Task deleted: ${id}`);
  res.json({ ok: true });
});

router.get('/tasks/stats', authMiddleware, (req, res) => {
  // Aggregate per-task progress across all real players.
  const tasks = _tasksReadAll();
  const stats = Object.fromEntries(tasks.map(t => [t.id, { id: t.id, title: t.title, partnerId: t.partnerId, chestTier: t.chestTier, started: 0, completed: 0, chestsGranted: 0 }]));

  const isReal = (id) => !String(id).startsWith('npc_') && !String(id).startsWith('bot_') && id !== 'SYSTEM';
  for (const [pid, p] of Object.entries(db.data.players)) {
    if (!isReal(pid)) continue;
    const t = (p && p.tasks) || {};
    for (const taskId of Object.keys(t)) {
      const s = stats[taskId];
      if (!s) continue;
      const ps = t[taskId] || {};
      if (ps.startedAt) s.started++;
      if (ps.completedAt) s.completed++;
      if (ps.chestGrantedAt) s.chestsGranted++;
    }
  }

  res.json({ stats: Object.values(stats) });
});

// ─── Chest tiers & loot tables (admin CRUD) ───────────────────────────────
// Tiers (id/name/color/icon/description) live in settings.chest_tiers.
// Per-tier loot buckets live in settings.chest_loot_tables.
//
// Editing model:
//   - For tiers, the admin replaces the whole list (PUT /chests/tiers).
//   - For loot, the admin replaces ONE tier's table at a time (PUT /chests/loot/:tier).
// This is simpler to reason about than per-row CRUD and matches how the
// admin UI naturally edits these (full table form on save).

const VALID_LOOT_KINDS = new Set(['resource', 'craft_part', 'artifact']);
const VALID_RES_KEYS   = new Set(['gold', 'food', 'wood', 'ore', 'random']);
const VALID_RARITIES   = new Set(['common', 'uncommon', 'rare', 'epic', 'legendary']);

function _validateTier(t) {
  const errs = [];
  if (!t || typeof t !== 'object') return ['tier_not_object'];
  if (!t.id || !/^[a-z0-9_-]{2,40}$/i.test(String(t.id))) errs.push('id_format');
  if (!t.name || String(t.name).trim() === '') errs.push('missing:name');
  if (t.color && !/^#?[0-9a-fA-F]{3,8}$/.test(String(t.color).replace(/^#/, '#'))) errs.push('color_format');
  return errs;
}

function _validateLootBucket(b) {
  const errs = [];
  if (!b || typeof b !== 'object') return ['bucket_not_object'];
  if (!Number.isFinite(+b.weight) || +b.weight <= 0) errs.push('weight_invalid');
  if (!VALID_LOOT_KINDS.has(b.kind)) errs.push('kind_invalid');
  if (b.kind === 'resource') {
    if (!VALID_RES_KEYS.has(b.resKey)) errs.push('resKey_invalid');
    if (!Array.isArray(b.amountRange) || b.amountRange.length !== 2
        || !Number.isFinite(+b.amountRange[0]) || !Number.isFinite(+b.amountRange[1])
        || +b.amountRange[0] > +b.amountRange[1] || +b.amountRange[0] < 0) {
      errs.push('amountRange_invalid');
    }
  } else if (b.kind === 'craft_part') {
    if (!b.partId || String(b.partId).trim() === '') errs.push('partId_invalid');
    if (!Array.isArray(b.countRange) || b.countRange.length !== 2
        || !Number.isInteger(+b.countRange[0]) || !Number.isInteger(+b.countRange[1])
        || +b.countRange[0] > +b.countRange[1] || +b.countRange[0] < 1) {
      errs.push('countRange_invalid');
    }
  } else if (b.kind === 'artifact') {
    if (!VALID_RARITIES.has(b.rarity)) errs.push('rarity_invalid');
  }
  return errs;
}

router.get('/chests/tiers', authMiddleware, (req, res) => {
  res.json({
    tiers: getChestTiers(),
    defaults: DEFAULT_CHEST_TIERS,
  });
});

router.put('/chests/tiers', authMiddleware, (req, res) => {
  const incoming = Array.isArray(req.body?.tiers) ? req.body.tiers : null;
  if (!incoming) return res.status(400).json({ error: 'tiers_array_required' });

  const errs = [];
  const seen = new Set();
  const cleaned = [];
  for (let i = 0; i < incoming.length; i++) {
    const t = incoming[i];
    const tierErrs = _validateTier(t);
    if (tierErrs.length) {
      errs.push({ index: i, errs: tierErrs });
      continue;
    }
    if (seen.has(t.id)) {
      errs.push({ index: i, errs: ['duplicate_id'] });
      continue;
    }
    seen.add(t.id);
    cleaned.push({
      id:          String(t.id),
      name:        String(t.name).trim(),
      color:       String(t.color || '#888888'),
      icon:        String(t.icon || '/uploads/item_chest.png'),
      description: String(t.description || ''),
    });
  }
  if (errs.length) return res.status(400).json({ error: 'validation_failed', details: errs });

  saveChestTiers(cleaned);

  // If a tier was removed, prune its loot table too so we don't leave
  // orphan data lying around (and so admin UI doesn't show a tab for a
  // tier that no longer exists).
  const tables = getAllChestLootTables();
  const validIds = new Set(cleaned.map(t => t.id));
  const filtered = {};
  for (const [tid, rows] of Object.entries(tables)) {
    if (validIds.has(tid)) filtered[tid] = rows;
  }
  // Also seed empty loot tables for new tiers (admin will fill them in
  // the next form save).
  for (const t of cleaned) {
    if (!filtered[t.id]) filtered[t.id] = [];
  }
  saveChestLootTables(filtered);

  console.log(`[admin] Chest tiers updated: ${cleaned.length} tier(s) — ${cleaned.map(t => t.id).join(', ')}`);
  res.json({ ok: true, tiers: cleaned });
});

router.get('/chests/loot', authMiddleware, (req, res) => {
  res.json({
    tables: getAllChestLootTables(),
    defaults: DEFAULT_CHEST_LOOT_TABLES,
  });
});

router.put('/chests/loot/:tier', authMiddleware, (req, res) => {
  const tier = req.params.tier;
  const validIds = new Set(getChestTiers().map(t => t.id));
  if (!validIds.has(tier)) return res.status(404).json({ error: 'tier_not_found' });

  const incoming = Array.isArray(req.body?.buckets) ? req.body.buckets : null;
  if (!incoming) return res.status(400).json({ error: 'buckets_array_required' });

  const errs = [];
  const cleaned = [];
  for (let i = 0; i < incoming.length; i++) {
    const b = incoming[i];
    const bErrs = _validateLootBucket(b);
    if (bErrs.length) {
      errs.push({ index: i, errs: bErrs });
      continue;
    }
    const out = { weight: +b.weight, kind: b.kind };
    if (b.kind === 'resource') {
      out.resKey = b.resKey;
      out.amountRange = [Math.floor(+b.amountRange[0]), Math.floor(+b.amountRange[1])];
    } else if (b.kind === 'craft_part') {
      out.partId = String(b.partId);
      out.countRange = [Math.floor(+b.countRange[0]), Math.floor(+b.countRange[1])];
    } else if (b.kind === 'artifact') {
      out.rarity = b.rarity;
    }
    cleaned.push(out);
  }
  if (errs.length) return res.status(400).json({ error: 'validation_failed', details: errs });

  const tables = getAllChestLootTables();
  tables[tier] = cleaned;
  saveChestLootTables(tables);

  console.log(`[admin] Chest loot updated for ${tier}: ${cleaned.length} bucket(s)`);
  res.json({ ok: true, tier, buckets: cleaned });
});

// Preview: simulate N chest opens and return a frequency report. Useful
// for balancing before saving. Doesn't grant anything to anyone.
router.post('/chests/preview/:tier', authMiddleware, (req, res) => {
  const tier = req.params.tier;
  const validIds = new Set(getChestTiers().map(t => t.id));
  if (!validIds.has(tier)) return res.status(404).json({ error: 'tier_not_found' });

  const n = Math.min(10000, Math.max(10, Number(req.body?.count || 1000)));

  const counts = new Map();
  let totalGold = 0, totalFood = 0, totalWood = 0, totalOre = 0;
  for (let i = 0; i < n; i++) {
    let rolled;
    try { rolled = rollChest(tier); }
    catch (e) { return res.status(500).json({ error: 'roll_failed', message: e.message }); }
    for (const r of rolled.rewards) {
      const key = r.type === 'resource'
        ? `resource:${r.key}`
        : r.type === 'item'
        ? `item:${r.key}`
        : `artifact:${r.kind || r.rarity || 'unknown'}`;
      const cur = counts.get(key) || { count: 0, totalAmount: 0 };
      cur.count += 1;
      cur.totalAmount += Number(r.amount || 1);
      counts.set(key, cur);
      if (r.type === 'resource') {
        if (r.key === 'gold') totalGold += r.amount;
        if (r.key === 'food') totalFood += r.amount;
        if (r.key === 'wood') totalWood += r.amount;
        if (r.key === 'ore')  totalOre  += r.amount;
      }
    }
  }

  const dist = [];
  for (const [key, v] of counts) {
    dist.push({
      key,
      count: v.count,
      pct: +(v.count / n * 100).toFixed(2),
      avgAmount: +(v.totalAmount / v.count).toFixed(2),
    });
  }
  dist.sort((a, b) => b.count - a.count);

  res.json({
    tier,
    samples: n,
    distribution: dist,
    averagePerOpen: {
      gold: +(totalGold / n).toFixed(2),
      food: +(totalFood / n).toFixed(2),
      wood: +(totalWood / n).toFixed(2),
      ore:  +(totalOre  / n).toFixed(2),
    },
  });
});

// Fair season Telegram Gift — reset claim (stage testing / support)
router.post('/fair/reset-telegram-gift', (req, res) => {
  db.setSetting('fairTelegramGift', null);
  res.json({ ok: true });
});

router.get('/fair/telegram-gift', (req, res) => {
  const claim = db.getSetting('fairTelegramGift');
  res.json({
    claim,
    odds: parseInt(process.env.FAIR_GIFT_SPIN_ODDS, 10) || 100000,
  });
});

export default router;
