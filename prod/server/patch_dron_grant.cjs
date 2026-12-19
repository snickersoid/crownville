// One-time, idempotent: grant Дрон (446223925) +100 in-game LOCKED TON (owner 2026-08-28), mirroring the
// 2026-08-19 _migrateDronCompensation pattern (tons + lockedTons, spendable in-game, NOT withdrawable),
// and post the same public "Deposit" card to the stats chat via notifyDeposit. Runs on server boot.
const fs = require('fs');
const f = '/root/projects/crownville/prod/server/index.js';
let s = fs.readFileSync(f, 'utf8');

if (s.includes('dronGrant20260828')) { console.error('already patched'); process.exit(0); }

// 1) add notifyDeposit to the notifications import
const imp = "import { startHourlyStats, startPriceSampler } from './notifications.js';";
if (!s.includes(imp)) { console.error('IMPORT ANCHOR NOT FOUND'); process.exit(1); }
s = s.replace(imp, "import { startHourlyStats, startPriceSampler, notifyDeposit } from './notifications.js';");

// 2) insert the one-time grant hook right after db.init()
const anchor = "  await db.init();";
if (!s.includes(anchor)) { console.error('db.init ANCHOR NOT FOUND'); process.exit(1); }
const hook = anchor + "\n"
  + "  // One-time grant: Дрон (446223925) +100 in-game LOCKED TON + public deposit card (owner 2026-08-28).\n"
  + "  try {\n"
  + "    if (!db.getSetting('dronGrant20260828')) {\n"
  + "      const _TID = '446223925';\n"
  + "      const _p = db.data && db.data.players ? db.data.players[_TID] : null;\n"
  + "      if (_p) {\n"
  + "        const _hist = Array.isArray(_p.walletHistory) ? [..._p.walletHistory] : [];\n"
  + "        _hist.push({ type: 'admin_credit', currency: 'tons', amount: 100, note: 'Начисление владельца (внутриигровой TON, не выводится)', timestamp: Math.floor(Date.now() / 1000) });\n"
  + "        db.updatePlayer(_TID, {\n"
  + "          tons: +(((Number(_p.tons) || 0) + 100)).toFixed(6),\n"
  + "          lockedTons: +(((Number(_p.lockedTons) || 0) + 100)).toFixed(6),\n"
  + "          walletHistory: _hist,\n"
  + "        });\n"
  + "        db.setSetting('dronGrant20260828', true);\n"
  + "        console.log(`[grant] Dron 2026-08-28: +100 locked TON -> ${_TID} (tons=${db.data.players[_TID].tons}, lockedTons=${db.data.players[_TID].lockedTons})`);\n"
  + "        notifyDeposit({ username: _p.username || 'Дрон', amount: 100 }).catch(e => console.error('[grant] card err:', e.message));\n"
  + "      } else {\n"
  + "        console.log('[grant] Dron 2026-08-28: player 446223925 not found, skipping');\n"
  + "      }\n"
  + "    }\n"
  + "  } catch (e) { console.error('[grant] Dron 2026-08-28 err:', e.message); }";
s = s.replace(anchor, hook);

fs.writeFileSync(f, s);
console.log('patched index.js: Dron +100 locked TON grant + deposit card');
