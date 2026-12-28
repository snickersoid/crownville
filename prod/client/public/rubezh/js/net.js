// «Рубеж»: API calls and the demo fallback.
// Every call resolves to the server body ({ok:true,...}) or {ok:false, error:'code', ...}; nothing is thrown.
import * as E from './econ.js';
import { RULES_V } from './config.js';

const API = '/api/rubezh';
const DEMO_KEY = 'rz_demo_v1', PENDING_KEY = 'rz_pending_v1';
const BOTS = { lands: 'NewCrownLandsBot', basilisk: 'BasiliskCrownvilleBot', cards: 'CrownCards_game' };   // demo only

const mem = {};                                          // when the storage is closed or full
const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)) ?? mem[k] ?? null; } catch { return mem[k] ?? null; } };
const lsSet = (k, v) => { if (v == null) delete mem[k]; else mem[k] = v; try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* closed storage */ } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const newKey = () => {
  const a = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(a, (x) => x.toString(36)).join('-').slice(0, 40).padEnd(12, '0');
};
function telegram() {
  for (const w of [() => window.parent, () => window]) { try { const a = w().Telegram.WebApp; if (a && a.initData) return a; } catch { /* other origin */ } }
  return null;
}
const post = (msg) => { try { if (window.parent !== window) window.parent.postMessage(msg, location.origin); } catch { /* no parent */ } };

const late = (p, ms) => (ms === Infinity ? p : Promise.race([p, wait(ms).then(() => null)]));   // null = it takes too long; p itself goes on

export function createNet() {
  const q = new URLSearchParams(location.search);
  const tg = q.has('demo') ? null : telegram();
  return tg ? liveNet(tg) : demoNet(q);
}

/* What main.js can rely on (live and demo alike):
   start(night, basilisk, {basPrice, attPrice, keepsake}) -> {ok, runId, setup, resumed?, log?}. basPrice, attPrice (attempts.nextPrice) and keepsake (its tag) are what the camp showed: when the
     server knows better it charges nothing and answers price_changed / keepsake_changed / relic_busy with the fresh state.
     resumed: the battle was already paid for and is given back free of charge;
     log (string of encodeLog) is there when a checkpoint of it exists: replay it and go on, or simply begin from tick 0.
   resume()               -> the same answer for the unfinished battle of view().active, {ok:false} when there is none
   checkpoint(runId, log) -> remember how far the battle has got (on pause, pagehide, context loss, every few seconds)
   finish(runId, log)     -> safe to repeat: one request per run at a time; error 'refunded' = the game was updated, everything is returned
   stash(runId, log)      -> the battle is over: keep its log now, before anything is sent
   pending()              -> true while a finished battle is not accepted by the server yet; onLate(fn): fn(reply) when such a battle was counted unasked
   upgrade(track, price)  -> price: the gold the player saw; feed(price) -> one meal of the Basilisk for the eggs he saw; buy(item, price) -> for the sparks he saw; test({age, relic}) -> only for testers
   view(ms)               -> ms: how long to wait for an old result before the camp is shown without it
   view()                 -> + active:{runId, setup, startedAt, leftMs, log?}|null, refunded:'update'|'error', recovered */
const MIN = 60000, RUN_TTL = 30 * MIN;                   // as on the server
const RESUME_MIN = 6 * MIN;                              // a battle with less time than this cannot be played to the end
const START_KEY = 'rz_start_v1', CHECK_KEY = 'rz_check_v1';

function liveNet(tg) {
  let sim = null;                                        // fingerprint of the rules; the first one seen belongs to the code of this page
  let active = null;                                     // {runId, setup, night, basilisk, until}: paid and not finished
  const uid = String(tg.initDataUnsafe?.user?.id || '');  // two accounts on one phone must not mix their battles
  const get = (k) => lsGet(k + uid), set = (k, v) => lsSet(k + uid, v);
  const battle = (on) => post({ rubezh: 'battle', on: !!on });   // the frame asks before Telegram closes the app

  async function call(path, body, { tries = 2, timeout = 20000 } = {}) {
    let last = { ok: false, error: 'network' };
    for (let i = 0; i < tries; i++) {
      if (i) await wait(700 * i * i);
      const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeout);
      try {
        const r = await fetch(API + path, {
          method: body ? 'POST' : 'GET', signal: ac.signal, cache: 'no-store',
          headers: { 'X-Telegram-Init-Data': tg.initData, ...(body ? { 'Content-Type': 'application/json' } : null) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const d = await r.json().catch(() => null), ours = !!d && typeof d === 'object';
        last = ours ? d : { ok: false, error: r.ok ? 'generic' : 'network' };
        if (!r.ok) { last.ok = false; last.error = r.status === 429 ? 'rate_limited' : last.error || (r.status === 401 ? 'no_auth' : 'generic'); }
        last.status = r.status; last.ours = ours;             // a page of a proxy (404, 502) is not an answer of the game
        if (r.status < 500 && r.status !== 429 && last.error !== 'try_again') return last;
      } catch { last = { ok: false, error: 'network' }; }
      finally { clearTimeout(timer); }
    }
    return last;
  }
  // The key of an action is kept until the server gives a definite answer: a second tap after a lost reply
  // must not charge twice.
  const definite = (r) => r.ours && r.status && r.status < 500 && r.status !== 429 && r.error !== 'try_again';
  const keys = {};
  async function act(path, sig, body) {
    keys[sig] ||= newKey();
    const r = await call(path, { ...body, key: keys[sig] });
    if (definite(r)) delete keys[sig];
    return r;
  }

  // ---------- the end of a battle ----------
  // Not final: no answer, server trouble, and also a closed mode or a failed sign-in. The log is kept and sent again while the run lives.
  const isFinal = (r) => r.ok || (definite(r) && r.status >= 400 && r.status !== 401 && r.status !== 403);
  const sending = new Map();                             // runId -> promise
  // Finished battles that the server has not accepted yet: usually one, but a second never pushes out the first.
  const stored = () => { const p = get(PENDING_KEY); return (Array.isArray(p) ? p : p ? [p] : []).filter((x) => x && x.runId && typeof x.log === 'string'); };
  const store = (l) => set(PENDING_KEY, l.length ? l : null);
  const drop = (runId) => store(stored().filter((x) => x.runId !== runId));
  function stash(runId, log) { const l = stored(), old = l.find((x) => x.runId === runId); if (old) old.log = log; else l.push({ runId, log, at: Date.now() }); store(l.slice(-4)); }
  let onLate = null;
  function finish(runId, log, tries = 5) {
    if (sending.has(runId)) return sending.get(runId);
    stash(runId, log);                                   // survives a closed page
    if (active && active.runId === runId) active = null;
    battle(false);
    const p = (async () => {
      const r = await call('/finish', { runId, log }, { tries, timeout: 30000 });
      if (isFinal(r)) { drop(runId); dropCheck(runId); }
      return r.refunded && r.error === 'old_client' ? { ...r, error: 'refunded' } : r;
    })().finally(() => sending.delete(runId));
    sending.set(runId, p);
    return p;
  }
  const dropCheck = (runId) => { const c = get(CHECK_KEY); if (c && c.runId === runId) set(CHECK_KEY, null); };
  function pendings() {
    const l = stored(), ok = l.filter((p) => Date.now() - p.at < RUN_TTL);
    if (ok.length < l.length) store(ok);
    return ok;
  }

  // ---------- the unfinished battle ----------
  const checkLog = (runId) => { const c = get(CHECK_KEY); return c && c.runId === runId && typeof c.log === 'string' && c.log ? { log: c.log } : null; };
  function remember(runId, setup, leftMs) { active = { runId, setup, night: setup.night, basilisk: !!setup.loadout?.basilisk, until: Date.now() + leftMs }; }
  function resume() {
    if (!active || active.until - Date.now() < RESUME_MIN) return { ok: false, error: 'run_expired' };
    battle(true);
    return { ok: true, runId: active.runId, setup: active.setup, resumed: true, ...checkLog(active.runId) };
  }

  async function view(ms = Infinity) {
    let sent = null, mine = false;
    for (const p of pendings()) {
      const own = sending.has(p.runId), job = finish(p.runId, p.log, 2), r = await late(job, ms);   // own: finish() of this page is on its way and will report by itself
      if (!r) { if (!own) job.then((x) => { if (onLate && (x.ok ? !x.dup : x.error === 'refunded')) onLate(x); }); } else if (!sent || (r.ok && !r.dup)) { sent = r; mine = own; }
    }
    const v = await call('/view', null, { tries: 3 });
    if (!v.ok) return v;
    sim ||= v.sim || null;
    const a = v.active, wait4 = new Set(pendings().map((p) => p.runId));
    active = null;
    if (a && a.setup && a.leftMs >= RESUME_MIN && !wait4.has(a.runId)) remember(a.runId, a.setup, a.leftMs);
    if (!active && !wait4.size) set(CHECK_KEY, null);
    const out = { ...v, active: active ? { ...a, ...checkLog(a.runId) } : null };
    if (sent && !mine) { if (sent.ok && !sent.dup) out.recovered = sent; if (sent.error === 'refunded') out.refunded = 'update'; }
    return out;
  }

  async function start(night, basilisk, { basPrice, attPrice, keepsake } = {}) {
    let recovered = null;
    for (const p of pendings()) {                        // the last battle first: a new one would close it without a reward
      const r = await finish(p.runId, p.log, 2);
      if (r.ok && !r.dup) recovered = r;
      if (!isFinal(r)) {
        if (r.error !== 'sim' && r.error !== 'timeout') return { ...r, waits: true };   // waits: the old result is still not accepted
        drop(p.runId);                                   // the server cannot count it: /start returns what was paid
      }
    }
    if (!sim) {
      const v = await view(); if (!v.ok) return v;
      if (!v.enabled) return { ok: false, error: 'rubezh_off' };
    }
    if (active && active.night === night && active.basilisk === !!basilisk) { const r = resume(); if (r.ok) return r; }
    const sig = `s${night}${basilisk ? 'b' : ''}`; let r;
    for (let i = 0; i < 2; i++) {
      const all = get(START_KEY) || {}, k = all[sig] && Date.now() - all[sig].at < RUN_TTL ? all[sig] : { key: newKey(), at: Date.now() };
      set(START_KEY, { ...all, [sig]: k });              // survives a closed page: the lost reply of /start is asked for again
      r = await call('/start', { night, basilisk: !!basilisk, basPrice, attPrice, keepsake, v: RULES_V, sim, key: k.key });
      if (definite(r)) set(START_KEY, null);
      if (r.error !== 'dup_key') break;                  // the kept key belongs to a battle that is over: once more with a new one
    }
    if (r.ok) { remember(r.runId, r.setup, r.leftMs ?? RUN_TTL); set(CHECK_KEY, null); battle(true); }
    return recovered ? { ...r, recovered } : r;
  }

  return {
    demo: false, view, start, finish: (runId, log) => finish(runId, log), stash,
    pending: () => pendings().length > 0, onLate: (f) => { onLate = f; },
    resume: async () => resume(),
    checkpoint(runId, log) { if (!sending.has(runId) && active && active.runId === runId) set(CHECK_KEY, { runId, log }); },
    upgrade: (track, price) => act('/upgrade', 'u' + track, { track, price }),
    feed: (price) => act('/feed', 'feed', { price }),
    test: (o) => call('/test', { ...o }),                // the same choice twice changes nothing
    buy: (item, price) => act('/buy', 'b' + item, { item, price }),
    // `on` makes a repeated request harmless
    wear: (item, on) => call('/wear', typeof on === 'boolean' ? { item, on } : { item }, { tries: typeof on === 'boolean' ? 2 : 1 }),
    link: (game) => post({ rubezh: 'link', game }),
    close: () => post({ rubezh: 'close' }),
    reload: () => post({ rubezh: 'reload' }),           // after 'old_client': the frame opens the fresh version
  };
}
function demoNet(q) {
  const base = E.demoState(), saved = lsGet(DEMO_KEY);
  const s = saved && saved.up && saved.res ? { ...base, ...saved, up: { ...base.up, ...saved.up }, res: { ...base.res, ...saved.res } } : base;
  const n = Number(q.get('night'));                      // ?night=N opens evenings up to N
  if (n >= 2 && n <= E.NIGHTS) for (let i = 0; i < n - 1; i++) s.best[i] = s.best[i] || 1;
  const save = (r) => { lsSet(DEMO_KEY, s); return r; };
  // only in the demo: ?bas=1..4 (0 = not hatched) the age of the Basilisk, ?relic=sword|shield, ?grit=0..8
  const bas = q.has('bas') ? Number(q.get('bas')) : NaN, relic = q.get('relic'), grit = Number(q.get('grit'));
  if (bas === 0) s.best = s.best.map(() => 0);
  if (relic === 'sword' || relic === 'shield') s.test = { eaten: E.BAS_AGES[Math.min(4, Math.max(1, Math.floor(bas) || 1)) - 1].from, relic };
  else if (bas >= 1 && bas <= 4) { s.best[0] ||= 1; s.bas = { ...base.bas, ...s.bas, fed: E.BAS_AGES[Math.floor(bas) - 1].from, used: 0, hunt: 0 }; }
  if (grit >= 1) s.grit = Math.min(E.GRIT.max, Math.floor(grit));
  // screenshots and bots (?bot ?t ?shot) always begin a new battle
  const auto = ['bot', 't', 'shot'].some((k) => q.has(k));
  function resume() {
    const a = E.demoActive(s, Date.now()); if (!a) return { ok: false, error: 'run_expired' };
    post({ rubezh: 'battle', on: true });
    return { ok: true, runId: a.runId, setup: a.setup, resumed: true, ...(a.log ? { log: a.log } : null) };
  }
  return {
    demo: true, stash() {}, pending: () => false, onLate() {},
    resume: async () => resume(),
    checkpoint(runId, log) { const r = s.runs[runId]; if (r && !r.reply) { r.log = log; save(); } },
    view: async () => save(E.demoView(s, Date.now(), q.get('skin') || 'classic')),
    async start(night, basilisk, { basPrice, attPrice, keepsake } = {}) {
      const a = auto ? null : E.demoActive(s, Date.now());
      if (a && a.setup.night === night && !!a.setup.loadout.basilisk === !!basilisk) return resume();
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      const r = E.demoStart(s, Date.now(), { night, basilisk, basPrice, attPrice, keepsake, seed, runId: 'demo:' + newKey() });
      if (r.ok) post({ rubezh: 'battle', on: true });
      return save(r);
    },
    // localResult (optional, demo only) = sim.result(); without it the log is replayed like on the server
    async finish(runId, log, localResult) {
      post({ rubezh: 'battle', on: false });
      let result = localResult;
      if (!result) {
        try {
          const sim = await import('./sim.js');
          result = sim.replay(s.runs[runId].setup, typeof log === 'string' ? sim.decodeLog(log) : log);
          if (result && result.result) result = result.result;
        } catch (e) { console.warn('[rubezh] demo replay', e); return { ok: false, error: 'bad_log' }; }
      }
      return save(E.demoFinish(s, Date.now(), runId, result));
    },
    upgrade: async (track, price) => save(E.demoUpgrade(s, track, price)),
    feed: async (price) => save(E.demoFeed(s, price)),
    test: async (o) => save(E.demoTest(s, o)),
    buy: async (item, price) => save(E.demoBuy(s, item, price)),
    wear: async (item) => save(E.demoWear(s, item)),
    link: (game) => { if (window.parent !== window) post({ rubezh: 'link', game }); else if (BOTS[game]) window.open('https://t.me/' + BOTS[game], '_blank', 'noopener'); },
    reload: () => location.reload(),
    close: () => post({ rubezh: 'close' }),
  };
}
