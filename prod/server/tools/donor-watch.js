// donor-watch.js — «отслеживающая фишка» на аккаунты последних донатеров.
//
// Зачем: владелец (Олег) хочет, чтобы по запросу автопилот МГНОВЕННО отвечал
// «что эти доноры делают с деньгами/голдом в игре». Скрипт:
//   1) находит аккаунты последних N донатов (по processed_deposits);
//   2) режим --tag: ставит на них метку player.watchDonor (персистит в БД);
//   3) режим отчёта (по умолчанию): по каждому наблюдаемому аккаунту печатает
//      профиль трат — депозиты/выводы TON, баланс золота, покупки на рынке,
//      апгрейды, крафты, уровень ратуши, армия и последние действия.
//
// Запуск ВНУТРИ контейнера (env уже настроен):
//   docker exec crownville-prod node tools/donor-watch.js            # отчёт
//   docker exec crownville-prod node tools/donor-watch.js --tag      # пометить последних N
//   docker exec crownville-prod node tools/donor-watch.js --tag --n=6
//   docker exec crownville-prod node tools/donor-watch.js --json     # машинный вывод
//   docker exec crownville-prod node tools/donor-watch.js --ids=111,222  # конкретные id
//
// НИЧЕГО в игровой логике не меняет и не двигает TON — только читает БД и
// (в режиме --tag) пишет служебное поле метки. Безопасно на живом проде.

import db from '../db.js';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=').slice(1).join('=') : def;
};

const N = Math.max(1, parseInt(val('n', '6'), 10) || 6);
const AS_JSON = has('--json');
const DO_TAG = has('--tag');
const explicitIds = (val('ids', '') || '').split(',').map((s) => s.trim()).filter(Boolean);

// Типы processed_deposits, которые НЕ являются реальным зачислением донатеру.
const NON_DONATION_TYPES = new Set([
  'duplicate_skipped',
  'rejected_demo_pack',
  'ignored',
  'error',
]);

function lastDonorIds(limit) {
  const deposits = Object.values(db.getProcessedDeposits() || {})
    .filter((d) => d && d.telegramId && !NON_DONATION_TYPES.has(d.type))
    .filter((d) => Number(d.amount) > 0)
    .sort((a, b) => (b.timestamp || b.processedAt || 0) - (a.timestamp || a.processedAt || 0));

  // Последние `limit` донатов → уникальные аккаунты в порядке свежести.
  const seen = new Set();
  const ids = [];
  const lastDonatAt = {};
  for (const d of deposits.slice(0, limit)) {
    if (!seen.has(d.telegramId)) { seen.add(d.telegramId); ids.push(d.telegramId); }
    if (!lastDonatAt[d.telegramId]) lastDonatAt[d.telegramId] = d.timestamp || d.processedAt;
  }
  return { ids, lastDonatAt, recent: deposits.slice(0, limit) };
}

function fmt(n, d = 0) {
  const v = Number(n || 0);
  return v.toLocaleString('en-US', { maximumFractionDigits: d });
}
function ago(ts) {
  if (!ts) return '—';
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return `${s}с назад`;
  if (s < 3600) return `${Math.floor(s / 60)}м назад`;
  if (s < 86400) return `${Math.floor(s / 3600)}ч назад`;
  return `${Math.floor(s / 86400)}д назад`;
}

// Разложить walletHistory на понятные категории «что делает с деньгами».
function analyzeWallet(p) {
  const wh = p.walletHistory || [];
  const tonIn = { deposit: 0 };
  const tonOut = {};   // куда уходит TON (currency==='tons')
  const goldFlow = {}; // операции в голде
  let withdrawTon = 0;
  const recent = [];

  for (const e of wh) {
    const t = e.type || 'other';
    const amt = Number(e.amount || 0);
    const cur = e.currency || (t === 'deposit' || t === 'withdrawal' ? 'tons' : '');
    if (t === 'deposit') tonIn.deposit += amt;
    else if (t === 'withdrawal') withdrawTon += amt;
    else if (cur === 'tons') tonOut[t] = (tonOut[t] || 0) + amt;
    else goldFlow[t] = (goldFlow[t] || 0) + amt;
  }
  for (const e of wh.slice(-12)) {
    recent.push({
      t: e.type, amt: e.amount, cur: e.currency || '',
      note: e.note || '', at: e.timestamp || 0,
    });
  }
  return { tonIn, tonOut, goldFlow, withdrawTon, recent };
}

function buildProfile(id, lastDonatAt) {
  const p = db.getPlayer(id);
  if (!p) return { id, missing: true };

  const buildings = db.getPlayerBuildings(id) || [];
  const townhall = buildings.find((b) => b.type === 'townhall');
  const orders = (db.getPlayerOrders(id) || []).filter((o) => o.status === 'active');
  const a = analyzeWallet(p);
  const troops = p.troops || {};
  const armySize = Object.values(troops).reduce((s, v) => s + Number(v || 0), 0);

  return {
    id,
    username: p.username || p.displayName || '',
    watchDonor: p.watchDonor || null,
    lastDonationAt: lastDonatAt || null,
    balance: {
      tons: +Number(p.tons || 0).toFixed(4),
      gold: Math.round(Number(p.resources?.gold || 0)),
      wood: Math.round(Number(p.resources?.wood || 0)),
      ore: Math.round(Number(p.resources?.ore || 0)),
      food: Math.round(Number(p.resources?.food || 0)),
    },
    totalDeposited: Number(p.totalDeposited || a.tonIn.deposit || 0),
    totalWithdrawnTon: +Number(a.withdrawTon || 0).toFixed(4),
    townhallLevel: townhall?.level || (buildings.length ? 1 : 0),
    buildingCount: buildings.length,
    armySize,
    purchasedPacks: p.purchasedPacks || {},
    activeOrders: orders.slice(0, 10).map((o) => ({
      id: o.id, side: o.side || o.type, pair: o.pair || o.resource || o.market,
      amount: o.amount, price: o.pricePerUnit || o.price, currency: o.currency,
    })),
    tonSpend: a.tonOut,      // на что тратит реальные TON внутри игры
    goldFlow: a.goldFlow,    // крупные операции в голде
    recent: a.recent,        // последние 12 движений
  };
}

async function main() {
  await db.init();

  const { ids: lastIds, lastDonatAt, recent } = lastDonorIds(N);

  // Кого показываем: явные ids > помеченные watchDonor > последние N донатеров.
  let targetIds;
  if (explicitIds.length) targetIds = explicitIds;
  else {
    const tagged = db.getAllPlayers().filter((p) => p.watchDonor).map((p) => p.id);
    targetIds = tagged.length && !DO_TAG ? tagged : lastIds;
  }

  if (DO_TAG) {
    const since = Math.floor(Date.now() / 1000);
    lastIds.forEach((id, i) => {
      const p = db.getPlayer(id);
      if (!p) return;
      db.updatePlayer(id, {
        watchDonor: {
          since: p.watchDonor?.since || since,
          updatedAt: since,
          reason: 'last-donors-watch',
          rank: i + 1,
          lastDonationAt: lastDonatAt[id] || null,
        },
      });
    });
    console.log(`[donor-watch] помечено аккаунтов: ${lastIds.length} → ${lastIds.join(', ')}`);
    targetIds = lastIds;
  }

  const profiles = targetIds.map((id) => buildProfile(id, lastDonatAt[id]));

  if (AS_JSON) {
    console.log(JSON.stringify({ generatedAt: Math.floor(Date.now() / 1000), lastDonations: recent, profiles }, null, 2));
    process.exit(0);
  }

  console.log(`\n===== DONOR-WATCH: ${profiles.length} аккаунт(ов) =====`);
  for (const p of profiles) {
    if (p.missing) { console.log(`\n#${p.id} — игрок не найден в БД`); continue; }
    console.log(`\n▸ ${p.username || '(без ника)'}  [id ${p.id}]${p.watchDonor ? '  ★watch#' + p.watchDonor.rank : ''}`);
    console.log(`  Донат: последний ${ago(p.lastDonationAt)} · всего внесено ${fmt(p.totalDeposited, 2)} TON · выведено ${fmt(p.totalWithdrawnTon, 2)} TON`);
    console.log(`  Баланс: ${fmt(p.balance.tons, 2)} TON · золото ${fmt(p.balance.gold)} · дер ${fmt(p.balance.wood)} · руда ${fmt(p.balance.ore)} · еда ${fmt(p.balance.food)}`);
    console.log(`  Развитие: ратуша ур.${p.townhallLevel} · зданий ${p.buildingCount} · войск ${fmt(p.armySize)} · паки [${Object.keys(p.purchasedPacks).join(',') || '—'}]`);
    const spend = Object.entries(p.tonSpend).sort((a, b) => b[1] - a[1]);
    console.log(`  Тратит TON на: ${spend.length ? spend.map(([k, v]) => `${k} ${fmt(v, 3)}`).join(' · ') : '— (только держит/выводит)'}`);
    const gold = Object.entries(p.goldFlow).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (gold.length) console.log(`  Голд-операции: ${gold.map(([k, v]) => `${k} ${fmt(v)}`).join(' · ')}`);
    if (p.activeOrders.length) console.log(`  Активные ордера (${p.activeOrders.length}): ${p.activeOrders.map((o) => `${o.side || '?'} ${fmt(o.amount)} ${o.pair || ''}@${o.price || '?'}`).join(' · ')}`);
    const r = p.recent.slice(-6).map((e) => `${e.t}${e.note ? '(' + e.note + ')' : ''} ${fmt(e.amt, 2)}${e.cur ? e.cur : ''}`);
    console.log(`  Последние действия: ${r.join(' → ') || '—'}`);
  }
  console.log('');
  process.exit(0);
}

main().catch((e) => { console.error('[donor-watch] error:', e); process.exit(1); });
