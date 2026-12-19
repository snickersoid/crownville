/**
 * One-time migration script: data.json → PostgreSQL
 *
 * Usage (inside container):
 *   DATABASE_URL=postgresql://crownville:<PASSWORD>@crownville-db:5432/crownville node migrate-json-to-pg.js
 *
 * Or from host with port-forwarded PG:
 *   DATABASE_URL=postgresql://crownville:<PASSWORD>@localhost:5433/crownville node migrate-json-to-pg.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, 'data', 'data.json');

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS buildings (id INTEGER PRIMARY KEY, player_id TEXT NOT NULL, data JSONB NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS idx_buildings_player ON buildings(player_id);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS processed_deposits (tx_hash TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS pending_withdrawals (id INTEGER PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB);
CREATE TABLE IF NOT EXISTS split_logs (id INTEGER PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS pending_referrals (telegram_id TEXT PRIMARY KEY, referred_by TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL DEFAULT 0);
`;

async function migrate() {
  if (!fs.existsSync(DATA_PATH)) {
    console.log('No data.json found at', DATA_PATH, '— nothing to migrate');
    process.exit(0);
  }

  console.log('Reading data.json...');
  const raw = fs.readFileSync(DATA_PATH, 'utf-8');
  const data = JSON.parse(raw);

  const Pool = pg.Pool || pg.default?.Pool;
  const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });

  console.log('Creating tables...');
  await pool.query(SCHEMA_SQL);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Players
    const players = Object.entries(data.players || {});
    console.log(`Migrating ${players.length} players...`);
    for (const [id, player] of players) {
      await client.query(
        'INSERT INTO players(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [id, JSON.stringify(player)]
      );
    }

    // Buildings
    const buildings = Object.entries(data.buildings || {});
    console.log(`Migrating ${buildings.length} buildings...`);
    for (const [id, building] of buildings) {
      await client.query(
        'INSERT INTO buildings(id, player_id, data) VALUES($1, $2, $3) ON CONFLICT(id) DO UPDATE SET player_id = $2, data = $3',
        [Number(id), building.playerId || '', JSON.stringify(building)]
      );
    }

    // Orders
    const orders = Object.entries(data.orders || {});
    console.log(`Migrating ${orders.length} orders...`);
    for (const [id, order] of orders) {
      await client.query(
        'INSERT INTO orders(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [Number(id), JSON.stringify(order)]
      );
    }

    // Processed deposits
    const deposits = Object.entries(data.processedDeposits || {});
    console.log(`Migrating ${deposits.length} deposits...`);
    for (const [txHash, deposit] of deposits) {
      await client.query(
        'INSERT INTO processed_deposits(tx_hash, data) VALUES($1, $2) ON CONFLICT(tx_hash) DO UPDATE SET data = $2',
        [txHash, JSON.stringify(deposit)]
      );
    }

    // Pending withdrawals
    const withdrawals = data.pendingWithdrawals || [];
    console.log(`Migrating ${withdrawals.length} withdrawals...`);
    for (const w of withdrawals) {
      if (!w.id) continue;
      await client.query(
        'INSERT INTO pending_withdrawals(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [w.id, JSON.stringify(w)]
      );
    }

    // Settings
    const settings = data.settings || {};
    console.log(`Migrating settings (${Object.keys(settings).length} keys)...`);
    for (const [key, value] of Object.entries(settings)) {
      await client.query(
        'INSERT INTO settings(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
        [key, JSON.stringify(value)]
      );
    }

    // Split logs
    const splitLogs = data.splitLogs || [];
    console.log(`Migrating ${splitLogs.length} split logs...`);
    for (const log of splitLogs) {
      if (!log.id) continue;
      await client.query(
        'INSERT INTO split_logs(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [log.id, JSON.stringify(log)]
      );
    }

    // Pending referrals
    const pendingRefs = data.pendingReferrals || {};
    const refEntries = Object.entries(pendingRefs);
    console.log(`Migrating ${refEntries.length} pending referrals...`);
    for (const [telegramId, referredBy] of refEntries) {
      await client.query(
        'INSERT INTO pending_referrals(telegram_id, referred_by) VALUES($1, $2) ON CONFLICT(telegram_id) DO UPDATE SET referred_by = $2',
        [telegramId, referredBy]
      );
    }

    // Meta counters
    console.log('Migrating counters...');
    const counters = {
      nextBuildingId: data.nextBuildingId || 1,
      nextOrderId: data.nextOrderId || 1,
      nextWithdrawalId: data.nextWithdrawalId || 1,
    };
    for (const [key, value] of Object.entries(counters)) {
      await client.query(
        'INSERT INTO meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
        [key, value]
      );
    }

    await client.query('COMMIT');
    console.log('\n=== Migration complete ===');
    console.log(`  Players:      ${players.length}`);
    console.log(`  Buildings:    ${buildings.length}`);
    console.log(`  Orders:       ${orders.length}`);
    console.log(`  Deposits:     ${deposits.length}`);
    console.log(`  Withdrawals:  ${withdrawals.length}`);
    console.log(`  Split logs:   ${splitLogs.length}`);
    console.log(`  Pending refs: ${refEntries.length}`);

    // Verify
    const { rows: [{ count: pCount }] } = await pool.query('SELECT count(*) FROM players');
    const { rows: [{ count: bCount }] } = await pool.query('SELECT count(*) FROM buildings');
    console.log(`\nVerification: ${pCount} players, ${bCount} buildings in PG`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Migration failed, rolled back:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
