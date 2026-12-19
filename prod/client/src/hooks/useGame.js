import { useState, useEffect, useCallback, useRef } from 'react';
import { fetchGameState, buyBuilding, upgradeBuilding, boostUpgrade as boostUpgradeApi, cancelUpgrade as cancelUpgradeApi, assignWorkers as assignWorkersApi, repairCity as repairCityApi, boostRepair as boostRepairApi, startResearch as startResearchApi, boostResearch as boostResearchApi, buyResearchSlot as buyResearchSlotApi, upgradeHero as upgradeHeroApi, boostHero as boostHeroApi, trainTroops as trainTroopsApi, boostTraining as boostTrainingApi, buyAutoTrain as buyAutoTrainApi, toggleAutoTrain as toggleAutoTrainApi, setAutoTrainType as setAutoTrainTypeApi, upgradeFortressSub as upgradeFortressSubApi, completeFortressSub as completeFortressSubApi, setFortressGarrison as setFortressGarrisonApi, setFortressCatapultGarrison as setFortressCatapultGarrisonApi, boostFortressSub as boostFortressSubApi, useInventoryItem as useInventoryItemApi, useInventoryItemAuto as useInventoryItemAutoApi, useOptimalBoost as useOptimalBoostApi, buyPack as buyPackApi, salvageDomeItem as salvageDomeItemApi, activateDomeFromPool as activateDomeFromPoolApi, exchangePool as exchangePoolApi, setDomePoolPause as setDomePoolPauseApi, sendBasiliskEggs as sendBasiliskEggsApi, withdrawLoot as withdrawLootApi, unlockTroopExchange as unlockTroopExchangeApi, exchangeTroops as exchangeTroopsApi } from '../api';

function getStartParam() {
  try {
    const tgParam = window.Telegram?.WebApp?.initDataUnsafe?.start_param;
    if (tgParam) return tgParam;
  } catch {}
  try {
    const urlParam = new URLSearchParams(window.location.search).get('startapp');
    if (urlParam) return urlParam;
  } catch {}
  return '';
}

function getTelegramUser() {
  try {
    const tg = window.Telegram?.WebApp;
    if (tg?.initDataUnsafe?.user) {
      return {
        id: String(tg.initDataUnsafe.user.id),
        username: tg.initDataUnsafe.user.first_name || tg.initDataUnsafe.user.username || '',
        startParam: getStartParam(),
      };
    }
  } catch {}
  return null;
}

const ZERO_RES = { gold: 0, food: 0, ore: 0, wood: 0 };

let _serverTimeOffset = 0;
let _offsetInitialized = false;
export function getServerNow() {
  return Math.floor(Date.now() / 1000) + _serverTimeOffset;
}

function applyFullState(data) {
  if (data.serverTime) {
    const newOffset = data.serverTime - Math.floor(Date.now() / 1000);
    if (!_offsetInitialized) {
      _serverTimeOffset = newOffset;
      _offsetInitialized = true;
    } else if (Math.abs(newOffset - _serverTimeOffset) > 5) {
      _serverTimeOffset = newOffset;
    }
  }
  return {
    ...data,
    productionPerMinute: data.productionPerMinute || (data.buildings || []).reduce((acc, b) => {
      for (const r of Object.keys(acc)) acc[r] += (b.production?.[r] || 0);
      return acc;
    }, { ...ZERO_RES }),
  };
}

// ПЕРФ 2026-12-02: «ожидающие» ресурсы (+N в ResourceBar) тикают раз в секунду.
// Раньше это был useState в корневом хуке → весь App (~2600 строк) с TopBar,
// BottomNav и открытыми панелями перерисовывался КАЖДУЮ секунду, и тапы по
// кнопкам ждали этот рендер. Теперь значение живёт в маленьком внешнем сторе;
// подписан на него только счётчик в ResourceBar (useSyncExternalStore).
export function createPendingStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set: (next) => {
      const v = typeof next === 'function' ? next(value) : next;
      if (v === value) return;
      value = v;
      listeners.forEach((l) => l());
    },
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
  };
}

export function useGame() {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const pendingStoreRef = useRef(null);
  if (!pendingStoreRef.current) pendingStoreRef.current = createPendingStore({ ...ZERO_RES });
  const pendingStore = pendingStoreRef.current;
  // Прежнее имя сеттера оставлено — все действия ниже зовут его как раньше,
  // но теперь это запись в стор, а не setState корня.
  const setPendingResources = pendingStore.set;
  const userRef = useRef(getTelegramUser());
  const stateRef = useRef(null);
  // Гонки /state ↔ действия (ПЕРФ 2026-12-02): счётчик применённых ответов
  // действий. Ответ /state, стартовавшего ДО применения ответа действия, мог
  // прийти позже и откатить экран к состоянию «до тапа» — такие ответы отбрасываем.
  const actionSeqRef = useRef(0);
  const lastAppliedAtRef = useRef(0);   // когда последний раз применяли свежий state
  const lastPollAtRef = useRef(0);      // когда последний раз стартовал опрос
  const inFlightRef = useRef(null);     // промис текущего /state
  const queuedRef = useRef(null);       // один догоняющий /state для явных reload()
  const markActionApplied = () => {
    actionSeqRef.current++;
    lastAppliedAtRef.current = Date.now();
  };

  const loadAttemptRef = useRef(0);
  const loadFnRef = useRef(null);
  const doLoad = useCallback(async (staleRetry = false) => {
    try {
      if (!userRef.current) {
        for (let i = 0; i < 10; i++) {
          await new Promise(r => setTimeout(r, 500));
          userRef.current = getTelegramUser();
          if (userRef.current) break;
        }
      }
      if (!userRef.current) {
        setError('Please open the game via Telegram');
        setLoading(false);
        return;
      }
      const { id, username, startParam } = userRef.current;
      const startSeq = actionSeqRef.current;
      const data = await fetchGameState(id, username, startParam);
      if (stateRef.current && actionSeqRef.current !== startSeq) {
        // Пока шёл этот /state, применился ответ действия — снимок мог быть
        // сделан сервером ДО действия. Не затираем свежий экран; один раз
        // перезапрашиваем (внутри того же «полёта», ожидающие reload() получат свежак).
        if (!staleRetry) return doLoad(true);
        return;
      }
      const full = applyFullState(data);
      setState(full);
      stateRef.current = full;
      lastAppliedAtRef.current = Date.now();
      setPendingResources(data.pendingResources);
      setError(null);
      setLoading(false);
      loadAttemptRef.current = 0;
    } catch (e) {
      loadAttemptRef.current++;
      if (loadAttemptRef.current <= 3 && !stateRef.current) {
        const delay = Math.min(2000, 500 * loadAttemptRef.current);
        setTimeout(() => loadFnRef.current?.(), delay);
        return;
      }
      setError(e.message);
      setLoading(false);
    }
  }, []);

  // Один /state в полёте. Повторный вызов во время полёта не шлёт параллельный
  // запрос, а ставит ОДИН догоняющий (общий для всех таких вызовов): reload()
  // после мутации вне хука (зима, банк и т.п.) обязан получить снимок ПОСЛЕ неё,
  // а запрос «в полёте» мог стартовать раньше.
  const inFlightAtRef = useRef(0);
  const load = useCallback(() => {
    // Страховка от «вечного» запроса: у /state таймаут 30 с в api.js, но если
    // промис почему-то висит дольше 70 с — не держим на нём опрос и reload().
    if (inFlightRef.current && Date.now() - inFlightAtRef.current > 70000) {
      inFlightRef.current = null;
      queuedRef.current = null;
    }
    if (!inFlightRef.current) {
      const p = doLoad().finally(() => {
        if (inFlightRef.current === p) inFlightRef.current = null;
      });
      inFlightRef.current = p;
      inFlightAtRef.current = Date.now();
      return p;
    }
    if (!queuedRef.current) {
      queuedRef.current = inFlightRef.current
        .catch(() => {})
        .then(() => { queuedRef.current = null; return loadFnRef.current(); });
    }
    return queuedRef.current;
  }, [doLoad]);
  loadFnRef.current = load;

  // Tick pending resources every second (в стор, без ре-рендера App)
  const hasState = !!state;
  useEffect(() => {
    if (!hasState) return;
    const interval = setInterval(() => {
      const s = stateRef.current;
      if (!s) return;
      const prod = s.productionPerMinute;
      const hasProduction = Object.values(prod).some((v) => v > 0);
      if (!hasProduction) return;

      setPendingResources((prev) => {
        const next = { ...prev };
        for (const res of Object.keys(next)) {
          next[res] = +(next[res] + (prod[res] || 0) / 60).toFixed(1);
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [hasState]);

  // Periodically reload to auto-complete upgrades, researches, and sync resources/population
  // ПЕРФ 2026-12-02: интервал считается из state, но сам таймер больше не
  // пересоздаётся на каждый новый state — только при смене каденции (pollMs).
  // Как и раньше, опрос идёт не чаще чем через pollMs после последнего
  // применённого state (или последнего опроса) — нагрузка на сервер та же.
  let pollMs = null;
  if (state) {
    const hasUpgrading = (state.buildings || []).some((b) => b.upgrading);
    const hasResearching = state.research && Object.values(state.research).some((r) => r.researching);
    const hasHeroUpgrading = state.heroes && Object.values(state.heroes).some((h) => h.upgrading);
    const hasTraining = state.training && Object.values(state.training).some((t) => t.count > 0 && t.finishAt);
    const hasRepairing = !!(state.repairing && state.repairing.finishAt);
    const hasAutoTrain = !!state.autoTrain?.active;
    const hasActive = hasUpgrading || hasResearching || hasHeroUpgrading || hasTraining || hasRepairing || hasAutoTrain;

    // 2026-05-06: doubled the polling cadence after the Fair v2 launch.
    // Every /state call rebuilds the full player snapshot (upgrades,
    // research, training, hero, subscriptions, ~10 DB lookups). With
    // 3000+ concurrent players each polling every 3s, the single-thread
    // Node event loop saturated to 100% and request latency climbed to
    // 5-10s. Server-side completions still run on the next request, so
    // halving the client poll rate has no functional cost — just feels
    // a touch less snappy when a 5-second train queue ticks down. UI
    // tickers stay at 1Hz visually since they advance on the client.
    pollMs = hasActive ? ((hasTraining || hasAutoTrain) ? 6000 : 20000) : 120000;
  }
  useEffect(() => {
    if (!pollMs) return;
    let timer = null;
    let stopped = false;
    const schedule = () => {
      if (stopped) return;
      const base = Math.max(lastAppliedAtRef.current, lastPollAtRef.current);
      const wait = Math.max(1000, base + pollMs - Date.now());
      timer = setTimeout(() => {
        if (stopped) return;
        const since = Date.now() - Math.max(lastAppliedAtRef.current, lastPollAtRef.current);
        // Опрос не дублирует запрос «в полёте» (в отличие от явного reload()).
        if (since >= pollMs - 50 && !inFlightRef.current) {
          lastPollAtRef.current = Date.now();
          load();
        }
        schedule();
      }, wait);
    };
    schedule();
    return () => { stopped = true; clearTimeout(timer); };
  }, [pollMs, load]);

  useEffect(() => { load(); }, [load]);

  // UPGFIX-1212: дошёл таймер стройки/исследования/героя/ремонта — сразу берём
  // свежий /state. Раньше уровень поднимался только со следующим опросом (20–40 с),
  // а мгновенные стройки висели на «0с», и игроки перезаходили.
  const doneTriesRef = useRef({ at: 0, n: 0 });
  useEffect(() => {
    if (!state) return;
    const times = [];
    for (const b of state.buildings || []) if (b.upgrading && b.upgradeFinishAt) times.push(b.upgradeFinishAt);
    for (const r of Object.values(state.research || {})) if (r.researching && r.finishAt) times.push(r.finishAt);
    for (const h of Object.values(state.heroes || {})) if (h.upgrading && h.finishAt) times.push(h.finishAt);
    if (state.repairing?.finishAt) times.push(state.repairing.finishAt);
    if (!times.length) return;
    const next = Math.min(...times);
    const tries = doneTriesRef.current;
    if (tries.at !== next) { tries.at = next; tries.n = 0; }
    if (tries.n >= 3) return; // дальше подхватит обычный опрос
    const wait = Math.max(tries.n ? 3000 : 700, (next - getServerNow()) * 1000 + 700);
    const timer = setTimeout(() => { tries.n += 1; load(); }, Math.min(wait, 2000000000));
    return () => clearTimeout(timer);
  }, [state, load]);

  const buy = useCallback(async (type, freeMode = false) => {
    try {
      const data = await buyBuilding(userRef.current.id, type, freeMode);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const upgrade = useCallback(async (buildingId, freeMode = false, payWith) => {
    try {
      const data = await upgradeBuilding(userRef.current.id, buildingId, freeMode, payWith);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const boost = useCallback(async (buildingId) => {
    try {
      const data = await boostUpgradeApi(userRef.current.id, buildingId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const cancelUpgrade = useCallback(async (buildingId) => {
    try {
      const data = await cancelUpgradeApi(userRef.current.id, buildingId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const setWorkers = useCallback(async (buildingId, workers) => {
    try {
      const data = await assignWorkersApi(userRef.current.id, buildingId, workers);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const repair = useCallback(async () => {
    try {
      const data = await repairCityApi(userRef.current.id);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = {
          ...prev,
          ...full,
          player: full.player || prev.player,
          pendingResources: { ...ZERO_RES },
        };
        stateRef.current = next;
        return next;
      });
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const repairBoost = useCallback(async () => {
    try {
      const data = await boostRepairApi(userRef.current.id);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const startResearch = useCallback(async (researchId, payWith) => {
    try {
      const data = await startResearchApi(userRef.current.id, researchId, payWith);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const boostResearch = useCallback(async (researchId) => {
    try {
      const data = await boostResearchApi(userRef.current.id, researchId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const buySlot = useCallback(async (building, payWith) => {
    try {
      const data = await buyResearchSlotApi(userRef.current.id, building, payWith);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const heroUpgrade = useCallback(async (heroId, payWith) => {
    try {
      const data = await upgradeHeroApi(userRef.current.id, heroId, payWith);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const heroBoost = useCallback(async (heroId) => {
    try {
      const data = await boostHeroApi(userRef.current.id, heroId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const train = useCallback(async (troopType, count) => {
    try {
      const data = await trainTroopsApi(userRef.current.id, troopType, count);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const trainBoost = useCallback(async (troopType) => {
    try {
      const data = await boostTrainingApi(userRef.current.id, troopType);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const unlockTroopExchange = useCallback(async (payWith) => {
    const data = await unlockTroopExchangeApi(payWith);
    setPendingResources({ ...ZERO_RES });
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const exchangeTroops = useCallback(async (fromType, toType, count) => {
    const data = await exchangeTroopsApi(fromType, toType, count);
    setPendingResources({ ...ZERO_RES });
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const fortressUpgradeSub = useCallback(async (subsystem) => {
    try {
      const data = await upgradeFortressSubApi(userRef.current.id, subsystem);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const fortressCompleteSub = useCallback(async () => {
    try {
      const data = await completeFortressSubApi(userRef.current.id);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const fortressGarrison = useCallback(async (count) => {
    try {
      const data = await setFortressGarrisonApi(userRef.current.id, count);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const fortressCatapultGarrison = useCallback(async (count) => {
    try {
      const data = await setFortressCatapultGarrisonApi(userRef.current.id, count);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const fortressBoostSub = useCallback(async () => {
    try {
      const data = await boostFortressSubApi(userRef.current.id);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const useItem = useCallback(async (itemId) => {
    try {
      const data = await useInventoryItemApi(userRef.current.id, itemId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const salvageDome = useCallback(async (itemId, reward) => {
    try {
      const data = await salvageDomeItemApi(userRef.current.id, itemId, reward);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const useItemAuto = useCallback(async (itemId) => {
    try {
      const data = await useInventoryItemAutoApi(userRef.current.id, itemId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
      return data;
    } catch (e) {
      throw e;
    }
  }, []);

  const useOptimalBoost = useCallback(async (targetType, targetId, items) => {
    const data = await useOptimalBoostApi(userRef.current.id, targetType, targetId, items);
    setPendingResources({ ...ZERO_RES });
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
      stateRef.current = next;
      return next;
    });
    return data.reducedSec || 0;
  }, []);

  const activateDome = useCallback(async () => {
    const data = await activateDomeFromPoolApi();
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const exchangePool = useCallback(async (type, hours) => {
    const data = await exchangePoolApi(type, hours);
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const toggleDomePause = useCallback(async (paused) => {
    const data = await setDomePoolPauseApi(paused);
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const sendBasiliskEggs = useCallback(async (amount) => {
    const data = await sendBasiliskEggsApi(amount);
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const withdrawLoot = useCallback(async (res) => {
    const data = await withdrawLootApi(res);
    const full = applyFullState(data); markActionApplied();
    setState((prev) => {
      const next = { ...prev, ...full, player: full.player || prev.player };
      stateRef.current = next;
      return next;
    });
    return data;
  }, []);

  const buyPack = useCallback(async (packId) => {
    try {
      const data = await buyPackApi(userRef.current.id, packId);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const buyAutoTrain = useCallback(async (offline = false) => {
    try {
      const data = await buyAutoTrainApi(userRef.current.id, offline);
      setPendingResources({ ...ZERO_RES });
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player, pendingResources: { ...ZERO_RES } };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const toggleAutoTrain = useCallback(async (paused) => {
    try {
      const data = await toggleAutoTrainApi(userRef.current.id, paused);
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  const setAutoTrainType = useCallback(async (troopType, enabled) => {
    try {
      const data = await setAutoTrainTypeApi(userRef.current.id, troopType, enabled);
      const full = applyFullState(data); markActionApplied();
      setState((prev) => {
        const next = { ...prev, ...full, player: full.player || prev.player };
        stateRef.current = next;
        return next;
      });
    } catch (e) { setError(e.message); }
  }, []);

  return { state, loading, error, pendingStore, buy, upgrade, boost, cancelUpgrade, setWorkers, repair, repairBoost, startResearch, boostResearch, buySlot, heroUpgrade, heroBoost, train, trainBoost, buyAutoTrain, toggleAutoTrain, setAutoTrainType, fortressUpgradeSub, fortressCompleteSub, fortressGarrison, fortressCatapultGarrison, fortressBoostSub, useItem, useItemAuto, salvageDome, useOptimalBoost, activateDome, exchangePool, toggleDomePause, sendBasiliskEggs, withdrawLoot, buyPack, unlockTroopExchange, exchangeTroops, reload: load };
}
