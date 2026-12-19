/*  Bank — пойманные яйца падают на баланс игрока в Basilisk (Олег 21.11.2026).
 *  Зелёные → обычный баланс яиц, золотые (какие — решает сервер, ~1 из 60, до 10 в сутки) → баланс золотых яиц.
 *
 *  Вход: из бота — initData самой мини-аппы; встроена в приложение Basilisk — initData присылает
 *  приложение через postMessage (вместе с отступами Telegram). Без входа игра работает как раньше.
 *  Сервер получает нарастающие итоги партии и сам начисляет прирост (с проверкой темпа и суточным лимитом).
 */
(function (global) {
  'use strict';

  const APP_ORIGIN = 'https://app.basilisk.test.crownville.online';
  const API = APP_ORIGIN + '/api/eggsgame';
  // EGGS-NZ (Олег 24.11): игра встроена ещё и в «Новые Земли» — оттуда initData мира, яйца всё равно на баланс Basilisk
  const PARENTS = [APP_ORIGIN, 'https://lands.crownville.online', 'https://test.crownville.online'];

  const tgw = global.Telegram && global.Telegram.WebApp;
  let initData = tgw && tgw.initData ? tgw.initData : '';
  let sid = null, starting = null;
  // GOLD-SRV (Олег 24.11): золотые решает сервер — в /start он присылает номера золотых яиц партии (считая от начала сессии)
  let gold = null, goldOff = 0, lastSpawned = 0, noPlayer = false;
  let cur = { n: 0, g: 0 };     // поймано за партию
  let base = { n: 0, g: 0 };    // уже засчитано прежними сессиями этой партии (если сервер перезапускался)
  let acked = { n: 0, g: 0 };   // засчитано сервером в текущей сессии
  let added = { n: 0, g: 0 };   // реально начислено за партию
  let capped = false, timer = null, busy = false;

  // ---------- отступы Telegram (когда игра встроена в приложение) ----------
  function setSafe(safe, content) {
    const st = document.documentElement.style;
    for (const side of ['top', 'bottom', 'left', 'right']) {
      if (safe && safe[side] != null) st.setProperty('--tg-safe-area-inset-' + side, (+safe[side] || 0) + 'px');
      if (content && content[side] != null) st.setProperty('--tg-content-safe-area-inset-' + side, (+content[side] || 0) + 'px');
    }
  }

  global.addEventListener('message', (e) => {
    if (PARENTS.indexOf(e.origin) < 0 || !e.data || e.data.type !== 'eggs-auth') return;
    if (typeof e.data.initData === 'string' && e.data.initData && !(tgw && tgw.initData)) initData = e.data.initData;
    setSafe(e.data.safe, e.data.content);
  });
  if (!initData) {
    for (const o of PARENTS) { try { if (global.parent !== global) global.parent.postMessage({ type: 'eggs-ready' }, o); } catch (e) { /* */ } }
  }

  async function call(path, body) {
    const r = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
      body: JSON.stringify(body || {}),
    });
    let j = null;
    try { j = await r.json(); } catch (e) { /* */ }
    if (!r.ok) { const err = new Error((j && j.error) || ('http ' + r.status)); err.status = r.status; throw err; }
    return j;
  }

  function line() {
    if (!initData) return '';
    if (noPlayer) return 'ЗАЙДИ В BASILISK — И ЯЙЦА ПОЙДУТ НА БАЛАНС';
    if (!added.n && !added.g) return capped ? 'ЛИМИТ ЯИЦ НА СЕГОДНЯ ИСЧЕРПАН' : '';
    let s = 'НА БАЛАНС: +' + added.n + ' ЯИЦ';
    if (added.g) s += ', +' + added.g + ' ЗОЛОТЫХ';
    if (capped) s += ' (ЛИМИТ ДНЯ)';
    return s;
  }
  function show() { if (global.Game) global.Game.bankLine = line(); }

  function startSession(off) {
    if (!initData) return Promise.resolve(null);
    if (starting) return starting;
    starting = call('/start').then((r) => {
      sid = r && r.sid; acked = { n: 0, g: 0 };
      gold = new Set((r && Array.isArray(r.gold)) ? r.gold : []); goldOff = off || 0;
      return sid;
    })
      .catch((e) => { if (e && e.status === 404) { noPlayer = true; show(); } return null; })
      .finally(() => { starting = null; });
    return starting;
  }

  async function flush() {
    clearTimeout(timer); timer = null;
    if (!initData || busy) return;
    if (cur.n - base.n === acked.n && cur.g - base.g === acked.g) return;
    busy = true;
    try {
      if (!sid) await startSession();
      if (!sid) return;
      const send = { sid, n: cur.n - base.n, g: cur.g - base.g };
      let r;
      try { r = await call('/catch', send); }
      catch (e) {
        if (e.status !== 409) throw e;
        // сессия потерялась (сервер перезапустился) — то, что уже засчитано, остаётся, остальное шлём в новой
        base = { n: base.n + acked.n, g: base.g + acked.g };
        sid = null; await startSession(lastSpawned);
        if (!sid) return;
        r = await call('/catch', { sid, n: cur.n - base.n, g: cur.g - base.g });
      }
      acked = { n: r.n, g: r.g };
      added.n += r.addN || 0; added.g += r.addG || 0;
      if (r.capped) capped = true;
      show();
    } catch (e) { /* сеть — повторим при следующем яйце */ }
    finally {
      busy = false;
      if (cur.n - base.n > acked.n || cur.g - base.g > acked.g) schedule(4000);
    }
  }
  function schedule(ms) { if (!timer) timer = setTimeout(flush, ms); }

  const Bank = {
    start() {
      // прежняя партия могла не успеть отправиться — сначала досылаем её, потом новая сессия
      Promise.resolve(flush()).catch(() => {}).finally(() => {
        clearTimeout(timer); timer = null;
        cur = { n: 0, g: 0 }; base = { n: 0, g: 0 }; acked = { n: 0, g: 0 }; added = { n: 0, g: 0 };
        capped = false; sid = null; gold = null; noPlayer = false; show();
        startSession(0);
      });
    },
    // Золотое ли яйцо номер spawned (1, 2, …): по списку сервера; с входом, но без списка — нет; без входа — решает игра
    goldOf(spawned) {
      lastSpawned = spawned;
      if (!initData) return null;
      return !!gold && gold.has(spawned - goldOff);
    },
    add(gold) { if (gold) cur.g++; else cur.n++; schedule(1500); },
    flush,
    get initData() { return initData; },   // EGGS-TOP: рейтинг входит тем же initData
  };

  if (global.Game) {
    global.Game.onStart = () => Bank.start();
    global.Game.onCatch = (gold) => Bank.add(gold);
    global.Game.goldOf = (n) => Bank.goldOf(n);
    global.Game.onOver = () => flush();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  global.addEventListener('pagehide', () => flush());

  global.Bank = Bank;
})(window);
