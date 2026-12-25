import { faucetOpen } from './faucets.js'; // РАЗДАЧИ-1212
import pg from 'pg';
import { refreshReliktRentalOverlay, refreshReliktOwnershipOverlay } from './nft-relikt.js';

const DATABASE_URL = process.env.DATABASE_URL;

const BETA_START_TONS = 0;
const BETA_START_RESOURCES = { gold: 0, food: 0, ore: 2000, wood: 3000 };

// «Склад грабежа» (Olegka 2026-08-15):
//  • Из пула добычи / производства уводим 20% (LOOT_VAULT_PRODUCTION_SKIM_RATE),
//    со всех остальных источников — 1% (LOOT_VAULT_SKIM_RATE).
//  • Новые аккаунты (созданные с 01.08.2026) первый месяц вообще без «склада
//    грабежа» — 0% скима. Дублируется как LOOT_VAULT_SKIM_RATE в комментарии.
const LOOT_VAULT_SKIM_RATE = 0.01;
const LOOT_VAULT_PRODUCTION_SKIM_RATE = 0.20;
const LOOT_NEW_ACCT_CUTOFF_SEC = Math.floor(new Date('2026-08-01T00:00:00Z').getTime() / 1000);
const LOOT_NEW_ACCT_NO_VAULT_SEC = 30 * 24 * 3600;

// NOTE: autoWithdrawLimit must match AUTO_WITHDRAW_LIMIT in auto-payout.js
// so that admin UI, DB config and runtime code agree. 10 TON is the cutoff
// above which withdrawals require manual review.
const DEFAULT_WITHDRAWAL_SETTINGS = {
  autoWithdrawLimit: 10,
  houseMoneyFreeTon: 1,  // казино/фриспины/клан-казна до этой суммы не мешают автовыплате
  crownFullAuto: true,   // 11.12.2026: CROWN-выводы без суточного лимита и проверки «деньги дома»; false = вернуть ручную проверку
  minWithdraw: 1,
  maxWithdraw: 500,
  gasFee: 0.01,
  cooldownSec: 60,
  dailyLimitPerUser: 200,
  requireMinDeposit: 0,
  enabled: true,
};

const DEFAULT_REFERRAL_WITHDRAWAL_SETTINGS = {
  minWithdraw: 1,
  maxWithdraw: 100,
  gasFee: 0.01,
  cooldownSec: 300,
  enabled: true,
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS buildings (
  id INTEGER PRIMARY KEY,
  player_id TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_buildings_player ON buildings(player_id);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS processed_deposits (
  tx_hash TEXT PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS pending_withdrawals (
  id INTEGER PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value JSONB
);

CREATE TABLE IF NOT EXISTS split_logs (
  id INTEGER PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS pending_referrals (
  telegram_id TEXT PRIMARY KEY,
  referred_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS clans (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL DEFAULT '{}'
);
`;

class DB {
  constructor() {
    this.pool = null;
    this.data = {
      players: {},
      buildings: {},
      nextBuildingId: 1,
      orders: {},
      nextOrderId: 1,
      processedDeposits: {},
      pendingWithdrawals: [],
      nextWithdrawalId: 1,
      settings: {},
      splitLogs: [],
      pendingReferrals: {},
      clans: {},
    };
  }

  async init() {
    if (!DATABASE_URL) {
      throw new Error('[db] DATABASE_URL environment variable is required');
    }
    const Pool = pg.Pool || pg.default?.Pool;
    this.pool = new Pool({ connectionString: DATABASE_URL, max: 40 });
    const client = await this.pool.connect();
    client.release();

    await this.pool.query(SCHEMA_SQL);
    await this._ensureSnapshotTables();
    await this._loadFromPg();
    // Beta migrations disabled for production launch (balances reset to 0)
    // this._migrateBetaStartingBalances();
    // this._migrateBetaBonus202603();
    this._migrateInventory();
    this._migratePacks();
    this._migrateAmbassadorBonuses();
    this._migrateRemoveVeteranNewbieDomes();
    this._migratePresaleBuildResources();
    this._migrateLootVault20260814();
    this._migrateLootVaultSeed20260815();
    this._migrateHeroPriceCompensation20260816();
    this._migrateRelockEscapedCompTon20260816();
    this._migrateReliktRentalCleanup20260817();
    this._migrateDochNewbieDomeFix20260818();
    this._migrateTreasureEggsBoost8888_20260818();
    this._migrateResearchMerge20260819();
    this._migrateResearchMergePop20260819();
    this._migrateResearchMergeMil20260819();
    this._migrateDronCompensation20260819();
    this._migrateTreasureTonPoolAdd30_20260820();
    this._migrateSystemTonBudgetReset20260820();
    this._migrateBankRatesHalve20260820();
    this._migrateBankRatesHalve20260825();
    this._migrateBankRatesHalve20260827();
    this._migrateBankRatesRaise20260830();
    this._migrateForgetAbandonedAccounts20260828();
    this._migrateForgetWhiteFlagNeverDonated20260828();
    this._migrateBinaryFairRefund20260831();
    this._migrateStuckReliktPledge20261008();
    this._migrateAmmBourseEntryComp20261018();
    this._migrateViksurShieldExtend20261121();
    this._migrateVitalikSwordToOleg20261205();
    this._migrateOlegSwordToAnykey20261211();
    this._migratePashaShieldToAnykey20261214();
    this._migrateItemMarketGoldFloor20261213();
    this._migrateViksurShieldExtend20261219();
    this._migrateMarketClearReturn20261219();
    this._migrateTraderDomeSpeedupRollback20261220();
    this._migrateLandRefundIvan20261225();
    await this._migratePackQuestGrantVictor20261213();
    // Гидратация оверлея аренды реликтов после миграций (аренды переживают рестарт).
    try { refreshReliktRentalOverlay((this.data.settings.artifactRentals || {}).listings || []); } catch { /* ignore */ }
    // Гидратация оверлея ВЛАДЕНИЯ реликтами (купля-продажа) после загрузки settings.
    // Раньше hero.js хидратировал на import-time — до db.init(), когда settings ещё
    // пусты → после рестарта проданный/купленный реликт «терялся» (слот не заполнялся).
    try { refreshReliktOwnershipOverlay((this.data.settings.reliktSales || {}).requests || []); } catch { /* ignore */ }

    const pc = Object.keys(this.data.players).length;
    const bc = Object.keys(this.data.buildings).length;
    const snapCount = await this._snapshotCount();
    const snapNote = snapCount > 0 ? ` (prod-snapshot: ${snapCount} players waiting)` : '';
    console.log(`[db] PostgreSQL ready — ${pc} players, ${bc} buildings loaded${snapNote}`);
  }

  async _ensureSnapshotTables() {
    // Optional prod-snapshot tables used by the beta one-shot import.
    // Data is loaded out-of-band (see beta-import-snapshot.sh).
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS snapshot_players (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS snapshot_buildings (
        id INTEGER PRIMARY KEY,
        player_id TEXT NOT NULL,
        data JSONB NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_snapshot_buildings_player ON snapshot_buildings(player_id);
    `);
  }

  async _snapshotCount() {
    try {
      const r = await this.pool.query('SELECT COUNT(*)::int AS c FROM snapshot_players');
      return r.rows[0]?.c || 0;
    } catch {
      return 0;
    }
  }

  async _loadFromPg() {
    const [pR, bR, oR, dR, wR, sR, lR, rR, mR, cR] = await Promise.all([
      this.pool.query('SELECT id, data FROM players'),
      this.pool.query('SELECT id, data FROM buildings ORDER BY id'),
      this.pool.query('SELECT id, data FROM orders'),
      this.pool.query('SELECT tx_hash, data FROM processed_deposits'),
      this.pool.query('SELECT id, data FROM pending_withdrawals ORDER BY id'),
      this.pool.query('SELECT key, value FROM settings'),
      this.pool.query('SELECT id, data FROM split_logs ORDER BY id'),
      this.pool.query('SELECT telegram_id, referred_by FROM pending_referrals'),
      this.pool.query('SELECT key, value FROM meta'),
      this.pool.query('SELECT id, data FROM clans'),
    ]);

    for (const r of pR.rows) this.data.players[r.id] = r.data;
    for (const r of bR.rows) this.data.buildings[r.id] = r.data;
    for (const r of oR.rows) this.data.orders[r.id] = r.data;
    for (const r of dR.rows) this.data.processedDeposits[r.tx_hash] = r.data;
    this.data.pendingWithdrawals = wR.rows.map(r => r.data);

    let stuckReset = 0;
    for (const w of this.data.pendingWithdrawals) {
      if (w.status === 'queued' || w.status === 'processing') {
        w.status = 'pending';
        this._pg(
          'UPDATE pending_withdrawals SET data = $2 WHERE id = $1',
          [w.id, JSON.stringify(w)]
        );
        stuckReset++;
      }
    }
    if (stuckReset) console.log(`[db] Reset ${stuckReset} stuck withdrawal(s) (queued/processing → pending)`);

    for (const r of sR.rows) this.data.settings[r.key] = r.value;
    this.data.splitLogs = lR.rows.map(r => r.data);
    for (const r of rR.rows) this.data.pendingReferrals[r.telegram_id] = r.referred_by;
    for (const r of cR.rows) this.data.clans[r.id] = r.data;
    for (const r of mR.rows) {
      if (r.key === 'nextBuildingId') this.data.nextBuildingId = r.value;
      else if (r.key === 'nextOrderId') this.data.nextOrderId = r.value;
      else if (r.key === 'nextWithdrawalId') this.data.nextWithdrawalId = r.value;
    }
    // 12.12.2026: после сбоя базы счётчики отстали, новые лоты получили номера уже существующих (клонирование через рынок).
    // Следующий номер всегда больше любого занятого.
    const _maxId = (o) => Object.keys(o || {}).reduce((m, k) => Math.max(m, Number(k) || 0), 0);
    for (const [key, map] of [['nextOrderId', this.data.orders], ['nextBuildingId', this.data.buildings]]) {
      const need = _maxId(map) + 1;
      if ((Number(this.data[key]) || 1) < need) { console.warn(`[db] ${key} отставал: ${this.data[key]} → ${need}`); this.data[key] = need; this._writeMeta(key, need); }
    }
  }

  // ─── PG write helpers (fire-and-forget with error logging) ───

  _pg(query, params) {
    if (!this.pool) return;
    this.pool.query(query, params).catch(err =>
      console.error(`[db] PG write error: ${err.message}`)
    );
  }

  // Per-entity write chains. Writes for the same entity id are strictly
  // serialized — the next write waits for the previous one to finish.
  // Without this, two rapid writes for the same player could commit in
  // reverse order (different pool connections running in parallel on the
  // Postgres side) and the older snapshot would overwrite the newer one.
  // That's the exact race condition that caused crafting results and
  // refund updates to silently vanish in prod (2026-05-04).
  //
  // We always capture a JSON snapshot at call-time (not inside the
  // .then()) so each queued write carries the state as it was when
  // _writePlayer was invoked. The LAST snapshot enqueued wins — which
  // matches the expected semantics of "most recent in-memory state is
  // what should be in the DB".
  _pgSerialize(lockKey, task) {
    // Coalesce rapid writes per key: keep only the MOST RECENT task. While a write is in flight,
    // newer changes just replace `pending`, so a burst of N changes flushes as at most 2 writes
    // (in-flight + latest). Both callers (player state, settings) are idempotent full-value
    // upserts, so persisting only the latest state is correct.
    if (!this._pgLocks) this._pgLocks = new Map();
    let slot = this._pgLocks.get(lockKey);
    if (!slot) { slot = { running: false, pending: null }; this._pgLocks.set(lockKey, slot); }
    slot.pending = task;
    if (slot.running) return;
    const pump = () => {
      const t = slot.pending;
      slot.pending = null;
      if (!t) {
        slot.running = false;
        if (this._pgLocks.get(lockKey) === slot && !slot.pending) this._pgLocks.delete(lockKey);
        return;
      }
      slot.running = true;
      Promise.resolve()
        .then(t)
        .catch(err => console.error(`[db] PG write error (${lockKey}): ${err.message}`))
        .finally(pump);
    };
    pump();
  }

  _writePlayer(id) {
    if (!this.pool || !this.data.players[id]) return;
    // Serialize lazily inside the task so coalesced bursts stringify the heavy state ~twice,
    // not once per intermediate change (avoids event-loop stalls on large player states).
    this._pgSerialize(`player:${id}`, () => {
      const p = this.data.players[id];
      if (!p) return Promise.resolve();
      return this.pool.query(
        'INSERT INTO players(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [id, JSON.stringify(p)]
      );
    });
  }

  _writeBuilding(id) {
    const b = this.data.buildings[id];
    if (!b) return;
    this._pg(
      'INSERT INTO buildings(id, player_id, data) VALUES($1, $2, $3) ON CONFLICT(id) DO UPDATE SET player_id = $2, data = $3',
      [id, b.playerId || '', JSON.stringify(b)]
    );
  }

  _writeOrder(id) {
    const o = this.data.orders[id];
    if (!o) return;
    this._pg(
      'INSERT INTO orders(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
      [id, JSON.stringify(o)]
    );
  }

  _writeDeposit(txHash) {
    const d = this.data.processedDeposits[txHash];
    if (!d) return;
    this._pg(
      'INSERT INTO processed_deposits(tx_hash, data) VALUES($1, $2) ON CONFLICT(tx_hash) DO UPDATE SET data = $2',
      [txHash, JSON.stringify(d)]
    );
  }

  _writeWithdrawal(w) {
    this._pg(
      'INSERT INTO pending_withdrawals(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
      [w.id, JSON.stringify(w)]
    );
  }

  _writeSetting(key) {
    if (!this.pool) return;
    // Use the serialized writer so callers (CLI scripts) can `await
    // Promise.allSettled([...db._pgLocks.values()])` before process.exit and
    // not lose the write. Fire-and-forget _pg() races with script exit.
    const snap = JSON.stringify(this.data.settings[key]);
    this._pgSerialize(`setting:${key}`, () =>
      this.pool.query(
        'INSERT INTO settings(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
        [key, snap]
      )
    );
  }

  _writeSplitLog(entry) {
    this._pg(
      'INSERT INTO split_logs(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
      [entry.id, JSON.stringify(entry)]
    );
  }

  _writeReferral(telegramId) {
    const ref = this.data.pendingReferrals[telegramId];
    if (ref) {
      this._pg(
        'INSERT INTO pending_referrals(telegram_id, referred_by) VALUES($1, $2) ON CONFLICT(telegram_id) DO UPDATE SET referred_by = $2',
        [telegramId, ref]
      );
    } else {
      this._pg('DELETE FROM pending_referrals WHERE telegram_id = $1', [telegramId]);
    }
  }

  _writeMeta(key, value) {
    this._pg(
      'INSERT INTO meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
      [key, value]
    );
  }

  _writeClan(id) {
    const c = this.data.clans[id];
    if (!c) return;
    this._pg(
      'INSERT INTO clans(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
      [id, JSON.stringify(c)]
    );
  }

  _deleteClan(id) {
    delete this.data.clans[id];
    this._pg('DELETE FROM clans WHERE id = $1', [id]);
  }

  // ─── Beta starting balances migration ───

  _migrateBetaStartingBalances() {
    if (this.data.settings.betaBalanceMigrated) return;
    let changed = false;
    for (const p of Object.values(this.data.players)) {
      if (p.isBot) continue;
      if ((p.tons || 0) < BETA_START_TONS) { p.tons = BETA_START_TONS; changed = true; }
      if (!p.resources) p.resources = {};
      for (const res of ['gold', 'food', 'ore', 'wood']) {
        if ((p.resources[res] || 0) < BETA_START_RESOURCES[res]) {
          p.resources[res] = BETA_START_RESOURCES[res];
          changed = true;
        }
      }
      if (changed) this._writePlayer(p.id || p.telegramId);
    }
    this.setSetting('betaBalanceMigrated', true);
    if (changed) console.log('[db] Beta starting balances applied to existing players');
  }

  // ─── Beta bonus migration 2026-03 ───

  _migrateBetaBonus202603() {
    if (this.data.settings.betaBonus202603) return;
    const now = Math.floor(Date.now() / 1000);
    const DOME_DURATION = 7 * 24 * 3600;
    const BONUS_TONS = 1000;
    const BONUS_RES = 5000000;
    let count = 0;

    for (const p of Object.values(this.data.players)) {
      if (p.isBot) continue;
      p.tons = (p.tons || 0) + BONUS_TONS;
      if (!p.resources) p.resources = {};
      for (const res of ['gold', 'food', 'ore', 'wood']) {
        p.resources[res] = (p.resources[res] || 0) + BONUS_RES;
      }
      p.domeExpiresAt = now + DOME_DURATION;
      this._writePlayer(p.id || p.telegramId);
      count++;
    }

    this.setSetting('globalSpeedBoost', {
      multiplier: 3,
      expiresAt: now + 3 * 24 * 3600,
      activatedAt: now,
    });

    this.setSetting('betaBonus202603', true);
    console.log(`[db] Beta bonus 2026-03 applied: ${count} players got +${BONUS_TONS} TON, +${BONUS_RES} resources, 7d dome, 3d x3 speed boost`);
  }

  // ─── Remove the 3-day newbie dome that leaked onto veterans ───
  // 2026-08-14 (Oleg/Монтекристо): the demo-seed handed a multi-day newbie
  // shield to established accounts (his own «купол на 3 дня, я же не новичок»).
  // Strip any long (>24h) shield from NON-new accounts (age ≥ 3 days). Genuine
  // newbies (age < 3 days) keep their shield. Normal gameplay domes are ≤ ~10h
  // (manual/pool 6h, auto-loss up to 10h) so the >24h cut only hits leaked
  // newbie shields, never a legitimately-activated one.
  _migrateRemoveVeteranNewbieDomes() {
    if (this.data.settings.veteranNewbieDomeStrip20260814) return;
    const now = Math.floor(Date.now() / 1000);
    const LONG_DOME = 24 * 3600;
    const VETERAN_AGE = 3 * 24 * 3600;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      if (p.isBot) continue;
      const exp = p.domeExpiresAt || 0;
      if (exp <= now || (exp - now) <= LONG_DOME) continue;
      const isVeteran = !p.createdAt || (now - p.createdAt) >= VETERAN_AGE;
      if (!isVeteran) continue;
      p.domeExpiresAt = 0;
      this._writePlayer(p.id || p.telegramId);
      count++;
    }
    this.setSetting('veteranNewbieDomeStrip20260814', true);
    console.log(`[db] Veteran newbie-dome strip: removed leaked >24h shield from ${count} established players`);
  }

  // ─── «Склад грабежа» — единоразовый посев 5% ресурсов (Olegka 2026-08-14) ───
  // Заводим player.lootVault и переносим 5% текущих gold/food/wood/ore каждого
  // реального игрока в этот склад. Дальше склад пополняется на 20% со всех
  // поступлений (см. updatePlayer) и именно из него грабят при проигрыше в PvP.
  _migrateLootVault20260814() {
    if (this.data.settings.lootVaultInit20260814) return;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      if (p.isBot || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') continue;
      const res = p.resources || (p.resources = {});
      const vault = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.lootVault || {}) };
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        const bal = Number(res[r]) || 0;
        const cut = Math.floor(bal * 0.05 * 10) / 10; // 5% в склад грабежа (первый взнос)
        if (cut > 0) {
          res[r] = +(bal - cut).toFixed(1);
          vault[r] = +((vault[r] || 0) + cut).toFixed(1);
        }
      }
      p.lootVault = vault;
      this._writePlayer(tid);
      count++;
    }
    this.setSetting('lootVaultInit20260814', true);
    console.log(`[db] Loot vault init 2026-08-14: seeded 5% of resources into «склад грабежа» for ${count} players`);
  }

  // ─── «Склад грабежа» — повторный единоразовый посев 5% (Olegka 2026-08-15) ───
  // Владелец попросил ещё раз единоразово положить в склад грабежа 5% от того,
  // что лежит на главных накоплениях (основной баланс gold/food/wood/ore).
  // Отдельный флаг от посева 14.08, чтобы не перепутать.
  _migrateLootVaultSeed20260815() {
    if (this.data.settings.lootVaultSeed20260815) return;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      if (!this.lootVaultSkimEligible(tid, p)) continue; // боты/npc/система и новички под куполом — пропускаем
      const res = p.resources || (p.resources = {});
      const vault = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.lootVault || {}) };
      let changed = false;
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        const bal = Number(res[r]) || 0;
        const cut = Math.floor(bal * 0.05 * 10) / 10; // 5% с основного баланса → склад грабежа
        if (cut > 0) {
          res[r] = +(bal - cut).toFixed(1);
          vault[r] = +((vault[r] || 0) + cut).toFixed(1);
          changed = true;
        }
      }
      if (changed) { p.lootVault = vault; this._writePlayer(tid); count++; }
    }
    this.setSetting('lootVaultSeed20260815', true);
    console.log(`[db] Loot vault seed 2026-08-15: moved 5% of main balances into «склад грабежа» for ${count} players`);
  }

  // ─── Чистка игры: «забыть» брошенные one-tap аккаунты (ЗАДАЧА ОЛЕГА 2026-08-28) ──
  // «Все замки и аккаунты, которые никогда не играли, система должна забыть навсегда;
  //  видны снова только при новой регистрации; оставляем только настоящие аккаунты,
  //  чтобы игра летала». Помечаем forgotten=true тем, кто:
  //   • человек (не bot_/npc_/SYSTEM/isBot),
  //   • застрял на стартовом сиде: ≤4 зданий И ни одно НЕ прокачано выше 1 уровня,
  //   • НОЛЬ ценности: 0 TON, без покупок (purchasedPacks пуст), без выданных
  //     рефералов, без клана, не амбассадор, пустая walletHistory,
  //     без депозитов и без заявок на вывод.
  // Всё, где есть хоть какая-то ценность/прогресс — НЕ трогаем. Полностью обратимо:
  // getAllPlayers() их скрывает, а возврат игрока = новая регистрация (см.
  // getOrCreatePlayer). Балансы/TON не трогаем — это чистая видимость.
  _migrateForgetAbandonedAccounts20260828() {
    if (this.data.settings.forgottenPurge20260828) return;
    const nowSec = Math.floor(Date.now() / 1000);

    // 1) Свод по зданиям: сколько зданий и макс. уровень у каждого игрока.
    const bAgg = {}; // playerId -> { n, maxLvl }
    for (const b of Object.values(this.data.buildings)) {
      if (!b || !b.playerId) continue;
      const pid = String(b.playerId);
      const a = bAgg[pid] || (bAgg[pid] = { n: 0, maxLvl: 0 });
      a.n += 1;
      const lvl = Number(b.level) || 1;
      if (lvl > a.maxLvl) a.maxLvl = lvl;
    }

    // 2) Кто когда-либо вносил депозит / имеет заявку на вывод — защищаем.
    const hadDeposit = new Set();
    for (const d of Object.values(this.data.processedDeposits)) {
      if (d && d.playerId) hadDeposit.add(String(d.playerId));
    }
    const hadWithdrawal = new Set();
    for (const w of (this.data.pendingWithdrawals || [])) {
      if (w && w.playerId) hadWithdrawal.add(String(w.playerId));
    }

    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      if (tid === 'SYSTEM' || tid.startsWith('bot_') || tid.startsWith('npc_') || p.isBot) continue;
      if (p.forgotten) continue; // уже забыт

      // Прогресс по зданиям.
      const agg = bAgg[tid] || { n: 0, maxLvl: 0 };
      if (agg.n > 4) continue;          // построил что-то сверх стартового сида
      if (agg.maxLvl > 1) continue;     // прокачал хотя бы одно здание

      // Любой признак ценности / вовлечённости → защищаем.
      if ((Number(p.tons) || 0) > 0) continue;
      if ((Number(p.lockedTons) || 0) > 0) continue;
      if (p.purchasedPacks && Object.keys(p.purchasedPacks).length > 0) continue;
      if ((Number(p.referralCount) || 0) > 0) continue;
      if (p.clanId) continue;
      if (p.ambassador) continue;
      if (Array.isArray(p.walletHistory) && p.walletHistory.length > 0) continue;
      if (hadDeposit.has(tid) || hadWithdrawal.has(tid)) continue;

      p.forgotten = true;
      p.forgottenAt = nowSec;
      this._writePlayer(tid);
      count++;
    }

    this.setSetting('forgottenPurge20260828', true);
    console.log(`[db] forget-abandoned 2026-08-28: «забыто» ${count} брошенных one-tap аккаунтов (0 прогресса, 0 ценности). Обратимо; возврат игрока = новая регистрация.`);
  }

  // ─── «Белые флаги» в PvP → в утиль (ЗАДАЧА ОЛЕГА 2026-08-28) ────────────────
  // «Белые флаги в PvP больше не нужны. Если в эти аккаунты НИКТО никогда не
  //  донатил — удаляй их из системы игры вообще.» Белым флагом были отмечены
  //  заброшенные ДЕМО-королевства (не оплатили стартер, ратуша ур.1, старше 60
  //  дней) — те самые, что светились в разведке под 🏳️. Механику белого флага в
  //  бою уже отключили (battle.js isAbandonedKingdom→false). Здесь «забываем»
  //  такие never-donate-заброшки тем же обратимым forgotten-флагом, что и
  //  предыдущая чистка: getAllPlayers() их скрывает (лидерборды, PvP-пул, банк,
  //  экономика), возврат игрока = новая регистрация. Балансы/TON НЕ трогаем.
  //  «Донат» = любой признак движения TON/покупок: tons/lockedTons>0,
  //  purchasedPacks, depositы, заявки на вывод, непустая walletHistory. Кто хоть
  //  раз донатил или имеет прогресс/связи (клан/рефералы/амбассадор) — защищён.
  _migrateForgetWhiteFlagNeverDonated20260828() {
    if (this.data.settings.forgottenWhiteFlag20260828) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const AGE_SEC = 60 * 24 * 3600; // «заброшка» = старше 60 дней (как белый флаг)

    // Уровень ратуши по каждому игроку (белый флаг = ратуша ур.1).
    const thLvl = {}; // playerId -> townhall level
    for (const b of Object.values(this.data.buildings)) {
      if (!b || !b.playerId || b.type !== 'townhall') continue;
      const pid = String(b.playerId);
      const lvl = Number(b.level) || 1;
      if (lvl > (thLvl[pid] || 0)) thLvl[pid] = lvl;
    }

    // Кто когда-либо вносил депозит / имеет заявку на вывод — это «донат», защищаем.
    const hadDeposit = new Set();
    for (const d of Object.values(this.data.processedDeposits)) {
      if (d && d.playerId) hadDeposit.add(String(d.playerId));
    }
    const hadWithdrawal = new Set();
    for (const w of (this.data.pendingWithdrawals || [])) {
      if (w && w.playerId) hadWithdrawal.add(String(w.playerId));
    }

    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      if (tid === 'SYSTEM' || tid.startsWith('bot_') || tid.startsWith('npc_') || p.isBot) continue;
      if (p.forgotten) continue; // уже забыт предыдущей чисткой

      // Кто под «белым флагом»: демо (не оплатили стартер), ратуша ур.1, старше 60 дней.
      if (!p.demo) continue;
      if ((thLvl[tid] || 1) > 1) continue;
      if (!p.createdAt || (nowSec - p.createdAt) <= AGE_SEC) continue;

      // «Кто-нибудь донатил?» — любой признак движения TON/покупок → защищаем.
      if ((Number(p.tons) || 0) > 0) continue;
      if ((Number(p.lockedTons) || 0) > 0) continue;
      if (p.purchasedPacks && Object.keys(p.purchasedPacks).length > 0) continue;
      if (Array.isArray(p.walletHistory) && p.walletHistory.length > 0) continue;
      if (hadDeposit.has(tid) || hadWithdrawal.has(tid)) continue;
      // Прогресс/связи — тоже не «мёртвый» аккаунт, защищаем.
      if ((Number(p.referralCount) || 0) > 0) continue;
      if (p.clanId) continue;
      if (p.ambassador) continue;

      p.forgotten = true;
      p.forgottenAt = nowSec;
      this._writePlayer(tid);
      count++;
    }

    this.setSetting('forgottenWhiteFlag20260828', true);
    console.log(`[db] forget-whiteflag 2026-08-28: «забыто» ${count} заброшенных демо-королевств под белым флагом (никто не донатил). Обратимо; возврат игрока = новая регистрация.`);
  }

  // ─── Компенсация за старые завышенные цены прокачки героев (Olegka 2026-08-16) ───
  // Кому: игрокам, кто прокачал героев до 8/9/10 уровня по СТАРЫМ завышенным
  // TON-ценам (15/35/80 × множитель героя). Сколько: разница «оплачено − новая
  // цена» по каждой такой прокачке, только положительная (кто платил уже
  // сниженные 2/5/10 — не в счёт). Куда: в НЕСНИМАЕМЫЙ пул player.lockedTons,
  // одновременно кредитуем ту же сумму в player.tons — так пул сразу тратится на
  // всё внутриигровое, но не выводится на кошелёк (см. кламп в updatePlayer и
  // гейт вывода в routes/wallet.js). Источник истины — walletHistory (тип
  // hero_upgrade хранит фактически уплаченный TON и уровень в note «→ lvN»).
  _migrateHeroPriceCompensation20260816() {
    if (this.data.settings.heroPriceCompensation20260816) return;
    // Новые плоские TON-цены по уровню (должны совпадать с heroes.js).
    const newPrice = (level, isCommander) => {
      if (level === 8) return isCommander ? 7 : 5;
      if (level === 9) return isCommander ? 15 : 10;
      if (level === 10) return isCommander ? 35 : 25;
      return Infinity; // ниже 8-го TON-гейта нет — рефанда быть не может
    };
    let count = 0;
    let totalTon = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      const hist = Array.isArray(p.walletHistory) ? p.walletHistory : [];
      let refund = 0;
      for (const h of hist) {
        if (!h || h.type !== 'hero_upgrade') continue;
        // hero_upgrade всегда в TON; старые записи без поля currency = TON.
        if (h.currency && h.currency !== 'tons') continue;
        const amt = Number(h.amount) || 0;
        if (amt <= 0) continue;
        const m = /lv(\d+)/.exec(String(h.note || ''));
        if (!m) continue;
        const level = Number(m[1]);
        const isCommander = String(h.note || '').startsWith('Supreme Commander');
        const diff = amt - newPrice(level, isCommander);
        if (diff > 0) refund += diff;
      }
      if (refund > 0) {
        refund = +refund.toFixed(6);
        p.tons = +(((Number(p.tons) || 0) + refund)).toFixed(6);
        p.lockedTons = +(((Number(p.lockedTons) || 0) + refund)).toFixed(6);
        this._writePlayer(tid);
        count++;
        totalTon += refund;
        console.log(`[db] hero-price-compensation: +${refund} TON (locked) → ${tid} (${(p.username || p.name || '').slice(0, 20)})`);
      }
    }
    this.setSetting('heroPriceCompensation20260816', true);
    console.log(`[db] Hero price compensation 2026-08-16: credited ${+totalTon.toFixed(2)} non-withdrawable TON to ${count} players`);
  }

  // ─── Перезапор «утёкшей» компенсационной брони (Olegka 2026-08-16) ───
  // До добавления гейтов на банковский вклад/клан-донат бронь (lockedTons) можно
  // было спрятать в банковский TON-вклад: депозит уменьшал player.tons (бронь
  // клампилась вниз), а по возврату отдавал ВЫВОДИМЫЙ TON — обход. Аудит выявил
  // ровно один случай: игрок 446223925 (Дрон) долил 96 TON в TON-вклад 16.08;
  // после его легитимных внутриигровых трат (герои/исследования/предметы/голд =
  // 159.32 из пула 255) невыведенным осталось 95.68 TON — они сейчас в его вкладе.
  // Ставим lockedTonsPending — хук в bank.withdrawDeposit перезапрёт эту сумму по
  // мере возврата TON из вклада в баланс. Гейт вывода в wallet.js учитывает бронь.
  _migrateRelockEscapedCompTon20260816() {
    if (this.data.settings.relockEscapedCompTon20260816) return;
    const RELOCK = { '446223925': 95.68 };
    for (const [tid, amt] of Object.entries(RELOCK)) {
      const p = this.data.players[tid];
      if (!p) continue;
      p.lockedTonsPending = +(((Number(p.lockedTonsPending) || 0) + amt)).toFixed(6);
      this._writePlayer(tid);
      console.log(`[db] relock-escaped-comp-ton: lockedTonsPending +${amt} → ${tid} (${(p.username || p.name || '').slice(0, 20)})`);
    }
    this.setSetting('relockEscapedCompTon20260816', true);
  }

  // 08.10.2026 (Олег, жалоба @vitaliy_kozl «меч не отображается»): баг restoreCollateral
  // (credit.js) не снимал reliktPledged после погашения кредита банка — реликт оставался
  // заблокирован навсегда. Снимаем флаг тем, у кого нет ни активного кредита с реликтом в залоге,
  // ни банковского лота аренды реликта (при просрочке лот банка остаётся — таких не трогаем),
  // и возвращаем реликт на прежнего героя. Идемпотентно, флаг-гард.
  // Olegka 2026-10-18: «Начисли всем кто открыл АММ и Биржу компенсационные ТОН» —
  // возврат входа 5 TON за каждый оплаченный отдел (ammEntryPaid / bourseEntryPaid)
  // в КОМПЕНСАЦИОННЫЙ пул: +tons и +lockedTons поровну (тратится в игре, не выводится).
  // Доступ к отделам остаётся. In-process, идемпотентно по флагу.
  // Дрон 2026-11-21: «@viksur72 я давал ему нфт щит на месяц. Продли ещё на месяц бесплатно» —
  // лот аренды rent_1792677076_446 (щит moodpack-142642, Дрон → 1283390418): rentedUntil +30 сут.
  // Без оплаты. Идемпотентно: флаг + сверка исходного срока.
  _migrateViksurShieldExtend20261121() {
    if (this.data.settings.viksurShieldExtend20261121) return;
    const r = this.data.settings.artifactRentals;
    const l = (r && Array.isArray(r.listings)) ? r.listings.find((x) => x && x.id === 'rent_1792677076_446') : null;
    if (l && String(l.rentedBy) === '1283390418' && l.rentedUntil === 1795269099) {
      l.rentedUntil += 30 * 86400;
      l.days = (Number(l.days) || 30) + 30;
      this.setSetting('artifactRentals', r);
      console.log(`[migrate] viksurShieldExtend20261121: лот ${l.id} продлён до ${new Date(l.rentedUntil * 1000).toISOString()}`);
    } else {
      console.log('[migrate] viksurShieldExtend20261121: лот не найден или уже изменён — пропуск');
    }
    this.setSetting('viksurShieldExtend20261121', true);
  }

  // Дрон 2026-12-19: «@viksur72 у него мой щит в аренде. Продли аренду на 2 месяца бесплатно» —
  // лот аренды rent_1792677076_446 (щит moodpack-142642, Дрон → 1283390418): rentedUntil +60 сут.
  // Без оплаты. Идемпотентно: флаг + сверка исходного срока.
  // Бэкап: backup-artifactRentals-pre-viksur-extend-20261219.json.
  _migrateViksurShieldExtend20261219() {
    if (this.data.settings.viksurShieldExtend20261219) return;
    const r = this.data.settings.artifactRentals;
    const l = (r && Array.isArray(r.listings)) ? r.listings.find((x) => x && x.id === 'rent_1792677076_446') : null;
    if (l && String(l.rentedBy) === '1283390418' && l.rentedUntil === 1797861099) {
      l.rentedUntil += 60 * 86400;
      l.days = (Number(l.days) || 60) + 60;
      this.setSetting('artifactRentals', r);
      console.log(`[migrate] viksurShieldExtend20261219: лот ${l.id} продлён до ${new Date(l.rentedUntil * 1000).toISOString()}`);
    } else {
      console.log('[migrate] viksurShieldExtend20261219: лот не найден или уже изменён — пропуск');
    }
    this.setSetting('viksurShieldExtend20261219', true);
  }

  // Дрон 2026-12-19: «Отчистить рынок, вернуть все лоты владельцам».
  // Снимаем ВСЕ активные лоты на продажу ресурсов и все заявки на покупку (биды),
  // возвращая владельцам заэскроенное (ресурсы/яйца/эскроу GRAM-голд) БЕЗ комиссий и
  // БЕЗ скима в «склад грабежа» (_noLootSkim) — это админ-возврат, а не отмена игроком.
  // Предметный рынок (kind==='item') не трогаем: билеты за победы на него не действуют.
  // Идемпотентно: флаг + отмена только active-ордеров (повторный проход их уже не видит).
  _migrateMarketClearReturn20261219() {
    if (this.data.settings.marketClearReturn20261219) return;
    const now = Math.floor(Date.now() / 1000);
    // pair -> sell-ресурс (совпадает с getPairInfo в routes/market.js)
    const SELL_RES = { food_gold: 'food', wood_gold: 'wood', ore_gold: 'ore', gold_ton: 'gold', eggs_ton: 'eggs', eggs_gold: 'eggs' };
    let lotsReturned = 0, bidsRefunded = 0, skipped = 0;
    const journal = [];

    // 1) Лоты на продажу (getActiveOrders уже отсекает kind==='item' и side==='buy')
    for (const o of this.getActiveOrders(null)) {
      if (String(o.playerId) === 'SYSTEM') { skipped++; continue; }
      const ret = Number(o.originalAmount || o.amount) || 0;
      const res = SELL_RES[o.pair];
      const p = this.data.players[o.playerId];
      if (!p || !res) { skipped++; continue; }
      if (res === 'eggs') {
        const before = Number(p.basiliskEggs) || 0;
        this.updatePlayer(o.playerId, { basiliskEggs: Math.floor(before + ret) });
      } else {
        const before = Number((p.resources || {})[res]) || 0;
        this.updatePlayer(o.playerId, { resources: { ...(p.resources || {}), [res]: +(before + ret).toFixed(1) }, _noLootSkim: true });
      }
      this.updateOrder(o.id, { status: 'cancelled', cancelledAt: now, cancelReason: 'market_clear_return' });
      journal.push({ id: o.id, pid: o.playerId, type: 'lot', pair: o.pair, resource: res, amount: ret });
      lotsReturned++;
    }

    // 2) Заявки на покупку (биды): возврат заэскроенной валюты
    for (const o of this.getActiveBuyOrders(null)) {
      if (String(o.playerId) === 'SYSTEM') { skipped++; continue; }
      const esc = Number(o.escrow) || 0;
      const p = this.data.players[o.playerId];
      if (!p) { skipped++; continue; }
      if (o.escrowCurrency === 'ton') {
        const before = Number(p.tons) || 0;
        this.updatePlayer(o.playerId, { tons: +(before + esc).toFixed(4) });
        journal.push({ id: o.id, pid: o.playerId, type: 'bid', pair: o.pair, resource: 'ton', amount: esc });
      } else {
        const before = Number((p.resources || {}).gold) || 0;
        this.updatePlayer(o.playerId, { resources: { ...(p.resources || {}), gold: +(before + esc).toFixed(1) }, _noLootSkim: true });
        journal.push({ id: o.id, pid: o.playerId, type: 'bid', pair: o.pair, resource: 'gold', amount: esc });
      }
      this.updateOrder(o.id, { status: 'cancelled', escrow: 0, cancelledAt: now, cancelReason: 'market_clear_return' });
      bidsRefunded++;
    }

    this.setSetting('marketClearReturn20261219', true);
    console.log(`[migrate] marketClearReturn20261219: возвращено лотов=${lotsReturned}, бидов=${bidsRefunded}, пропущено=${skipped}`);
    if (journal.length) console.log(`[migrate] marketClearReturn20261219 journal: ${JSON.stringify(journal)}`);
  }

  // ─── Откат покупок куполов/ускорений у Торговца ярмарки (Олег 20.12.2026) ───
  // Олег (<ADMIN_TG_ID>) 20.12.2026: «Откати у всех кто купил купола и ускорения
  // времени у торговца в ярмарке». Торговец (server/fair.js buyFromTrader) продаёт
  // почасовые SKU магазина (dome_1h / speedup_1h, poolGrant) как ОБЫЧНЫЕ предметы:
  // покупка кладёт их в инвентарь, а на ближайшем синке absorbBoostItemsIntoPools
  // сворачивает в пулы domeTimeSec / speedupTimeSec (+3600 с за штуку). Откатываем
  // каждую такую покупку: возвращаем потраченное золото (точная сумма из
  // fairHistory.spent) и снимаем часы из пулов (кламп в 0). Источник — player.fairHistory
  // (game='trader', itemId dome_1h/speedup_1h) — аудит-лог покупок у Торговца.
  // Бэкап: archive/trader-dome-speedup-rollback-20261220/. Идемпотентно (флаг).
  // Олег 25.12.2026: Иван🐣CoCoGram (5504716880) по ошибке положил 53 330 голды в «копилку на землю»
  // (25.12 02:32 UTC, хотел вложить руду). Возврат: копилка −53 330, голда на руки +53 330.
  // Идемпотентно (флаг) + сверка: копилка не меньше 240 256 (значение после ошибочного взноса).
  // Бэкап: backup-land-refund-ivan-20261225.json. Откат: обратная операция по журналу.
  _migrateLandRefundIvan20261225() {
    if (this.data.settings.landRefundIvan20261225) return;
    const id = '5504716880', AMT = 53330, EXPECT_MIN = 240256;
    const p = this.data.players[id];
    if (!p) { console.log('[migrate] landRefundIvan20261225: player not found, skip'); return; }
    const deposits = (p.bankDeposits || []).map((d) => ({ ...d }));
    const dep = deposits.find((d) => d && d.locked);
    const landBefore = dep ? Math.floor(Number(dep.amount) || 0) : 0;
    if (!dep || landBefore < EXPECT_MIN) {
      console.log(`[migrate] landRefundIvan20261225: land=${landBefore} < ${EXPECT_MIN}, skip (не сходится)`);
      return;
    }
    const goldBefore = Number((p.resources || {}).gold) || 0;
    dep.amount = landBefore - AMT;
    this.updatePlayer(id, {
      resources: { ...(p.resources || {}), gold: +(goldBefore + AMT).toFixed(1) },
      bankDeposits: deposits,
      _noLootSkim: true,
    });
    this.setSetting('landRefundIvan20261225', { at: Math.floor(Date.now() / 1000), amount: AMT, landBefore, goldBefore });
    console.log(`[migrate] landRefundIvan20261225: ${id} land ${landBefore} -> ${dep.amount}, gold ${goldBefore} -> ${goldBefore + AMT}`);
  }

  _migrateTraderDomeSpeedupRollback20261220() {
    if (this.data.settings.traderDomeSpeedupRollback20261220) return;
    const SEC_PER_UNIT = 3600;
    const ITEM_IDS = new Set(['dome_1h', 'speedup_1h']);
    let players = 0, goldTotal = 0, tonsTotal = 0, domes = 0, speeds = 0;
    const journal = [];
    for (const [tid, p] of Object.entries(this.data.players)) {
      const id = String(tid);
      if (!id || id.startsWith('bot_') || id.startsWith('npc_') || id.startsWith('mmk_')
        || id === 'SYSTEM' || p.isBot || p.systemAccount) continue;
      const fh = p.fairHistory;
      if (!Array.isArray(fh) || !fh.length) continue;
      let goldRefund = 0, tonsRefund = 0, domeCount = 0, speedCount = 0;
      for (const e of fh) {
        if (!e || e.game !== 'trader') continue;
        // Только покупки новой ярмарки (с 20.12.2026 00:00 UTC). В fairHistory есть 128 старых
        // покупок dome_1h/speedup_1h с августа–ноября — их не откатываем (часы давно потрачены).
        if ((Number(e.ts) || 0) < 1797724800) continue;
        const itemId = e.prizes && e.prizes[0] && e.prizes[0].itemId;
        if (!ITEM_IDS.has(itemId)) continue;
        const c = Number(e.count) || 1;
        const g = Number(e.spent && e.spent.gold) || 0;
        const t = Number(e.spent && e.spent.tons) || 0;
        goldRefund += g * c;
        tonsRefund += t * c;
        if (itemId === 'dome_1h') domeCount += c; else speedCount += c;
      }
      if (!goldRefund && !tonsRefund && !domeCount && !speedCount) continue;

      const domeBefore = Number(p.domeTimeSec) || 0;
      const speedBefore = Number(p.speedupTimeSec) || 0;
      const updates = { _noLootSkim: true };
      if (goldRefund > 0) {
        const before = Number((p.resources || {}).gold) || 0;
        updates.resources = { ...(p.resources || {}), gold: +(before + goldRefund).toFixed(1) };
      }
      if (tonsRefund > 0) {
        updates.tons = +((Number(p.tons) || 0) + tonsRefund).toFixed(4);
      }
      if (domeCount > 0) {
        updates.domeTimeSec = Math.max(0, Math.floor(domeBefore - domeCount * SEC_PER_UNIT));
      }
      if (speedCount > 0) {
        updates.speedupTimeSec = Math.max(0, Math.floor(speedBefore - speedCount * SEC_PER_UNIT));
      }
      // Сбрасываем счётчик покупок этих SKU у Торговца, чтобы лимит max-buys не остался занят.
      if (p.traderBought && typeof p.traderBought === 'object') {
        const tb = { ...p.traderBought };
        let tbChanged = false;
        for (const seed of Object.keys(tb)) {
          if (tb[seed] && typeof tb[seed] === 'object' && (tb[seed].dome_1h || tb[seed].speedup_1h)) {
            tb[seed] = { ...tb[seed] };
            delete tb[seed].dome_1h;
            delete tb[seed].speedup_1h;
            tbChanged = true;
          }
        }
        if (tbChanged) updates.traderBought = tb;
      }

      this.updatePlayer(id, updates);

      players++;
      goldTotal += goldRefund;
      tonsTotal += tonsRefund;
      domes += domeCount;
      speeds += speedCount;
      journal.push({ id, gold: +goldRefund.toFixed(1), tons: +tonsRefund.toFixed(4), domes: domeCount, speeds: speedCount, domeBefore, speedBefore });
    }
    this.setSetting('traderDomeSpeedupRollback20261220', true);
    console.log(`[migrate] traderDomeSpeedupRollback20261220: players=${players}, gold=${goldTotal.toFixed(1)}, tons=${tonsTotal.toFixed(4)}, domes=${domes}, speeds=${speeds}`);
    if (journal.length) console.log(`[migrate] traderDomeSpeedupRollback20261220 journal: ${JSON.stringify(journal)}`);
  }

  // Olegka 2026-12-05 (голос): «меч у Виталия 19874 … поставь его на меня, я у него купил».
  // Меч lightsword-114430 (родной у @Vitalik19874, 7440774580) → Олег (<ADMIN_TG_ID>).
  // Сделка прошла вне игры; в игре фиксируем одобренной заявкой reliktSales (как админ-approve).
  // Бэкап: backup-reliktSales-20261205-vitalik-sword-to-oleg.json. Идемпотентно: флаг + сверка,
  // что меч ещё у Виталия (нет одобренных продаж, лота, аренды, залога).
  _migrateVitalikSwordToOleg20261205() {
    if (this.data.settings.vitalikSwordToOleg20261205) return;
    const SLUG = 'lightsword-114430', SELLER = '7440774580', BUYER = '<ADMIN_TG_ID>';
    const r = this.data.settings.reliktSales || {};
    const requests = Array.isArray(r.requests) ? r.requests : [];
    const listings = Array.isArray(r.listings) ? r.listings : [];
    const rentals = ((this.data.settings.artifactRentals || {}).listings) || [];
    const seller = this.data.players[SELLER];
    const sold = requests.some((q) => q && q.status === 'approved' && q.slug === SLUG);
    const listed = listings.some((l) => l && l.slug === SLUG);
    const rented = rentals.some((l) => l && String(l.reliktSlug) === SLUG);
    if (!seller || !this.data.players[BUYER] || sold || listed || rented || seller.reliktPledged) {
      console.log(`[migrate] vitalikSwordToOleg20261205: пропуск (seller=${!!seller} sold=${sold} listed=${listed} rented=${rented} pledged=${!!(seller && seller.reliktPledged)})`);
    } else {
      const now = Math.floor(Date.now() / 1000);
      r.seq = (typeof r.seq === 'number' ? r.seq : 0) + 1;
      r.listings = listings;
      r.requests = requests;
      requests.push({
        id: `req_${now}_${r.seq}`, listingId: null,
        slug: SLUG, kind: 'sword', name: 'NFT Relikt — Меч',
        sellerId: SELLER, sellerName: seller.name || seller.username || 'Виталий', sellerUsername: 'Vitalik19874',
        buyerId: BUYER, buyerName: 'Olegka', buyerUsername: 'Olegka',
        priceTon: 0, status: 'approved', createdAt: now, decidedAt: now,
        note: 'Сделка вне игры, перенос по слову Олега 05.12.2026',
      });
      this.setSetting('reliktSales', r);
      console.log(`[migrate] vitalikSwordToOleg20261205: ${SLUG} ${SELLER} → ${BUYER}`);
    }
    this.setSetting('vitalikSwordToOleg20261205', true);
  }

  // Дрон 2026-12-11: «Да перепиши на Алексея» — меч lightsword-114430 Олег (<ADMIN_TG_ID>) →
  // Алексей @AnykeyAM (7220299344). Одобренная заявка reliktSales (как админ-approve), TON не двигается.
  // Бэкап: backup-reliktSales-20261211-oleg-sword-to-anykey.json. Откат: заявке поставить status=cancelled.
  // Идемпотентно: флаг + сверка, что последняя одобренная заявка по мечу — на Олега, нет лота/аренды/залога.
  _migrateOlegSwordToAnykey20261211() {
    if (this.data.settings.olegSwordToAnykey20261211) return;
    const SLUG = 'lightsword-114430', SELLER = '<ADMIN_TG_ID>', BUYER = '7220299344';
    const r = this.data.settings.reliktSales || {};
    const requests = Array.isArray(r.requests) ? r.requests : [];
    const listings = Array.isArray(r.listings) ? r.listings : [];
    const rentals = ((this.data.settings.artifactRentals || {}).listings) || [];
    const seller = this.data.players[SELLER];
    const last = requests.filter((q) => q && q.status === 'approved' && q.slug === SLUG).pop();
    const listed = listings.some((l) => l && l.slug === SLUG);
    const rented = rentals.some((l) => l && String(l.reliktSlug) === SLUG);
    if (!seller || !this.data.players[BUYER] || !last || String(last.buyerId) !== SELLER || listed || rented || seller.reliktPledged) {
      console.log(`[migrate] olegSwordToAnykey20261211: пропуск (holder=${last && last.buyerId} listed=${listed} rented=${rented})`);
    } else {
      const now = Math.floor(Date.now() / 1000);
      r.seq = (typeof r.seq === 'number' ? r.seq : 0) + 1;
      r.listings = listings;
      r.requests = requests;
      requests.push({
        id: `req_${now}_${r.seq}`, listingId: null,
        slug: SLUG, kind: 'sword', name: 'NFT Relikt — Меч',
        sellerId: SELLER, sellerName: 'Olegka', sellerUsername: 'Olegka',
        buyerId: BUYER, buyerName: 'Алексей', buyerUsername: 'AnykeyAM',
        priceTon: 0, status: 'approved', createdAt: now, decidedAt: now,
        note: 'Перенос по слову Дрона 11.12.2026',
      });
      this.setSetting('reliktSales', r);
      console.log(`[migrate] olegSwordToAnykey20261211: ${SLUG} ${SELLER} → ${BUYER} (${requests[requests.length - 1].id})`);
    }
    this.setSetting('olegSwordToAnykey20261211', true);
  }

  // Дрон 2026-12-14: «Перепиши щит с паши на Алексея» — щит moodpack-15434
  // Павел/Pavdarn «Паша» (1317239556) → Алексей @AnykeyAM (7220299344).
  // Сделка вне игры; в игре фиксируем одобренной заявкой reliktSales (как админ-approve), TON не двигается.
  // Бэкап: backup-reliktSales-20261214-pasha-shield-to-anykey.json. Откат: заявке поставить status=cancelled.
  // Идемпотентно: флаг + сверка, что последняя одобренная заявка по щиту — на Павла, нет лота/аренды/залога.
  _migratePashaShieldToAnykey20261214() {
    if (this.data.settings.pashaShieldToAnykey20261214) return;
    const SLUG = 'moodpack-15434', SELLER = '1317239556', BUYER = '7220299344';
    const r = this.data.settings.reliktSales || {};
    const requests = Array.isArray(r.requests) ? r.requests : [];
    const listings = Array.isArray(r.listings) ? r.listings : [];
    const rentals = ((this.data.settings.artifactRentals || {}).listings) || [];
    const seller = this.data.players[SELLER];
    const last = requests.filter((q) => q && q.status === 'approved' && q.slug === SLUG).pop();
    const listed = listings.some((l) => l && l.slug === SLUG);
    const rented = rentals.some((l) => l && String(l.reliktSlug) === SLUG);
    if (!seller || !this.data.players[BUYER] || !last || String(last.buyerId) !== SELLER || listed || rented || seller.reliktPledged) {
      console.log(`[migrate] pashaShieldToAnykey20261214: пропуск (holder=${last && last.buyerId} listed=${listed} rented=${rented})`);
    } else {
      const now = Math.floor(Date.now() / 1000);
      r.seq = (typeof r.seq === 'number' ? r.seq : 0) + 1;
      r.listings = listings;
      r.requests = requests;
      requests.push({
        id: `req_${now}_${r.seq}`, listingId: null,
        slug: SLUG, kind: 'shield', name: 'NFT Relikt — Щит',
        sellerId: SELLER, sellerName: (seller.name || seller.username || 'Павел'), sellerUsername: 'Pavdarn',
        buyerId: BUYER, buyerName: 'Алексей', buyerUsername: 'AnykeyAM',
        priceTon: 0, status: 'approved', createdAt: now, decidedAt: now,
        note: 'Перенос по слову Дрона 14.12.2026',
      });
      this.setSetting('reliktSales', r);
      console.log(`[migrate] pashaShieldToAnykey20261214: ${SLUG} ${SELLER} → ${BUYER} (${requests[requests.length - 1].id})`);
    }
    this.setSetting('pashaShieldToAnykey20261214', true);
  }

  // Дрон 2026-12-13 (переслал жалобу Иван🐣CoCoGram): артефакт «Apprentice Tome» продан за 1 голд,
  // продавец получил 0 из-за floor(1×0.9)=0 (баг в market-items.js / mm-items.js / mm-engine.js —
  // исправлен Math.max(1, …)). Разово возвращаем продавцу 1 голд (order 230782, продавец 5504716880).
  // Идемпотентно (флаг); бэкап: backup-itemmarket-goldfloor-20261213-ivan.json.
  _migrateItemMarketGoldFloor20261213() {
    if (this.data.settings.itemMarketGoldFloor20261213) return;
    const TID = '5504716880';
    const p = this.data.players[TID];
    if (!p || p.isBot) {
      console.log('[db] item-market-gold-floor 2026-12-13: игрок не найден — пропуск');
      this.setSetting('itemMarketGoldFloor20261213', true);
      return;
    }
    const res = { ...(p.resources || {}) };
    const before = Number(res.gold) || 0;
    res.gold = +(before + 1).toFixed(1);
    p.resources = res;
    this._writePlayer(TID);
    console.log(`[db] item-market-gold-floor 2026-12-13: ${TID} (${(p.username || p.name || '').slice(0, 20)}) gold ${before} → ${res.gold} (+1)`);
    this.setSetting('itemMarketGoldFloor20261213', true);
  }

  // Olegka 2026-12-13: покупка пака «Realm» (city_realm, 5 GRAM) поднимает Ратушу до 5
  // и выводит новичка из newbie-окна — награды выполненных, но не забранных квестов
  // новичка (рынок/мельница/лесопилка до 3, q_th_3, q_power_1000) становились «выполнены,
  // но не eligible». Разово выдаём эти награды Виктору @viksur72 (1283390418); дальше это
  // делает applyPack при каждой покупке пака. Точные суммы считаем через quests.js
  // (динамический import, чтобы не замыкать db.js ↔ quests.js). Идемпотентно (флаг).
  async _migratePackQuestGrantVictor20261213() {
    if (this.data.settings.packQuestGrantVictor20261213) return;
    const TID = '1283390418';
    const p = this.data.players[TID];
    if (!p || p.isBot) {
      console.log('[db] pack-quest-grant-victor 2026-12-13: игрок не найден — пропуск');
      this.setSetting('packQuestGrantVictor20261213', true);
      return;
    }
    try {
      const quests = await import('./quests.js');
      const buildings = this.getPlayerBuildings(TID);
      const claimed = p.questsClaimed || {};
      const resources = { ...(p.resources || {}) };
      const grant = quests.collectCompletedNewbieQuestRewards(p, buildings, resources, claimed);
      if (grant.granted.length) {
        p.resources = grant.resources;
        p.questsClaimed = grant.claimed;
        this._writePlayer(TID);
        const ids = grant.granted.map((g) => g.id).join(',');
        const sums = ['gold', 'food', 'wood', 'ore'].map((r) => {
          const delta = +(Number(grant.resources[r] || 0) - Number(resources[r] || 0)).toFixed(1);
          return `${r}:+${delta}`;
        }).join(' ');
        console.log(`[db] pack-quest-grant-victor 2026-12-13: квесты [${ids}] → ${TID} (${(p.username || p.name || '').slice(0, 20)}) ${sums}`);
      } else {
        console.log('[db] pack-quest-grant-victor 2026-12-13: выполненных незабранных квестов нет — пропуск');
      }
    } catch (e) {
      console.error('[db] pack-quest-grant-victor 2026-12-13: ошибка:', e.message);
    }
    this.setSetting('packQuestGrantVictor20261213', true);
  }

  _migrateAmmBourseEntryComp20261018() {
    if (this.data.settings.ammBourseEntryComp20261018) return;
    const PER = 5;
    const done = [];
    for (const [tid, p] of Object.entries(this.data.players)) {
      if (!p) continue;
      const n = (p.ammEntryPaid ? 1 : 0) + (p.bourseEntryPaid ? 1 : 0);
      if (!n) continue;
      const amt = PER * n;
      p.tons = +(((Number(p.tons) || 0) + amt)).toFixed(6);
      p.lockedTons = +(((Number(p.lockedTons) || 0) + amt)).toFixed(6);
      if (!Array.isArray(p.walletHistory)) p.walletHistory = [];
      p.walletHistory.push({
        type: 'admin_credit', currency: 'tons', amount: amt,
        note: 'Компенсация за вход в AMM/Биржу (компенсационный GRAM)',
        timestamp: Math.floor(Date.now() / 1000),
      });
      this._writePlayer(tid);
      done.push(`${tid}:+${amt}`);
    }
    this.setSetting('ammBourseEntryComp20261018', true);
    console.log(`[db] amm-bourse-entry-comp: ${done.length} players [${done.join(',')}]`);
  }

  _migrateStuckReliktPledge20261008() {
    if (this.data.settings.stuckReliktPledge20261008) return;
    const s = this.data.settings;
    const held = new Set();
    for (const l of ((s.bankCredits || {}).loans || [])) {
      if (!l.returned && (l.collateral || []).some((i) => i.artType === 'relikt')) held.add(String(l.borrowerId));
    }
    for (const o of ((s.privateCredits || {}).offers || [])) {
      if (o.takenBy && !o.returned && (o.collateral || []).some((i) => i.artType === 'relikt')) held.add(String(o.takenBy));
    }
    const bankHoldsRelikt = ((s.artifactRentals || {}).listings || []).some((l) => l && l.bankListing && l.artType === 'relikt');
    const fixed = [];
    if (!bankHoldsRelikt) {
      for (const p of Object.values(this.data.players)) {
        const pid = String(p.id || p.telegramId || '');
        if (!p.reliktPledged || !pid || held.has(pid)) continue;
        p.reliktPledged = false;
        const hid = p.reliktEquippedHeroPrev;
        const h = hid && p.heroes && p.heroes[hid];
        if (!p.reliktEquippedHero && h && (h.level || 0) >= 1) p.reliktEquippedHero = hid;
        p.reliktEquippedHeroPrev = null;
        this._writePlayer(pid);
        fixed.push(pid);
      }
    }
    this.setSetting('stuckReliktPledge20261008', true);
    console.log(`[db] stuck-relikt-pledge: unlocked ${fixed.length} [${fixed.join(',')}]`);
  }

  // Аренда NFT Relikt (Олег 2026-08-17): раньше арендатору в склад падал
  // синтетический «HydraNFT» вместо перехода самого реликта (слот/меч/щит/рамка).
  // Чиним данные: (1) на лотах реликтов проставляем reliktSlug/reliktKind и
  // убираем фейковый instance; (2) вырезаем фейковые HydraNFT (source
  // 'rental_relikt') из инвентарей арендаторов. Дальше переход делает оверлей
  // аренды в nft-relikt.js. Идемпотентно, флаг-гард.
  _migrateReliktRentalCleanup20260817() {
    if (this.data.settings.reliktRentalCleanup20260817) return;
    const slugFromImg = (img) => {
      const m = String(img || '').match(/\/gift\/([^/]+)\.(?:medium|small|large)\.jpg/i);
      return m ? m[1] : null;
    };
    const kindFromSlug = (slug) => (/^moodpack/i.test(String(slug || '')) ? 'shield' : 'sword');
    const r = this.data.settings.artifactRentals;
    let patched = 0;
    if (r && Array.isArray(r.listings)) {
      for (const l of r.listings) {
        if (!l || l.artType !== 'relikt') continue;
        if (!l.reliktSlug) { l.reliktSlug = slugFromImg(l.img) || (l.instance && slugFromImg(l.instance.img)); patched++; }
        if (!l.reliktKind) l.reliktKind = kindFromSlug(l.reliktSlug);
        if (l.instance) { l.instance = null; patched++; }
      }
      if (patched) this.setSetting('artifactRentals', r);
    }
    let cleaned = 0;
    for (const p of Object.values(this.data.players)) {
      if (!Array.isArray(p.artifactInventory)) continue;
      const before = p.artifactInventory.length;
      const removed = p.artifactInventory.filter((a) => a && (a.source === 'rental_relikt' || (a.rentalListingId && a.gradation === 'NFT Relikt')));
      if (!removed.length) continue;
      const removedIds = new Set(removed.map((a) => a.instanceId));
      p.artifactInventory = p.artifactInventory.filter((a) => !removed.includes(a));
      let heroesChanged = false;
      for (const hid of Object.keys(p.heroes || {})) {
        const arts = p.heroes[hid] && p.heroes[hid].artifacts;
        if (!arts) continue;
        for (const sid of Object.keys(arts)) {
          const inst = arts[sid];
          const iid = inst && (inst.instanceId || inst);
          if (removedIds.has(iid)) { delete arts[sid]; heroesChanged = true; }
        }
      }
      this._writePlayer(p.id || p.telegramId);
      cleaned += before - p.artifactInventory.length;
      if (heroesChanged) { /* heroes mutated in-place, same snapshot */ }
    }
    this.setSetting('reliktRentalCleanup20260817', true);
    console.log(`[db] relikt-rental-cleanup: ${patched} listing patches, ${cleaned} fake HydraNFT removed`);
  }

  // ─── Единый пул ускорений/куполов (Olegka 2026-08-18) ───
  // Владелец: «ускорения добычи → в ОДИН универсальный пул ускорений, и всем так
  // сделай; часы ускорения люди не видят, не отображаются». Причина невидимости —
  // неиспользованные буст-свитки/купола лежали КАРТОЧКАМИ в инвентаре, а не в
  // пуле часов. Сворачиваем ВСЕ буст-свитки (вкл. «Добычу»/production, которая
  // раньше давала отдельный ×2) в speedupTimeSec, а купола — в domeTimeSec, и
  // убираем их из инвентаря. Так остаётся одни «Часы ускорения» + «Часы купола».
  // Новые свитки (паки/награды) дальше сворачивает absorbBoostItemsIntoPools в
  // buildFullResponse. Идемпотентно (флаг-гард). dome_pack/билеты/детали/тарифы
  // не трогаем (seconds:0 или иной type).
  async _migrateUnifiedBoostPool20260818() {
    if (this.data.settings.unifiedBoostPool20260818) return;
    const { ITEM_CONFIG } = await import('./items.js');
    let players = 0, speedSec = 0, domeSec = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      if (p.isBot || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') continue;
      const inv = p.inventory;
      if (!inv || typeof inv !== 'object') continue;
      let addSpeed = 0, addDome = 0, changed = false;
      for (const [itemId, count] of Object.entries(inv)) {
        if (!count || count <= 0) continue;
        const cfg = ITEM_CONFIG[itemId];
        if (!cfg || !(cfg.seconds > 0)) continue;
        if (cfg.type === 'boost') { addSpeed += cfg.seconds * count; delete inv[itemId]; changed = true; }
        else if (cfg.type === 'dome') { addDome += cfg.seconds * count; delete inv[itemId]; changed = true; }
      }
      if (!changed) continue;
      if (addSpeed > 0) p.speedupTimeSec = Math.floor((p.speedupTimeSec || 0) + addSpeed);
      if (addDome > 0) p.domeTimeSec = Math.floor((p.domeTimeSec || 0) + addDome);
      this._writePlayer(tid);
      players++; speedSec += addSpeed; domeSec += addDome;
    }
    this.setSetting('unifiedBoostPool20260818', true);
    console.log(`[db] Unified boost pool 2026-08-18: folded scrolls→pools for ${players} players (+${Math.round(speedSec / 3600)}h speedup, +${Math.round(domeSec / 3600)}h dome)`);
  }

  // ─── Точечный фикс новичка @Doch (Olegka 2026-08-18) ───
  // Жалоба владельца: «у этой девушки не появились купола и ускорения». Игрок
  // 5999800645 создан 2026-08-13 — за сутки ДО раскатки «купол новичка 3д→месяц»
  // (2026-08-14), поэтому получил ЛЕГАСИ 3-дневный купол, который истёк 08-16, а
  // пулы ускорений/купола у неё пустые. Приводим её к текущему правилу: купол
  // новичка = 30 дней от создания + стартовые часы, чтобы обе карточки показывали
  // содержимое. Идемпотентно (флаг). Внешние CLI-правки БД running-сервер
  // затирает своей памятью — поэтому фикс делаем миграцией внутри процесса игры.
  _migrateDochNewbieDomeFix20260818() {
    if (this.data.settings.dochNewbieDomeFix20260818) return;
    const tid = '5999800645';
    const p = this.data.players[tid];
    if (p) {
      const created = p.createdAt || Math.floor(Date.now() / 1000);
      p.domeExpiresAt = created + 30 * 24 * 3600; // купол новичка = месяц (как у всех новых с 08-14)
      p.domeCooldownUntil = 0;
      p.speedupTimeSec = (p.speedupTimeSec || 0) + 5 * 3600;  // +5ч ускорений (стартовый goodwill)
      p.domeTimeSec = (p.domeTimeSec || 0) + 12 * 3600;       // +12ч купола в пуле (запасной щит)
      this._writePlayer(tid);
      console.log(`[db] Doch newbie-dome fix 2026-08-18: restored 30d dome + granted 5h speedup / 12h dome pool to ${tid}`);
    }
    this.setSetting('dochNewbieDomeFix20260818', true);
  }

  // ─── Сокровища пещеры: +8888 яиц Василиска (Oleg 2026-08-18) ───
  // Задача Олега: «в сокровища пещеры добавь ещё 8888 яиц василиска». Пул пещеры
  // показывает SYSTEM.basiliskEggs, поэтому пополняем казну Дома на 8888.
  _migrateTreasureEggsBoost8888_20260818() {
    if (this.data.settings.treasureEggsBoost8888_20260818) return;
    const sys = this.getOrCreatePlayer('SYSTEM');
    sys.basiliskEggs = Math.floor(Number(sys.basiliskEggs) || 0) + 8888;
    this._writePlayer('SYSTEM');
    this.setSetting('treasureEggsBoost8888_20260818', true);
    console.log(`[db] Treasure cave egg boost 2026-08-18: +8888 basilisk eggs to SYSTEM (now ${sys.basiliskEggs})`);
  }

  // ─── Слияние исследований в «основы» (Olegka 2026-08-19) ───
  // Владелец: «3 основных скила основы, остальное бесполезное — запихнуть всё в
  // основы». Отдельные под-исследования удалены из RESEARCH_TREE, а их эффекты
  // свёрнуты в мега-узлы (extraEffects). Здесь переносим прогресс игроков:
  //   survivor.level = max(survivor, ...свёрнутые), затем свёрнутые удаляем.
  // Берём максимум — чтобы игрок не потерял свою самую глубокую прокачку.
  _migrateResearchMerge20260819() {
    if (this.data.settings.researchMerge20260819) return;
    const MERGE = {
      farming_basics: ['efficient_extraction', 'crop_yield', 'milling', 'mill_expansion'],
      logging_basics: ['felling', 'tool_sharpening', 'sawmill_expansion'],
      mining_basics:  ['deep_mines', 'ore_enrichment', 'mine_expansion'],
      trade_routes:   ['trade_volume'],
      construction:   ['architecture', 'scientific_method', 'higher_science'],
    };
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      const research = p.research;
      if (!research || typeof research !== 'object') continue;
      let changed = false;
      for (const [survivor, folded] of Object.entries(MERGE)) {
        let maxLvl = Number(research[survivor]?.level) || 0;
        let anyFolded = false;
        for (const fid of folded) {
          if (research[fid]) {
            anyFolded = true;
            maxLvl = Math.max(maxLvl, Number(research[fid].level) || 0);
            delete research[fid];
          }
        }
        if (!anyFolded) continue;
        maxLvl = Math.min(maxLvl, 10);
        const cur = research[survivor] || (research[survivor] = { level: 0, researching: false, finishAt: null, startedAt: null });
        if ((Number(cur.level) || 0) < maxLvl) cur.level = maxLvl;
        changed = true;
      }
      if (changed) { this._writePlayer(tid); count++; }
    }
    this.setSetting('researchMerge20260819', true);
    console.log(`[db] Research merge 2026-08-19: folded sub-researches into basics for ${count} players`);
  }

  // Olegka 2026-08-19: объединить «Рост населения» + «Жилые кварталы» в один
  // (всё что про рабочих). housing свёрнут в population_growth (survivor.level = max).
  _migrateResearchMergePop20260819() {
    if (this.data.settings.researchMergePop20260819) return;
    const MERGE = {
      population_growth: ['housing'],
    };
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      const research = p.research;
      if (!research || typeof research !== 'object') continue;
      let changed = false;
      for (const [survivor, folded] of Object.entries(MERGE)) {
        let maxLvl = Number(research[survivor]?.level) || 0;
        let anyFolded = false;
        for (const fid of folded) {
          if (research[fid]) {
            anyFolded = true;
            maxLvl = Math.max(maxLvl, Number(research[fid].level) || 0);
            delete research[fid];
          }
        }
        if (!anyFolded) continue;
        maxLvl = Math.min(maxLvl, 10);
        const cur = research[survivor] || (research[survivor] = { level: 0, researching: false, finishAt: null, startedAt: null });
        if ((Number(cur.level) || 0) < maxLvl) cur.level = maxLvl;
        changed = true;
      }
      if (changed) { this._writePlayer(tid); count++; }
    }
    this.setSetting('researchMergePop20260819', true);
    console.log(`[db] Research pop merge 2026-08-19: folded housing into population_growth for ${count} players`);
  }

  // Olegka 2026-08-19 (военная волна): свернуть боевые под-исследования в мега-узлы.
  //  • swords_shields   ← броня пехоты + выносливость пехоты
  //  • composite_bows   ← лёгкая броня + выносливость лучников
  //  • war_horses       ← конская броня + выносливость кавалерии
  //  • siege_engineering← усиленные рамы + прочность осадных орудий
  //  • stone_walls      ← укреплённые ворота + инженерия рва + мастерство шипов +
  //                       мастерство башен + осадные брёвна + броня крепости
  // Прогресс сохраняется по максимуму (survivor.level = max по группе, кап 10).
  _migrateResearchMergeMil20260819() {
    if (this.data.settings.researchMergeMil20260819) return;
    const MERGE = {
      swords_shields:    ['infantry_armor', 'infantry_stamina'],
      composite_bows:    ['light_armor', 'archer_endurance'],
      war_horses:        ['horse_armor', 'cavalry_endurance'],
      siege_engineering: ['reinforced_frames', 'siege_durability'],
      stone_walls:       ['reinforced_gates', 'moat_engineering', 'spike_mastery', 'tower_expertise', 'log_engineering', 'fortress_armor'],
    };
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      const tid = String(p.id || p.telegramId || '');
      if (!tid) continue;
      const research = p.research;
      if (!research || typeof research !== 'object') continue;
      let changed = false;
      for (const [survivor, folded] of Object.entries(MERGE)) {
        let maxLvl = Number(research[survivor]?.level) || 0;
        let anyFolded = false;
        for (const fid of folded) {
          if (research[fid]) {
            anyFolded = true;
            maxLvl = Math.max(maxLvl, Number(research[fid].level) || 0);
            delete research[fid];
          }
        }
        if (!anyFolded) continue;
        maxLvl = Math.min(maxLvl, 10);
        const cur = research[survivor] || (research[survivor] = { level: 0, researching: false, finishAt: null, startedAt: null });
        if ((Number(cur.level) || 0) < maxLvl) cur.level = maxLvl;
        changed = true;
      }
      if (changed) { this._writePlayer(tid); count++; }
    }
    this.setSetting('researchMergeMil20260819', true);
    console.log(`[db] Research military merge 2026-08-19: folded sub-researches into combat mega-nodes for ${count} players`);
  }

  // Olegka 2026-08-19: компенсация Дрону (446223925) 55 TON за ранее прокачанные
  // скиллы — в КОМПЕНСАЦИОННЫЙ (несменяемый) пул. Начисляем +55 и в tons, и в
  // lockedTons: тратится в игре, но не выводится (инвариант lockedTons≤tons цел,
  // т.к. добавляем поровну). In-process, авторитетно, идемпотентно по флагу.
  _migrateDronCompensation20260819() {
    if (this.data.settings.dronComp20260819) return;
    const TID = '446223925';
    const AMOUNT = 55;
    const p = this.data.players[TID];
    if (p) {
      p.tons = +(((Number(p.tons) || 0) + AMOUNT)).toFixed(6);
      p.lockedTons = +(((Number(p.lockedTons) || 0) + AMOUNT)).toFixed(6);
      if (!Array.isArray(p.walletHistory)) p.walletHistory = [];
      p.walletHistory.push({
        type: 'admin_credit', currency: 'tons', amount: AMOUNT,
        note: 'Компенсация за ранее прокачанные скиллы (компенсационный GRAM)',
        timestamp: Math.floor(Date.now() / 1000),
      });
      this._writePlayer(TID);
      console.log(`[db] Dron compensation 2026-08-19: +${AMOUNT} compensation TON → ${TID} (tons=${p.tons}, lockedTons=${p.lockedTons})`);
    } else {
      console.log(`[db] Dron compensation 2026-08-19: player ${TID} not found, skipping`);
    }
    this.setSetting('dronComp20260819', true);
  }

  // Olegka 2026-08-20: добавить +30 TON в сокровищницу пещеры Василиска (пул
  // «Хранителя Сокровищ», настройка treasureTonPool). Пул — накопительный (растёт
  // от входов/проигрышей), поэтому просто прибавляем 30 к текущему значению.
  // In-process, авторитетно, идемпотентно по флагу (гонок с рантаймом нет — на
  // старте до приёма трафика). НЕ движение реального TON — только внутриигровой пул.
  _migrateTreasureTonPoolAdd30_20260820() {
    if (this.data.settings.treasureTonPoolAdd30_20260820) return;
    const ADD = 30;
    const cur = Number(this.data.settings.treasureTonPool);
    const base = (typeof cur === 'number' && cur >= 100) ? cur : 100; // TON_POOL_BASE=100
    const next = +(base + ADD).toFixed(4);
    this.setSetting('treasureTonPool', next);
    this.setSetting('treasureTonPoolAdd30_20260820', true);
    console.log(`[db] Treasure TON pool 2026-08-20: +${ADD} TON → ${next}`);
  }

  // Oleg 2026-08-20: «показатель бюджета системы 1000005568 TON некорректен — наш
  // реальный баланс ≤300 TON, максимум 500 на балансе Дома». SYSTEM-аккаунт нёс
  // синтетический seed ~1 млрд TON (старый market-liquidity), который раздувал
  // казну. Обнуляем seed и приводим TON-баланс казны к реальному (300 TON).
  // Дальше он живёт нормально: растёт от игровых стоков, тает от выплат.
  _migrateSystemTonBudgetReset20260820() {
    if (this.data.settings.systemTonBudgetReset20260820) return;
    const REAL_HOUSE_TON = 300;
    const sys = this.getOrCreatePlayer('SYSTEM');
    const before = Number(sys.tons) || 0;
    // Срабатываем только если виден синтетический seed (баланс аномально велик).
    if (before > 10000) {
      sys.tons = REAL_HOUSE_TON;
      this._writePlayer('SYSTEM');
      console.log(`[db] SYSTEM TON budget reset: ${before} → ${REAL_HOUSE_TON} TON (removed synthetic seed)`);
    }
    this.setSetting('systemTonBudgetReset20260820', true);
  }

  // Olegka 2026-08-20: срезаем ВСЕ депозитные проценты банка ×2 (было 1%/сут на
  // 7 дней → стало 0.5%/сут, и т.д.). Ставка фиксируется при открытии вклада,
  // поэтому уже открытые депозиты надо пересчитать: делим текущую ставку каждого
  // активного вклада на 2. Демередж-налог (>100M) НЕ трогаем — это отдельный
  // дефляционный сток, он остаётся как есть. Одноразово (флаг в settings).
  _migrateBankRatesHalve20260820() {
    if (this.data.settings.bankRatesHalve20260820) return;
    let players = 0, deposits = 0;
    for (const p of Object.values(this.data.players)) {
      if (!Array.isArray(p.bankDeposits) || p.bankDeposits.length === 0) continue;
      let changed = false;
      for (const dep of p.bankDeposits) {
        const r = Number(dep.rate);
        if (r > 0) {
          dep.rate = +(r / 2).toFixed(8);
          deposits++;
          changed = true;
        }
      }
      if (changed) { this._writePlayer(p.id || p.telegramId); players++; }
    }
    this.setSetting('bankRatesHalve20260820', true);
    console.log(`[db] Bank rates halved 2026-08-20: ${deposits} deposits across ${players} players recalculated ×0.5`);
  }

  // Olegka 2026-08-25: понижаем ВСЕ депозитные проценты банка ещё ×2 (−50% на все
  // вклады). Ставка фиксируется при открытии вклада — уже открытые депозиты
  // пересчитываем: делим текущую ставку каждого активного вклада на 2.
  // Демередж-налог этой же датой удалён полностью (см. bank.js). Одноразово (флаг).
  _migrateBankRatesHalve20260825() {
    if (this.data.settings.bankRatesHalve20260825) return;
    let players = 0, deposits = 0;
    for (const p of Object.values(this.data.players)) {
      if (!Array.isArray(p.bankDeposits) || p.bankDeposits.length === 0) continue;
      let changed = false;
      for (const dep of p.bankDeposits) {
        const r = Number(dep.rate);
        if (r > 0) {
          dep.rate = +(r / 2).toFixed(8);
          deposits++;
          changed = true;
        }
      }
      if (changed) { this._writePlayer(p.id || p.telegramId); players++; }
    }
    this.setSetting('bankRatesHalve20260825', true);
    console.log(`[db] Bank rates halved 2026-08-25: ${deposits} deposits across ${players} players recalculated ×0.5`);
  }

  // Olegka 2026-08-27: понижаем ВСЕ депозитные проценты банка ещё ×2 (−50% на все
  // вклады). Ставка фиксируется при открытии вклада — уже открытые депозиты
  // пересчитываем: делим текущую ставку каждого активного вклада на 2. Одноразово (флаг).
  _migrateBankRatesHalve20260827() {
    if (this.data.settings.bankRatesHalve20260827) return;
    let players = 0, deposits = 0;
    for (const p of Object.values(this.data.players)) {
      if (!Array.isArray(p.bankDeposits) || p.bankDeposits.length === 0) continue;
      let changed = false;
      for (const dep of p.bankDeposits) {
        const r = Number(dep.rate);
        if (r > 0) {
          dep.rate = +(r / 2).toFixed(8);
          deposits++;
          changed = true;
        }
      }
      if (changed) { this._writePlayer(p.id || p.telegramId); players++; }
    }
    this.setSetting('bankRatesHalve20260827', true);
    console.log(`[db] Bank rates halved 2026-08-27: ${deposits} deposits across ${players} players recalculated ×0.5`);
  }

  // Olegka 2026-08-30: РАЗВОРОТ депозитных ставок (голд стал дефицитен). Поднимаем
  // все депозитные проценты банка ×3.2 (7-дн. 0.125%/сут → 0.4%/сут, см. bank.js
  // BANK_RATES). Ставка фиксируется при открытии вклада — уже открытые депозиты
  // пересчитываем: умножаем текущую ставку каждого активного вклада на 3.2, чтобы
  // старые вкладчики сразу получали новую (повышенную) ставку. Одноразово (флаг).
  _migrateBankRatesRaise20260830() {
    if (this.data.settings.bankRatesRaise20260830) return;
    let players = 0, deposits = 0;
    for (const p of Object.values(this.data.players)) {
      if (!Array.isArray(p.bankDeposits) || p.bankDeposits.length === 0) continue;
      let changed = false;
      for (const dep of p.bankDeposits) {
        const r = Number(dep.rate);
        if (r > 0) {
          dep.rate = +(r * 3.2).toFixed(8);
          deposits++;
          changed = true;
        }
      }
      if (changed) { this._writePlayer(p.id || p.telegramId); players++; }
    }
    this.setSetting('bankRatesRaise20260830', true);
    console.log(`[db] Bank rates raised 2026-08-30: ${deposits} deposits across ${players} players recalculated ×3.2`);
  }

  // Возврат ставок по Бинарке (ЗАДАЧА ОЛЕГА 2026-08-31 «сделай её честной, верни тем кому
  // срезал выигрыши за 12ч»): 2026-08-30 была задеплоена катировка-срез закрытия против
  // игрока (closeQuoteSkew) — она откачена. Реальные цены закрытия в истории не хранятся,
  // поэтому точно вычленить именно перевёрнутые ставки нельзя; чтобы гарантированно сделать
  // целыми всех, кому мог урезать выигрыш, возвращаю ПОЛНЫЙ размер ставки по ВСЕМ проигранным
  // ЗОЛОТЫМ ставкам за окно ~12ч (из логов [binary] settle). Без loot-skim. Идемпотентно.
  _migrateBinaryFairRefund20260831() {
    if (this.data.settings.binaryFairRefund20260831) return;
    const REFUNDS = {
      '866564269':  16053591, // 5959811 + 1000000 + 9093780
      '8292491213':  5204849,
      '8881974638':  5407774,
      '5943995738': 12750000, // 10000000 + 2750000
      '8606001342':  5408774,
      '8848764530':  5407388,
      '7612326816':      524, // 107 + 107 + 310
      '446223925':  10000000,
    };
    let credited = 0, total = 0;
    for (const [tid, amount] of Object.entries(REFUNDS)) {
      const p = this.data.players[tid];
      if (!p) { console.log(`[db] Binary fair refund 2026-08-31: player ${tid} not found, skipping`); continue; }
      const pr = { ...(p.resources || {}) };
      pr.gold = +(((Number(pr.gold) || 0) + amount)).toFixed(1);
      p.resources = pr;
      this._writePlayer(tid);
      credited++; total += amount;
      console.log(`[db] Binary fair refund 2026-08-31: +${amount} gold → ${tid} (gold=${pr.gold})`);
    }
    this.setSetting('binaryFairRefund20260831', true);
    console.log(`[db] Binary fair refund 2026-08-31: done, ${credited} players, ${total} gold total returned`);
  }

  // ─── Inventory migration ───

  // Grant +3000 wood / +2000 ore ONCE to every presale-chest buyer who has no warehouse yet,
  // so they can build the warehouse and open their chests (Oleg 28.08.2026). Idempotent via flag.
  _migratePresaleBuildResources() {
    if (this.data.settings.presaleBuildRes20260828) return;
    const withWarehouse = new Set();
    for (const b of Object.values(this.data.buildings || {})) {
      if (b && b.type === 'warehouse') withWarehouse.add(String(b.playerId || b.player_id || ''));
    }
    let n = 0;
    for (const p of Object.values(this.data.players)) {
      if (!p || p.isBot) continue;
      const pid = String(p.id || p.telegramId || '');
      if (!pid) continue;
      const bought = p.presaleChestsGranted && typeof p.presaleChestsGranted === 'object' && Object.keys(p.presaleChestsGranted).length;
      if (!bought) continue;
      if (withWarehouse.has(pid)) continue;
      if (!p.resources) p.resources = { gold: 0, food: 0, ore: 0, wood: 0 };
      p.resources.wood = +(((Number(p.resources.wood) || 0)) + 3000).toFixed(1);
      p.resources.ore = +(((Number(p.resources.ore) || 0)) + 2000).toFixed(1);
      this._writePlayer(pid);
      n++;
      console.log(`[presale-build-res] ${pid} +3000 wood +2000 ore (bought chest, no warehouse)`);
    }
    this.setSetting('presaleBuildRes20260828', true);
    console.log(`[presale-build-res] migration done: ${n} buyers granted build resources`);
  }

  _migrateInventory() {
    if (this.data.settings.inventoryMigrated) return;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      let changed = false;
      if (!p.inventory) { p.inventory = {}; changed = true; }
      if (p.productionBoost === undefined) { p.productionBoost = null; changed = true; }
      if (changed) { this._writePlayer(p.id || p.telegramId); count++; }
    }
    this.setSetting('inventoryMigrated', true);
    console.log(`[db] Inventory migration: ${count} players updated`);
  }

  _migratePacks() {
    if (this.data.settings.packsMigrated) return;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      if (!p.purchasedPacks) {
        p.purchasedPacks = {};
        this._writePlayer(p.id || p.telegramId);
        count++;
      }
    }
    this.setSetting('packsMigrated', true);
    console.log(`[db] Packs migration: ${count} players updated`);
  }

  _migrateAmbassadorBonuses() {
    if (this.data.settings.ambassadorBonusMigrated) return;
    let count = 0;
    for (const p of Object.values(this.data.players)) {
      if (p.ambassadorReferred) continue;
      if (!p.referredBy) continue;
      const referrer = this.data.players[p.referredBy];
      if (!referrer?.ambassador) continue;

      const tid = p.id || p.telegramId;
      this._applyAmbassadorBonuses(p, tid, referrer);
      this._writePlayer(tid);
      count++;
    }
    this.setSetting('ambassadorBonusMigrated', true);
    if (count > 0) {
      console.log(`[db] Ambassador bonus migration: ${count} existing referrals retroactively received hero + herohouse + resources`);
    }
  }

  // ─── Player methods ───

  getPlayer(telegramId) {
    return this.data.players[telegramId] || null;
  }

  createPlayer(telegramId, username, referredBy, overrides = {}) {
    const safeRef = (referredBy && referredBy !== telegramId) ? referredBy : null;
    const referrer = safeRef ? this.data.players[safeRef] : null;
    const isAmbassadorReferred = !!(referrer?.ambassador);

    const baseResources = { ...BETA_START_RESOURCES };
    let baseInventory = {};
    let baseHeroes = {};
    if (isAmbassadorReferred) {
      baseResources.gold = (baseResources.gold || 0) + 200;
      baseResources.food = (baseResources.food || 0) + 500;
      baseResources.wood = (baseResources.wood || 0) + 300;
      baseResources.ore = (baseResources.ore || 0) + 200;
      baseInventory = { dome_4h: 2, boost_all_5m: 3 };
      baseHeroes = { hero_food: { level: 1, upgrading: false, finishAt: null, startedAt: null } };
    }

    const player = {
      id: telegramId,
      telegramId,
      username: username || '',
      tons: BETA_START_TONS,
      resources: baseResources,
      lootVault: { gold: 0, food: 0, wood: 0, ore: 0 }, // «Склад грабежа» (Olegka 2026-08-14): 20% всех поступлений копится тут, отсюда же грабят при проигрыше в PvP
      walletAddress: null,
      walletHistory: [],
      research: {},
      researchSlots: { laboratory: 1, forge: 1 },
      heroes: baseHeroes,
      troops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
      training: {},
      referredBy: safeRef,
      referralCount: 0,
      referralTonEarned: 0,
      referralResEarned: {},
      domeExpiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, // newbie dome: 1 month (Oleg 2026-08-14)
      lastCollectedAt: Math.floor(Date.now() / 1000),
      createdAt: Math.floor(Date.now() / 1000),
      inventory: baseInventory,
      productionBoost: null,
      speedupTimeSec: 0,   // pool of speed-up time (replaces speed-up scrolls, 2026-08-05)
      domeTimeSec: 0,      // pool of dome/shield time (replaces dome scrolls)
      lastDropCheckAt: Math.floor(Date.now() / 1000),
      purchasedPacks: {},
      purchasedTariffs: {},
      ambassadorReferred: isAmbassadorReferred,
      clanId: null,
      artifactInventory: [],
      // 2026-08-14 (Oleg): «Демо больше нет — сразу человек начинает играть».
      // New accounts are NEVER in demo: they start as full players with the
      // starter seed (townhall/hut/market/herohouse + resources) applied on
      // their first /game sync. `demoSeeded` still guards that one-time seed so
      // it isn't re-applied; it no longer has anything to do with a demo lock.
      demo: false,
      demoSeeded: false,
      ...overrides,
    };
    this.data.players[telegramId] = player;
    this._writePlayer(telegramId);

    if (safeRef && referrer) {
      referrer.referralCount = (referrer.referralCount || 0) + 1;
      this._writePlayer(safeRef);
    }

    if (isAmbassadorReferred) {
      this.addBuilding(telegramId, 'herohouse', 99, { level: 2 });
      console.log(`[amb-ref] New player ${username || telegramId} referred by ambassador ${referrer.username || safeRef} — herohouse lv2 + hero_food + welcome bonus applied`);
    }

    return player;
  }

  // One-shot import of a single player from a prod snapshot.
  // Triggered by telegramAuth middleware on the very first real request
  // from a user. Handles two situations:
  //   1) no record on beta at all
  //   2) record exists but is an empty placeholder (no buildings, not yet
  //      imported) — happens when another code path (referral binding,
  //      market maker, long-poll bot, etc.) created the row before the
  //      user opened the mini-app for the first time.
  // Safe to call multiple times: the snapshot row is deleted after a
  // successful import so it can't overwrite live beta data.
  async tryImportFromSnapshot(telegramId, username) {
    if (!this.pool) return false;
    if (!telegramId) return false;
    const existing = this.data.players[telegramId];
    if (existing) {
      if (existing.betaImportedFromProd) return false;
      const hasBuildings = Object.values(this.data.buildings || {})
        .some(b => b.playerId === telegramId);
      if (hasBuildings) return false;
      // Fall through: treat as placeholder and overwrite with snapshot.
    }
    let snap;
    try {
      const r = await this.pool.query(
        'SELECT data FROM snapshot_players WHERE id = $1 LIMIT 1',
        [String(telegramId)]
      );
      if (!r.rowCount) return false;
      snap = r.rows[0].data || {};
    } catch {
      return false;
    }

    // Sanitize: keep everything game-related, drop state that wouldn't make
    // sense on beta.
    snap.id = telegramId;
    snap.telegramId = telegramId;
    if (username) snap.username = username;
    snap.clanId = null;
    snap.betaImportedFromProd = true;
    snap.betaImportedAt = Math.floor(Date.now() / 1000);
    // Never let prod's money-flow state leak into the beta runtime.
    snap.walletHistory = [];
    if (typeof snap.tons !== 'number' || isNaN(snap.tons)) snap.tons = 0;

    this.data.players[telegramId] = snap;
    this._writePlayer(telegramId);

    try {
      const br = await this.pool.query(
        'SELECT id, data FROM snapshot_buildings WHERE player_id = $1',
        [String(telegramId)]
      );
      let maxBId = this.data.nextBuildingId;
      for (const row of br.rows) {
        const b = row.data || {};
        b.id = row.id;
        b.playerId = telegramId;
        this.data.buildings[row.id] = b;
        this._writeBuilding(row.id);
        if (row.id >= maxBId) maxBId = row.id + 1;
      }
      if (maxBId > this.data.nextBuildingId) {
        this.data.nextBuildingId = maxBId;
        this._writeMeta('nextBuildingId', this.data.nextBuildingId);
      }
    } catch (e) {
      console.error(`[beta-import] buildings error for ${telegramId}:`, e.message);
    }

    // Pull this player's troops out of every clan siege pool and add them
    // back to personal troops. On beta clanId is reset to null, so without
    // this step any troops the player deposited into a clan pool on prod
    // would be invisible and un-withdrawable.
    try {
      const sidKeys = Object.keys(this.data.settings || {})
        .filter(k => k.startsWith('siegePool_'));
      const added = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
      let touchedPools = 0;
      for (const key of sidKeys) {
        const pool = this.data.settings[key];
        const contrib = pool?.contributors?.[String(telegramId)];
        if (!contrib) continue;
        const ct = contrib.troops || {};
        for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) {
          const n = Math.max(0, Math.floor(Number(ct[t]) || 0));
          added[t] += n;
          if (pool.totalTroops) {
            pool.totalTroops[t] = Math.max(0, (pool.totalTroops[t] || 0) - n);
          }
        }
        delete pool.contributors[String(telegramId)];
        this._writeSetting(key);
        touchedPools++;
      }
      const totalAdded = added.infantry + added.archers + added.cavalry + added.catapults;
      if (totalAdded > 0) {
        const player = this.data.players[telegramId];
        if (!player.troops) player.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
        for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) {
          player.troops[t] = (player.troops[t] || 0) + added[t];
        }
        this._writePlayer(telegramId);
        console.log(`[beta-import] ${telegramId}: pulled ${totalAdded} troops from ${touchedPools} clan pool(s) (inf=${added.infantry} arc=${added.archers} cav=${added.cavalry} cat=${added.catapults})`);
      }
    } catch (e) {
      console.error(`[beta-import] pool-troops error for ${telegramId}:`, e.message);
    }

    // Make sure imported troops don't get locked out of training by barracks
    // cap. Prod players often carry armies far larger than the cap derived
    // from their barracks level (cap = batchPerLevel[lvl-1] * 20). Without a
    // personal cap the /train endpoint would reject any training because
    // currentTroopCount >= effectiveCap. Set personalTroopCap = troops*1.3.
    try {
      const player = this.data.players[telegramId];
      const tr = player.troops || {};
      // batchPerLevel mirrored from server/troops.js TROOP_CONFIG.
      const batchByType = {
        infantry:  [5, 10, 15, 25, 50],
        archers:   [4, 8, 12, 20, 40],
        cavalry:   [3, 6, 10, 16, 30],
        catapults: [2, 4, 6, 10, 20],
      };
      const bldList = Object.values(this.data.buildings || {})
        .filter(b => b.playerId === telegramId);
      const lvlByType = {};
      for (const t of Object.keys(batchByType)) {
        const b = bldList.find(x => x.type === t);
        lvlByType[t] = b ? (b.level || 0) : 0;
      }
      const cap = player.personalTroopCap && typeof player.personalTroopCap === 'object'
        ? { ...player.personalTroopCap } : {};
      let touched = false;
      for (const t of Object.keys(batchByType)) {
        const count = Math.floor(Number(tr[t]) || 0);
        const lvl = lvlByType[t] || 0;
        const batch = lvl > 0
          ? batchByType[t][Math.min(lvl - 1, batchByType[t].length - 1)]
          : 0;
        const barracksCap = batch * 20;
        if (count > barracksCap) {
          const newCap = Math.max(cap[t] || 0, Math.ceil(count * 1.3));
          if (newCap !== cap[t]) {
            cap[t] = newCap;
            touched = true;
          }
        }
      }
      if (touched) {
        player.personalTroopCap = cap;
        this._writePlayer(telegramId);
        console.log(`[beta-import] ${telegramId}: set personalTroopCap=${JSON.stringify(cap)} (army exceeds barracks cap)`);
      }
    } catch (e) {
      console.error(`[beta-import] cap-fix error for ${telegramId}:`, e.message);
    }

    // Remove from snapshot so the import is strictly one-shot.
    this._pg('DELETE FROM snapshot_players WHERE id = $1', [String(telegramId)]);
    this._pg('DELETE FROM snapshot_buildings WHERE player_id = $1', [String(telegramId)]);

    return true;
  }

  getOrCreatePlayer(telegramId, username, referredBy) {
    let p = this.getPlayer(telegramId);
    // «Забытый» аккаунт вернулся (ЗАДАЧА ОЛЕГА 2026-08-28): система забыла брошенную
    // регистрацию, но игрок перезапустил бота/зашёл снова → это считается НОВЫМ входом.
    // Снимаем флаг забвения и обнуляем «возраст» аккаунта: новый createdAt, свежий
    // купол новичка на месяц, сброс таймеров сбора — он снова НОВИЧОК. Не разрушительно:
    // стартовый сид (ратуша/хижина/рынок) остаётся, ресурсы и так были 0.
    if (p && p.forgotten) {
      const nowSec = Math.floor(Date.now() / 1000);
      delete p.forgotten;
      delete p.forgottenAt;
      p.rejoinedAt = nowSec;
      p.createdAt = nowSec;
      p.domeExpiresAt = nowSec + 30 * 24 * 3600;
      p.lastCollectedAt = nowSec;
      p.lastDropCheckAt = nowSec;
      this._writePlayer(telegramId);
      console.log(`[forgotten] ${telegramId} (${(username || p.username || '').slice(0, 24)}) вернулся → считаем новой регистрацией (флаг забвения снят, новичок на 30д)`);
    }
    if (!p) {
      p = this.createPlayer(telegramId, username, referredBy);
    } else if (referredBy && !p.referredBy && referredBy !== telegramId) {
      const referrer = this.getPlayer(referredBy);
      if (referrer) {
        p.referredBy = referredBy;
        referrer.referralCount = (referrer.referralCount || 0) + 1;

        if (referrer.ambassador && !p.ambassadorReferred) {
          this._applyAmbassadorBonuses(p, telegramId, referrer);
        }

        this._writePlayer(telegramId);
        this._writePlayer(referredBy);
        console.log(`[REF] Late referral bind: ${telegramId} -> ${referredBy}${referrer.ambassador ? ' (ambassador bonuses applied)' : ''}`);
      }
    }
    let patched = false;
    // Keep the display name fresh: the name is captured once at creation, so a
    // player who later renames themselves on Telegram would otherwise keep the
    // stale name forever. Refresh it when a non-empty, changed name is supplied.
    // usernameLocked: a manual nickname override set by an admin. When present,
    // never overwrite the name with the (auto-refreshing) Telegram display name.
    if (!p.usernameLocked && username && String(username).trim() && username !== p.username) {
      p.username = String(username).trim();
      patched = true;
    }
    if (!p.research) { p.research = {}; patched = true; }
    if (!p.researchSlots) { p.researchSlots = { laboratory: 1, forge: 1 }; patched = true; }
    if (!p.heroes) { p.heroes = {}; patched = true; }
    if (!p.troops) { p.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }; patched = true; }
    if (!p.training) { p.training = {}; patched = true; }
    if (p.referralCount === undefined) { p.referralCount = 0; patched = true; }
    if (p.referralTonEarned === undefined) { p.referralTonEarned = 0; patched = true; }
    if (!p.walletHistory) { p.walletHistory = []; patched = true; }
    if (p.walletAddress === undefined) { p.walletAddress = null; patched = true; }
    if (patched) this._writePlayer(telegramId);
    return p;
  }

  // 💀→🏰 «Начать заново с чистого листа» (ЗАДАЧА ОЛЕГА 2026-08-28, photo «Game
  // Over»): у кого королевство разбили в щепки по ивенту Руин (флаг ruinRazed)
  // при входе видит вечный экран Game Over и НЕ может перезарегистрироваться —
  // тот же аккаунт грузится снова с razed-флагом. Этот метод сбрасывает игровой
  // прогресс к состоянию НОВИЧКА (город/армия/герои/исследования/инвентарь), но
  // НЕ трогает реальные деньги и связи: TON-баланс, кошелёк, рефералку, NFT/
  // Реликт/Скинбокс/Драгоценности, купленные паки. Стартовый сид (ратуша/хижина/
  // рынок + стартовые ресурсы) навешивает вызывающий через seedDemoPlayer().
  // Возвращает true, если сброс выполнен.
  restartRazedPlayer(telegramId) {
    const p = this.data.players[telegramId];
    if (!p) return false;
    const nowSec = Math.floor(Date.now() / 1000);

    // 1) Снести ВСЕ здания игрока (память + Postgres) — город строится заново.
    const bIds = Object.keys(this.data.buildings)
      .filter((id) => this.data.buildings[id].playerId === telegramId);
    for (const id of bIds) {
      delete this.data.buildings[id];
      this._pg('DELETE FROM buildings WHERE id = $1', [id]);
    }

    // 2) Обнулить игровой прогресс. Деньги/кошелёк/рефералку/NFT НЕ трогаем.
    p.resources = { gold: 0, food: 0, ore: 0, wood: 0 };
    p.lootVault = { gold: 0, food: 0, wood: 0, ore: 0 };
    p.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
    p.training = {};
    p.heroes = {};
    p.research = {};
    p.researchSlots = { laboratory: 1, forge: 1 };
    p.inventory = {};
    p.productionBoost = null;
    p.speedupTimeSec = 0;
    p.domeTimeSec = 0;
    p.personalTroopCap = {};

    // 3) Снять флаги «конца игры» / забвения, освежить возраст и купол новичка.
    delete p.ruinRazed;
    delete p.ruinForgotten;
    delete p.ruinHitCount;
    delete p.ruinDropTarget;
    delete p.forgotten;
    delete p.forgottenAt;
    p.winterAbandoned = null;
    p.createdAt = nowSec;
    p.rejoinedAt = nowSec;
    p.domeExpiresAt = nowSec + 30 * 24 * 3600; // свежий купол новичка на месяц
    p.lastCollectedAt = nowSec;
    p.lastDropCheckAt = nowSec;

    // 4) Разоружить стартовый сид, чтобы он навесился заново.
    p.demoSeeded = false;
    p.demo = false;

    this._writePlayer(telegramId);
    console.log(`[restart] ${telegramId} (${String(p.username || '').slice(0, 24)}) начал заново с чистого листа (razed-флаг снят, прогресс обнулён, TON/кошелёк/рефералка сохранены)`);
    return true;
  }

  // «Склад грабежа»: имеет ли игрок вообще право на ским (не бот/npc/система и
  // НЕ под куполом новичка). Новичок под куполом (Olegka 2026-08-15): пока
  // игрок под куполом — 0% скима. Olegka 2026-08-24: купол держится весь месяц,
  // даже если новичок вышел в PvP — как в newbieShielded() (battle.js).
  lootVaultSkimEligible(telegramId, player) {
    const p = player || this.data.players[telegramId];
    if (!p) return false;
    const tid = String(telegramId);
    if (tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM' || p.isBot) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    const underNewbieDome = p.createdAt
      && (nowSec - p.createdAt) < LOOT_NEW_ACCT_NO_VAULT_SEC;
    return !underNewbieDome;
  }

  updatePlayer(telegramId, updates) {
    const player = this.data.players[telegramId];
    if (!player) return null;
    // «Склад грабежа» (Olegka 2026-08-14): часть ЛЮБЫХ поступающих ресурсов
    // (покупки, награды, PvP — не важно откуда) уводим в отдельный
    // player.lootVault. Именно оттуда потом грабят при проигрыше в PvP, а не
    // с основного баланса. Ловим прирост по дельте старое→новое; списания
    // (ресурс уменьшился) не трогаем. Опт-аут через updates._noLootSkim.
    // Ставка по умолчанию — 1% (LOOT_VAULT_SKIM_RATE); доход из пула добычи/
    // производства идёт с 20% ставкой (updates._lootSkimRate = 0.20, см.
    // routes/game.js). Пул кредитуется мутацией player.resources на месте,
    // поэтому 20% там скимится явно и приходит сюда уже с _noLootSkim.
    if (updates && updates.resources && !updates._noLootSkim) {
      const skimRate = (typeof updates._lootSkimRate === 'number') ? updates._lootSkimRate : LOOT_VAULT_SKIM_RATE;
      if (skimRate > 0 && this.lootVaultSkimEligible(telegramId, player)) {
        const oldRes = player.resources || {};
        const vaultBase = updates.lootVault !== undefined ? updates.lootVault : (player.lootVault || {});
        const vault = { gold: 0, food: 0, wood: 0, ore: 0, ...vaultBase };
        let vaultChanged = false;
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const before = Number(oldRes[r]) || 0;
          const after = Number(updates.resources[r]);
          if (!Number.isFinite(after)) continue;
          const gain = after - before;
          if (gain > 0) {
            const cut = Math.floor(gain * skimRate * 10) / 10;
            if (cut > 0) {
              updates.resources[r] = +(after - cut).toFixed(1);
              vault[r] = +((vault[r] || 0) + cut).toFixed(1);
              vaultChanged = true;
            }
          }
        }
        if (vaultChanged) updates.lootVault = vault;
      }
    }
    if (updates && updates._noLootSkim !== undefined) delete updates._noLootSkim; // служебный флаг, не хранить на игроке
    if (updates && updates._lootSkimRate !== undefined) delete updates._lootSkimRate; // служебный флаг, не хранить на игроке
    Object.assign(player, updates);
    // База распада излишков (Дрон 2026-10-05): снимок баланса на момент сбора — распад
    // (calculatePendingResources) считается только от него, не от более поздних поступлений.
    if (updates && updates.lastCollectedAt !== undefined) {
      const r = player.resources || {};
      player.decayBase = { gold: Number(r.gold) || 0, food: Number(r.food) || 0, wood: Number(r.wood) || 0, ore: Number(r.ore) || 0 };
    }
    if (typeof player.tons === 'number' && player.tons < 0 && !player._allowNegativeTons) {
      console.warn(`[db] WARN: negative tons ${player.tons} for ${telegramId}, clamping to 0`);
      player.tons = 0;
    }
    if (player.tons !== undefined && (player.tons === null || isNaN(player.tons))) {
      console.warn(`[db] WARN: invalid tons ${player.tons} for ${telegramId}, resetting to 0`);
      player.tons = 0;
    }
    // Неснимаемый компенсационный пул TON (Olegka 2026-08-16): часть player.tons,
    // которую НЕЛЬЗЯ вывести на кошелёк/перевести, но которой можно расплачиваться
    // в игре (герои, исследования, улучшения, покупка голды, казино и т.п.).
    // Держим инвариант 0 <= lockedTons <= tons здесь, в единой точке записи баланса:
    //  • любое СПИСАНИЕ tons ниже брони автоматически уменьшает бронь → значит
    //    бонус тратится в игре (spend-then-gain корректно, т.к. кламп на каждую запись);
    //  • любое ПОПОЛНЕНИЕ tons (депозит/выигрыш) бронь НЕ увеличивает → эти TON выводимы.
    // Вывод/xfer гейтятся по (tons - lockedTons) в routes/wallet.js.
    if (player.lockedTons !== undefined) {
      let lt = Number(player.lockedTons) || 0;
      const t = Number(player.tons) || 0;
      if (lt < 0) lt = 0;
      if (lt > t) lt = t;
      player.lockedTons = +lt.toFixed(6);
    }
    this._writePlayer(telegramId);
    return player;
  }

  // «Забытые» аккаунты (ЗАДАЧА ОЛЕГА 2026-08-28): брошенные one-tap регистрации,
  // которые НИКОГДА не играли (только стартовый сид, 0 TON, без покупок/рефералов/
  // клана/истории). Их «забывает» система: они исключены из ВСЕХ игровых перечислений
  // (лидерборды, поиск соперника PvP, начисления банка/армии/экономики, счётчики) —
  // игра «летает», в списках только настоящие королевства. Флаг обратим: getPlayer()
  // по id их всё ещё возвращает, а при повторном заходе getOrCreatePlayer() снимает
  // флаг и считает их НОВОЙ регистрацией (см. ниже). Значение — off-balance-free:
  // никаких TON/ресурсов не трогаем, только видимость.
  static isForgotten(p) {
    return !!(p && p.forgotten);
  }

  getAllPlayers() {
    return Object.values(this.data.players).filter(p => !DB.isForgotten(p));
  }

  // Сырое перечисление ВКЛЮЧАЯ забытых — для обслуживания/миграций/точных подсчётов.
  getAllPlayersRaw() {
    return Object.values(this.data.players);
  }

  getPlayerReferrals(playerId) {
    return Object.values(this.data.players)
      .filter(p => p.referredBy === playerId)
      .map(p => ({ id: p.id, username: p.username, createdAt: p.createdAt }));
  }

  // Find a player by Telegram username (case-insensitive, ignores leading "@").
  // Returns the first match or null. Used by the self-service "change referrer" flow.
  findPlayerByUsername(name) {
    const q = String(name || '').trim().replace(/^@+/, '').toLowerCase();
    if (!q) return null;
    for (const p of Object.values(this.data.players)) {
      if (!p) continue;
      const u = String(p.username || '').toLowerCase();
      if (u && u === q) return p;
    }
    return null;
  }

  _applyAmbassadorBonuses(player, telegramId, referrer) {
    player.ambassadorReferred = true;
    if (!player.resources) player.resources = {};
    if (faucetOpen('referral_res')) { // РАЗДАЧИ-1212
      player.resources.gold = (player.resources.gold || 0) + 200;
      player.resources.food = (player.resources.food || 0) + 500;
      player.resources.wood = (player.resources.wood || 0) + 300;
      player.resources.ore = (player.resources.ore || 0) + 200;
    }

    if (!player.inventory) player.inventory = {};
    player.inventory.dome_4h = (player.inventory.dome_4h || 0) + 2;
    player.inventory.boost_all_5m = (player.inventory.boost_all_5m || 0) + 3;

    if (!player.heroes) player.heroes = {};
    if (!player.heroes.hero_food) {
      player.heroes.hero_food = { level: 1, upgrading: false, finishAt: null, startedAt: null };
    }

    const herohouse = Object.values(this.data.buildings)
      .find(b => b.playerId === telegramId && b.type === 'herohouse');
    if (!herohouse) {
      this.addBuilding(telegramId, 'herohouse', 99, { level: 2 });
    } else if (herohouse.level < 2) {
      herohouse.level = 2;
      this._writeBuilding(herohouse.id);
    }

    console.log(`[amb-ref] Ambassador bonuses applied to existing player ${player.username || telegramId} (referrer: ${referrer.username || referrer.id})`);
  }

  // ─── Building methods ───

  getPlayerBuildings(telegramId) {
    return Object.values(this.data.buildings)
      .filter((b) => b.playerId === telegramId)
      .sort((a, b) => a.position - b.position);
  }

  addBuilding(telegramId, type, position, overrides = {}) {
    const id = this.data.nextBuildingId++;
    const now = Math.floor(Date.now() / 1000);
    const building = {
      id,
      playerId: telegramId,
      type,
      level: 1,
      position,
      createdAt: now,
      upgradingTo: null,
      upgradeStartedAt: null,
      upgradeFinishAt: null,
    };
    if (type === 'hut' || type === 'townhall') {
      building.population = 1;
      building.lastPopulationUpdate = now;
    }
    if (type === 'mill' || type === 'sawmill' || type === 'mine') {
      building.workers = 0;
    }
    if (type === 'fortress') {
      building.fortressData = { moat: 0, spikes: 0, towers: 0, catapult_towers: 0, logs: 0, garrisonedArchers: 0, garrisonedCatapults: 0, subUpgrading: null };
    }
    Object.assign(building, overrides);
    this.data.buildings[id] = building;
    this._writeBuilding(id);
    this._writeMeta('nextBuildingId', this.data.nextBuildingId);
    return building;
  }

  getBuilding(id) {
    return this.data.buildings[id] || null;
  }

  updateBuilding(id, updates) {
    const building = this.data.buildings[id];
    if (!building) return null;
    Object.assign(building, updates);
    this._writeBuilding(id);
    return building;
  }

  getAllBuildings() {
    return Object.values(this.data.buildings);
  }

  // ─── Market orders ───

  createOrder(playerId, pair, amount, pricePerUnit, originalAmount, expiresAt) {
    const id = this.data.nextOrderId++;
    const createdAt = Math.floor(Date.now() / 1000);
    const ttlSec = Math.max(3600, parseInt(process.env.MARKET_ORDER_TTL_SEC || '86400', 10) || 86400);
    const order = {
      id,
      playerId,
      pair,
      amount,
      pricePerUnit,
      ...(originalAmount != null && originalAmount !== amount ? { originalAmount } : {}),
      createdAt,
      expiresAt: expiresAt ?? (createdAt + ttlSec),
      status: 'active',
    };
    this.data.orders[id] = order;
    this._writeOrder(id);
    this._writeMeta('nextOrderId', this.data.nextOrderId);
    return order;
  }

  getOrder(id) {
    return (this.data.orders || {})[id] || null;
  }

  getActiveOrders(pair) {
    // Item-market orders (kind === 'item') share the same store/table but are
    // intentionally invisible to the resource market, expiry poller and daily
    // reset — they have no resource `pair` and are refunded differently.
    // Buy orders (side === 'buy', i.e. bids that escrow the quote currency)
    // are ALSO excluded here so every existing sell-side consumer (stats,
    // burn/expiry poller, daily-reset, MM engine, admin bulk-buy) keeps
    // operating only on sell listings. Use getActiveBuyOrders() for bids.
    return Object.values(this.data.orders || {})
      .filter((o) => o.status === 'active' && o.kind !== 'item' && o.side !== 'buy' && (!pair || o.pair === pair))
      .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  }

  // Active buy orders (bids). Best bid first → highest price per unit.
  getActiveBuyOrders(pair) {
    return Object.values(this.data.orders || {})
      .filter((o) => o.status === 'active' && o.kind !== 'item' && o.side === 'buy' && (!pair || o.pair === pair))
      .sort((a, b) => b.pricePerUnit - a.pricePerUnit);
  }

  // Buy order (bid): buyer escrows `escrow` of the quote currency
  // (gold for *_gold pairs, TON for gold_ton) up front. Sellers fill it by
  // delivering the sell resource; remaining escrow is refunded on cancel.
  createBuyOrder(playerId, pair, amount, pricePerUnit, escrow, escrowCurrency) {
    const id = this.data.nextOrderId++;
    const createdAt = Math.floor(Date.now() / 1000);
    const order = {
      id,
      side: 'buy',
      playerId,
      pair,
      amount,
      originalAmount: amount,
      pricePerUnit,
      escrow,
      escrowCurrency,
      createdAt,
      status: 'active',
    };
    this.data.orders[id] = order;
    this._writeOrder(id);
    this._writeMeta('nextOrderId', this.data.nextOrderId);
    return order;
  }

  getPlayerOrders(playerId) {
    return Object.values(this.data.orders || {})
      .filter((o) => o.playerId === playerId && o.kind !== 'item')
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  // ─── Item market orders (kind === 'item') ───

  createItemOrder({ playerId, category, itemId = null, instanceId = null, meta = null, amount, pricePerUnit, currency = 'ton' }) {
    // Артефакт = уникальный экземпляр: ордер всегда ровно на 1 шт, чем бы ни был
    // передан amount. Защита от раздутого стока (дюп-эксплойт #215819 22.09.2026).
    if (category === 'artifact') amount = 1;
    const id = this.data.nextOrderId++;
    const createdAt = Math.floor(Date.now() / 1000);
    const order = {
      id,
      kind: 'item',
      playerId,
      category,
      itemId,
      instanceId,
      meta,
      amount,
      originalAmount: amount,
      pricePerUnit,
      currency,
      createdAt,
      status: 'active',
    };
    this.data.orders[id] = order;
    this._writeOrder(id);
    this._writeMeta('nextOrderId', this.data.nextOrderId);
    return order;
  }

  getActiveItemOrders(category) {
    return Object.values(this.data.orders || {})
      .filter((o) => o.kind === 'item' && o.status === 'active' && (!category || o.category === category))
      .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  }

  getPlayerItemOrders(playerId) {
    return Object.values(this.data.orders || {})
      .filter((o) => o.kind === 'item' && o.playerId === playerId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  updateOrder(id, updates) {
    const order = (this.data.orders || {})[id];
    if (!order) return null;
    Object.assign(order, updates);
    this._writeOrder(id);
    return order;
  }

  getAllOrders() {
    return Object.values(this.data.orders || {});
  }

  // Purge terminal (filled/cancelled) orders older than maxAgeSec from BOTH the in-memory hot store
  // and Postgres. Keeps getActiveOrders/getOrderbook scans small (players only ever see active orders;
  // money on terminal orders is already settled). Called on boot + hourly.
  async purgeTerminalOrders(maxAgeSec = 172800) {
    const cutoff = Math.floor(Date.now() / 1000) - maxAgeSec;
    const ids = [];
    for (const id of Object.keys(this.data.orders || {})) {
      const o = this.data.orders[id];
      if (!o || (o.status !== 'filled' && o.status !== 'cancelled')) continue;
      const t = Number(o.cancelledAt || o.filledAt || o.createdAt || 0);
      if (t && t < cutoff) ids.push(id);
    }
    if (!ids.length) return 0;
    for (const id of ids) delete this.data.orders[id];
    for (let i = 0; i < ids.length; i += 5000) {
      const batch = ids.slice(i, i + 5000);
      try { await this.pool.query('DELETE FROM orders WHERE id::text = ANY($1::text[])', [batch]); }
      catch (e) { console.error('[order-purge] db delete error:', e.message); }
    }
    console.log(`[order-purge] removed ${ids.length} terminal orders older than ${Math.round(maxAgeSec / 3600)}h (remaining ${Object.keys(this.data.orders).length})`);
    return ids.length;
  }

  // ─── Deposit tracking ───

  getProcessedDeposits() {
    return this.data.processedDeposits;
  }

  markDepositProcessed(txHash, info) {
    const entry = { ...info, processedAt: Math.floor(Date.now() / 1000) };
    this.data.processedDeposits[txHash] = entry;
    this._writeDeposit(txHash);
  }

  // ─── Withdrawal queue ───

  addPendingWithdrawal(withdrawal) {
    withdrawal.id = this.data.nextWithdrawalId++;
    withdrawal.createdAt = Math.floor(Date.now() / 1000);
    withdrawal.status = withdrawal.status || 'pending';
    this.data.pendingWithdrawals.push(withdrawal);
    this._writeWithdrawal(withdrawal);
    this._writeMeta('nextWithdrawalId', this.data.nextWithdrawalId);
    return withdrawal;
  }

  getPendingWithdrawals() {
    return this.data.pendingWithdrawals.filter((w) => w.status === 'pending');
  }

  getAllWithdrawals() {
    return this.data.pendingWithdrawals;
  }

  updateWithdrawal(id, updates) {
    const w = this.data.pendingWithdrawals.find((x) => x.id === id);
    if (!w) return null;
    Object.assign(w, updates);
    this._writeWithdrawal(w);
    return w;
  }

  // ─── Settings ───

  getWithdrawalSettings() {
    return { ...DEFAULT_WITHDRAWAL_SETTINGS, ...this.data.settings.withdrawal };
  }

  saveWithdrawalSettings(updates) {
    this.data.settings.withdrawal = { ...this.getWithdrawalSettings(), ...updates };
    this._writeSetting('withdrawal');
    return this.data.settings.withdrawal;
  }

  getReferralWithdrawalSettings() {
    return { ...DEFAULT_REFERRAL_WITHDRAWAL_SETTINGS, ...this.data.settings.referral_withdrawal };
  }

  saveReferralWithdrawalSettings(updates) {
    this.data.settings.referral_withdrawal = { ...this.getReferralWithdrawalSettings(), ...updates };
    this._writeSetting('referral_withdrawal');
    return this.data.settings.referral_withdrawal;
  }

  getSetting(key) {
    return this.data.settings[key] ?? null;
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this._writeSetting(key);
  }

  // ─── Внутренний счётчик сожжённых яиц Basilisk (Oleg 2026-08-17) ───
  // Копит суммарно все яйца, СГОРЕВШИЕ внутри игры (зима/очаг, вход на ярмарку,
  // открытие развлечений, 10%-удержание при отправке в Basilisk). Только для нас
  // (владелец/админка), игрокам не виден. Разбивка по причине в byReason.
  burnEggs(amount, reason = 'other') {
    const amt = Math.floor(Number(amount) || 0);
    if (!(amt > 0)) return;
    let rec = this.getSetting('basiliskEggsBurned');
    if (!rec || typeof rec !== 'object') rec = { total: 0, byReason: {}, updatedAt: 0 };
    if (!rec.byReason || typeof rec.byReason !== 'object') rec.byReason = {};
    rec.total = Math.floor(rec.total || 0) + amt;
    rec.byReason[reason] = Math.floor(rec.byReason[reason] || 0) + amt;
    rec.updatedAt = Math.floor(Date.now() / 1000);
    this.setSetting('basiliskEggsBurned', rec);
  }

  // ─── Казна яиц Василиска (Oleg 2026-08-18) ───
  // Яйца, которые РАНЬШЕ сгорали (зима/очаг), теперь НЕ горят, а переносятся в
  // игровую казну — накапливаются на SYSTEM-аккаунте (SYSTEM.basiliskEggs) и в
  // сеттинге treasuryEggPool { total, byReason, updatedAt }. Этот пул станет
  // добычей будущего одиночного квеста «Спящий Василиск»: игрок в походе на него
  // будет забирать яйца из казны. Задача Олега: «пусть не сгорают, а переносятся
  // в нашу казну, и эти яйца будут участвовать в добыче при походе».
  addTreasuryEggs(amount, reason = 'other') {
    const amt = Math.floor(Number(amount) || 0);
    if (!(amt > 0)) return;
    // 1) кладём в казну (SYSTEM-аккаунт), чтобы пул был реальным балансом яиц
    const sys = this.getOrCreatePlayer('SYSTEM');
    sys.basiliskEggs = Math.floor(Number(sys.basiliskEggs) || 0) + amt;
    this._writePlayer('SYSTEM');
    // 2) трекер для нас/админки (разбивка по причине)
    let rec = this.getSetting('treasuryEggPool');
    if (!rec || typeof rec !== 'object') rec = { total: 0, byReason: {}, updatedAt: 0 };
    if (!rec.byReason || typeof rec.byReason !== 'object') rec.byReason = {};
    rec.total = Math.floor(rec.total || 0) + amt;
    rec.byReason[reason] = Math.floor(rec.byReason[reason] || 0) + amt;
    rec.updatedAt = Math.floor(Date.now() / 1000);
    this.setSetting('treasuryEggPool', rec);
  }

  // Симметрия к addTreasuryEggs: когда яйца УХОДЯТ из казны (поход на Спящего
  // Василиска и т.п.) — списываем и с баланса SYSTEM.basiliskEggs, и из трекера
  // treasuryEggPool, чтобы показатель не только рос, но и уменьшался
  // (Oleg 2026-08-20). Не уходим ниже нуля.
  removeTreasuryEggs(amount, reason = 'other') {
    const amt = Math.floor(Number(amount) || 0);
    if (!(amt > 0)) return 0;
    const sys = this.getOrCreatePlayer('SYSTEM');
    const cur = Math.floor(Number(sys.basiliskEggs) || 0);
    const taken = Math.min(cur, amt);
    if (taken > 0) {
      sys.basiliskEggs = cur - taken;
      this._writePlayer('SYSTEM');
    }
    let rec = this.getSetting('treasuryEggPool');
    if (!rec || typeof rec !== 'object') rec = { total: 0, byReason: {}, updatedAt: 0 };
    if (!rec.byReason || typeof rec.byReason !== 'object') rec.byReason = {};
    rec.total = Math.max(0, Math.floor(rec.total || 0) - taken);
    rec.byReason[reason] = (Math.floor(rec.byReason[reason] || 0) - taken);
    rec.updatedAt = Math.floor(Date.now() / 1000);
    this.setSetting('treasuryEggPool', rec);
    return taken;
  }

  // ─── Withdrawal audit helpers ───

  getPlayerTotalDeposited(telegramId) {
    const player = this.getPlayer(telegramId);
    if (!player || !player.walletHistory) return 0;
    return player.walletHistory
      .filter(h => h.type === 'deposit' && h.status === 'completed')
      .reduce((sum, h) => sum + (h.amount || 0), 0);
  }

  // Чистый вклад игрока: занёс минус уже забрал. Именно он должен покрывать
  // выигранное у дома, иначе покрытие превращается в расходник, который просто
  // докупают очередным депозитом.
  // Выплаты берём из очереди выплат: в walletHistory лежат и РЕСУРСНЫЕ выводы,
  // и по типу их не отличить.
  getPlayerNetDeposited(telegramId) {
    const dep = this.getPlayerTotalDeposited(telegramId);
    const id = String(telegramId);
    let out = 0;
    for (const w of (this.data.pendingWithdrawals || [])) {
      if (!w || String(w.telegramId) !== id) continue;
      if (w.status === 'rejected') continue;      // отклонённые деньги не уносили
      out += Number(w.amount) || 0;
    }
    return Math.max(0, +(dep - out).toFixed(4));
  }

  getPlayerTotalWithdrawn(telegramId) {
    const player = this.getPlayer(telegramId);
    if (!player || !player.walletHistory) return 0;
    return player.walletHistory
      .filter(h => h.type === 'withdraw' && (h.status === 'completed' || h.status === 'pending'))
      .reduce((sum, h) => sum + (h.amount || 0), 0);
  }

  getPlayerDailyWithdrawn(telegramId) {
    const player = this.getPlayer(telegramId);
    if (!player || !player.walletHistory) return 0;
    const dayStart = Math.floor(Date.now() / 1000) - 86400;
    return player.walletHistory
      .filter(h => h.type === 'withdraw' && (h.status === 'completed' || h.status === 'pending') && h.timestamp >= dayStart)
      .reduce((sum, h) => sum + (h.amount || 0), 0);
  }

  // ─── Revenue Splitter ───

  getSplitConfig() {
    return this.data.settings.split || null;
  }

  saveSplitConfig(config) {
    this.data.settings.split = config;
    this._writeSetting('split');
    return config;
  }

  addSplitLog(entry) {
    entry.id = (this.data.splitLogs.length || 0) + 1;
    entry.createdAt = Math.floor(Date.now() / 1000);
    this.data.splitLogs.push(entry);
    this._writeSplitLog(entry);
    return entry;
  }

  getSplitLogs(limit = 50) {
    return this.data.splitLogs.slice(-limit).reverse();
  }

  // ─── Pending referrals ───

  getPendingReferral(telegramId) {
    return this.data.pendingReferrals[telegramId] || null;
  }

  setPendingReferral(telegramId, referredBy) {
    this.data.pendingReferrals[telegramId] = referredBy;
    this._writeReferral(telegramId);
  }

  deletePendingReferral(telegramId) {
    delete this.data.pendingReferrals[telegramId];
    this._writeReferral(telegramId);
  }

  // ─── Clans ───

  getClan(clanId) {
    return this.data.clans[clanId] || null;
  }

  getAllClans() {
    return Object.values(this.data.clans);
  }

  saveClan(clan) {
    this.data.clans[clan.id] = clan;
    this._writeClan(clan.id);
    return clan;
  }

  deleteClan(clanId) {
    this._deleteClan(clanId);
  }

  // ─── Bulk operations ───

  async resetData(keepNpc = false) {
    if (keepNpc) {
      const toDelete = Object.keys(this.data.players)
        .filter(id => !String(id).startsWith('npc_') && !String(id).startsWith('bot_'));
      for (const id of toDelete) delete this.data.players[id];

      const bIds = Object.keys(this.data.buildings)
        .filter(id => !String(this.data.buildings[id].playerId).startsWith('bot_'));
      for (const id of bIds) delete this.data.buildings[id];

      if (this.pool) {
        await this.pool.query(`DELETE FROM players WHERE NOT (id LIKE 'npc_%' OR id LIKE 'bot_%')`);
        await this.pool.query(`DELETE FROM buildings WHERE NOT (player_id LIKE 'bot_%')`);
      }
    } else {
      this.data.players = {};
      this.data.buildings = {};
      this.data.nextBuildingId = 1;
      if (this.pool) {
        await this.pool.query('DELETE FROM players');
        await this.pool.query('DELETE FROM buildings');
        this._writeMeta('nextBuildingId', 1);
      }
    }
    this.data.orders = {};
    this.data.nextOrderId = 1;
    this.data.pendingWithdrawals = [];
    this.data.nextWithdrawalId = 1;
    this.data.processedDeposits = {};
    this.data.clans = {};
    delete this.data.settings.betaBalanceMigrated;

    if (this.pool) {
      await this.pool.query('DELETE FROM orders');
      await this.pool.query('DELETE FROM pending_withdrawals');
      await this.pool.query('DELETE FROM processed_deposits');
      await this.pool.query('DELETE FROM clans');
      this._writeMeta('nextOrderId', 1);
      this._writeMeta('nextWithdrawalId', 1);
      this._pg(`DELETE FROM settings WHERE key = 'betaBalanceMigrated'`, []);
    }
  }

  // ─── Backward compatibility (no-ops — PG writes happen immediately) ───

  persist() {}
  persistNow() {}
}

const db = new DB();
export default db;
