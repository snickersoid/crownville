import { trx, trResponse } from './i18n/tx.js';
import { withResultHaptic } from './utils/haptic';
const API_BASE = '/api/game';

function getTelegramInitData() {
  try {
    return window.Telegram?.WebApp?.initData || '';
  } catch {
    return '';
  }
}

function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const initData = getTelegramInitData();
  if (initData) h['X-Telegram-Init-Data'] = initData;
  return h;
}

// 2026-05-23: players on slow mobile networks (especially RU 4G under load)
// were hitting the old 15s default timeout and seeing "Server not fetch" /
// "Server not responding" toasts on every other action — even though the
// request usually completed server-side. Bump the default to 25s and add a
// one-shot retry for SAFE methods (GET / no body / explicit options.retry).
// POST mutations are NOT retried automatically because they're not
// idempotent — a refunded duplicate buy or duplicate /train would be worse
// than a one-off toast.
async function _singleAttempt(base, path, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      headers: authHeaders(),
      signal: controller.signal,
      cache: 'no-store',
      ...options,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const err = new Error(res.status >= 500 ? trx('Server temporarily unavailable. Try again.') : trx("Неожиданный ответ ({0})", [res.status]));
      err.status = res.status;
      err.retryable = res.status >= 500 || res.status === 0;
      throw err;
    }
    const data = await res.json();
    const rawError = data && data.error;
    await trResponse(data); // готовые тексты сервера → язык игрока
    if (!res.ok) {
      if (data && typeof data === 'object') data.rawError = rawError;
      if (res.status === 403 && data && data.error === 'demo_locked') {
        try {
          window.dispatchEvent(new CustomEvent('crownville:demo-locked', { detail: { path } }));
        } catch { /* ignore */ }
      }
      const err = new Error(data.error || trx('Server error'));
      err.status = res.status;
      err.data = data;
      err.retryable = res.status >= 500;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

// ── CrownPay: единая оплата через CROWN (владелец, 11.09.2026). Для разрешённых
// сервером id платные POST-запросы идут через окно «GRAM / CROWN» (CrownPayHost):
// цена → счёт → TON Connect → сервер сам повторяет покупку после оплаты. ──
let _cpInfo = null, _cpInfoAt = 0, _cpInfoP = null;
async function crownPayInfo() {
  if (_cpInfo && Date.now() - _cpInfoAt < 120000) return _cpInfo;
  if (_cpInfoP) return _cpInfoP;
  _cpInfoP = _singleAttempt('/api/crownpay', '/info', { method: 'GET', __cp: true }, 10000)
    .catch(() => ({ enabled: false, paths: [] }))
    .then((i) => { _cpInfo = i || { enabled: false, paths: [] }; _cpInfoAt = Date.now(); _cpInfoP = null; return _cpInfo; });
  return _cpInfoP;
}
export function crownPayPreload() { crownPayInfo().catch(() => {}); }
export function crownPayEnabled() { return !!(_cpInfo && _cpInfo.enabled); }
function crownPayApplies(fullPath) { return !!(_cpInfo && _cpInfo.enabled && Array.isArray(_cpInfo.paths) && _cpInfo.paths.includes(fullPath)); }
async function crownPayFlow(base, path, options) {
  const fullPath = base + path.split('?')[0];
  let body = {}; try { body = options.body ? JSON.parse(options.body) : {}; } catch { body = {}; }
  const bypass = { ...options, __cp: true };
  const host = window.__crownpay;
  const price = await _singleAttempt('/api/crownpay', '/price', { method: 'POST', body: JSON.stringify({ path: fullPath, body }), __cp: true }, 15000).catch(() => null);
  if (!price || !(price.gram > 0) || !host) return apiRequest(base, path, bypass);
  // __cpPay: зафиксировать способ оплаты (скины 13.12: GRAM — со внутреннего баланса,
  // CROWN — с кошелька). Если задан — окно «GRAM / CROWN» пропускаем.
  const payOnly = (options.__cpPay === 'crown' || options.__cpPay === 'gram') ? options.__cpPay : null;
  const choice = payOnly || await host.prompt({ title: price.title, gram: price.gram, crown: price.crown, rate: price.rate });
  if (!choice) { const e = new Error(trx("Покупка отменена")); e.cancelled = true; throw e; }
  const wallet = host.wallet();
  if (!wallet) { host.needWallet(); const e = new Error(trx("Подключите кошелёк для оплаты")); e.cancelled = true; throw e; }
  const q = await _singleAttempt('/api/crownpay', '/quote', { method: 'POST', body: JSON.stringify({ path: fullPath, body, pay: choice, wallet }), __cp: true }, 20000);
  try { await host.send(q); } catch (e) { host.done(false, trx("Оплата отменена в кошельке")); const err = new Error(trx("Оплата отменена")); err.cancelled = true; throw err; }
  host.waiting(q);
  const t0 = Date.now();
  while (Date.now() - t0 < 6 * 60000) {
    await new Promise((r) => setTimeout(r, 5000));
    let st = null;
    try { st = await _singleAttempt('/api/crownpay', `/status/${q.qid}`, { method: 'GET', __cp: true }, 10000); } catch { st = null; }
    if (st && st.paid && st.replayed && st.result) {
      const ok = st.result.status >= 200 && st.result.status < 300;
      host.done(ok, ok ? trx("Оплата подтверждена, покупка выдана") : ((trx("Оплата прошла, но покупка не выполнена:") + " ") + ((st.result.body && st.result.body.error) || st.result.status)));
      if (!ok) { const err = new Error((st.result.body && st.result.body.error) || trx('Server error')); err.status = st.result.status; err.data = st.result.body; throw err; }
      return st.result.body;
    }
  }
  host.done(false, trx("Сеть ещё не подтвердила оплату. Покупка выдастся автоматически после подтверждения."));
  const e = new Error(trx("Ожидание подтверждения истекло")); e.cancelled = true; throw e;
}
if (typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) setTimeout(crownPayPreload, 1500);

// Покупка платного скина главного экрана (04.12.2026): тот же перехватчик CrownPay —
// окно «GRAM / CROWN» → счёт → кошелёк → сервер записывает скин после подтверждения оплаты.
// pay='crown' — зафиксировать CROWN с кошелька (13.12.2026); GRAM теперь идёт напрямую
// со внутреннего баланса через buyCitySkinGram ниже.
export async function buyCitySkin(skin, pay = null) {
  _cpInfoAt = 0; await crownPayInfo();   // список путей CrownPay мог устареть (кэш 2 мин)
  const opts = { method: 'POST', body: JSON.stringify({ skin }) };
  if (pay === 'crown' || pay === 'gram') opts.__cpPay = pay;
  return apiRequest('/api/city-skins', '/buy', opts);
}

// Покупка платного скина за GRAM со внутреннего баланса (слово Олега 13.12.2026):
// напрямую, без окна CrownPay — сервер списывает GRAM с баланса и сразу выдаёт скин.
export async function buyCitySkinGram(skin) {
  return apiRequest('/api/city-skins', '/buy-gram', { method: 'POST', body: JSON.stringify({ skin }) });
}

async function apiRequest(base, path, options = {}) {
  if (!options.__cp && (options.method || 'GET').toUpperCase() === 'POST') {
    if (_cpInfo === null) await crownPayInfo();
    if (crownPayApplies(base + path.split('?')[0])) return crownPayFlow(base, path, options);
  }
  let timeoutMs;
  if (path.includes('/state')) timeoutMs = 30000;
  else if (path.includes('/roulette/multi') || path.includes('/roulette/spin')) timeoutMs = 45000;
  else timeoutMs = 25000;

  const method = (options.method || 'GET').toUpperCase();
  const isSafe = method === 'GET' || options.retry === true;
  const noRetry = options.retry === false;

  try {
    return await _singleAttempt(base, path, options, timeoutMs);
  } catch (e) {
    const isAbort = e.name === 'AbortError';
    const is5xx = !!e.retryable;
    if ((isAbort || is5xx) && isSafe && !noRetry) {
      try {
        return await _singleAttempt(base, path, options, timeoutMs);
      } catch (e2) {
        if (e2.name === 'AbortError') throw new Error(trx('Server not responding. Check your connection.'));
        throw e2;
      }
    }
    if (isAbort) throw new Error(trx('Server not responding. Check your connection.'));
    throw e;
  }
}

function request(path, options = {}) {
  return apiRequest(API_BASE, path, options);
}

export function getPresaleChests() {
  return request('/presale/chests', { retry: true });
}
export function openPresaleChest(chestId) {
  return request('/presale/chest/open', { method: 'POST', body: JSON.stringify({ chestId }) });
}

export function fetchGameState(telegramId, username, ref) {
  let url = `/state?telegram_id=${telegramId}&username=${encodeURIComponent(username || '')}`;
  if (ref) url += `&ref=${encodeURIComponent(ref)}`;
  return request(url);
}

export function collectResources(telegramId) {
  return request('/collect', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// 🎂 Именинник закрыл поздравительный баннер — сервер помечает показ за год.
export function ackBirthday(telegramId) {
  return request('/birthday/ack', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// «Начать заново с чистого листа» — сброс разбитого (Game Over) королевства к
// новичку. Реальные деньги/кошелёк/рефералка сохраняются на сервере.
export function restartGame(telegramId) {
  return request('/restart', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function buyBuilding(telegramId, type = 'hut', freeMode = false) {
  return withResultHaptic(request('/buy', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, type, freeMode }),
  }));
}

export function upgradeBuilding(telegramId, buildingId, freeMode = false, payWith) {
  return withResultHaptic(request('/upgrade', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, building_id: buildingId, freeMode, payWith }),
  }));
}

export function boostUpgrade(telegramId, buildingId) {
  return request('/boost-upgrade', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, building_id: buildingId }),
  });
}

export function activateDomeFromPool() {
  return request('/dome/activate', { method: 'POST', body: JSON.stringify({}) });
}

// Sell dome/speed-up pool hours back to the game for gold (100 gold/hour).
export function exchangePool(type, hours) {
  return request('/pool/exchange', { method: 'POST', body: JSON.stringify({ type, hours }) });
}

// Pause/resume dome-pool spending on auto-shields. When paused, an auto-shield
// after a PvP loss uses the free 3h system dome instead of the player's pool.
export function setDomePoolPause(paused) {
  return request('/dome/pool-pause', { method: 'POST', body: JSON.stringify({ paused }) });
}

// Отправить накопленные яйца Basilisk из Склада обратно в Basilisk (10% в игру).
export function sendBasiliskEggs(amount) {
  return request('/basilisk-eggs/send', { method: 'POST', body: JSON.stringify({ amount }) });
}

// ❄️ Зима: подкинуть яйца Василиска в очаг (согреть королевство).
export function feedWinterEggs(amount) {
  return request('/winter/feed', { method: 'POST', body: JSON.stringify({ amount }) });
}

// ❄️ Зима: накормить и обогреть БЕЗРАБОТНЫХ (иначе уйдут в конце зимы).
export function feedUnemployedWinterEggs(amount) {
  return request('/winter/feed-unemployed', { method: 'POST', body: JSON.stringify({ amount }) });
}

// 🍗 Зима: выдать паёк войскам (иначе бунт — в PvP не идут). 1/10 яйца на бойца/сутки.
export function feedWinterTroops(amount) {
  return request('/winter/feed-troops', { method: 'POST', body: JSON.stringify({ amount }) });
}

// 🔱 Зима: воткнуть Копьё Ходока в очаг — синее пламя без яиц эту и следующую зиму.
export function stickSpearInHearth() {
  return request('/winter/stick-spear', { method: 'POST', body: JSON.stringify({}) });
}

// Снять излишки со «склада грабежа» на основной баланс (оставив 50к в складе).
// res — конкретный ресурс ('gold'|'food'|'wood'|'ore'), либо без него — снять со всех.
export function withdrawLoot(res) {
  return request('/loot/withdraw', { method: 'POST', body: JSON.stringify(res ? { res } : {}) });
}

export function cancelUpgrade(telegramId, buildingId) {
  return request('/cancel-upgrade', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, building_id: buildingId }),
  });
}

export function assignWorkers(telegramId, buildingId, workers) {
  return request('/assign-workers', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, building_id: buildingId, workers }),
  });
}

// Назначить свободных жителей в отдел банка (deposit | credit | binary).
export function assignBankStaff(dept, workers) {
  return request('/assign-bank-staff', {
    method: 'POST',
    body: JSON.stringify({ dept, workers }),
  });
}

export function repairCity(telegramId) {
  return request('/repair', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function boostRepair(telegramId) {
  return request('/repair/boost', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// --- Profile ---

export function changeReferrer(targetLink) {
  return request('/referrer/change', {
    method: 'POST',
    body: JSON.stringify({ targetLink }),
  });
}

export function changeName(telegramId, name) {
  return request('/change-name', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, name }),
  });
}

export async function changeAvatar(telegramId, file) {
  const formData = new FormData();
  formData.append('telegram_id', telegramId);
  formData.append('avatar', file);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const initData = window.Telegram?.WebApp?.initData || '';
    const headers = {};
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    const res = await fetch(`${API_BASE}/change-avatar`, {
      method: 'POST',
      headers,
      body: formData,
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || trx('Server error'));
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(trx('Server not responding.'));
    throw e;
  } finally {
    clearTimeout(timeout);
  }
}

// --- Research ---

export function startResearch(telegramId, researchId, payWith) {
  return withResultHaptic(request('/research/start', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, research_id: researchId, payWith }),
  }));
}

export function boostResearch(telegramId, researchId) {
  return request('/research/boost', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, research_id: researchId }),
  });
}

export function buyResearchSlot(telegramId, building, payWith) {
  return withResultHaptic(request('/research/buy-slot', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, building, payWith }),
  }));
}

// --- Heroes ---

export function upgradeHero(telegramId, heroId, payWith) {
  return withResultHaptic(request('/hero/upgrade', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, heroId, payWith }),
  }));
}

export function boostHero(telegramId, heroId) {
  return request('/hero/boost', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, heroId }),
  });
}

// --- Troops ---

export function trainTroops(telegramId, troopType, count) {
  return withResultHaptic(request('/train', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, troopType, count }),
  }));
}

export function unlockTroopExchange(payWith) {
  return request('/troop-exchange/unlock', {
    method: 'POST',
    body: JSON.stringify({ payWith }),
  });
}

export function exchangeTroops(fromType, toType, count) {
  return request('/troop-exchange/exchange', {
    method: 'POST',
    body: JSON.stringify({ fromType, toType, count }),
  });
}

export function boostTraining(telegramId, troopType) {
  return request('/train/boost', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, troopType }),
  });
}

export function buyAutoTrain(telegramId, offline = false) {
  return request('/auto-train/buy', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, offline }),
  });
}

export function toggleAutoTrain(telegramId, paused) {
  return request('/auto-train/toggle', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, paused }),
  });
}

export function setAutoTrainType(telegramId, troopType, enabled) {
  return request('/auto-train/type', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, troopType, enabled }),
  });
}

// --- Fortress ---

export function upgradeFortressSub(telegramId, subsystem) {
  return request('/fortress/upgrade-sub', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, subsystem }),
  });
}

export function completeFortressSub(telegramId) {
  return request('/fortress/complete-sub', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function setFortressGarrison(telegramId, count) {
  return request('/fortress/garrison', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, count }),
  });
}

export function setFortressCatapultGarrison(telegramId, count) {
  return request('/fortress/garrison-catapults', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, count }),
  });
}

export function boostFortressSub(telegramId) {
  return request('/fortress/boost-sub', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// --- Inventory ---

export function useInventoryItem(telegramId, itemId) {
  return request('/inventory/use', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, itemId }),
  });
}

export function salvageDomeItem(telegramId, itemId, reward) {
  return request('/inventory/salvage-dome', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, itemId, reward }),
  });
}

export function useInventoryItemAuto(telegramId, itemId) {
  return request('/inventory/use-auto', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, itemId }),
  });
}

export function useOptimalBoost(telegramId, targetType, targetId, items) {
  return request('/inventory/use-optimal', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, targetType, targetId, items }),
  });
}

// --- Packs ---

export function buyPack(telegramId, packId) {
  return request('/pack/buy', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, packId }),
  });
}

// --- Battle ---

const BATTLE_BASE = '/api/battle';

export async function startBattle(telegramId, troops, forceDomeRemove = false, targetId = null, useExtraAttack = false, revenge = false, revengePay = null) {
  try {
    return await apiRequest(BATTLE_BASE, '/start', {
      method: 'POST',
      body: JSON.stringify({ telegram_id: telegramId, troops, forceDomeRemove, targetId, useExtraAttack, revenge, revengePay, liveOk: true, waves: true }), // liveOk: клиент умеет живой бой; waves: бой пачками (17.12)
    });
  } catch (e) {
    if (e.status === 409 && e.data?.error === 'dome_active') {
      const err = new Error(e.data.message);
      err.code = 'dome_active';
      err.dome = e.data.dome;
      throw err;
    }
    throw e;
  }
}

export function scoutTarget(telegramId) {
  return apiRequest(BATTLE_BASE, '/scout', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function newCaptcha(telegramId) {
  return apiRequest(BATTLE_BASE, '/captcha/new', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// 🏚️ Весенний ивент «Руины после зимы» (низкие лиги крушат брошенные города).
export function fetchRuins() {
  return apiRequest(BATTLE_BASE, '/ruins/list');
}

export function raidRuin(targetId) {
  return apiRequest(BATTLE_BASE, '/ruins/raid', {
    method: 'POST',
    body: JSON.stringify({ targetId }),
  });
}

export function solveCaptcha(telegramId, token, answer) {
  return apiRequest(BATTLE_BASE, '/captcha/solve', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, token, answer }),
  });
}

export function getScoutStatus(telegramId) {
  return apiRequest(BATTLE_BASE, `/scout/status?telegram_id=${telegramId}`);
}

export function getOffenders(telegramId) {
  return apiRequest(BATTLE_BASE, `/offenders?telegram_id=${telegramId}`);
}

export function clearScout(telegramId) {
  return apiRequest(BATTLE_BASE, '/scout/clear', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

// Маячок клиентской ошибки рендера — best-effort, никогда не бросает (чтобы
// сам обработчик ошибки не породил новую ошибку). Только диагностика в логе.
export function logClientError(payload) {
  try {
    return apiRequest(BATTLE_BASE, '/client-error', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }).catch(() => {});
  } catch (_) { return Promise.resolve(); }
}

export function completeBattle(telegramId, battleId, baseDamagePct, forfeited) {
  return apiRequest(BATTLE_BASE, '/complete', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, battle_id: battleId, base_damage_pct: baseDamagePct, forfeited }),
  });
}

export function getBattleHistory(telegramId) {
  return apiRequest(BATTLE_BASE, `/history?telegram_id=${telegramId}`);
}

export function removeDomeApi(telegramId) {
  return apiRequest(BATTLE_BASE, '/dome/remove', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function startKingBattle(telegramId, troops) {
  return apiRequest(BATTLE_BASE, '/king/start', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, troops }),
  });
}

export function completeKingBattle(telegramId, battleId, forfeited) {
  return apiRequest(BATTLE_BASE, '/king/complete', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, battle_id: battleId, forfeited }),
  });
}

export function getSiegePool() {
  return apiRequest(BATTLE_BASE, '/king/siege-pool');
}

export function contributeSiegePool(telegramId, troops) {
  return apiRequest(BATTLE_BASE, '/king/siege-pool/contribute', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, troops }),
  });
}

export function withdrawSiegePool(telegramId) {
  return apiRequest(BATTLE_BASE, '/king/siege-pool/withdraw', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function getSiegeROI(troops) {
  return apiRequest(BATTLE_BASE, '/king/siege-pool/roi', {
    method: 'POST',
    body: JSON.stringify({ troops }),
  });
}

export function startSiegeAttack(telegramId) {
  return apiRequest(BATTLE_BASE, '/king/siege-attack', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId }),
  });
}

export function getKingReinforcements() {
  return apiRequest(BATTLE_BASE, '/king/reinforcements');
}

export function contributeReinforcements(troops) {
  return apiRequest(BATTLE_BASE, '/king/reinforcements/contribute', {
    method: 'POST',
    body: JSON.stringify({ troops }),
  });
}

export function withdrawReinforcements() {
  return apiRequest(BATTLE_BASE, '/king/reinforcements/withdraw', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function getKingBattleReplay() {
  return apiRequest(BATTLE_BASE, '/king/battle-replay');
}

// --- Wallet ---

const WALLET_BASE = '/api/wallet';

export function getGameWalletAddress() {
  return apiRequest(WALLET_BASE, '/address');
}

export function getWalletHistory() {
  return apiRequest(WALLET_BASE, '/history');
}

export function getFinanceStats() {
  return apiRequest(WALLET_BASE, '/finance-stats');
}

function postWalletAddress(address) {
  // explicit = адрес пришёл после КЛИКА «Подключить кошелёк» (окно 5 мин с момента открытия модалки TonConnect),
  // а не после восстановления сессии при запуске. Сервер по нему переносит HydraNFT на этот аккаунт.
  let explicit = false;
  try { explicit = (Date.now() - (window.__cvExplicitConnectAt || 0)) < 5 * 60 * 1000; } catch (_) {}
  return apiRequest(WALLET_BASE, '/save-address', {
    method: 'POST',
    body: JSON.stringify({ address, explicit }),
  });
}

// SVCWALLET-1212: понятный отказ на служебный кошелёк (экраны гасят ошибку молча, поэтому показываем здесь).
let serviceWalletWarned = 0;
export function saveWalletAddress(address) {
  return postWalletAddress(address).catch((e) => {
    if (e?.data?.code === 'service_wallet' && Date.now() - serviceWalletWarned > 10000) {
      serviceWalletWarned = Date.now();
      const tg = window.Telegram?.WebApp;
      const ru = /^(ru|uk|be|kk)/.test(tg?.initDataUnsafe?.user?.language_code || 'ru');
      const parts = String(e.data.message || '').split(' / ');
      const text = (parts.length < 2 || ru ? parts[0] : parts[1]) || e.message; // parts.length < 2 — уже переведено
      try { if (tg?.showAlert) tg.showAlert(text); else window.alert(text); } catch (_) { /* окно уже открыто */ }
    }
    throw e;
  });
}

export function requestWithdraw(amount, type = 'player') {
  return apiRequest(WALLET_BASE, '/withdraw', {
    method: 'POST',
    body: JSON.stringify({ amount, type }),
  });
}

// Сколько игрок получит на кошелёк и в какой валюте (сейчас вывод идёт в CROWN). Ничего не списывает.
export function getWithdrawQuote(amount, type = 'player') {
  return apiRequest(WALLET_BASE, `/withdraw-quote?amount=${encodeURIComponent(amount)}&type=${encodeURIComponent(type)}`);
}

export function getReferralBalance() {
  return apiRequest(WALLET_BASE, '/referral-balance');
}

// --- Cross-game transfer (Crownville <-> Basilisk) ---
export function getXferQuote(amount) {
  const q = amount != null && amount !== '' ? `?amount=${encodeURIComponent(amount)}` : '';
  return apiRequest(WALLET_BASE, `/xfer/quote${q}`);
}
export function sendXfer(amount) {
  return apiRequest(WALLET_BASE, '/xfer/send', { method: 'POST', body: JSON.stringify({ amount }) });
}
// Корм для Василисков: еда/дерево/руда Crownville → Basilisk (Олег 06.10.2026).
export function getFeedInfo() {
  return apiRequest('/api/xgame', '/feed/info');
}
export function sendFeed(pack) {
  return apiRequest('/api/xgame', '/feed/send', { method: 'POST', body: JSON.stringify(pack), retry: false });
}

// --- Market ---

const MARKET_BASE = '/api/market';

export function getMarketOrders(telegramId, pair, { sortBy, sortDir, limit, offset } = {}) {
  return apiRequest(MARKET_BASE, '/orders', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, pair, sort_by: sortBy, sort_dir: sortDir, limit, offset }),
  });
}

export function seedMarketOrders() {
  return apiRequest(MARKET_BASE, '/seed', { method: 'POST' });
}

export function createMarketOrder(telegramId, pair, amount, pricePerUnit) {
  return apiRequest(MARKET_BASE, '/create-order', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, pair, amount, pricePerUnit }),
  });
}

export function buyMarketOrder(telegramId, orderId) {
  return apiRequest(MARKET_BASE, '/buy-order', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, order_id: orderId }),
  });
}

// Buy order (bid): the buyer escrows the payment and waits for sellers.
export function createBuyMarketOrder(telegramId, pair, amount, pricePerUnit) {
  return apiRequest(MARKET_BASE, '/create-buy-order', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, pair, amount, pricePerUnit }),
  });
}

// Seller delivers `amount` of the resource into an existing bid.
export function fillBuyMarketOrder(telegramId, orderId, amount) {
  return apiRequest(MARKET_BASE, '/fill-buy-order', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, order_id: orderId, amount }),
  });
}

export function cancelMarketOrder(telegramId, orderId, payCurrency = 'ton') {
  return apiRequest(MARKET_BASE, '/cancel-order', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, order_id: orderId, pay_currency: payCurrency }),
  });
}

export function getMarketHistory(telegramId, pair) {
  const params = new URLSearchParams({ telegram_id: telegramId });
  if (pair) params.set('pair', pair);
  return apiRequest(MARKET_BASE, `/history?${params}`);
}

export function getMarketStats() {
  return apiRequest(MARKET_BASE, '/stats');
}

export function getMarketChart(pair, period = '24h') {
  const params = new URLSearchParams({ period });
  if (pair) params.set('pair', pair);
  return apiRequest(MARKET_BASE, `/chart?${params}`);
}

// Остаток голда казны на откуп — баннер «Казна Короны» на титульной.
export function fetchTreasuryBuyout() {
  return apiRequest(MARKET_BASE, '/treasury-buyout', { retry: false });
}
// Живой ценовой фид от 100 MM (голд/ресурс) — график Бинарки для ресурс-пар.
// Без pair → сводка (chartsReady/mmCount). С pair → свечи по таймфрейму.
export function marketPriceFeed(pair, tf, binary) {
  const qs = [];
  if (pair) qs.push(`pair=${encodeURIComponent(pair)}`);
  if (tf) qs.push(`tf=${encodeURIComponent(tf)}`);
  if (binary) qs.push('binary=1'); // Бинарка: свой «от балды» фид, отвязанный от рынка
  return apiRequest(MARKET_BASE, `/pricefeed${qs.length ? '?' + qs.join('&') : ''}`);
}

// --- Item market (рынок предметов) ---

const ITEM_MARKET_BASE = '/api/market-items';

export function getItemMarketList(category) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  const qs = params.toString();
  return apiRequest(ITEM_MARKET_BASE, `/list${qs ? `?${qs}` : ''}`);
}

export function getItemMarketSellable() {
  return apiRequest(ITEM_MARKET_BASE, '/sellable');
}

export function sellItemMarket({ itemId, instanceId, amount, pricePerUnit }) {
  return apiRequest(ITEM_MARKET_BASE, '/sell', {
    method: 'POST',
    body: JSON.stringify({ itemId, instanceId, amount, pricePerUnit }),
  });
}

export function buyItemMarket(orderId, amount) {
  return apiRequest(ITEM_MARKET_BASE, '/buy', {
    method: 'POST',
    body: JSON.stringify({ orderId, amount }),
  });
}

export function cancelItemMarket(orderId) {
  return apiRequest(ITEM_MARKET_BASE, '/cancel', {
    method: 'POST',
    body: JSON.stringify({ orderId }),
  });
}

// --- Clans ---

const CLAN_BASE = '/api/clan';

export function getClanMy() {
  return apiRequest(CLAN_BASE, '/my');
}

export function getClanList() {
  return apiRequest(CLAN_BASE, '/list');
}

export function getClanInfo(clanId) {
  return apiRequest(CLAN_BASE, `/info/${clanId}`);
}

export function getClanByInvite(code) {
  return apiRequest(CLAN_BASE, `/by-invite/${code}`);
}

export function createClan(name) {
  return apiRequest(CLAN_BASE, '/create', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export function joinClan(clanId, inviteCode) {
  return apiRequest(CLAN_BASE, '/join', {
    method: 'POST',
    body: JSON.stringify({ clanId, inviteCode }),
  });
}

export function leaveClan() {
  return apiRequest(CLAN_BASE, '/leave', { method: 'POST' });
}

export function kickClanMember(targetId) {
  return apiRequest(CLAN_BASE, '/kick', {
    method: 'POST',
    body: JSON.stringify({ targetId }),
  });
}

export function setClanRole(targetId, role) {
  return apiRequest(CLAN_BASE, '/set-role', {
    method: 'POST',
    body: JSON.stringify({ targetId, role }),
  });
}

export function transferClanLeader(targetId) {
  return apiRequest(CLAN_BASE, '/transfer-leader', {
    method: 'POST',
    body: JSON.stringify({ targetId }),
  });
}

export function submitClanCsTournament(memberIds) {
  return apiRequest(CLAN_BASE, '/cs-tournament', {
    method: 'POST',
    body: JSON.stringify({ memberIds }),
  });
}

export function upgradeClan() {
  return apiRequest(CLAN_BASE, '/upgrade', { method: 'POST' });
}

export function renameClan(name) {
  return apiRequest(CLAN_BASE, '/rename', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function changeClanAvatar(clanId, file) {
  const formData = new FormData();
  formData.append('avatar', file);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const initData = window.Telegram?.WebApp?.initData || '';
    const headers = {};
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    const res = await fetch(`${CLAN_BASE}/avatar/${clanId}`, {
      method: 'POST',
      headers,
      body: formData,
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || trx('Server error'));
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(trx('Server not responding.'));
    throw e;
  } finally {
    clearTimeout(timeout);
  }
}

export function setClanRequirements(reqs) {
  return apiRequest(CLAN_BASE, '/requirements', {
    method: 'POST',
    body: JSON.stringify(reqs),
  });
}

export function dissolveClan() {
  return apiRequest(CLAN_BASE, '/dissolve', { method: 'POST' });
}

export function getClanTreasury() {
  return apiRequest(CLAN_BASE, '/treasury');
}

export function distributeClanTreasury(targetId, amounts, loan = false) {
  return apiRequest(CLAN_BASE, '/distribute', {
    method: 'POST',
    body: JSON.stringify({ targetId, amounts, loan: !!loan }),
  });
}

export function donateToClan(amounts) {
  return apiRequest(CLAN_BASE, '/donate', {
    method: 'POST',
    body: JSON.stringify({ amounts }),
  });
}

export function getClanResearch() {
  return apiRequest(CLAN_BASE, '/research');
}

export function doClanResearch(researchId) {
  return apiRequest(CLAN_BASE, '/research', {
    method: 'POST',
    body: JSON.stringify({ researchId }),
  });
}

export function getClanRequests() {
  return apiRequest(CLAN_BASE, '/requests');
}

export function approveClanRequest(targetId) {
  return apiRequest(CLAN_BASE, '/approve-request', {
    method: 'POST',
    body: JSON.stringify({ targetId }),
  });
}

export function rejectClanRequest(targetId) {
  return apiRequest(CLAN_BASE, '/reject-request', {
    method: 'POST',
    body: JSON.stringify({ targetId }),
  });
}

export function setClanJoinMode(mode) {
  return apiRequest(CLAN_BASE, '/join-mode', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
}

export function setClanDescription(description) {
  return apiRequest(CLAN_BASE, '/description', {
    method: 'POST',
    body: JSON.stringify({ description }),
  });
}

export function getClanContributions() {
  return apiRequest(CLAN_BASE, '/contributions');
}

export function getClanTreasuryLog(type = 'all', sort = 'date') {
  return apiRequest(CLAN_BASE, `/treasury-log?type=${type}&sort=${sort}`);
}

export function getClanMemberLog() {
  return apiRequest(CLAN_BASE, '/member-log');
}

// ─── Shop ───
const SHOP_BASE = '/api/shop';

export function getShopCatalog() { return apiRequest(SHOP_BASE, ''); }
export function buyShopItem(itemId, quantity = 1, payWith = 'ton') {
  return apiRequest(SHOP_BASE, '/buy', {
    method: 'POST',
    body: JSON.stringify({ itemId, quantity, payWith }),
  });
}
export function purchaseVip(planId) {
  return apiRequest(SHOP_BASE, '/vip', {
    method: 'POST',
    body: JSON.stringify({ planId }),
  });
}
export function claimVipDaily() {
  return apiRequest(SHOP_BASE, '/vip/claim', { method: 'POST' });
}
export function buyShopPack(packId, payWith = 'ton') {
  return apiRequest(SHOP_BASE, '/pack', {
    method: 'POST',
    body: JSON.stringify({ packId, payWith }),
  });
}

// ─── Bank ───
const BANK_BASE = '/api/bank';

export function getBankInfo() { return apiRequest(BANK_BASE, ''); }
export function bankDeposit(resource, amount, termDays) {
  return apiRequest(BANK_BASE, '/deposit', {
    method: 'POST',
    body: JSON.stringify({ resource, amount, termDays }),
  });
}
export function bankWithdraw(depositId) {
  return apiRequest(BANK_BASE, '/withdraw', {
    method: 'POST',
    body: JSON.stringify({ depositId }),
  });
}
export function bankTopup(depositId, amount) {
  return apiRequest(BANK_BASE, '/topup', {
    method: 'POST',
    body: JSON.stringify({ depositId, amount }),
  });
}
export function bankLandSave(amount) {
  return apiRequest(BANK_BASE, '/land-save', { method: 'POST', body: JSON.stringify({ amount }) });
}
export function bankReinvest(depositId, enabled) {
  return apiRequest(BANK_BASE, '/reinvest', {
    method: 'POST',
    body: JSON.stringify({ depositId, enabled }),
  });
}

// ─── Бинарка ОТС (бинарные опционы, GOLD/GRAM) ───
export function binaryInfo() { return apiRequest(BANK_BASE, '/binary'); }
export function binaryHistory() { return apiRequest(BANK_BASE, '/binary/history'); }
export function binaryPlace(direction, durationSec, amount, entryPrice, pair, currency) {
  return apiRequest(BANK_BASE, '/binary/place', {
    method: 'POST',
    body: JSON.stringify({ direction, durationSec, amount, entryPrice, pair, currency }),
    retry: false,
  });
}
// Разовая разблокировка ставок в GRAM за 1 GRAM (Olegka 2026-08-24).
export function binaryTonUnlock() {
  return apiRequest(BANK_BASE, '/binary/ton/unlock', { method: 'POST', body: JSON.stringify({}) });
}
export function binarySettle(betId, exitPrice) {
  return apiRequest(BANK_BASE, '/binary/settle', {
    method: 'POST',
    body: JSON.stringify({ betId, exitPrice }),
  });
}

// ─── Кредиты банка под залог NFTrelikt / HydraNFT (2026-08-21) ───
export function getCreditState() { return apiRequest(BANK_BASE, '/credit/state'); }
export function creditEnter() {
  return apiRequest(BANK_BASE, '/credit/enter', { method: 'POST', body: JSON.stringify({}) });
}
export function creditUnlockSlot() {
  return apiRequest(BANK_BASE, '/credit/unlock-slot', { method: 'POST', body: JSON.stringify({}) });
}
export function creditBankTake(items, termDays) {
  return apiRequest(BANK_BASE, '/credit/bank/take', { method: 'POST', body: JSON.stringify({ items, termDays }) });
}
export function creditBankRepay(loanId) {
  return apiRequest(BANK_BASE, '/credit/bank/repay', { method: 'POST', body: JSON.stringify({ loanId }) });
}
export function creditBankPartialRepay(loanId, pct) {
  return apiRequest(BANK_BASE, '/credit/bank/partial-repay', { method: 'POST', body: JSON.stringify({ loanId, pct }) });
}
export function creditBankAutoRepay(loanId, enabled, pct) {
  return apiRequest(BANK_BASE, '/credit/bank/auto-repay', { method: 'POST', body: JSON.stringify({ loanId, enabled, pct }) });
}
export function creditPrivateOffer(collType, amount, ratePerDay, termDays) {
  return apiRequest(BANK_BASE, '/credit/private/offer', { method: 'POST', body: JSON.stringify({ collType, amount, ratePerDay, termDays }) });
}
export function creditPrivateCancel(offerId) {
  return apiRequest(BANK_BASE, '/credit/private/cancel', { method: 'POST', body: JSON.stringify({ offerId }) });
}
export function creditPrivateTake(offerId, items) {
  return apiRequest(BANK_BASE, '/credit/private/take', { method: 'POST', body: JSON.stringify({ offerId, items }) });
}
export function creditPrivateRepay(offerId) {
  return apiRequest(BANK_BASE, '/credit/private/repay', { method: 'POST', body: JSON.stringify({ offerId }) });
}
export function creditPrivatePartialRepay(offerId, pct) {
  return apiRequest(BANK_BASE, '/credit/private/partial-repay', { method: 'POST', body: JSON.stringify({ offerId, pct }) });
}
export function creditPrivateAutoRepay(offerId, enabled, pct) {
  return apiRequest(BANK_BASE, '/credit/private/auto-repay', { method: 'POST', body: JSON.stringify({ offerId, enabled, pct }) });
}
export function creditPrivateClaim(offerId) {
  return apiRequest(BANK_BASE, '/credit/private/claim', { method: 'POST', body: JSON.stringify({ offerId }) });
}

// ─── AMM — автоматический маркет-мейкер (2026-08-24) ───
export function ammState() { return apiRequest(BANK_BASE, '/amm/state'); }
export function ammEnter() {
  return apiRequest(BANK_BASE, '/amm/enter', { method: 'POST', body: JSON.stringify({}) });
}
export function ammDeposit(pair, baseAmt, quoteAmt) {
  return apiRequest(BANK_BASE, '/amm/deposit', { method: 'POST', body: JSON.stringify({ pair, baseAmt, quoteAmt }) });
}
export function ammWithdraw(positionId) {
  return apiRequest(BANK_BASE, '/amm/withdraw', { method: 'POST', body: JSON.stringify({ positionId }) });
}

// ─── Биржа — стакан/order-book (2026-08-24) ───
export function bourseState(pair) {
  return apiRequest(BANK_BASE, `/bourse/state${pair ? `?pair=${encodeURIComponent(pair)}` : ''}`);
}
export function bourseEnter() {
  return apiRequest(BANK_BASE, '/bourse/enter', { method: 'POST', body: JSON.stringify({}) });
}
export function boursePlace(pair, side, price, baseSize) {
  return apiRequest(BANK_BASE, '/bourse/place', { method: 'POST', body: JSON.stringify({ pair, side, price, baseSize }) });
}
export function bourseCancel(orderId) {
  return apiRequest(BANK_BASE, '/bourse/cancel', { method: 'POST', body: JSON.stringify({ orderId }) });
}

// ─── Army Lending ───
const ARMY_BASE = '/api/army';

export function getArmyCapStatus() { return request('/army-cap/status'); }
export function getCraftingRecipes() { return request('/crafting/recipes'); }
export function craftRecipe(recipeId) {
  return request('/crafting/craft', {
    method: 'POST',
    body: JSON.stringify({ recipeId }),
  });
}
export function getEconomyCapStatus() { return request('/economy-cap/status'); }
const CLAN_WAR_BASE = '/api/clan-war';
export function getClanWarStatus() { return apiRequest(CLAN_WAR_BASE, '/status'); }
export function getClanWarLeaderboard() { return apiRequest(CLAN_WAR_BASE, '/leaderboard?limit=25'); }
export function exchangeArmyUnits(unitType, unitCount, itemKey) {
  return request('/army-cap/exchange', {
    method: 'POST',
    body: JSON.stringify({ unitType, unitCount, itemKey }),
  });
}

export function getArmyLending() { return apiRequest(ARMY_BASE, '/lending'); }
export function lendArmy(targetId, type, count, durationHours) {
  return apiRequest(ARMY_BASE, '/lend', {
    method: 'POST',
    body: JSON.stringify({ targetId, type, count, durationHours }),
  });
}
export function recallArmy(lendId) {
  return apiRequest(ARMY_BASE, '/recall', {
    method: 'POST',
    body: JSON.stringify({ lendId }),
  });
}

// ─── Fair ───
const FAIR_BASE = '/api/fair';

export function getFairInfo() { return apiRequest(FAIR_BASE, ''); }
export function buyFairPass() { return apiRequest(FAIR_BASE, '/buy-pass', { method: 'POST' }); }
export function unlockFairEntertainment(entId) {
  return apiRequest(FAIR_BASE, '/entertainment/unlock', {
    method: 'POST',
    body: JSON.stringify({ entId }),
  });
}
export function buyFromTrader(itemId) {
  return apiRequest(FAIR_BASE, '/trader/buy', {
    method: 'POST',
    body: JSON.stringify({ itemId }),
  });
}
export function spinWheel(wheelType, payResource) {
  return apiRequest(FAIR_BASE, '/roulette/spin', {
    method: 'POST',
    body: JSON.stringify({ wheelType, payResource }),
  });
}
export function spinWheelMulti(wheelType, payResource, count) {
  return apiRequest(FAIR_BASE, '/roulette/multi', {
    method: 'POST',
    body: JSON.stringify({ wheelType, payResource, count }),
  });
}
export function buySpinPack(packId) {
  return apiRequest(FAIR_BASE, '/roulette/buy-pack', {
    method: 'POST',
    body: JSON.stringify({ packId }),
  });
}
export function getRollsState() { return apiRequest(FAIR_BASE, '/rolls'); }
export function joinRolls(gold, food, wood, ore, tons = 0) {
  return apiRequest(FAIR_BASE, '/rolls/join', {
    method: 'POST',
    body: JSON.stringify({ gold, food, wood, ore, tons }),
  });
}

// Гадалка (Таро)
export function drawTarot(spread, payWith, stageStub) {
  // stageStub: на стейдже GRAM не списывается — CrownPay счёт не выставляет (сервер проверяет хост сам).
  return apiRequest(FAIR_BASE, '/tarot/draw', {
    method: 'POST',
    body: JSON.stringify(payWith ? { spread, payWith, ...(stageStub ? { stageStub: true } : {}) } : { spread }),
  });
}

// GRAM Rolls
export function getTonRollsState() { return apiRequest(FAIR_BASE, '/ton-rolls'); }
export function joinTonRolls(tons) {
  return apiRequest(FAIR_BASE, '/ton-rolls/join', {
    method: 'POST',
    body: JSON.stringify({ tons }),
  });
}

// Ambassador Rolls Rooms
export function createAmbRoom(type, maxPlayers, timerSec) {
  return apiRequest(FAIR_BASE, '/amb-rolls/create', {
    method: 'POST', body: JSON.stringify({ type, maxPlayers, timerSec }),
  });
}
export function getMyAmbRoom() { return apiRequest(FAIR_BASE, '/amb-rolls/my'); }
export function getAmbRoom(roomId) { return apiRequest(FAIR_BASE, `/amb-rolls/${roomId}`); }
export function joinAmbRoom(roomId, bet) {
  return apiRequest(FAIR_BASE, `/amb-rolls/${roomId}/join`, {
    method: 'POST', body: JSON.stringify(bet),
  });
}
export function stopAmbRoom() {
  return apiRequest(FAIR_BASE, '/amb-rolls/stop', { method: 'POST' });
}
export function updateAmbRoom(maxPlayers, timerSec) {
  return apiRequest(FAIR_BASE, '/amb-rolls/update', {
    method: 'POST', body: JSON.stringify({ maxPlayers, timerSec }),
  });
}

// ── Casino mini-games (Crash / Mines / Plinko / Ladder) ──
const GAMES_BASE = '/api/games';
function gamesPost(path, body) {
  return apiRequest(GAMES_BASE, path, { method: 'POST', body: JSON.stringify(body || {}), retry: false });
}
export function getGamesOverview() { return apiRequest(GAMES_BASE, ''); }
export function getCrashState() { return apiRequest(GAMES_BASE, '/crash'); }
export function crashBet(currency, amount, autoCashout) { return gamesPost('/crash/bet', { currency, amount, autoCashout }); }
export function crashCashout() { return gamesPost('/crash/cashout'); }
export function minesStart(currency, amount, bombs) { return gamesPost('/mines/start', { currency, amount, bombs }); }
export function minesReveal(tile) { return gamesPost('/mines/reveal', { tile }); }
export function minesCashout() { return gamesPost('/mines/cashout'); }
export function ladderStart(currency, amount, difficulty) { return gamesPost('/ladder/start', { currency, amount, difficulty }); }
export function ladderPick(tile) { return gamesPost('/ladder/pick', { tile }); }
export function ladderCashout() { return gamesPost('/ladder/cashout'); }
export function plinkoDrop(currency, amount, risk) { return gamesPost('/plinko/drop', { currency, amount, risk }); }
export function slotsSpin(currency, amount) { return gamesPost('/slots/spin', { currency, amount }); }

// Витрина королевств (13.12.2026, сервер: server/kingdom.js)
const kingdomRequest = (path, body) => apiRequest('/api/kingdom', path, body ? { method: 'POST', body: JSON.stringify(body) } : {});
export const fetchKingdom = (id) => kingdomRequest('/' + encodeURIComponent(id));
export const likeKingdom = (id, on) => kingdomRequest('/' + encodeURIComponent(id) + '/like', { on });
export const hideKingdom = (hidden) => kingdomRequest('/hidden', { hidden });
export const saveKingdomLayout = (body) => kingdomRequest('/layout', body);
export const giftKingdom = (id, gram, key) => kingdomRequest('/' + encodeURIComponent(id) + '/gift', { gram, key }); // key — номер нажатия, повтор не дарит второй раз

// Rankings
export function fetchRankings(tab = 'power') {
  return request(`/rankings?tab=${tab}`);
}

// PvP Leagues — топ-50 по силе в каждой лиге
export function fetchLeagues() {
  return request('/leagues');
}

// Закрыть «свежую» плашку сундука на странице Лиг (сундук остаётся в Складе → Сокровища).
export function ackLeagueChest() {
  return request('/leagues/chest/ack', { method: 'POST' });
}

// Открыть сундук за переход в лигу из Склад → Сокровища — содержимое падает на счета.
export function openLeagueChest(chestId) {
  return request('/leagues/chest/open', { method: 'POST', body: JSON.stringify({ chestId }) });
}

// ─── Emission pool ───
export function fetchEmissionPoolStatus() {
  return request('/emission-pool/status');
}
export function reinvest(resource, count) {
  return request('/emission-pool/reinvest', {
    method: 'POST',
    body: JSON.stringify({ resource, count }),
  });
}
export function setAutoReinvest(resource, enabled) {
  return request('/emission-pool/auto', {
    method: 'POST',
    body: JSON.stringify({ resource, enabled }),
  });
}

// ─── Quests ───
export function fetchQuests() { return request('/quests'); }
export function claimQuest(questId) {
  return request(`/quests/${encodeURIComponent(questId)}/claim`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// ─── Tournament ───
const TOURNAMENT_BASE = '/api/tournament';

export function getTournamentState() { return apiRequest(TOURNAMENT_BASE, '/state'); }
export function tournamentOptIn() {
  return apiRequest(TOURNAMENT_BASE, '/opt-in', { method: 'POST', body: JSON.stringify({}) });
}
export function getTournamentLeaderboard() { return apiRequest(TOURNAMENT_BASE, '/leaderboard'); }
export function tournamentFindOpponent() {
  return apiRequest(TOURNAMENT_BASE, '/find', { method: 'POST', body: JSON.stringify({}) });
}
export function tournamentAccept(challengeId) {
  return apiRequest(TOURNAMENT_BASE, '/accept', { method: 'POST', body: JSON.stringify({ challengeId }) });
}
export function tournamentAttack(challengeId) {
  return apiRequest(TOURNAMENT_BASE, '/attack', { method: 'POST', body: JSON.stringify({ challengeId }) });
}
export function tournamentReject(challengeId) {
  return apiRequest(TOURNAMENT_BASE, '/reject', { method: 'POST', body: JSON.stringify({ challengeId }) });
}
export function getTournamentHistory() { return apiRequest(TOURNAMENT_BASE, '/history'); }
export function getTournamentPast() { return apiRequest(TOURNAMENT_BASE, '/past'); }
export function getTournamentPacks() { return apiRequest(TOURNAMENT_BASE, '/packs'); }
export function tournamentBuyResourcePack() {
  return apiRequest(TOURNAMENT_BASE, '/buy-resource-pack', { method: 'POST', body: JSON.stringify({}) });
}
export function tournamentBuyTonPack() {
  return apiRequest(TOURNAMENT_BASE, '/buy-ton-pack', { method: 'POST', body: JSON.stringify({}) });
}
export function tournamentBuyPowerBoost() {
  return apiRequest(TOURNAMENT_BASE, '/buy-power-boost', { method: 'POST', body: JSON.stringify({}) });
}

// ── Hero artifacts ──────────────────────────────────────────────────────────
const HERO_BASE = '/api/hero';

export function getHeroArtifacts() { return apiRequest(HERO_BASE, '/artifacts'); }
export function equipArtifact(heroId, slotId, instanceId) {
  return apiRequest(HERO_BASE, '/equip', { method: 'POST', body: JSON.stringify({ heroId, slotId, instanceId }) });
}
export function unequipArtifact(heroId, slotId) {
  return apiRequest(HERO_BASE, '/unequip', { method: 'POST', body: JSON.stringify({ heroId, slotId }) });
}
// Надеть/снять NFT Relikt на героя (heroId пустой = снять).
export function equipRelikt(heroId) {
  return apiRequest(HERO_BASE, '/relikt/equip', { method: 'POST', body: JSON.stringify({ heroId: heroId || null }) });
}
export function setReliktActiveKind(kind) {
  return apiRequest(HERO_BASE, '/relikt/active', { method: 'POST', body: JSON.stringify({ kind }) });
}
export function buyArtifact(kind) {
  return apiRequest(HERO_BASE, '/shop/buy', { method: 'POST', body: JSON.stringify({ kind }) });
}
export function forgeArtifacts(instanceIds) {
  return apiRequest(HERO_BASE, '/forge', { method: 'POST', body: JSON.stringify({ instanceIds }) });
}
export function forgeAllArtifacts(rarity) {
  return apiRequest(HERO_BASE, '/forge-all', { method: 'POST', body: JSON.stringify({ rarity }) });
}
export function burnLegendaryArtifacts(instanceIds) {
  return apiRequest(HERO_BASE, '/burn-legendary', { method: 'POST', body: JSON.stringify({ instanceIds }) });
}
export function meltLegendaryArtifacts(instanceIds) {
  return apiRequest(HERO_BASE, '/melt-legendary', { method: 'POST', body: JSON.stringify({ instanceIds }) });
}
// HydraNFT forge (Мастерская): transfer legendary artifacts hero ⇄ forge slots.
export function getHydraForge() { return apiRequest(HERO_BASE, '/hydra'); }
export function transferToHydra(instanceId) {
  return apiRequest(HERO_BASE, '/hydra/transfer', { method: 'POST', body: JSON.stringify({ instanceId }) });
}
// Multi-select: передать сразу несколько легендарок (одетых и из инвентаря) на чеканку HydraNFT.
export function transferBatchToHydra(instanceIds) {
  return apiRequest(HERO_BASE, '/hydra/transfer-batch', { method: 'POST', body: JSON.stringify({ instanceIds }) });
}
export function withdrawFromHydra(instanceId) {
  return apiRequest(HERO_BASE, '/hydra/withdraw', { method: 'POST', body: JSON.stringify({ instanceId }) });
}
// Лаборатория: переработка яиц в Золотые яйца (1 = 1000 яиц + 10к золота).
export function getGoldenEggs() { return apiRequest(HERO_BASE, '/golden-eggs'); }
// Золотые яйца → Crown Miner (корм для бура).
export function sendGoldenEggsToBasilisk(count) {
  return apiRequest(HERO_BASE, '/golden-eggs/send-basilisk', { method: 'POST', body: JSON.stringify({ count }) });
}
export function sendGoldenEggsToMiner(count) {
  return apiRequest(HERO_BASE, '/golden-eggs/send-miner', { method: 'POST', body: JSON.stringify({ count }) });
}
export function convertGoldenEggs(count) {
  return apiRequest(HERO_BASE, '/golden-eggs/convert', { method: 'POST', body: JSON.stringify({ count }) });
}
// Вернуть юнит Basilisk Lega1 обратно в игру Basilisk за 10000 золота.
export function returnBasiliskUnit() {
  return apiRequest(HERO_BASE, '/hydra/basilisk/return', { method: 'POST', body: JSON.stringify({}) });
}
// Юниты Basilisk Lega1 из склада «Драгоценности» (по индексу). Комиссия 10000 яиц.
export function basiliskVaultUnitToForge(index) {
  return apiRequest(HERO_BASE, '/hydra/basilisk/vault/to-forge', { method: 'POST', body: JSON.stringify({ index }) });
}
export function basiliskVaultUnitReturn(index) {
  return apiRequest(HERO_BASE, '/hydra/basilisk/vault/return', { method: 'POST', body: JSON.stringify({ index }) });
}
// Выковать HydraNFT из 10 легендарных + Basilisk (плата в GRAM, сжигает вход).
export function mintHydraNFT() {
  return apiRequest(HERO_BASE, '/hydra/mint', { method: 'POST', body: JSON.stringify({}) });
}
export function mintHydraStart() {
  return apiRequest(HERO_BASE, '/hydra/mint/start', { method: 'POST', body: JSON.stringify({}) });
}
export function mintHydraFinish(memo) {
  return apiRequest(HERO_BASE, '/hydra/mint/finish', { method: 'POST', body: JSON.stringify({ memo }) });
}
// Сообщаем серверу, что транзакция подтверждена в кошельке — он заблокирует новый минт,
// чтобы игрок не оплатил тот же крафт второй раз, пока платёж идёт.
export function mintHydraPaid(memo) {
  return apiRequest(HERO_BASE, '/hydra/mint/paid', { method: 'POST', body: JSON.stringify({ memo }) });
}
// Минт HydraNFT за CROWN (19.10.2026): счёт на перевод жетона CROWN с кошелька игрока.
export function mintHydraCrownStart(wallet) {
  return apiRequest(HERO_BASE, '/hydra/mint/crown/start', { method: 'POST', body: JSON.stringify({ wallet }) });
}
export function mintHydraCrownCancel(memo) {
  return apiRequest(HERO_BASE, '/hydra/mint/crown/cancel', { method: 'POST', body: JSON.stringify({ memo }) });
}
export function getHydraMarketListings() {
  return apiRequest(HERO_BASE, '/hydra/market/listings', { method: 'GET' });
}
export function getMyHydraListings() {
  return apiRequest(HERO_BASE, '/hydra/market/mine', { method: 'GET' });
}
export function listHydraNft({ nftAddr, index, gradation, priceTon, sellerWallet }) {
  return apiRequest(HERO_BASE, '/hydra/market/list', { method: 'POST', body: JSON.stringify({ nftAddr, index, gradation, priceTon, sellerWallet }) });
}
export function buyHydraListing({ listingId, buyerWallet }) {
  return apiRequest(HERO_BASE, '/hydra/market/buy', { method: 'POST', body: JSON.stringify({ listingId, buyerWallet }) });
}
export function cancelHydraListing(listingId) {
  return apiRequest(HERO_BASE, '/hydra/market/cancel', { method: 'POST', body: JSON.stringify({ listingId }) });
}

// ── Аренда / продажа NFT-артефактов ──────────────────────────────────────────
export function getArtifactRentalState() { return apiRequest(HERO_BASE, '/rental/state'); }
export function offerArtifactRental(artType, instanceId, priceTon, days) {
  return apiRequest(HERO_BASE, '/rental/offer', { method: 'POST', body: JSON.stringify({ artType, instanceId, priceTon, days }) });
}
export function cancelArtifactRental(id) {
  return apiRequest(HERO_BASE, '/rental/cancel', { method: 'POST', body: JSON.stringify({ id }) });
}
export function rentArtifact(id) {
  return apiRequest(HERO_BASE, '/rental/rent', { method: 'POST', body: JSON.stringify({ id }) });
}

// ── Продажа NFT Relikt (заявка → подтверждение владельца) ────────────────────
export function getReliktSaleState() { return apiRequest(HERO_BASE, '/relikt-sale/state'); }
export function offerReliktSale(priceTon) {
  return apiRequest(HERO_BASE, '/relikt-sale/offer', { method: 'POST', body: JSON.stringify({ priceTon }) });
}
export function cancelReliktSale(id) {
  return apiRequest(HERO_BASE, '/relikt-sale/cancel', { method: 'POST', body: JSON.stringify({ id }) });
}
export function buyReliktSale(listingId) {
  return apiRequest(HERO_BASE, '/relikt-sale/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
}

// ── Скинбокс — косметические скины (Olegka 2026-08-27) ───────────────────────
const SKINBOX_BASE = '/api/skinbox';
export function getSkinboxState() { return apiRequest(SKINBOX_BASE, '/state'); }
export function buySkin(slug, pay) {
  return apiRequest(SKINBOX_BASE, '/buy', { method: 'POST', body: JSON.stringify({ slug, pay: pay || 'gold' }) });
}
export function sellSkin(slug) {
  return apiRequest(SKINBOX_BASE, '/sell', { method: 'POST', body: JSON.stringify({ slug }) });
}
export function equipSkin(slug) {
  return apiRequest(SKINBOX_BASE, '/equip', { method: 'POST', body: JSON.stringify({ slug: slug || null }) });
}

// ── Partner Tasks ───────────────────────────────────────────────────────────
const TASKS_BASE = '/api/tasks';

export function fetchTasks() { return apiRequest(TASKS_BASE, ''); }
export function startTask(taskId) {
  return apiRequest(TASKS_BASE, `/${encodeURIComponent(taskId)}/start`, {
    method: 'POST', body: JSON.stringify({}),
  });
}
export function checkTask(taskId) {
  return apiRequest(TASKS_BASE, `/${encodeURIComponent(taskId)}/check`, {
    method: 'POST', body: JSON.stringify({}),
  });
}
export function openTaskChest(tier) {
  return apiRequest(TASKS_BASE, `/open-chest/${encodeURIComponent(tier)}`, {
    method: 'POST', body: JSON.stringify({}),
  });
}

// ── Хранитель Сокровищ / Спящий Василиск (Таверна) ──────────────────────────
const TREASURE_BASE = '/api/treasure';
export function treasureState() { return apiRequest(TREASURE_BASE, '/state'); }
export function treasureStart() { return apiRequest(TREASURE_BASE, '/start', { method: 'POST', body: '{}', retry: false }); }
export function treasureDescend() { return apiRequest(TREASURE_BASE, '/descend', { method: 'POST', body: '{}', retry: false }); }
export function treasureResolve(opts) { return apiRequest(TREASURE_BASE, '/resolve', { method: 'POST', body: JSON.stringify({ knightDied: !!(opts && opts.knightDied) }), retry: false }); }
export function treasureCollect() { return apiRequest(TREASURE_BASE, '/collect', { method: 'POST', body: '{}', retry: false }); }
export function treasureLoseLife() { return apiRequest(TREASURE_BASE, '/loselife', { method: 'POST', body: '{}', retry: false }); }
export function treasureRuneFail() { return apiRequest(TREASURE_BASE, '/runefail', { method: 'POST', body: '{}', retry: false }); }
export function treasureCandle() { return apiRequest(TREASURE_BASE, '/candle', { method: 'POST', body: '{}', retry: false }); }
// ── Ходоки + Амулет Дракариса (событие, /api/walkers) ───────────────────────
function walkersRequest(path, options = {}) {
  return apiRequest('/api/walkers', path, options);
}
export function fetchWalkersState() {
  return walkersRequest('/state', { retry: true });
}
export function contributeWall(amounts) {
  // amounts = { food, wood, ore } — Стену копим ресурсами (2026-08-22).
  return walkersRequest('/wall/contribute', { method: 'POST', body: JSON.stringify(amounts || {}) });
}
export function contributeWallLabor(workers) {
  // Отправить N безработных на стройку Стены — Корона платит золото из казны.
  return walkersRequest('/wall/labor', { method: 'POST', body: JSON.stringify({ workers }) });
}
export function claimDrakaris() {
  return walkersRequest('/drakaris/claim', { method: 'POST', body: JSON.stringify({}) });
}
export function contributeDrakaris(gold) {
  return walkersRequest('/drakaris/contribute', { method: 'POST', body: JSON.stringify({ gold }) });
}
export function summonDrakaris() {
  return walkersRequest('/drakaris/summon', { method: 'POST', body: JSON.stringify({}) });
}
// Докинуть войско в бой во время осады: случайное списание юнитов + игровой ТОН.
export function reinforceSiege() {
  return walkersRequest('/siege/reinforce', { method: 'POST', body: JSON.stringify({}) });
}
export function drakarisCandidate() {
  return walkersRequest('/drakaris/candidate', { method: 'POST', body: JSON.stringify({}) });
}
export function drakarisVote(candidateId) {
  return walkersRequest('/drakaris/vote', { method: 'POST', body: JSON.stringify({ candidateId }) });
}
export function drakarisGuardTransfer(toId) {
  return walkersRequest('/drakaris/guard/transfer', { method: 'POST', body: JSON.stringify({ toId }) });
}
export function drakarisGuardRent(toId, hours) {
  return walkersRequest('/drakaris/guard/rent', { method: 'POST', body: JSON.stringify({ toId, hours }) });
}
// Посох Предводителя Ходоков (2 место оброка): заморозить чужой замок + вынести
// 50% его склада грабежа (1 раз/сутки).
export function leaderStaffStrike(targetId) {
  return walkersRequest('/leader-staff/strike', { method: 'POST', body: JSON.stringify({ targetId }) });
}
// Василиск Александрина (круглый год): заморозить + шанс 2% выиграть Амулет.
export function basiliskHunt() {
  return walkersRequest('/basilisk/hunt', { method: 'POST', body: JSON.stringify({}) });
}
// Одолжить свой Посох игроку (арендатор получает шанс охоты на N дней).
export function leaderStaffLend(toId, days) {
  return walkersRequest('/leader-staff/lend', { method: 'POST', body: JSON.stringify({ toId, days }) });
}
// ── Казна Амулета (держатель распоряжается: банк/кредит) ─────────────────────
export function fetchTreasuryBanner() {
  return walkersRequest('/treasury/banner', { retry: false });
}
export function treasuryBankDeposit(amount) {
  return walkersRequest('/treasury/bank-deposit', { method: 'POST', body: JSON.stringify({ amount }) });
}
export function treasuryBankWithdraw(amount) {
  return walkersRequest('/treasury/bank-withdraw', { method: 'POST', body: JSON.stringify({ amount }) });
}
export function treasuryLend(toId, amount) {
  return walkersRequest('/treasury/lend', { method: 'POST', body: JSON.stringify({ toId, amount }) });
}
export function treasuryRespondLoan(requestId, accept) {
  return walkersRequest('/treasury/loan-respond', { method: 'POST', body: JSON.stringify({ requestId, accept }) });
}
export function treasuryRepayLoan(loanId, amount) {
  return walkersRequest('/treasury/loan-repay', { method: 'POST', body: JSON.stringify({ loanId, amount }) });
}


// ── Садоводство (Gardening) — магазин косметических декораций титульной ──────
const GARDEN_BASE = '/api/garden';
export function getGardenState() { return apiRequest(GARDEN_BASE, '/state'); }
export function buyGardenItem(id, currency) {
  return apiRequest(GARDEN_BASE, '/buy', { method: 'POST', body: JSON.stringify({ id, currency }) });
}
// Купить нарисованную дорожку по её длине в см (10000 голд / 0.01 TON за 1 см).
export function buyGardenPath(lengthCm, currency) {
  return apiRequest(GARDEN_BASE, '/buy-path', { method: 'POST', body: JSON.stringify({ lengthCm, currency }) });
}
