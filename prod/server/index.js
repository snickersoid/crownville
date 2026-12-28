import fs from 'fs';
import td3Routes, { liveRouter as td3LiveRoutes } from "./routes/td3.js"; // «Битва за долину» (15.12.2026)
import rubezhRoutes from './routes/rubezh.js'; // RUBEZH-2612: квест «Рубеж»
import { payoutBack1212 } from './payout-back.js';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import db from './db.js';
import { startHistoryArchiver } from './history-archive.js';
import gameRoutes, { botOnlyRouter, invalidateStateCache } from './routes/game.js';
import { migrateLeagueDropTransitionBaseline, migrateZonex21LeagueChestRegrant, migratePhoenixChestLockReturn } from './game.js';
import adminRoutes from './routes/admin.js';
import marketRoutes from './routes/market.js';
import marketItemRoutes from './routes/market-items.js';
import walletRoutes from './routes/wallet.js';
import battleRoutes, { flushPendingBattles } from './routes/battle.js';
import clanRoutes from './routes/clan.js';
import shopRoutes from './routes/shop.js';
import bankRoutes from './routes/bank.js';
import armyRoutes from './routes/army.js';
import fairRoutes from './routes/fair.js';
import tournamentRoutes from './routes/tournament.js';
import heroRoutes from './routes/hero.js';
import clanWarRoutes from './routes/clan-war.js';
import tasksRoutes from './routes/tasks.js';
import walkersRoutes from './routes/walkers.js';
import { tickWalkers, grantWalkerSpearTo, removeWalkerSpearFrom, refundWallCycleContributions } from './walkers.js';
import treasureKeeperRoutes from './routes/treasure-keeper.js';
import skinboxRoutes from './routes/skinbox.js';
import citySkinRoutes from './routes/city-skins.js';
import kingdomRoutes from './routes/kingdom.js';   // витрина королевств (13.12.2026)
import lampFundRoutes from './routes/lamp-fund.js'; // LAMPFUND-1912
import nftMintRoutes from './routes/nft-mint.js'; // 12.12 Royal Tap: подписанный запрос на минт NFT-скина
import tapperRoutes, { boostFulfilRouter } from './routes/tapper.js';   // «Королевский тап» (07.12.2026, стейдж)   // платные скины главного экрана (04.12.2026)
import { refundAllActiveRounds, startEggFlushPoller } from './fair.js';
import gamesRoutes from './routes/games.js';
import partnerRoutes from './routes/partner.js';
import internalBasiliskRoutes, { grantEggsHandler as basiliskGrantEggsHandler, grantBasiliskUnitHandler as basiliskGrantUnitHandler } from './routes/internal-basilisk.js';
import internalCsRoutes from './routes/internal-cs.js';
import internalMinerRoutes from './routes/internal-miner.js';   // мост Crown Miner → город
import internalCrownLandsRoutes from './routes/internal-crownlands.js';
import xgameRoutes from './routes/xgame.js';
import { syncHydraHoldings, _dedupeHydra, _dropDeadEquips } from './routes/hero.js';
import gardenRoutes from './routes/garden.js';
import crownpayRoutes, { crownpayFulfilRouter } from './routes/crownpay.js';   // CrownPay: оплата через CROWN (пока владелец)
import { readFileSync as _rfsHM } from 'node:fs';
import { grantPresaleChests, openPresaleChest as _internalOpenPresaleChest } from './presale-chests.js';
import { refundActiveGames } from './games.js';
import { autoGenerateChallenges, expireOldChallenges, checkTournamentEnd, checkAnnouncementTrigger, forceAutoGenerate } from './tournament.js';
import { telegramAuth } from './middleware/telegram.js';
import { tickBankInterest, tickDemurrage } from './bank.js';
import { tickGoldPeg } from './gold-pricing.js';
import { tickCreditAutoRepay } from './credit.js';
import { retryStuckWithdrawals } from './auto-payout.js';
import { tickConductor } from './market-conductor.js';
import { tickArmyLending } from './army-lending.js';
import { resolveWinterUnemployedLeave, resolveWinterAbandonedEmpty, resolveWinterEggRefund } from './winter.js';
import { tickLootVaultTransfer } from './loot-vault.js';
import { flushSystemTreasuryNow } from './system-treasury.js';
import { initWallet, sendTon, getWalletBalance } from './wallet.js';
import { startDepositPoller } from './deposit.js';
import { startSplitPoller } from './splitter.js';
import { startMarketDailyResetPoller } from './market-daily-reset.js';
import { startMarketOrderExpiryPoller } from './market-order-expiry.js';
import { generateBots, runDomeMigrationIfNeeded, runScrollPoolMigrationIfNeeded, runProdBoostPoolMigrationIfNeeded, runPostPackPoolSweepIfNeeded, runLegacySpeedupSweepIfNeeded, runPoolZeroRestoreIfNeeded, runLegacyHoursToPoolIfNeeded } from './bots.js';
import { startHourlyStats, startPriceSampler, notifyDeposit } from './notifications.js';
import { generateAllAmbassadorLinks } from './ambassador-links.js';
import { initKingTimer } from './king.js';
import { returnAllReinforcements, clearReinforcementPool } from './king-reinforcements.js';
import { cleanupSystemMarket } from './system-market.js';
import { initLaunchRewards } from './launch-rewards.js';
import { migrateMemberContributions, seedDailyContributions, cleanupOldDailyContributions, repairDailyContributions } from './clan.js';
import { runLaunchReset } from './launch-reset.js';
import { applyPack } from './packs.js';
import { initMM } from './mm-engine.js';
import { initItemMM } from './mm-items.js';
import { startMarketSim } from './mm-market-sim.js';
import { giveReferralTonBonus } from './referral.js';
import { getArtifactByKind, RARITY } from './artifacts.js';
import { setOnSpendCallback } from './wallet-history.js';
import { startArmyCapWorker } from './army-cap-worker.js';
import { ensureTotalWeightsSnapshotJob } from './economy-cap.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3001;

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : true,
  credentials: true,
}));
// gzip/deflate every response above ~1KB (JSON snapshots + the 1.3MB JS
// bundle + 979KB vendor-ton). On LTE/VPN this cuts the initial payload
// ~3-4x, which is the single biggest lever for "loads instantly". level 6
// is the default speed/ratio sweet spot; the threshold skips tiny replies.
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// Rate limits are split per area to keep background polling (state, market
// quotes) from starving foreground clicks (shop bulk-buy, craft) under one
// shared bucket. Active-play rate (May 5 2026 review) outgrew the previous
// shared 120/min: a player buying boosters could 429 within ~30s.
function _rateLimitMax(envName, fallback) {
  const raw = Number(process.env[envName]);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return fallback;
}

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_API', 300),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many requests, try again later' },
});

const shopLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_SHOP', 120),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many shop requests, try again later' },
});

const craftLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_CRAFT', 60),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many craft requests, try again later' },
});

const walletLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_WALLET', 10),
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many wallet requests, try again later' },
});

// Casino mini-games poll crash state frequently; give them a dedicated,
// higher budget keyed per-player so they don't starve the shared apiLimiter.
const gamesLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_GAMES', 600),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip,
  message: { error: 'Too many requests, try again later' },
});

// Public partner API (X-Api-Key auth, no Telegram session). Keyed per API key.
const partnerLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _rateLimitMax('RATE_LIMIT_PARTNER', 120),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.headers['x-api-key'] || req.ip),
  message: { error: 'Too many requests, try again later' },
});

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  // Дрон 2026-11-18: /state кэшируется на 20с и сбрасывался только POST-ами
  // внутри /api/game. Пополнение вклада (/api/bank), рынок, клан и пр. списывали
  // ресурсы, а шапка ещё до 20с показывала старый баланс. Сбрасываем кэш игрока
  // после ЛЮБОГО изменяющего запроса (req.telegramId ставит telegramAuth).
  if (req.method !== 'GET') {
    res.on('finish', () => { if (req.telegramId) invalidateStateCache(req.telegramId); });
  }
  next();
});

// Bot-only endpoints (no Telegram auth)
app.use('/api/game', botOnlyRouter);
// Crafting and artifact-shop have their own dedicated limiters so a
// distracted player rapid-clicking the buy/craft button doesn't burn
// through the shared apiLimiter and trip background polling.
app.use('/api/game/crafting/craft', telegramAuth, craftLimiter);
app.use('/api/game', telegramAuth, apiLimiter, gameRoutes);
app.use('/api/admin', adminRoutes);
// Public partner API: API-key auth (no Telegram session) for external partners.
app.use('/api/partner', partnerLimiter, partnerRoutes);
// Internal server-to-server API for the Basilisk event (shared-secret + HMAC).
app.use('/api/internal/basilisk', partnerLimiter, internalBasiliskRoutes);
// Алиас: Basilisk отправляет яйца в Crownville по тому же короткому пути, по
// которому Crownville шлёт яйца в Basilisk (`/api/internal/grant-eggs`). Без
// этого алиаса игрок ловит 404 при отправке из Basilisk. Тот же обработчик/секрет.
app.post('/api/internal/grant-eggs', partnerLimiter, basiliskGrantEggsHandler);
// Мост юнита Basilisk Lega1 (Basilisk → Crownville → слот HydraNFT-Кузни).
// Тот же секрет/лимитер, короткий алиас для симметрии с яйцами.
app.post('/api/internal/grant-basilisk-unit', partnerLimiter, basiliskGrantUnitHandler);
// Cross-project GOLD bridge Crownville <-> CS (Crownville Survival): link accounts,
// read gold readings and move gold in either direction by matching Telegram ID.
// Shared-secret (X-Event-Secret) auth, same convention as the Basilisk bridge.
app.use('/api/internal/cs', partnerLimiter, internalCsRoutes);
app.use('/api/internal/miner', partnerLimiter, internalMinerRoutes);
// CrownLands -> Crownville: списание голда за покупки в CrownLands (X-Api-Key). Олег 2026-10-26.
app.use('/api/internal/crownlands', partnerLimiter, internalCrownLandsRoutes);
// Internal: grant/open Survivors presale chests (secret-guarded — same secret as hydra bridge).
app.post('/api/internal/presale-grant', partnerLimiter, async (req, res) => {
  try {
    let sec = '';
    try { sec = JSON.parse(_rfsHM('/app/server/data/hydra-mr.json', 'utf8')).secret; } catch (e) {}
    if (!sec || req.get('X-Hydra-Secret') !== sec) return res.status(403).json({ error: 'forbidden' });
    const { action, tgid, tiers, chestId, force } = req.body || {};
    if (!tgid) return res.status(400).json({ error: 'tgid required' });
    if (action === 'open') {
      const opened = await _internalOpenPresaleChest(String(tgid), chestId || null);
      return res.json({ ok: !!opened, opened: opened || null });
    }
    const r = grantPresaleChests(String(tgid), Array.isArray(tiers) ? tiers : [], !!force);
    res.json(r);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.use('/api/crownpay/fulfil', partnerLimiter, crownpayFulfilRouter);   // callback хаба Crown Miner (по ключу)
app.use('/api/crownpay', telegramAuth, apiLimiter, crownpayRoutes);
app.use('/api/market', telegramAuth, apiLimiter, marketRoutes);
app.use('/api/market-items', telegramAuth, apiLimiter, marketItemRoutes);
app.use('/api/wallet', telegramAuth, walletLimiter, walletRoutes);
app.use('/api/battle', telegramAuth, apiLimiter, battleRoutes);
app.use('/api/td3', telegramAuth, apiLimiter, td3Routes); // «Битва за долину» (15.12.2026)
app.use('/api/rubezh', telegramAuth, apiLimiter, rubezhRoutes); // RUBEZH-2612
app.use('/api/td3live', telegramAuth, rateLimit({ windowMs: 60 * 1000, max: 900, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => req.telegramId || req.ip }), td3LiveRoutes); // живая оборона 17.12
app.use('/api/clan', telegramAuth, apiLimiter, clanRoutes);
app.use('/api/shop', telegramAuth, shopLimiter, shopRoutes);
app.use('/api/bank', telegramAuth, apiLimiter, bankRoutes);
app.use('/api/army', telegramAuth, armyRoutes);
app.use('/api/fair', telegramAuth, fairRoutes);
app.use('/api/tournament', telegramAuth, apiLimiter, tournamentRoutes);
app.use('/api/xgame', telegramAuth, apiLimiter, xgameRoutes);
if (process.env.GAMES_ENABLED === 'true') {
  app.use('/api/games', telegramAuth, gamesLimiter, gamesRoutes);
}
if (process.env.ARTIFACTS_ENABLED === 'true') {
  app.use('/api/hero/shop', telegramAuth, shopLimiter);
  app.use('/api/hero', telegramAuth, apiLimiter, heroRoutes);
}
app.use('/api/clan-war', telegramAuth, apiLimiter, clanWarRoutes);
app.use('/api/treasure', telegramAuth, apiLimiter, treasureKeeperRoutes);
if (process.env.TASKS_ENABLED === 'true') {
  app.use('/api/tasks', telegramAuth, apiLimiter, tasksRoutes);
}
app.use('/api/walkers', telegramAuth, apiLimiter, walkersRoutes);
app.use('/api/skinbox', telegramAuth, apiLimiter, skinboxRoutes);
app.use('/api/city-skins', telegramAuth, apiLimiter, citySkinRoutes);
app.use('/api/kingdom', telegramAuth, apiLimiter, kingdomRoutes);
app.use('/api/lamp-fund', telegramAuth, apiLimiter, lampFundRoutes); // LAMPFUND-1912
app.use('/api/nft-mint', telegramAuth, apiLimiter, nftMintRoutes);
const tapperLimiter = rateLimit({ windowMs: 60 * 1000, max: 240, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.telegramId || req.ip, message: { ok: false, error: 'Too many requests' } });
app.use('/api/tapper/boost/fulfil', boostFulfilRouter); // callback хаба CrownPay (по ключу)
app.use('/api/tapper', telegramAuth, tapperLimiter, tapperRoutes);
app.use('/api/garden', telegramAuth, apiLimiter, gardenRoutes);

import { tt } from './_ticktimer.js';
// perf 2026-12-02: внешний tt('minute:bank+lend') ловит случай, когда каждая часть <300 мс, а вместе — больше.
setInterval(() => { tt('minute:bank+lend', () => { tt('bankInterest', tickBankInterest); tt('armyLending', tickArmyLending); }); }, 60000);

// perf 2026-12-02: монитор задержки event loop (дёшево, гистограмма в libuv).
// Раз в минуту пишет [ELDELAY] только если max > 200 мс, затем сбрасывает.
// gcMax — самая длинная пауза сборщика мусора за минуту (для отделения GC от кода).
import { monitorEventLoopDelay as _mELD, PerformanceObserver as _PerfObs } from 'node:perf_hooks';
{
  const _eld = _mELD({ resolution: 20 });
  _eld.enable();
  let _gcMax = 0, _gcKind = 0;
  try {
    const _gcObs = new _PerfObs((list) => {
      for (const e of list.getEntries()) {
        if (e.duration > _gcMax) { _gcMax = e.duration; _gcKind = (e.detail && e.detail.kind) || e.kind || 0; }
      }
    });
    _gcObs.observe({ entryTypes: ['gc'] });
  } catch (_) { /* gc-наблюдатель необязателен */ }
  setInterval(() => {
    try {
      const maxMs = _eld.max / 1e6;
      if (maxMs > 200) {
        console.log(`[ELDELAY] p99=${(_eld.percentile(99) / 1e6).toFixed(0)}ms max=${maxMs.toFixed(0)}ms mean=${(_eld.mean / 1e6).toFixed(1)}ms gcMax=${_gcMax.toFixed(0)}ms gcKind=${_gcKind}`);
      }
    } catch (_) { /* ignore */ }
    _eld.reset();
    _gcMax = 0; _gcKind = 0;
  }, 60_000).unref();
}

// Ходоки/Стена/Амулет Дракариса: авто-разрешение сезонов и зимней осады раз в 5 минут (см. server/walkers.js).
setInterval(() => { try { tt('walkers', tickWalkers); } catch (e) { console.error('[walkers] tick error:', e.message); } }, 5 * 60 * 1000);

// Авто-погашение кредитов банка/частников (раз в сутки на кредит, тик каждые 5 мин)
// + ленивый возврат/изъятие залогов по срокам. См. tickCreditAutoRepay().
setInterval(() => {
  try { tt('creditAutoRepay', tickCreditAutoRepay); } catch (e) { console.error('[credit] auto-repay tick error:', e.message); }
}, 5 * 60 * 1000);

// 💸 Ретрай зависших выводов (владелец 2026-09-03): доотправляет 'pending'-выводы,
// чья авто-отправка упала (раньше они висели навсегда до ручного триггера). С ончейн-
// сверкой против задвоения. Раз в 5 минут. См. retryStuckWithdrawals().
setInterval(() => {
  try { tt('retryPayout', retryStuckWithdrawals); } catch (e) { console.error('[retry-payout] tick error:', e.message); }
}, 5 * 60 * 1000);

// Демередж: налог на простой золота (>100 млн тает 0.75%/сутки). Списание
// привязано к времени, так что редкий период тика корректен — гоняем раз в
// 15 минут, чтобы не спамить записи в БД по «китам». См. tickDemurrage().
setInterval(() => {
  try { tt('demurrage', tickDemurrage); } catch (e) { console.error('[demurrage] tick error:', e.message); }
}, 15 * 60 * 1000);

// 🪙 Правило 48 часов (Olegka 2026-08-22): если ГОЛД держит рыночную цену 48 ч
// подряд — цена апгрейдов/героев в золоте пегуется пропорционально рынку
// (пара gold_ton). Тик читает рыночный флор и крутит 48-часовой таймер; сам-
// гейт и идемпотентность внутри tickGoldPeg(). Раз в 10 минут. TON не трогает.
setInterval(() => {
  try { tt('goldPeg', tickGoldPeg); } catch (e) { console.error('[gold-peg] tick error:', e.message); }
}, 10 * 60 * 1000);

// ❄️ Постепенный уход непрогретых безработных (Олег 2026-08-21). Само-гейт по
// времени внутри resolveWinterUnemployedLeave — вне зимы ничего не делает, во
// время зимы каждый тик уводит долю непрогретых безработных (процент/сутки от
// холодного времени), курсор winterUnemployedLeaveCheckedAt держит идемпотентность.
setInterval(() => {
  try { tt('winterUnemployedLeave', resolveWinterUnemployedLeave); } catch (e) { console.error('[winter-leave] tick error:', e.message); }
  // ❄️ Жёсткое опустошение брошенных королевств (Олег 2026-08-21): кто за всю
  // неделю зимы не разжёг НИ ОДНОГО огня — весь город пустеет. Сам-гейт по
  // времени внутри (срабатывает только после конца зимы), идемпотентно.
  try { tt('winterAbandonedEmpty', resolveWinterAbandonedEmpty); } catch (e) { console.error('[winter-abandon] tick error:', e.message); }
  // ❄️🥚 Возврат «сверх-нормы» яиц по окончании зимы (Олег 2026-08-24): кто оплатил
  // тепло дальше конца зимы — переплату возвращаем на склад (basiliskEggs). Сам-гейт
  // по времени внутри (только после WINTER_END), идемпотентно (winterEggRefundResolved).
  try { tt('winterEggRefund', resolveWinterEggRefund); } catch (e) { console.error('[winter-refund] tick error:', e.message); }
}, 10 * 60 * 1000);

// 💰 Еженедельная перекидка «склада грабежа» на основной баланс (Olegka 2026-08-23):
// раз в неделю у каждого игрока склад переливается на баланс, остаётся 10%. Срок у
// каждого свой (рандомно размазан по неделе), первая перекидка не раньше 12:00 МСК
// 23.08.2026. Сам-гейт по времени внутри tickLootVaultTransfer(). Раз в 10 минут.
setInterval(() => {
  try { tt('lootVaultTransfer', tickLootVaultTransfer); } catch (e) { console.error('[loot-transfer] tick error:', e.message); }
}, 10 * 60 * 1000);

// 🎼 ДИРИЖЁР РЫНКА (market-conductor) — единый управляющий над AMM + Биржей + Рынком
// (задача Олега 2026-08-24 «сделать единым целым и потихоньку пушить голду»). Один
// пульс крутит начисление AMM (tickAmm) + биржи (tickBourse) под одной палочкой и
// медленно толкает курс золота gold_ton вверх (по реальному времени, потолок ×1.25).
// Сам-гейт: доход по реестрам активных игроков, пуш идемпотентен по времени. Раз в 2 мин.
setInterval(() => {
  try { tt('marketConductor', tickConductor); } catch (e) { console.error('[conductor] tick error:', e.message); }
}, 2 * 60 * 1000);

// Tournament maintenance: expire timed-out challenges every minute (batched).
setInterval(() => {
  try {
    tt('tourExpire', expireOldChallenges);
  } catch (e) {
    console.error('[tournament] expire error:', e.message);
  }
}, 60 * 1000);

setInterval(() => {
  try {
    tt('checkAnnouncement', checkAnnouncementTrigger);
    tt('checkTournamentEnd', checkTournamentEnd);
    tt('tourExpire2', expireOldChallenges);
    tt('autoGenChallenges', autoGenerateChallenges);
  } catch (e) {
    console.error('[tournament] tick error:', e.message);
  }
}, 5 * 60 * 1000);

const uploadsDir = path.join(__dirname, 'data', 'uploads');
app.use('/uploads', express.static(uploadsDir));

const clientDist = path.join(__dirname, '..', 'client', 'dist');
// Vite emits content-hashed bundles (e.g. index-Bze58-1N.js) — the hash
// changes on every rebuild, so the file at a given URL is immutable and can
// be cached for a year. Returning players then skip re-downloading the whole
// bundle instead of paying an ETag revalidation round-trip per asset. HTML is
// never cached so a new build is picked up immediately. Non-hashed assets
// (telegram-web-app.js, images) keep express's default ETag revalidation.
const HASHED_ASSET = /-[A-Za-z0-9_-]{8,}\.(js|css)$/;
// perf 2026-12-02: картинки/шрифты/аудио/видео без хэша в имени — кэш на сутки
// (без immutable: обновлённый файл дойдёт до игроков в течение суток). Раньше
// уходили с max-age=0 и ревалидировались на каждом заходе.
const MEDIA_ASSET = /\.(png|jpe?g|webp|gif|svg|ico|avif|woff2?|ttf|otf|mp3|ogg|wav|m4a|mp4|webm)$/i;
app.use(express.static(clientDist, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
    } else if (HASHED_ASSET.test(filePath)) {
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (MEDIA_ASSET.test(filePath)) {
      res.set('Cache-Control', 'public, max-age=86400');
    }
  }
}));
app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.sendFile(path.join(clientDist, 'index.html'));
});

// Global error handler — prevent stack traces leaking to clients
app.use((err, req, res, _next) => {
  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

(async () => {
  await db.init();
  // Олег 12.12: разово списать накапавший паёк новичка (см. payout-back.js).
  try {
    const r = payoutBack1212(db);
    if (r) {
      fs.writeFileSync(new URL('./data/payout-back-1212.json', import.meta.url), JSON.stringify(r.log));
      console.log(`[payout-back] игроков ${r.players}, списано ${JSON.stringify(r.total)}, ошибок ${r.errors}`);
    }
  } catch (e) { console.error('[payout-back] error:', e.message); }
  // Order-store hygiene: purge stale terminal orders on boot, then hourly (fixes the getActiveOrders 192k-scan freeze).
  try { await db.purgeTerminalOrders(172800); } catch (e) { console.error('[order-purge] boot error:', e.message); }
  setInterval(() => { db.purgeTerminalOrders(172800).catch((e) => console.error('[order-purge] tick error:', e.message)); }, 3600 * 1000).unref();
  // 2026-12-04: фоновый перенос старых записей fairHistory в player_history_archive (выключатель: settings.historyArchiveEnabled=false или env HISTORY_ARCHIVE_DISABLED=1).
  try { await startHistoryArchiver(); } catch (e) { console.error('[history-archive] start error:', e.message); }
  // One-time grant: Дрон (446223925) +100 in-game LOCKED TON + public deposit card (owner 2026-08-28).
  try {
    if (!db.getSetting('dronGrant20260828')) {
      const _TID = '446223925';
      const _p = db.data && db.data.players ? db.data.players[_TID] : null;
      if (_p) {
        const _hist = Array.isArray(_p.walletHistory) ? [..._p.walletHistory] : [];
        _hist.push({ type: 'admin_credit', currency: 'tons', amount: 100, note: 'Начисление владельца (внутриигровой GRAM, не выводится)', timestamp: Math.floor(Date.now() / 1000) });
        db.updatePlayer(_TID, {
          tons: +(((Number(_p.tons) || 0) + 100)).toFixed(6),
          lockedTons: +(((Number(_p.lockedTons) || 0) + 100)).toFixed(6),
          walletHistory: _hist,
        });
        db.setSetting('dronGrant20260828', true);
        console.log(`[grant] Dron 2026-08-28: +100 locked TON -> ${_TID} (tons=${db.data.players[_TID].tons}, lockedTons=${db.data.players[_TID].lockedTons})`);
        notifyDeposit({ username: _p.username || 'Дрон', amount: 100 }).catch(e => console.error('[grant] card err:', e.message));
      } else {
        console.log('[grant] Dron 2026-08-28: player 446223925 not found, skipping');
      }
    }
  } catch (e) { console.error('[grant] Dron 2026-08-28 err:', e.message); }
  // One-time grant (Olegka 2026-09-15): +60 GRAM to owner (<ADMIN_TG_ID>) in-game LOCKED TON
  // (spendable in-game, NOT withdrawable) + ONE public deposit card that shows the real
  // name «olegko» instead of the usual random-masked name. Runs once (setting flag);
  // every other deposit keeps its random masked name.
  try {
    if (!db.getSetting('olegGram60_20260915')) {
      const _TID = '<ADMIN_TG_ID>';
      const _p = db.data && db.data.players ? db.data.players[_TID] : null;
      if (_p) {
        const _hist = Array.isArray(_p.walletHistory) ? [..._p.walletHistory] : [];
        _hist.push({ type: 'admin_credit', currency: 'tons', amount: 60, note: 'Пополнение 60 GRAM (внутриигровой GRAM, не выводится)', timestamp: Math.floor(Date.now() / 1000) });
        db.updatePlayer(_TID, {
          tons: +(((Number(_p.tons) || 0) + 60)).toFixed(6),
          lockedTons: +(((Number(_p.lockedTons) || 0) + 60)).toFixed(6),
          walletHistory: _hist,
        });
        db.setSetting('olegGram60_20260915', true);
        console.log(`[grant] Oleg 2026-09-15: +60 GRAM (locked TON) -> ${_TID} (tons=${db.data.players[_TID].tons}, lockedTons=${db.data.players[_TID].lockedTons})`);
        notifyDeposit({ displayName: 'olegko', amount: 60, unit: 'GRAM' }).catch(e => console.error('[grant] card err:', e.message));
      } else {
        console.log('[grant] Oleg 2026-09-15: player <ADMIN_TG_ID> not found, skipping');
      }
    }
  } catch (e) { console.error('[grant] Oleg 2026-09-15 err:', e.message); }
  await runLaunchReset();

  // Дроп по лигам теперь только за ПЕРЕХОД вверх (Oleg 2026-08-20): застолбить
  // сидящим в лиге их текущую лигу, чтобы им платил только будущий подъём.
  try { migrateLeagueDropTransitionBaseline(); } catch (e) { console.error('[migrate] league-drop baseline failed:', e); }

  // One-shot: re-grant @Zonex21 a fresh (unopened) league chest — Oleg 2026-08-20.
  try { migrateZonex21LeagueChestRegrant(); } catch (e) { console.error('[migrate] zonex21 chest re-grant failed:', e); }

  // One-shot (Olegka 2026-08-30): вернуть «запертый» сундук Ордена Феникса тем, кто
  // уже открыл пустой — теперь он лежит с замком, нужен золотой ключик.
  try { migratePhoenixChestLockReturn(); } catch (e) { console.error('[migrate] phoenix chest lock-return failed:', e); }

  // One-shot (Oleg 2026-08-25): вернуть Алексею (652614590) войско, сожжённое
  // Василиском Дракариса ПРЕЖДЕВРЕМЕННО (до зимней битвы) при атаке на Серёгу
  // (790260939). В логе burnedTotal=12345, покомпонентный состав не сохранён →
  // возвращаем ровно 12345 юнитов в пропорции текущего состава армии. Аддитивно и
  // идемпотентно (флаг). Правка walkers.js делает эту награду пост-зимней, чтобы
  // ситуация не повторилась.
  if (!db.getSetting('vasiliskBurnRestore652614590Done')) {
    try {
      const id = '652614590';
      const p = db.getPlayer(id);
      if (p) {
        const t = { archers: 0, cavalry: 0, infantry: 0, catapults: 0, ...(p.troops || {}) };
        const base = (t.archers || 0) + (t.cavalry || 0) + (t.infantry || 0) + (t.catapults || 0);
        const TOTAL = 12345;
        let add;
        if (base > 0) {
          const a = Math.round(TOTAL * (t.archers || 0) / base);
          const c = Math.round(TOTAL * (t.cavalry || 0) / base);
          const k = Math.round(TOTAL * (t.catapults || 0) / base);
          add = { archers: a, cavalry: c, catapults: k, infantry: TOTAL - a - c - k };
        } else {
          add = { archers: 0, cavalry: 0, catapults: 0, infantry: TOTAL };
        }
        const after = {
          archers: (t.archers || 0) + add.archers,
          cavalry: (t.cavalry || 0) + add.cavalry,
          infantry: (t.infantry || 0) + add.infantry,
          catapults: (t.catapults || 0) + add.catapults,
        };
        db.updatePlayer(id, { troops: after });
        console.log(`[migrate] 🐉 Алексею (${id}) возвращено ${TOTAL} войск (${JSON.stringify(add)}) → ${JSON.stringify(after)}`);
      } else {
        console.log('[migrate] vasiliskBurnRestore: player 652614590 not found — skip grant');
      }
      db.setSetting('vasiliskBurnRestore652614590Done', true);
    } catch (e) { console.error('[migrate] vasiliskBurnRestore failed:', e); }
  }

  // One-shot (Oleg 2026-08-25, follow-up «войско не вернулось»): предыдущий грант
  // +12345 вернул суммарную численность (armypre-burn 12376 → 13118), но раздал её
  // пропорционально ПОСТ-сгоревшему составу (катапульты обучаются медленно → в базе
  // было ~0), поэтому в составе не хватало ровно 63 катапульт (до бага было 63).
  // Аддитивно добираем каждый тип войск ДО довзрывного снапшота (никогда не убавляем).
  // Идемпотентно. По факту трогает только catapults (0 → 63); остальные типы уже выше.
  if (!db.getSetting('vasiliskBurnRestore652614590CompDone')) {
    try {
      const id = '652614590';
      const p = db.getPlayer(id);
      if (p) {
        const PRE_BURN = { archers: 3574, cavalry: 1720, infantry: 7022, catapults: 63 };
        const cur = { archers: 0, cavalry: 0, infantry: 0, catapults: 0, ...(p.troops || {}) };
        const next = { ...cur };
        for (const t of Object.keys(PRE_BURN)) next[t] = Math.max(cur[t] || 0, PRE_BURN[t]);
        db.updatePlayer(id, { troops: next });
        console.log(`[migrate] 🐉 652614590 состав армии добит до довзрывного: ${JSON.stringify(cur)} → ${JSON.stringify(next)}`);
      } else {
        console.log('[migrate] vasiliskBurnRestoreComp: player 652614590 not found — skip');
      }
      db.setSetting('vasiliskBurnRestore652614590CompDone', true);
    } catch (e) { console.error('[migrate] vasiliskBurnRestoreComp failed:', e); }
  }

  // One-shot (Oleg 2026-08-25): вернуть @AnykeyAM (7220299344) войско, срезанное
  // Василиском Дракариса в PvP. По battleHistory 2026-08-25 13:54:17 он атаковал
  // «Монтекристо» (охраняемый Василиском: enemyPower=0, winner=enemy, losses={} —
  // сигнатура сюрприз-сожжения) развёрнутым войском {archers:1787, cavalry:4897,
  // infantry:1462, catapults:2203} = 10349 юнитов и сразу после остался с ~6.
  // Возвращаем ровно сожжённый развёрнутый состав. Аддитивно и идемпотентно (флаг).
  if (!db.getSetting('vasiliskBurnRestore7220299344Done')) {
    try {
      const id = '7220299344';
      const p = db.getPlayer(id);
      if (p) {
        const BURNED = { archers: 1787, cavalry: 4897, infantry: 1462, catapults: 2203 };
        const cur = { archers: 0, cavalry: 0, infantry: 0, catapults: 0, ...(p.troops || {}) };
        const next = { ...cur };
        for (const t of Object.keys(BURNED)) next[t] = (cur[t] || 0) + BURNED[t];
        db.updatePlayer(id, { troops: next });
        console.log(`[migrate] 🐉 @AnykeyAM (${id}) возвращено сожжённое Василиском войско ${JSON.stringify(BURNED)}: ${JSON.stringify(cur)} → ${JSON.stringify(next)}`);
      } else {
        console.log('[migrate] vasiliskBurnRestore7220299344: player not found — skip');
      }
      db.setSetting('vasiliskBurnRestore7220299344Done', true);
    } catch (e) { console.error('[migrate] vasiliskBurnRestore7220299344 failed:', e); }
  }

  // One-shot (Olegka 2026-11-09): Ходоки на паузе — вернуть всем ресурсы, скинутые в
  // Стену за текущий год (tribute.paid с Весны 19.10). Идемпотентно (флаг).
  if (!db.getSetting('wallRefundCycle_20261109Done')) {
    try {
      const r = refundWallCycleContributions();
      db.setSetting('wallRefundCycle_20261109Done', { at: Date.now(), ...r });
    } catch (e) { console.error('[migrate] wallRefundCycle_20261109 failed:', e); }
  }

  // One-shot (Дрон 2026-11-13, #6989): вернуть золото за ПЕРЕНОС в кузню HydraNFT, если в
  // переносе был распроданный вид (ring_of_kings 50/50) и минт не прошёл. Артефакты целы.
  // AnykeyAM/Олег/Anastasiya — суммы Дрона; first — партия 09:47 UTC (10 шт), минт кольца
  // за CROWN вернулся type_sold_out ×2, партию забрал. Аддитивно, без скима. Идемпотентно (флаг).
  if (!db.getSetting('hydraSoldOutTransferRefund_20261113Done')) {
    try {
      const { notifyPlayer } = await import('./notify.js');
      const list = [['7220299344', 100000], ['<ADMIN_TG_ID>', 70000], ['683161213', 10000], ['652614590', 100000]];
      const done = {};
      for (const [id, amt] of list) {
        const p = db.getPlayer(id);
        if (!p) { console.log(`[migrate] hydraSoldOutRefund: ${id} not found — skip`); continue; }
        const before = Number(p.resources?.gold) || 0;
        const after = +(before + amt).toFixed(1);
        db.updatePlayer(id, { resources: { ...(p.resources || {}), gold: after }, _noLootSkim: true });
        done[id] = { amt, before, after };
        console.log(`[migrate] 🪙 ${id} возврат золота за перенос распроданных HydraNFT +${amt}: ${before} → ${after}`);
        try { notifyPlayer(id, `🪙 Возврат +${amt.toLocaleString('ru-RU')} золота за перенос артефактов в кузню HydraNFT: вид «Кольцо королей» полностью выпущен, минт не прошёл. Артефакты у тебя целы.`); } catch (_) {}
      }
      db.setSetting('hydraSoldOutTransferRefund_20261113Done', { at: Date.now(), done });
    } catch (e) { console.error('[migrate] hydraSoldOutTransferRefund_20261113 failed:', e); }
  }

  // One-shot (Дрон 2026-10-05): вернуть игроку 5637579704 золото 1 914 926.5, сгоревшее
  // 05.10 17:30:59 UTC — распад излишков применился задним числом за 176 ч офлайна к
  // выручке от выкупа яиц казной, пришедшей за 52 сек до входа. Аддитивно, без скима в
  // склад грабежа (1% с этой выручки уже был снят при продаже). Идемпотентно (флаг).
  if (!db.getSetting('decayRefund5637579704_20261005Done')) {
    try {
      const id = '5637579704';
      const p = db.getPlayer(id);
      if (p) {
        const REFUND = 1914926.5;
        const before = Number(p.resources?.gold) || 0;
        const after = +(before + REFUND).toFixed(1);
        db.updatePlayer(id, { resources: { ...(p.resources || {}), gold: after }, _noLootSkim: true });
        console.log(`[migrate] 🪙 ${id} возврат сгоревшего распадом золота +${REFUND}: ${before} → ${after}`);
      } else {
        console.log('[migrate] decayRefund5637579704: player not found — skip');
      }
      db.setSetting('decayRefund5637579704_20261005Done', true);
    } catch (e) { console.error('[migrate] decayRefund5637579704 failed:', e); }
  }

  // One-shot (Дрон 2026-10-05): компенсация игроку 8779876615 — 594 000 золота за лот
  // #218908 (600 000 еды выставлены по опечатке за 1.02 золота вместо 1:1, выкупил ММ
  // казны; 600 000 − 1% комиссии − полученное). Еда остаётся у ММ. Аддитивно, без скима
  // в склад грабежа. Идемпотентно (флаг).
  if (!db.getSetting('foodTypoRefund8779876615_20261005Done')) {
    try {
      const id = '8779876615';
      const p = db.getPlayer(id);
      if (p) {
        const REFUND = 594000;
        const before = Number(p.resources?.gold) || 0;
        const after = +(before + REFUND).toFixed(1);
        db.updatePlayer(id, { resources: { ...(p.resources || {}), gold: after }, _noLootSkim: true });
        console.log(`[migrate] 🪙 ${id} компенсация за лот #218908 (опечатка в цене) +${REFUND}: ${before} → ${after}`);
      } else {
        console.log('[migrate] foodTypoRefund8779876615: player not found — skip');
      }
      db.setSetting('foodTypoRefund8779876615_20261005Done', true);
    } catch (e) { console.error('[migrate] foodTypoRefund8779876615 failed:', e); }
  }

  // One-shot (Дрон 2026-10-31): все артефакты с @AutorebusRRR (6740860635),
  // @Autorebus_RRR (1025676300), @qwerty1100000000 (8296945472) → @Kylagin (Дрон
  // 446223925). Переносим artifactInventory целиком с теми же instanceId, снимаем
  // надетые с героев доноров (у Дрона кладём в склад, не надеваем). Идемпотентно (флаг).
  if (!db.getSetting('artifactsToDron446223925_20261031Done')) {
    try {
      const TO = '446223925';
      const FROM = ['6740860635', '1025676300', '8296945472'];
      const target = db.getPlayer(TO);
      if (target) {
        const tInv = Array.isArray(target.artifactInventory) ? target.artifactInventory : [];
        const seen = new Set(tInv.map(a => a && a.instanceId));
        const moved = [];
        for (const id of FROM) {
          const p = db.getPlayer(id);
          if (!p) { console.log(`[migrate] artifactsToDron: ${id} not found — skip`); continue; }
          const inv = Array.isArray(p.artifactInventory) ? p.artifactInventory : [];
          let n = 0;
          for (const a of inv) {
            if (!a || !a.instanceId || seen.has(a.instanceId)) continue;
            seen.add(a.instanceId);
            moved.push({ ...a, transferredFrom: id, transferredAt: Math.floor(Date.now() / 1000) });
            n++;
          }
          const heroes = {};
          for (const [hid, h] of Object.entries(p.heroes || {})) {
            heroes[hid] = (h && typeof h === 'object') ? { ...h, artifacts: {} } : h;
          }
          db.updatePlayer(id, { artifactInventory: [], heroes });
          console.log(`[migrate] 🎒 artifactsToDron: ${id} → ${TO}: ${n} из ${inv.length}`);
        }
        db.updatePlayer(TO, { artifactInventory: [...tInv, ...moved] });
        console.log(`[migrate] 🎒 artifactsToDron: ${TO} +${moved.length}: ${tInv.length} → ${tInv.length + moved.length}`);
      } else {
        console.log('[migrate] artifactsToDron: target not found — skip');
      }
      db.setSetting('artifactsToDron446223925_20261031Done', true);
    } catch (e) { console.error('[migrate] artifactsToDron446223925 failed:', e); }
  }

  // One-shot (Oleg 2026-09-03): закрепить ник «AnykeyAM» игроку 7220299344 ВЕЗДЕ —
  // рейтинги, PvP, лиги, честь и т.д. displayName — основной ник во всех таблицах
  // (везде читается как displayName||username), username локаем (usernameLocked),
  // чтобы Telegram-автообновление ника не перезатёрло. Идемпотентно (флаг).
  if (!db.getSetting('setNickAnykeyAM7220299344Done')) {
    try {
      const id = '7220299344';
      const p = db.getPlayer(id);
      if (p) {
        db.updatePlayer(id, {
          displayName: 'AnykeyAM',
          username: 'AnykeyAM',
          usernameLocked: true,
        });
        console.log(`[migrate] 🏷️ ник закреплён: ${id} → AnykeyAM (displayName+username, usernameLocked)`);
      } else {
        console.log('[migrate] setNickAnykeyAM7220299344: player not found — skip');
      }
      db.setSetting('setNickAnykeyAM7220299344Done', true);
    } catch (e) { console.error('[migrate] setNickAnykeyAM7220299344 failed:', e); }
  }

  // ВЕРНУТЬ (Дрон 2026-09-19): «@AnykeyAM я не просил забирать копьё у него. Верни
  // ему обратно.» Реверс прежней отмены того же дня: Копьё Ходока возвращается
  // @AnykeyAM (7220299344). Дописываем id в активный снимок наград оброка
  // (playerHasWalkerSpear → true). Идемпотентно (новый флаг), клоббер-устойчиво.
  if (!db.getSetting('restoreSpearAnykeyAM_7220299344_20260919Done')) {
    try {
      const id = '7220299344';
      const r = grantWalkerSpearTo(id);
      console.log(`[migrate] 🔱 @AnykeyAM (${id}) Копьё Ходока ВОЗВРАЩЕНО (Дрон 19.09): ${JSON.stringify(r)}`);
      db.setSetting('restoreSpearAnykeyAM_7220299344_20260919Done', true);
    } catch (e) { console.error('[migrate] restoreSpearAnykeyAM_7220299344 failed:', e); }
  }

  // ЗАБРАТЬ (Дрон 2026-09-19): «@fantasyboyofficial забрать копьё». Отзываем Копьё
  // Ходока у игрока 528770717 — вычищаем его из снимка наград оброка
  // (playerHasWalkerSpear → false). Идемпотентно (флаг), клоббер-устойчиво.
  if (!db.getSetting('removeSpearFantasyboy_528770717_20260919Done')) {
    try {
      const id = '528770717';
      const r = removeWalkerSpearFrom(id);
      console.log(`[migrate] 🔱 @fantasyboyofficial (${id}) Копьё Ходока ЗАБРАНО (Дрон 19.09): ${JSON.stringify(r)}`);
      db.setSetting('removeSpearFantasyboy_528770717_20260919Done', true);
    } catch (e) { console.error('[migrate] removeSpearFantasyboy_528770717 failed:', e); }
  }

  // One-shot (Olegka 2026-09-18): @Iloveleto13 (866564269) «тоже копьё ходока».
  // Дописываем его в активный снимок наград оброка (playerHasWalkerSpear → true),
  // чтобы он мог воткнуть Копьё в очаг. Идемпотентно (флаг).
  if (!db.getSetting('grantSpearIloveleto13_866564269Done')) {
    try {
      const id = '866564269';
      const r = grantWalkerSpearTo(id);
      console.log(`[migrate] 🔱 @Iloveleto13 (${id}) выдача Копья Ходока: ${JSON.stringify(r)}`);
      db.setSetting('grantSpearIloveleto13_866564269Done', true);
    } catch (e) { console.error('[migrate] grantSpearIloveleto13_866564269 failed:', e); }
  }

  // One-shot (Oleg 2026-08-27): выдать 10000 голд игроку 799433685. Аддитивно,
  // идемпотентно (флаг). Без loot-скима — это прямой грант владельца.
  if (!db.getSetting('goldGrant799433685_20260827Done')) {
    try {
      const id = '799433685';
      const p = db.getPlayer(id);
      if (p) {
        const cur = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.resources || {}) };
        const next = { ...cur, gold: +((cur.gold || 0) + 10000).toFixed(1) };
        db.updatePlayer(id, { resources: next, _noLootSkim: true });
        console.log(`[migrate] 💰 ${id} выдано +10000 gold: ${cur.gold} → ${next.gold}`);
      } else {
        console.log('[migrate] goldGrant799433685: player not found — skip');
      }
      db.setSetting('goldGrant799433685_20260827Done', true);
    } catch (e) { console.error('[migrate] goldGrant799433685 failed:', e); }
  }

  // One-time (задача Олега 2026-08-30): игроку 652614590 вернуть на склад
  // 10000 яиц Василиска и списать 10000 голд — за перенос Василиска.
  if (!db.getSetting('basiliskXfer652614590_20260830Done')) {
    try {
      const id = '652614590';
      const p = db.getPlayer(id);
      if (p) {
        const curEggs = Math.floor(p.basiliskEggs || 0);
        const cur = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.resources || {}) };
        const nextEggs = curEggs + 10000;
        const nextGold = +((cur.gold || 0) - 10000).toFixed(1);
        db.updatePlayer(id, { basiliskEggs: nextEggs, resources: { ...cur, gold: nextGold }, _noLootSkim: true });
        console.log(`[migrate] 🥚 ${id} eggs ${curEggs} → ${nextEggs}, gold ${cur.gold} → ${nextGold}`);
      } else {
        console.log('[migrate] basiliskXfer652614590: player not found — skip');
      }
      db.setSetting('basiliskXfer652614590_20260830Done', true);
    } catch (e) { console.error('[migrate] basiliskXfer652614590 failed:', e); }
  }

  // One-time V3: remove excess troops from multiple fix attempts (Apr 12 2026)
  // Previous V2 migrations (troopFixV2Done, troopFixV2CorrDone) are superseded by this.
  if (!db.getSetting('troopFixV3Done')) {
    const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
    const POOL_DATA = [
      { id: '571554981',  pool: 223 },   { id: '5288388835', pool: 1011 },
      { id: '2023363381', pool: 3138 },  { id: '641434912',  pool: 1162 },
      { id: '7515472222', pool: 7247 },  { id: '570308645',  pool: 7453 },
      { id: '1000667284', pool: 33169 }, { id: '467198165',  pool: 1408 },
      { id: '866564269',  pool: 1148 },  { id: '822427961',  pool: 3436 },
      { id: '298002632',  pool: 1023 },  { id: '5788796036', pool: 1637 },
      { id: '5444131001', pool: 2269 },  { id: '582625099',  pool: 4390 },
      { id: '1391134569', pool: 12969 }, { id: '1046306514', pool: 3762 },
      { id: '636806600',  pool: 6699 },  { id: '1204056608', pool: 7752 },
      { id: '5490758098', pool: 10704 }, { id: '5460693177', pool: 7405 },
      { id: '6252145465', pool: 9979 },  { id: '5943995738', pool: 10747 },
      { id: '378219007',  pool: 10906 }, { id: '6480197654', pool: 6277 },
    ];
    const kp = db.getSetting('kingReinforcements') || { contributors: {}, totalTroops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 } };
    let fixCount = 0;
    for (const { id, pool: poolAmt } of POOL_DATA) {
      const p = db.getPlayer(id);
      if (!p) continue;
      const personal = TROOP_TYPES.reduce((s, t) => s + (p.troops?.[t] || 0), 0);
      const kc = kp.contributors?.[id];
      const kingPool = kc ? TROOP_TYPES.reduce((s, t) => s + (kc.troops?.[t] || 0), 0) : 0;
      const total = personal + kingPool;
      const N = Math.floor(total / poolAmt);
      if (N < 2) continue;
      let excess = (N - 1) * poolAmt;
      const origExcess = excess;
      // Subtract from king pool first (proportionally)
      if (kc && kingPool > 0) {
        const kReduce = Math.min(excess, kingPool);
        for (const t of TROOP_TYPES) {
          const share = kingPool > 0 ? (kc.troops[t] || 0) / kingPool : 0.25;
          const rm = Math.round(share * kReduce);
          kc.troops[t] = Math.max(0, (kc.troops[t] || 0) - rm);
          kp.totalTroops[t] = Math.max(0, (kp.totalTroops[t] || 0) - rm);
        }
        excess -= kReduce;
      }
      // Subtract remaining from personal (proportionally)
      if (excess > 0 && personal > 0) {
        const pReduce = Math.min(excess, personal);
        const newTroops = {};
        for (const t of TROOP_TYPES) {
          const share = personal > 0 ? (p.troops?.[t] || 0) / personal : 0.25;
          const rm = Math.round(share * pReduce);
          newTroops[t] = Math.max(0, (p.troops?.[t] || 0) - rm);
        }
        db.updatePlayer(id, { troops: newTroops });
      }
      const newPersonal = TROOP_TYPES.reduce((s, t) => s + (p.troops?.[t] || 0), 0);
      const newKing = kc ? TROOP_TYPES.reduce((s, t) => s + (kc.troops?.[t] || 0), 0) : 0;
      console.log(`[troop-fix-v3] ${(p.username || id).substring(0, 20)}: ${total} - ${origExcess} = ${newPersonal + newKing}`);
      fixCount++;
    }
    db.setSetting('kingReinforcements', kp);
    db.setSetting('troopFixV3Done', true);
    console.log(`[troop-fix-v3] Done: ${fixCount} players corrected, excess removed from king pool + personal`);
  }

  // One-time: give starter pack to ambassadors who don't have one
  if (!db.getSetting('ambassadorStarterPacksDone')) {
    const allPlayers = db.getAllPlayers();
    let count = 0;
    for (const p of allPlayers) {
      if (!p.ambassador) continue;
      if (p.purchasedPacks?.starter) continue;
      const tid = p.id || p.telegramId;
      try {
        applyPack(p, 'starter');
        count++;
        console.log(`[amb-starter] Applied starter pack to ambassador ${p.username || tid}`);
      } catch (e) {
        console.error(`[amb-starter] Error for ${tid}:`, e.message);
      }
    }
    db.setSetting('ambassadorStarterPacksDone', true);
    console.log(`[amb-starter] Done: ${count} ambassadors received starter pack`);
  }

  // One-time: upgrade herohouse to lv2 for ambassador referrals
  if (!db.getSetting('herohouseLv2MigrationDone')) {
    const allPlayers = db.getAllPlayers();
    let upgraded = 0;
    for (const p of allPlayers) {
      if (!p.ambassadorReferred) continue;
      const tid = p.id || p.telegramId;
      const buildings = db.getPlayerBuildings(tid);
      const hh = buildings.find(b => b.type === 'herohouse');
      if (hh && hh.level < 2) {
        db.updateBuilding(hh.id, { level: 2 });
        upgraded++;
      }
    }
    db.setSetting('herohouseLv2MigrationDone', true);
    console.log(`[herohouse-lv2] Migrated ${upgraded} ambassador-referred players to herohouse lv2`);
  }

  // One-time: Весенний Бонус за пережитую зиму (Olegka 2026-08-24).
  // Тем, кто исправно грел королевство всю зиму (winterEggsBurned>0), вернуть
  // 25% сожжённых яиц + 10000 голд. Список сохраняем в settings для персональной
  // рассылки-поздравления (tmp-spring-bonus-broadcast.mjs).
  if (!db.getSetting('springWinterBonus20260824Done')) {
    const allPlayers = db.getAllPlayers();
    const grants = {};
    let count = 0, eggsTotal = 0, goldTotal = 0;
    const GOLD_BONUS = 10000;
    for (const p of allPlayers) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid || tid === 'SYSTEM') continue;
      if (p.isBot || tid.startsWith('npc_') || tid.startsWith('bot_')) continue;
      if (p.banned) continue;
      const burned = Math.floor(Number(p.winterEggsBurned) || 0);
      if (burned <= 0) continue;
      const eggBonus = Math.floor(burned * 0.25);
      const newEggs = Math.floor(Number(p.basiliskEggs) || 0) + eggBonus;
      const newGold = (Number(p.resources?.gold) || 0) + GOLD_BONUS;
      db.updatePlayer(tid, {
        basiliskEggs: newEggs,
        resources: { ...(p.resources || {}), gold: newGold },
        _noLootSkim: true, // бонус целиком в руки, не скимить в склад грабежа
      });
      grants[tid] = { eggs: eggBonus, gold: GOLD_BONUS, burned };
      count++; eggsTotal += eggBonus; goldTotal += GOLD_BONUS;
    }
    db.setSetting('springWinterBonusGrants', grants);
    db.setSetting('springWinterBonus20260824Done', true);
    console.log(`[spring-bonus] Granted to ${count} kingdoms: +${eggsTotal}🥚 +${goldTotal}🪙`);
  }

  // Return king reinforcements to players (king unavailable for a week) — v2 after re-contributions
  if (!db.getSetting('kingPoolReturnApr14v2Done')) {
    const pool = db.getSetting('kingReinforcements');
    const total = pool ? ['infantry', 'archers', 'cavalry', 'catapults'].reduce((s, t) => s + (pool.totalTroops?.[t] || 0), 0) : 0;
    if (total > 0) {
      const returned = returnAllReinforcements();
      console.log(`[king-pool-return-v2] Returned troops to ${returned} players (total ${total} troops)`);
    }
    db.setSetting('kingPoolReturnApr14v2Done', true);
  }

  // One-time: dethrone current king, reset to bot king with 7-day countdown
  if (!db.getSetting('kingDethroneApr14Done')) {
    const oldKing = db.getSetting('reigningKing');
    if (oldKing) {
      console.log(`[king-dethrone] Removing king ${oldKing.playerName} (${oldKing.telegramId})`);
    }
    db.setSetting('reigningKing', null);
    returnAllReinforcements();
    clearReinforcementPool();
    const now = Math.floor(Date.now() / 1000);
    const cfg = db.getSetting('kingConfig') || {};
    cfg.attackAt = now + 7 * 86400;
    cfg.baseTroops = { infantry: 10000, archers: 10000, cavalry: 10000, catapults: 10000 };
    db.setSetting('kingConfig', cfg);
    console.log(`[king-dethrone] King removed. Attack available at ${new Date(cfg.attackAt * 1000).toISOString()} (7 days)`);
    db.setSetting('kingDethroneApr14Done', true);
  }

  // One-time (Oleg 2026-08-09): артефакты НИЖЕ эпических переводятся на продажу
  // только за золото. Все текущие TON-листинги под-эпических артефактов на рынке
  // снимаем и возвращаем владельцам в инвентарь. Эпик+ листинги не трогаем.
  if (!db.getSetting('subEpicArtifactsReturned20260809')) {
    let returned = 0;
    for (const o of db.getAllOrders()) {
      if (o.kind !== 'item' || o.status !== 'active' || o.category !== 'artifact') continue;
      const kind = o.meta?.kind;
      const rarity = (kind && getArtifactByKind(kind)?.rarity) || o.meta?.rarity;
      const ord = RARITY[rarity]?.order || 0;
      if (ord >= 4) continue; // epic+ остаются на рынке (TON)
      const seller = db.getPlayer(o.playerId);
      if (seller && o.instanceId) {
        const inst = { instanceId: o.instanceId, kind, acquiredAt: Math.floor(Date.now() / 1000), source: 'market_return' };
        db.updatePlayer(o.playerId, { artifactInventory: [...(seller.artifactInventory || []), inst] });
      }
      db.updateOrder(o.id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000), cancelReason: 'sub_epic_gold_switch' });
      returned++;
    }
    db.setSetting('subEpicArtifactsReturned20260809', true);
    console.log(`[market-subepic-return] returned ${returned} sub-epic artifact listings to owners (now gold-only)`);
  }

  setOnSpendCallback((amount, spenderTelegramId) => {
    giveReferralTonBonus(spenderTelegramId, amount);
  });

  if (process.env.NO_BOTS === 'true' || process.env.NO_BOTS === '1') {
    const botIds = Object.keys(db.data.players).filter(id => id.startsWith('bot_'));
    if (botIds.length) {
      for (const id of botIds) {
        delete db.data.players[id];
        for (const [bId, b] of Object.entries(db.data.buildings)) {
          if (b.playerId === id) delete db.data.buildings[bId];
        }
      }
      console.log(`[bots] NO_BOTS=true — purged ${botIds.length} bot accounts from memory`);
      db.persist();
    } else {
      console.log('[bots] NO_BOTS=true — bot generation disabled');
    }
  } else {
    generateBots();
  }
  initKingTimer();
  cleanupSystemMarket();
  initLaunchRewards();
  migrateMemberContributions();
  seedDailyContributions();
  repairDailyContributions();
  cleanupOldDailyContributions();

  const gracefulShutdown = (signal) => {
    console.log(`[shutdown] Received ${signal}, refunding active rounds...`);
    const refunded = refundAllActiveRounds();
    console.log(`[shutdown] Refunded ${refunded} players total.`);
    try {
      const gr = refundActiveGames();
      if (gr) console.log(`[shutdown] Refunded ${gr} active casino-game bets.`);
    } catch (e) {
      console.error('[shutdown] refundActiveGames error:', e.message);
    }
    try {
      flushPendingBattles();
      console.log('[shutdown] Flushed pendingBattles to DB.');
    } catch (e) {
      console.error('[shutdown] flushPendingBattles error:', e.message);
    }
    try {
      flushSystemTreasuryNow();
      console.log('[shutdown] Flushed system treasury to DB.');
    } catch (e) {
      console.error('[shutdown] flushSystemTreasury error:', e.message);
    }
    // Give the async DB writes ~1.5s to drain before exiting.
    setTimeout(() => {
      console.log('[shutdown] Exiting now.');
      process.exit(0);
    }, 1500);
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  app.listen(PORT, async () => {
    console.log(`Crownville server running on http://localhost:${PORT}`);
    try {
      await initWallet();
      startDepositPoller();
      startSplitPoller();
      startMarketDailyResetPoller();
      startMarketOrderExpiryPoller();
      // startEggFlushPoller() — ОТКЛЮЧЕНО (Oleg 2026-08-09): яйца больше НЕ
      // авто-доставляются. Они копятся в Складе, игрок сам переводит нужное
      // число в Basilisk через окно перевода в разделе «Драгоценности».
      startHourlyStats();
      startPriceSampler();
      generateAllAmbassadorLinks().catch(e => console.error('[amb-links] Init error:', e.message));
      initMM();
      initItemMM(); // MM рынка артефактов с аккаунта Олега (выкуп дешёвых лотов → перевыставление дороже)
      startMarketSim(); // 100 MM держат цену ресурсов в коридоре + фид для графиков Бинарки (постепенный ввод по 4/5ч)
      startArmyCapWorker();
      ensureTotalWeightsSnapshotJob();
      try {
        runDomeMigrationIfNeeded();
      } catch (e) {
        console.error('[dome-migration] Failed:', e.message);
      }
      try {
        runScrollPoolMigrationIfNeeded();
      } catch (e) {
        console.error('[scroll-pool-migration] Failed:', e.message);
      }
      try {
        runProdBoostPoolMigrationIfNeeded();
      } catch (e) {
        console.error('[prod-boost-pool-migration] Failed:', e.message);
      }
      try {
        runPostPackPoolSweepIfNeeded();
      } catch (e) {
        console.error('[post-pack-pool-sweep] Failed:', e.message);
      }
      try {
        runLegacySpeedupSweepIfNeeded();
      } catch (e) {
        console.error('[legacy-speedup-sweep] Failed:', e.message);
      }
      try {
        runPoolZeroRestoreIfNeeded();
      } catch (e) {
        console.error('[pool-zero-restore] Failed:', e.message);
      }
      try {
        runLegacyHoursToPoolIfNeeded();
      } catch (e) {
        console.error('[legacy-hours-to-pool] Failed:', e.message);
      }

      try {
        const gen = forceAutoGenerate();
        console.log(`[tournament] startup auto-gen: created ${gen?.created ?? 0}`);
      } catch (e) {
        console.error('[tournament] startup auto-gen failed:', e.message);
      }

      // Ambassador auto-payouts disabled — manual payouts only
    } catch (err) {
      console.warn('[wallet] Init error:', err.message);
    }
  });
})();


// ── Постоянная чистка задвоений HydraNFT (владелец 06.09.2026) ────────────────
// Сверка с блокчейном раньше срабатывала только когда игрок сам открывал игру,
// поэтому дубли жили неделями. Теперь проходим по всем держателям Гидры раз в
// полчаса: схлопываем повторы одного индекса, снимаем с героев несуществующие
// предметы и сверяем владение ончейн у тех, у кого индекс встречается не только
// у него. Итог пишем в лог, его читает отдельный монитор.
const HYDRA_SWEEP_MS = 30 * 60 * 1000;
function hydraIndicesOf(p) {
  const out = [];
  for (const a of (p.artifactInventory || [])) {
    if (a && a.hydraNft && a.onchain && Number.isFinite(Number(a.onchain.index))) out.push(Number(a.onchain.index));
  }
  return out;
}
async function hydraSweep() {
  let players;
  try { players = db.getAllPlayersRaw ? db.getAllPlayersRaw() : db.getAllPlayers(); } catch (e) { return; }
  if (!Array.isArray(players)) players = Object.values(players || {});
  const byIndex = new Map();
  let dupInside = 0, deadEq = 0;
  for (const p of players) {
    if (!p) continue;
    const tid = String(p.telegramId || p.id || '');
    if (!tid) continue;
    const d = _dedupeHydra(p);
    const e = _dropDeadEquips(p);
    if (d || e) { dupInside += d; deadEq += e; try { db._writePlayer(tid); } catch (_) {} }
    for (const idx of hydraIndicesOf(p)) {
      if (!byIndex.has(idx)) byIndex.set(idx, new Set());
      byIndex.get(idx).add(tid);
    }
  }
  const contested = [...byIndex.entries()].filter(([, owners]) => owners.size > 1);
  const touched = new Set();
  for (const [, owners] of contested) for (const t of owners) touched.add(t);
  for (const tid of touched) {
    try {
      const p = db.getPlayer(tid);
      if (p) await syncHydraHoldings(p, tid);          // правду о владении говорит блокчейн
    } catch (e) { /* сеть подведёт — вернёмся через полчаса */ }
  }
  console.log('[hydra-sweep] дублей внутри игрока снято: ' + dupInside
    + ', мёртвых надетых снято: ' + deadEq
    + ', спорных индексов: ' + contested.length
    + ', игроков сверено: ' + touched.size);
}
setTimeout(() => { hydraSweep().catch((e) => console.error('[hydra-sweep]', e.message)); }, 60000);
setInterval(() => { hydraSweep().catch((e) => console.error('[hydra-sweep]', e.message)); }, HYDRA_SWEEP_MS);

// Автоопека аккаунта 1657473399 (решение владельца 18.10.2026), работает только при AUTOCARE=1, до 08.11.2026. Удалить после.
import('./autocare.js').then((m) => m.startAutocare()).catch((e) => console.error('[autocare] start', e.message));
