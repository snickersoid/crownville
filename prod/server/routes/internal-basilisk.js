// Internal endpoint that mints a Crownville legendary artifact for a Basilisk
// event Platinum holder. Called server-to-server by the Basilisk event box.
//
// Security: shared secret in `X-Event-Secret` (timing-safe compare) PLUS an
// HMAC signature `X-Event-Sig = HMAC_SHA256(secret, mintRequestId)`. The secret
// equals Basilisk's EVENT_MINT_SECRET. No Telegram session here.
//
// Idempotency: each mintRequestId is recorded in settings.basiliskMints; a
// repeat call returns the same gameArtifactId without minting twice.
//
// Minted artifacts carry per-instance `power: 1.0` + `nftBacked: true`, so they
// run at full strength regardless of the global ARTIFACT_POWER_MULT (0.25).
import { faucetOpen, faucetMsg } from '../faucets.js'; // РАЗДАЧИ-1212
import express from 'express';
import crypto from 'crypto';
import db from '../db.js';
import { ARTIFACT_CONFIG, newArtifactInstance } from '../artifacts.js';
import { notifyPlayer } from '../notify.js';
import { notifyDeposit } from '../notifications.js';
import { xferRecvMsg } from '../xfer-i18n.js';
import { deliverBasiliskUnitToBasilisk } from '../fair.js';

const router = express.Router();

const SECRET = process.env.EVENT_MINT_SECRET || '';
// Which legendary artifact a Basilisk Platinum grants. Owner-configurable.
const MINT_KIND = process.env.BASILISK_MINT_ARTIFACT_KIND || 'crown_of_valor';
const MINTS_SETTING_KEY = 'basiliskMints';

function timingSafeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch { return false; }
}

function authed(req, mintRequestId) {
  if (!SECRET) return false;
  if (!timingSafeEq(req.headers['x-event-secret'], SECRET)) return false;
  const expectSig = crypto.createHmac('sha256', SECRET).update(String(mintRequestId)).digest('hex');
  return timingSafeEq(req.headers['x-event-sig'], expectSig);
}

function loadMints() {
  const m = db.getSetting(MINTS_SETTING_KEY);
  return (m && typeof m === 'object') ? m : {};
}

// POST /api/internal/basilisk/mint
// Body: { mintRequestId, telegramId, source }
router.post('/mint', (req, res) => {
  const { mintRequestId, telegramId } = req.body || {};
  if (!mintRequestId || !telegramId) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!authed(req, mintRequestId)) return res.status(403).json({ ok: false, error: 'forbidden' });

  const kind = MINT_KIND;
  if (!ARTIFACT_CONFIG[kind]) return res.status(500).json({ ok: false, error: 'mint_kind_misconfigured' });

  // Idempotent replay.
  const mints = loadMints();
  const prior = mints[String(mintRequestId)];
  if (prior) return res.json({ ok: true, gameArtifactId: prior.instanceId, kind: prior.kind, replay: true });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  const inst = { ...newArtifactInstance(kind, 'basilisk'), power: 1.0, nftBacked: true };
  player.artifactInventory.push(inst);
  db._writePlayer(String(telegramId));

  mints[String(mintRequestId)] = {
    telegramId: String(telegramId),
    kind,
    instanceId: inst.instanceId,
    at: Math.floor(Date.now() / 1000),
  };
  db.setSetting(MINTS_SETTING_KEY, mints);

  console.log(`[basilisk-mint] minted ${kind} (${inst.instanceId}) for ${telegramId} req=${mintRequestId}`);
  res.json({ ok: true, gameArtifactId: inst.instanceId, kind });
});

// ─── Cross-project artifact bridge (Basilisk uses a player's Crownville artifacts) ───
// Same telegram-ID identity. Basilisk reads the player's artifacts and spends them
// (e.g. pay for ad-taxi, craft with legendary artifacts). Same HMAC auth as /mint.
const ARTIFACT_SPENDS_KEY = 'basiliskArtifactSpends';

/** All artifact instanceIds currently equipped across the player's heroes. */
function collectEquippedInstances(player) {
  const set = new Set();
  for (const h of Object.values(player.heroes || {})) {
    for (const inst of Object.values(h?.artifacts || {})) {
      if (inst) set.add(inst);
    }
  }
  return set;
}

function artifactView(a, cfg, equipped) {
  return {
    instanceId: a.instanceId,
    kind: a.kind,
    rarity: cfg.rarity || 'common',
    name: cfg.name || a.kind,
    // Protected artifacts can never be spent cross-project.
    spendable: !cfg.giftPrize && !cfg.nonTradable && !a.nftBacked && !equipped.has(a.instanceId),
  };
}

// POST /api/internal/basilisk/artifacts/list  Body: { reqId, telegramId }
router.post('/artifacts/list', (req, res) => {
  const { reqId, telegramId } = req.body || {};
  if (!reqId || !telegramId) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!authed(req, reqId)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });
  const equipped = collectEquippedInstances(player);
  const inv = Array.isArray(player.artifactInventory) ? player.artifactInventory : [];
  const artifacts = inv.map(a => artifactView(a, ARTIFACT_CONFIG[a.kind] || {}, equipped));
  res.json({ ok: true, telegramId: String(telegramId), artifacts });
});

// POST /api/internal/basilisk/artifacts/spend  Body: { reqId, telegramId, instanceIds: [...] }
// Idempotent by reqId. Atomically removes the named artifacts (all-or-nothing).
router.post('/artifacts/spend', (req, res) => {
  const { reqId, telegramId, instanceIds } = req.body || {};
  if (!reqId || !telegramId || !Array.isArray(instanceIds) || instanceIds.length === 0) {
    return res.status(400).json({ ok: false, error: 'missing_fields' });
  }
  if (!authed(req, reqId)) return res.status(403).json({ ok: false, error: 'forbidden' });

  let spends = db.getSetting(ARTIFACT_SPENDS_KEY);
  if (!spends || typeof spends !== 'object') spends = {};
  const prior = spends[String(reqId)];
  if (prior) return res.json({ ok: true, replay: true, spent: prior.spent });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });
  const inv = Array.isArray(player.artifactInventory) ? player.artifactInventory : [];
  const equipped = collectEquippedInstances(player);

  // Validate ALL first (all-or-nothing) — no partial spend.
  const toSpend = [];
  for (const id of instanceIds) {
    const a = inv.find(x => x.instanceId === id);
    if (!a) return res.status(409).json({ ok: false, error: 'artifact_not_found', instanceId: id });
    const cfg = ARTIFACT_CONFIG[a.kind] || {};
    if (cfg.giftPrize || cfg.nonTradable || a.nftBacked) return res.status(409).json({ ok: false, error: 'artifact_not_spendable', instanceId: id });
    if (equipped.has(id)) return res.status(409).json({ ok: false, error: 'artifact_equipped', instanceId: id });
    toSpend.push(a);
  }

  const removeSet = new Set(instanceIds);
  player.artifactInventory = inv.filter(x => !removeSet.has(x.instanceId));
  db._writePlayer(String(telegramId));

  const spent = toSpend.map(a => ({ instanceId: a.instanceId, kind: a.kind, rarity: (ARTIFACT_CONFIG[a.kind] || {}).rarity || 'common' }));
  spends[String(reqId)] = { telegramId: String(telegramId), spent, at: Math.floor(Date.now() / 1000) };
  db.setSetting(ARTIFACT_SPENDS_KEY, spends);
  console.log(`[basilisk-artifact-spend] ${telegramId} spent ${spent.length}: ${spent.map(s => s.kind).join(',')} req=${reqId}`);
  res.json({ ok: true, spent });
});

// ─── Cross-project egg bridge: Basilisk → Crownville (Oleg 2026-08-08) ───
// Игрок отправляет яйца ИЗ Basilisk В Crownville — Basilisk дергает этот эндпоинт,
// яйца копятся в player.basiliskEggs (Склад → «Драгоценности»). Auth: общий секрет
// моста яиц (EVENT_BRIDGE_SECRET) в заголовке X-Event-Secret. Идемпотентно по grantId.
const EGG_BRIDGE_SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
const EGG_GRANTS_IN_KEY = 'basiliskEggGrantsIn';

// POST /api/internal/basilisk/grant-eggs
// Тело Crownville-стиля: { telegramId, amount, grantId, source }
// Тело Basilisk-стиля (2026-08-08): { source, transferId, crownvilleId, userId,
//   tgId, basiliskId, eggs, amount, destination:"warehouse:valuables", section }
// Принимаем ОБА набора имён (алиасы), чтобы мост работал в любую сторону:
//   telegramId ← tgId | crownvilleId | userId
//   grantId    ← transferId | mintRequestId
//   amount(яйца) ← eggs | amount
// Экспортируем сам обработчик, чтобы index.js мог повесить его ещё и на короткий
// путь /api/internal/grant-eggs — Basilisk шлёт яйца по тому же короткому пути,
// по которому Crownville шлёт яйца в Basilisk (симметрия), иначе игрок ловит 404.
export function grantEggsHandler(req, res) {
  const b = req.body || {};
  const telegramId = b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.userId;
  const grantId = b.grantId ?? b.transferId ?? b.mintRequestId;
  const rawAmount = b.eggs ?? b.amount;
  const amt = Math.floor(Number(rawAmount) || 0);
  if (!telegramId || !grantId || !(amt > 0)) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!EGG_BRIDGE_SECRET || !timingSafeEq(req.headers['x-event-secret'], EGG_BRIDGE_SECRET)) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }
  let grants = db.getSetting(EGG_GRANTS_IN_KEY);
  if (!grants || typeof grants !== 'object') grants = {};
  const prior = grants[String(grantId)];
  if (prior) return res.json({ ok: true, replay: true, balance: prior.balance });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });
  // РАЗДАЧИ-1212: 4xx = не зачислено, Basilisk возвращает яйца игроку.
  if (!faucetOpen('bsk_eggs')) return res.status(400).json({ ok: false, error: 'temporarily_disabled', message: faucetMsg(player.languageCode) });
  const newBal = Math.floor(player.basiliskEggs || 0) + amt;
  db.updatePlayer(String(telegramId), { basiliskEggs: newBal });

  grants[String(grantId)] = { telegramId: String(telegramId), amount: amt, at: Math.floor(Date.now() / 1000), balance: newBal };
  db.setSetting(EGG_GRANTS_IN_KEY, grants);
  console.log(`[basilisk-eggs-in] +${amt} eggs for ${telegramId} → ${newBal} grant=${grantId}`);
  res.json({ ok: true, balance: newBal });
}
router.post('/grant-eggs', grantEggsHandler);

// ─── TON transfer bridge: Basilisk → Crownville (Oleg 2026-08-11) ───
// Приём внутреннего перевода TON. Тот же секрет (X-Event-Secret), идемпотентно по transferId.
const XFER_TON_IN_KEY = 'xferTonIn';
export function xferCreditHandler(req, res) {
  const b = req.body || {};
  const telegramId = b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.userId;
  const transferId = b.transferId ?? b.grantId ?? b.id;
  const amount = Number(b.amount) || 0; // net TON к зачислению
  if (!telegramId || !transferId || !(amount > 0)) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!EGG_BRIDGE_SECRET || !timingSafeEq(req.headers['x-event-secret'], EGG_BRIDGE_SECRET)) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }
  let seen = db.getSetting(XFER_TON_IN_KEY);
  if (!seen || typeof seen !== 'object') seen = {};
  const prior = seen[String(transferId)];
  if (prior) return res.json({ ok: true, replay: true, balance: prior.balance });
  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });
  const newBal = +(((player.tons || 0) + amount)).toFixed(6);
  db.updatePlayer(String(telegramId), { tons: newBal });
  seen[String(transferId)] = { telegramId: String(telegramId), amount, at: Math.floor(Date.now() / 1000), balance: newBal };
  db.setSetting(XFER_TON_IN_KEY, seen);
  console.log('[xfer-ton-in] +' + amount + ' TON for ' + telegramId + ' -> ' + newBal + ' transfer=' + transferId);
  try { const lang = b.lang || (db.getPlayer(String(telegramId)) && db.getPlayer(String(telegramId)).languageCode); notifyPlayer(telegramId, xferRecvMsg(lang, { net: amount, from: 'Basilisk' })); } catch (_) {}
  // Публичная карточка в Чат/канал — как при пополнении (Олег 2026-08-25):
  // перевод TON из Basilisk в Crownville тоже должен светиться в Чате.
  try {
    notifyDeposit({ username: player.username || player.displayName, amount, source: 'Basilisk' })
      .catch(e => console.error('[xfer-ton-in] notifyDeposit error:', e.message));
  } catch (_) {}
  res.json({ ok: true, balance: newBal });
}
router.post('/xfer-credit', xferCreditHandler);

// ─── Basilisk Lega1 unit bridge: Basilisk → Crownville (Oleg 2026-08-09) ───
// Игрок передаёт юнит «Basilisk Lega1» ИЗ Basilisk В Crownville — Basilisk
// дергает этот эндпоинт, юнит ложится в слот Basilisk Кузни HydraNFT
// (Улучшения → Кузня → HydraNFT, `player.hydraForge.basilisk`). Мост по типу
// яиц: тот же секрет (EVENT_BRIDGE_SECRET) в X-Event-Secret, идемпотентно по
// grantId. Принимаем оба набора имён (алиасы), чтобы мост работал в любую
// сторону. MINT пока НЕ выполняется — этот эндпоинт только доставляет юнит.
const UNIT_GRANTS_IN_KEY = 'basiliskUnitGrantsIn';
// Максимум слотов склада «Драгоценности» под юниты Basilisk Lega1 (overflow из
// занятого слота Кузни). Клиентский грид рисует ровно столько слотов.
const BASILISK_VAULT_MAX = 50;

// POST /api/internal/basilisk/grant-unit  (+ короткий алиас /api/internal/grant-basilisk-unit)
// Тело: { telegramId|tgId|crownvilleId|userId, grantId|transferId, kind?, name?, rarity?, source? }
export function grantBasiliskUnitHandler(req, res) {
  const b = req.body || {};
  const telegramId = b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.userId;
  const grantId = b.grantId ?? b.transferId ?? b.mintRequestId;
  if (!telegramId || !grantId) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!EGG_BRIDGE_SECRET || !timingSafeEq(req.headers['x-event-secret'], EGG_BRIDGE_SECRET)) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }

  let grants = db.getSetting(UNIT_GRANTS_IN_KEY);
  if (!grants || typeof grants !== 'object') grants = {};
  const prior = grants[String(grantId)];
  if (prior) return res.json({ ok: true, replay: true, unit: prior.unit });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  if (!player.hydraForge || typeof player.hydraForge !== 'object') player.hydraForge = { slots: [], basilisk: null };
  if (!Array.isArray(player.hydraForge.slots)) player.hydraForge.slots = [];

  const unit = {
    kind: String(b.kind || b.unit || b.lega || 'basilisk_lega1'),
    name: String(b.name || b.title || 'Basilisk Lega1'),
    rarity: String(b.rarity || 'legendary'),
    source: 'basilisk',
    transferId: String(grantId),
    at: Math.floor(Date.now() / 1000),
  };

  // Один слот Basilisk в Кузне (для минта HydraNFT). Пока он свободен — юнит
  // ложится туда. Если слот Кузни занят — юнит НЕ отклоняем (передача из
  // Basilisk всегда проходит, юнит не теряется), а кладём на склад
  // «Драгоценности» (player.basiliskUnits). Задача Олега 2026-08-25.
  let dest;
  if (!player.hydraForge.basilisk) {
    player.hydraForge.basilisk = unit;
    dest = 'hydraForge.basilisk';
  } else {
    if (!Array.isArray(player.basiliskUnits)) player.basiliskUnits = [];
    // Кап склада, чтобы не переполнять грид «Драгоценностей».
    if (player.basiliskUnits.length >= BASILISK_VAULT_MAX) {
      return res.status(409).json({ ok: false, error: 'basilisk_vault_full' });
    }
    player.basiliskUnits.push(unit);
    dest = `basiliskUnits[${player.basiliskUnits.length}]`;
  }
  db._writePlayer(String(telegramId));

  grants[String(grantId)] = { telegramId: String(telegramId), unit, at: unit.at };
  db.setSetting(UNIT_GRANTS_IN_KEY, grants);
  console.log(`[basilisk-unit-in] ${unit.kind} (${unit.name}) → ${telegramId} ${dest} grant=${grantId}`);
  res.json({ ok: true, unit });
}
router.post('/grant-unit', grantBasiliskUnitHandler);

// ─── Ops-возврат «застрявшего» юнита Basilisk Lega1 обратно в Basilisk ───
// Когда игрок передал легендарку ИЗ Basilisk В Crownville (она легла в слот Кузни
// `hydraForge.basilisk` или на склад «Драгоценности» `basiliskUnits`), в самом
// Basilisk-приложении она «пропадает». Этот эндпоинт возвращает её ОБРАТНО в
// Basilisk БЕЗ комиссии (в отличие от игрового /api/hero/hydra/basilisk/return,
// который берёт 10000 золота) — для разбора обращений вроде «была легендарка,
// исчезла». Мутация идёт ЧЕРЕЗ живой сервер (единственный писатель в память),
// поэтому фоновые свипы её не воскрешают. Доставляем В Basilisk СНАЧАЛА и чистим
// слот/склад ТОЛЬКО при подтверждённой доставке (2xx) — юнит не теряется и не
// дублируется. Идемпотентность обеспечивает приёмник Basilisk (grantId привязан к
// transferId юнита). Auth: тот же серверный секрет EVENT_BRIDGE_SECRET.
// Тело: { telegramId|tgId|crownvilleId|userId, vaultIndex? }
//   vaultIndex не задан → берём слот Кузни; задан → берём юнит склада по индексу.
router.post('/force-return-unit', async (req, res) => {
  const b = req.body || {};
  const telegramId = b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.userId;
  if (!telegramId) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (!EGG_BRIDGE_SECRET || !timingSafeEq(req.headers['x-event-secret'], EGG_BRIDGE_SECRET)) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  const hasVaultIdx = b.vaultIndex !== undefined && b.vaultIndex !== null;
  const vaultIdx = hasVaultIdx ? Math.floor(Number(b.vaultIndex)) : -1;
  let unit, source;
  if (hasVaultIdx) {
    const vault = Array.isArray(player.basiliskUnits) ? player.basiliskUnits : [];
    if (!(vaultIdx >= 0 && vaultIdx < vault.length)) return res.status(404).json({ ok: false, error: 'vault_unit_not_found' });
    unit = vault[vaultIdx];
    source = 'vault';
  } else {
    unit = player.hydraForge && player.hydraForge.basilisk;
    if (!unit) return res.status(404).json({ ok: false, error: 'no_forge_unit' });
    // 19.10.2026: идёт оплаченный минт HydraNFT — юнит из кузни не забираем (иначе NFT без сжигания).
    if (player.hydraForge.pendingMint) return res.status(409).json({ ok: false, error: 'hydra_mint_in_progress', memo: player.hydraForge.pendingMint.memo || null });
    source = 'forge';
  }

  // Доставка В Basilisk ДО очистки — если мост недоступен, ничего не меняем.
  const delivered = await deliverBasiliskUnitToBasilisk(player.id || player.telegramId || String(telegramId), unit);
  if (!delivered) return res.status(503).json({ ok: false, error: 'basilisk_unavailable' });

  if (source === 'forge') {
    player.hydraForge.basilisk = null;
  } else {
    player.basiliskUnits.splice(vaultIdx, 1);
  }
  db._writePlayer(String(telegramId));
  console.log(`[basilisk-force-return] ${telegramId} returned ${source} unit (${unit.kind}) → Basilisk, no fee`);
  res.json({ ok: true, returned: true, source, unit });
});

export default router;
