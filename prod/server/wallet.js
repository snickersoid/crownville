import { WalletContractV3R2, WalletContractV4, WalletContractV5R1, TonClient, TonClient4, internal, toNano, fromNano, JettonMaster } from '@ton/ton';
import { Address, beginCell } from '@ton/core';
import { mnemonicToPrivateKey, mnemonicValidate, keyPairFromSeed, mnemonicNew } from '@ton/crypto';
import { TonApiClient } from '@ton-api/client';
import { ContractAdapter } from '@ton-api/ton-adapter';
import { createHmac, pbkdf2 as pbkdf2Cb } from 'crypto';
import { promisify } from 'util';

const pbkdf2 = promisify(pbkdf2Cb);

let _apiClient = null;
let _adapter = null;
let _toncenterClient = null;
let _wallet = null;
let _keyPair = null;
let _address = null;

let _payoutWallet = null;
let _payoutKeyPair = null;
let _payoutAddress = null;

let _refPayoutWallet = null;
let _refPayoutKeyPair = null;
let _refPayoutAddress = null;

const TON_DERIVATION_PATH = "m/44'/607'/0'";

function deriveED25519Path(path, seedHex) {
  let I = createHmac('sha512', 'ed25519 seed').update(Buffer.from(seedHex, 'hex')).digest();
  let key = I.slice(0, 32);
  let chainCode = I.slice(32);
  for (const seg of path.replace('m/', '').split('/')) {
    const idx = parseInt(seg.replace("'", ''));
    const buf = Buffer.alloc(4);
    buf.writeUInt32BE((seg.endsWith("'") ? 0x80000000 : 0) + idx);
    I = createHmac('sha512', chainCode).update(Buffer.concat([Buffer.alloc(1, 0), key, buf])).digest();
    key = I.slice(0, 32);
    chainCode = I.slice(32);
  }
  return key;
}

async function bip39ToKeyPair(words) {
  const seed = await pbkdf2(words.join(' '), 'mnemonic', 2048, 64, 'sha512');
  const derivedKey = deriveED25519Path(TON_DERIVATION_PATH, seed.toString('hex'));
  return keyPairFromSeed(derivedKey);
}

// BIP-39 checksum validation (24 words = 256 bits entropy + 8 bits checksum)
async function validateBip39(words) {
  try {
    const { wordlist } = await import('@ton/crypto/dist/mnemonic/wordlist.js');
    const bits = words.map(w => {
      const idx = wordlist.indexOf(w.toLowerCase().trim());
      if (idx < 0) return null;
      return idx.toString(2).padStart(11, '0');
    }).join('');
    if (bits.includes('null') || bits.length !== 264) return false;
    const entropyBits = bits.slice(0, 256);
    const checksumBits = bits.slice(256);
    const entropyBytes = Buffer.alloc(32);
    for (let i = 0; i < 32; i++) entropyBytes[i] = parseInt(entropyBits.slice(i * 8, i * 8 + 8), 2);
    const { createHash: sha } = await import('crypto');
    const hash = sha('sha256').update(entropyBytes).digest();
    const expectedChecksum = hash[0].toString(2).padStart(8, '0');
    return checksumBits === expectedChecksum;
  } catch {
    return false;
  }
}

async function smartMnemonicToKeyPair(words) {
  const isStandardTon = await mnemonicValidate(words);
  if (isStandardTon) {
    return { keyPair: await mnemonicToPrivateKey(words), type: 'ton' };
  }
  const isBip39 = await validateBip39(words);
  if (isBip39) {
    return { keyPair: await bip39ToKeyPair(words), type: 'bip39' };
  }
  // Fallback to TON derivation for non-standard mnemonics
  return { keyPair: await mnemonicToPrivateKey(words), type: 'ton-unverified' };
}

function getExplorerBase() {
  return process.env.TON_NETWORK === 'mainnet'
    ? 'https://tonviewer.com'
    : 'https://testnet.tonviewer.com';
}

function getApiClient() {
  if (!_apiClient) {
    const baseUrl = process.env.TON_NETWORK === 'mainnet'
      ? 'https://tonapi.io'
      : 'https://testnet.tonapi.io';
    _apiClient = new TonApiClient({
      baseUrl,
      apiKey: process.env.TONAPI_KEY || '',
    });
  }
  return _apiClient;
}

function getToncenterApiKey() {
  return process.env.TONCENTER_KEY || process.env.TONCENTER_API_KEY || '';
}

function getToncenterClient() {
  if (!_toncenterClient) {
    const isMainnet = process.env.TON_NETWORK === 'mainnet';
    const apiKey = getToncenterApiKey();
    if (apiKey) {
      _toncenterClient = new TonClient({
        endpoint: isMainnet
          ? 'https://toncenter.com/api/v2/jsonRPC'
          : 'https://testnet.toncenter.com/api/v2/jsonRPC',
        apiKey,
      });
    } else {
      _toncenterClient = new TonClient4({
        endpoint: isMainnet
          ? 'https://mainnet-v4.tonhubapi.com'
          : 'https://testnet-v4.tonhubapi.com',
      });
    }
  }
  return _toncenterClient;
}

function getAdapter() {
  return getToncenterClient();
}

function createWalletContract(publicKey, version) {
  if (version === 'v5r1') return WalletContractV5R1.create({ publicKey, workchain: 0 });
  if (version === 'v3r2') return WalletContractV3R2.create({ publicKey, workchain: 0 });
  return WalletContractV4.create({ publicKey, workchain: 0 });
}

function friendlyAddress(wallet) {
  return wallet.address.toString({ bounceable: false, testOnly: process.env.TON_NETWORK !== 'mainnet' });
}

export async function initWallet() {
  const mnemonic = process.env.TON_WALLET_MNEMONIC;
  if (!mnemonic) {
    console.warn('[wallet] TON_WALLET_MNEMONIC not set — wallet features disabled');
    return null;
  }

  const words = mnemonic.trim().split(/\s+/);
  _keyPair = await mnemonicToPrivateKey(words);

  const walletVersion = process.env.TON_WALLET_VERSION || 'v5r1';
  _wallet = createWalletContract(_keyPair.publicKey, walletVersion);
  _address = friendlyAddress(_wallet);

  console.log(`[wallet] Game wallet (${walletVersion}): ${_address}`);

  const payoutMnemonic = process.env.PAYOUT_WALLET_MNEMONIC;
  if (payoutMnemonic) {
    const pw = payoutMnemonic.trim().split(/\s+/);
    const { keyPair: pkp, type: pType } = await smartMnemonicToKeyPair(pw);
    _payoutKeyPair = pkp;
    const pVer = process.env.PAYOUT_WALLET_VERSION || 'v5r1';
    _payoutWallet = createWalletContract(_payoutKeyPair.publicKey, pVer);
    _payoutAddress = friendlyAddress(_payoutWallet);
    console.log(`[wallet] Payout wallet (${pType}/${pVer}): ${_payoutAddress}`);
  }

  const refMnemonic = process.env.REF_PAYOUT_WALLET_MNEMONIC;
  if (refMnemonic) {
    const rw = refMnemonic.trim().split(/\s+/);
    const { keyPair: rkp, type: rType } = await smartMnemonicToKeyPair(rw);
    _refPayoutKeyPair = rkp;
    const rVer = process.env.REF_PAYOUT_WALLET_VERSION || 'v5r1';
    _refPayoutWallet = createWalletContract(_refPayoutKeyPair.publicKey, rVer);
    _refPayoutAddress = friendlyAddress(_refPayoutWallet);
    console.log(`[wallet] Referral payout wallet (${rType}/${rVer}): ${_refPayoutAddress}`);
  }

  return _address;
}

export function getGameWalletAddress() {
  return _address;
}

export function getWalletRaw() {
  return _wallet;
}

export function getClient() {
  return getAdapter();
}

export async function getWalletBalance() {
  if (!_wallet) return 0;
  try {
    const api = getApiClient();
    const info = await api.accounts.getAccount(_wallet.address);
    return parseFloat(fromNano(info.balance));
  } catch (err) {
    console.error('[wallet] getWalletBalance error:', err.message);
    return 0;
  }
}

const _balanceCache = new Map();
const BALANCE_CACHE_TTL = 15_000;

async function _getBalanceViaToncenter(addressStr) {
  const isMainnet = process.env.TON_NETWORK === 'mainnet';
  const base = isMainnet ? 'https://toncenter.com' : 'https://testnet.toncenter.com';
  const url = `${base}/api/v2/getAddressBalance?address=${encodeURIComponent(addressStr)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'toncenter error');
  return parseFloat(fromNano(json.result));
}

export async function getAddressBalance(addressStr) {
  const cached = _balanceCache.get(addressStr);
  if (cached && Date.now() - cached.ts < BALANCE_CACHE_TTL) {
    return cached.bal;
  }

  // Спрашиваем оба источника разом и берём больший: индексатор бывает отстающим,
  // и молчаливо устаревший ответ блокировал выплаты при живых деньгах на кошельке.
  const viaTonapi = (async () => {
    const api = getApiClient();
    const { Address } = await import('@ton/core');
    const info = await api.accounts.getAccount(Address.parse(addressStr));
    return parseFloat(fromNano(info.balance));
  })().catch((err) => { console.warn('[wallet] tonapi баланс не отдал:', err.message); return null; });
  const viaToncenter = _getBalanceViaToncenter(addressStr)
    .catch((err) => { console.warn('[wallet] toncenter баланс не отдал:', err.message); return null; });

  const [a, b] = await Promise.all([viaTonapi, viaToncenter]);
  let bal = null;
  if (a !== null || b !== null) {
    bal = Math.max(a === null ? -1 : a, b === null ? -1 : b);
    if (a !== null && b !== null && Math.abs(a - b) > 1) {
      console.warn(`[wallet] источники разошлись по ${addressStr}: tonapi ${a} TON, toncenter ${b} TON — берём ${bal}`);
    }
  }

  if (bal !== null && bal > 0) {
    _balanceCache.set(addressStr, { bal, ts: Date.now() });
    return bal;
  }

  if (cached) return cached.bal;
  return 0;
}

export function getPayoutWalletAddress() { return _payoutAddress; }
export function getRefPayoutWalletAddress() { return _refPayoutAddress; }

export async function getPayoutWalletBalance() {
  if (!_payoutAddress) return 0;
  try {
    return await getAddressBalance(_payoutAddress);
  } catch (err) {
    console.error('[wallet] getPayoutWalletBalance error:', err.message);
    return 0;
  }
}

export async function getRefPayoutWalletBalance() {
  if (!_refPayoutAddress) return 0;
  try {
    return await getAddressBalance(_refPayoutAddress);
  } catch (err) {
    console.error('[wallet] getRefPayoutWalletBalance error:', err.message);
    return 0;
  }
}

async function _waitSeqnoConfirm(contract, prevSeqno, maxWaitMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      const current = await contract.getSeqno();
      if (current > prevSeqno) {
        console.log(`[wallet] seqno confirmed: ${prevSeqno} -> ${current} (${Math.floor((Date.now() - start) / 1000)}s)`);
        return current;
      }
    } catch {}
  }
  throw new Error(`TX seqno=${prevSeqno} not confirmed within ${maxWaitMs / 1000}s — may have failed`);
}

async function _retryOnRateLimit(fn, label, maxRetries = 4) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const is429 = err.message?.includes('429') || err.message?.includes('rate limit');
      if (!is429 || attempt === maxRetries) throw err;
      const delay = Math.min(5000 * Math.pow(2, attempt), 30000);
      console.warn(`[wallet] ${label} rate-limited (attempt ${attempt + 1}/${maxRetries}), retrying in ${delay}ms`);
      await new Promise(r => setTimeout(r, delay));
    }
  }
}

export async function sendFromPayoutWallet(toAddress, amount, comment = '') {
  if (!_payoutWallet || !_payoutKeyPair) throw new Error('Payout wallet not initialized');
  const bal = await getAddressBalance(_payoutAddress);
  if (bal < amount + 0.01) throw new Error(`Payout wallet balance too low: ${bal} GRAM (need ${amount + 0.01}), addr: ${_payoutAddress}`);

  return _retryOnRateLimit(async () => {
    const adapter = getAdapter();
    const contract = adapter.open(_payoutWallet);
    const seqno = await contract.getSeqno();
    console.log(`[wallet] sendFromPayout: ${amount} TON to ${toAddress}, seqno=${seqno}, from=${_payoutAddress}`);
    await contract.sendTransfer({
      secretKey: _payoutKeyPair.secretKey,
      seqno,
      messages: [internal({ to: toAddress, value: toNano(amount.toString()), body: comment, bounce: false })],
    });
    await _waitSeqnoConfirm(contract, seqno);
    _balanceCache.delete(_payoutAddress);
    return { seqno, amount, to: toAddress };
  }, `sendPayout(${amount} GRAM)`);
}

// ── CROWN: отправка жетона с выплатного кошелька (Олег 06.10.2026) ───────────
// Тот же выплатный адрес, что и для GRAM. Газ за перевод жетона платит игра
// (CROWN_GAS_TON), из суммы игрока он не вычитается. Сделано по образцу Basilisk.
const CROWN_JETTON = process.env.CROWN_JETTON || 'EQAU00W6spteZHUV6UijgGkUXLT1ZP6E5NcDCYiUsGjtLzBs';
const CROWN_GAS_TON = Number(process.env.CROWN_GAS_TON || 0.06);
const OP_JETTON_TRANSFER = 0xf8a7ea5;
let _payoutCrownJw = null;

async function getPayoutCrownJettonWallet() {
  if (_payoutCrownJw) return _payoutCrownJw;
  if (!_payoutAddress) throw new Error('Payout wallet not initialized');
  const master = getAdapter().open(JettonMaster.create(Address.parse(CROWN_JETTON)));
  _payoutCrownJw = await master.getWalletAddress(Address.parse(_payoutAddress));
  return _payoutCrownJw;
}

// Остаток CROWN на выплатном кошельке. При сбое чтения БРОСАЕТ ошибку, а не
// возвращает 0: «не знаем» и «пусто» для очереди выплат разные вещи.
export async function getPayoutCrownBalance() {
  const jw = await getPayoutCrownJettonWallet();
  const r = await _retryOnRateLimit(() => getAdapter().runMethod(jw, 'get_wallet_data'), 'crownBalance');
  return Number(fromNano(r.stack.readBigNumber()));
}

// queryId = номер заявки: по нему и по комментарию перевод однозначно находится в цепочке.
export async function sendCrownFromPayoutWallet(toAddress, amount, comment = '', queryId = 0) {
  if (!_payoutWallet || !_payoutKeyPair) throw new Error('Payout wallet not initialized');
  if (!(amount > 0)) throw new Error(`Bad CROWN amount: ${amount}`);

  const have = await getPayoutCrownBalance();
  if (have < amount) throw new Error(`Payout wallet CROWN too low: ${have} CROWN (need ${amount}), addr: ${_payoutAddress}`);
  const gas = await getAddressBalance(_payoutAddress);
  if (gas < CROWN_GAS_TON + 0.02) throw new Error(`Payout wallet GRAM for gas too low: ${gas} GRAM (need ${CROWN_GAS_TON + 0.02}), addr: ${_payoutAddress}`);

  const jw = await getPayoutCrownJettonWallet();
  const body = beginCell()
    .storeUint(OP_JETTON_TRANSFER, 32).storeUint(BigInt(queryId || Date.now()), 64)
    .storeCoins(toNano(amount.toFixed(2)))
    .storeAddress(Address.parse(String(toAddress)))
    .storeAddress(Address.parse(_payoutAddress))   // сдача газа возвращается нам
    .storeMaybeRef(null)
    .storeCoins(toNano('0.01'))                    // forward, чтобы дошёл комментарий
    .storeMaybeRef(beginCell().storeUint(0, 32).storeStringTail(String(comment || '')).endCell())
    .endCell();

  return _retryOnRateLimit(async () => {
    const contract = getAdapter().open(_payoutWallet);
    const seqno = await contract.getSeqno();
    console.log(`[wallet] sendCrownFromPayout: ${amount} CROWN to ${toAddress}, seqno=${seqno}, from=${_payoutAddress}`);
    await contract.sendTransfer({
      secretKey: _payoutKeyPair.secretKey,
      seqno,
      messages: [internal({ to: jw, value: toNano(String(CROWN_GAS_TON)), body, bounce: true })],
    });
    await _waitSeqnoConfirm(contract, seqno);
    _balanceCache.delete(_payoutAddress);
    return { seqno, amount, to: toAddress };
  }, `sendPayout(${amount} CROWN)`);
}

export async function sendFromRefPayoutWallet(toAddress, amount, comment = '') {
  if (!_refPayoutWallet || !_refPayoutKeyPair) throw new Error('Referral payout wallet not initialized');
  const bal = await getAddressBalance(_refPayoutAddress);
  if (bal < amount + 0.01) throw new Error(`Ref payout wallet balance too low: ${bal} GRAM (need ${amount + 0.01}), addr: ${_refPayoutAddress}`);

  return _retryOnRateLimit(async () => {
    const adapter = getAdapter();
    const contract = adapter.open(_refPayoutWallet);
    const seqno = await contract.getSeqno();
    console.log(`[wallet] sendFromRefPayout: ${amount} TON to ${toAddress}, seqno=${seqno}, from=${_refPayoutAddress}`);
    await contract.sendTransfer({
      secretKey: _refPayoutKeyPair.secretKey,
      seqno,
      messages: [internal({ to: toAddress, value: toNano(amount.toString()), body: comment, bounce: false })],
    });
    await _waitSeqnoConfirm(contract, seqno);
    _balanceCache.delete(_refPayoutAddress);
    return { seqno, amount, to: toAddress };
  }, `sendRefPayout(${amount} GRAM)`);
}

export async function sendTon(toAddress, amount, comment = '') {
  if (!_wallet || !_keyPair) throw new Error('Wallet not initialized');

  const adapter = getAdapter();
  const contract = adapter.open(_wallet);
  const seqno = await contract.getSeqno();

  await contract.sendTransfer({
    secretKey: _keyPair.secretKey,
    seqno,
    messages: [
      internal({
        to: toAddress,
        value: toNano(amount.toString()),
        body: comment,
        bounce: false,
      }),
    ],
  });

  return { seqno, amount, to: toAddress };
}

/**
 * Send TON to multiple recipients in a single transaction.
 * V5R1 supports up to 255 messages, V4 up to 4.
 */
export async function sendTonBatch(transfers) {
  if (!_wallet || !_keyPair) throw new Error('Wallet not initialized');
  if (!transfers.length) throw new Error('No transfers provided');
  const maxMsgs = (process.env.TON_WALLET_VERSION || 'v5r1') === 'v5r1' ? 255 : 4;
  if (transfers.length > maxMsgs) throw new Error(`Wallet supports max ${maxMsgs} messages per transaction`);

  const adapter = getAdapter();
  const contract = adapter.open(_wallet);
  const seqno = await contract.getSeqno();

  const messages = transfers.map((t) =>
    internal({
      to: t.to,
      value: toNano(t.amount.toFixed(9)),
      body: t.comment || '',
      bounce: false,
    })
  );

  await contract.sendTransfer({
    secretKey: _keyPair.secretKey,
    seqno,
    messages,
  });

  return { seqno, count: transfers.length, total: transfers.reduce((s, t) => s + t.amount, 0) };
}

export async function getRecentTransactions(limit = 20) {
  if (!_wallet) return [];

  try {
    const api = getApiClient();
    const result = await api.accounts.getAccountEvents(_wallet.address, { limit });
    const events = result.events || [];
    const myRaw = _wallet.address.toRawString();

    const incoming = [];
    for (const ev of events) {
      for (const action of ev.actions || []) {
        if (action.type !== 'TonTransfer') continue;
        const t = action.TonTransfer || action.tonTransfer;
        if (!t) continue;

        const recipientAddr = t.recipient?.address;
        if (!recipientAddr) continue;

        const recipientStr = typeof recipientAddr === 'string'
          ? recipientAddr
          : (recipientAddr.toRawString?.() || recipientAddr.toString?.() || '');

        if (recipientStr !== _address && recipientStr !== myRaw) continue;

        const value = parseFloat(fromNano(t.amount || 0));
        if (value <= 0) continue;

        const senderAddr = t.sender?.address;
        const senderStr = typeof senderAddr === 'string'
          ? senderAddr
          : (senderAddr.toRawString?.() || senderAddr.toString?.() || '');

        incoming.push({
          hash: ev.eventId || '',
          lt: ev.lt?.toString() || '0',
          from: senderStr,
          value,
          comment: t.comment || '',
          timestamp: ev.timestamp || 0,
        });
      }
    }

    return incoming;
  } catch (err) {
    console.error('[wallet] getRecentTransactions error:', err.message);
    return [];
  }
}

/**
 * Fetch recent incoming transactions from toncenter REST API (v2).
 * Returns canonical blockchain transactions (no event-level duplicates).
 * Returns null if toncenter is unavailable (caller should fallback to TonAPI).
 */
export async function getRecentTransactionsToncenter(limit = 30) {
  if (!_wallet || !_address) return null;

  const isMainnet = process.env.TON_NETWORK === 'mainnet';
  const base = isMainnet ? 'https://toncenter.com' : 'https://testnet.toncenter.com';
  const apiKey = getToncenterApiKey();

  try {
    const params = new URLSearchParams({ address: _address, limit: String(limit) });
    if (apiKey) params.set('api_key', apiKey);

    const res = await fetch(`${base}/api/v2/getTransactions?${params}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json();
    if (!json.ok || !Array.isArray(json.result)) {
      console.warn('[wallet] toncenter getTransactions bad response:', json.error || 'no result');
      return null;
    }

    const { Address } = await import('@ton/core');

    const incoming = [];
    for (const tx of json.result) {
      const inMsg = tx.in_msg;
      if (!inMsg || !inMsg.source || inMsg.source === '') continue;

      const value = parseInt(inMsg.value || '0') / 1e9;
      if (value <= 0) continue;

      let fromRaw = inMsg.source;
      try { fromRaw = Address.parse(inMsg.source).toRawString(); } catch {}

      let comment = '';
      try {
        if (inMsg.msg_data?.['@type'] === 'msg.dataText' && inMsg.msg_data.text) {
          comment = Buffer.from(inMsg.msg_data.text, 'base64').toString('utf-8');
        }
      } catch {}

      incoming.push({
        hash: Buffer.from(tx.transaction_id.hash, 'base64').toString('hex'),
        lt: tx.transaction_id.lt,
        from: fromRaw,
        value: +value.toFixed(9),
        comment,
        timestamp: tx.utime,
        _source: 'toncenter',
      });
    }

    return incoming;
  } catch (err) {
    console.error('[wallet] getRecentTransactionsToncenter error:', err.message);
    return null;
  }
}

export async function generateMnemonic() {
  return await mnemonicNew(24);
}

export { getExplorerBase };
