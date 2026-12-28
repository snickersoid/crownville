// «Рубеж»: пересчёт боя на сервере. Один файл - и пул (главный поток), и сам воркер.
// Источник правды один: sim.js и config.js, которые скачивает клиент (client/dist/rubezh/js). Своей копии у сервера нет.
// ESM из dist работает, потому что рядом лежит /app/client/package.json с "type":"module".
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = ['sim.js', 'config.js'];
const TAG = 'rubezh-sim';

// ── воркер ──
if (!isMainThread && workerData && workerData.tag === TAG) {
  const ready = import(pathToFileURL(path.join(workerData.dir, 'sim.js')).href);
  parentPort.on('message', async ({ id, setup, log, maxTicks }) => {
    const send = (m) => parentPort.postMessage({ id, ...m });
    try {
      const m = await ready;
      let n;
      try { n = m.decodeLog(log).length; } catch { return send({ error: 'bad_log' }); }
      if (!(n > 0) || n > 12000) return send({ error: 'bad_log' });
      if (n > maxTicks) return send({ error: 'too_fast', ticks: n });   // не тратим процессор на заведомо ранний лог
      const t0 = performance.now();
      const r = m.replay(setup, log);
      const res = r && typeof r.result === 'function' ? r.result() : r;
      send({ result: { ...res, done: !!res.done, win: !!(res.done && res.win) }, ms: Math.round(performance.now() - t0) });
    } catch (e) { send({ error: 'sim', message: String((e && e.message) || e) }); }
  });
}

// ── пул ──
export function simDir() {
  const list = [process.env.RUBEZH_SIM_DIR, path.join(HERE, '../client/dist/rubezh/js'), path.join(HERE, '../client/public/rubezh/js'), path.join(HERE, '../web/js')];
  return list.find((d) => d && FILES.every((f) => fs.existsSync(path.join(d, f)))) || null;
}

export function createPool({ size = 2, timeoutMs = 10000, maxQueue = 40, idleMs = 120000, dir = simDir } = {}) {
  const workers = new Set(); const queue = [];
  let seq = 0; let stamp = ''; let hash = null; let rules = 1;

  // Хэш того, что сейчас лежит на диске; файлы подменили (docker cp) - старые воркеры гасим.
  function version() {
    const d = typeof dir === 'function' ? dir() : dir;
    if (!d) return null;
    let st;
    try { st = d + FILES.map((f) => { const s = fs.statSync(path.join(d, f)); return `|${s.mtimeMs}:${s.size}`; }).join(''); } catch { return null; }
    if (st !== stamp) {
      const h = createHash('sha1');
      for (const f of FILES) h.update(fs.readFileSync(path.join(d, f)));
      rules = Number((/RULES_V\s*=\s*(\d+)/.exec(fs.readFileSync(path.join(d, 'config.js'), 'utf8')) || [])[1]) || 1;
      hash = h.digest('hex').slice(0, 10); stamp = st;
      for (const w of workers) { w.stale = true; if (!w.job) kill(w); }
    }
    return { dir: d, hash, v: rules };
  }
  function kill(w) { workers.delete(w); clearTimeout(w.timer); clearTimeout(w.idle); w.t.terminate().catch(() => {}); }
  function finish(w, m) {
    const j = w.job; if (!j) return;
    w.job = null; clearTimeout(w.timer);
    j.resolve(m);
    if (w.stale) kill(w); else { w.idle = setTimeout(() => { if (!w.job) kill(w); }, idleMs); w.idle.unref(); }
    pump();
  }
  function spawn(v) {
    const w = { job: null, stale: false };
    w.t = new Worker(fileURLToPath(import.meta.url), { workerData: { tag: TAG, dir: v.dir }, resourceLimits: { maxOldGenerationSizeMb: 192 } });
    w.t.unref();
    w.t.on('message', (m) => { if (w.job && m.id === w.job.id) finish(w, m); });
    const dead = (why) => { if (!workers.has(w)) return; w.stale = true; if (w.job) finish(w, { error: 'sim', message: String(why) }); else kill(w); };
    w.t.on('error', (e) => dead((e && e.message) || e));
    w.t.on('exit', (c) => dead('exit ' + c));
    workers.add(w);
    return w;
  }
  function pump() {
    while (queue.length) {
      const v = version();
      if (!v) { queue.shift().resolve({ error: 'no_sim' }); continue; }
      const live = [...workers].filter((w) => !w.stale);
      const w = live.find((x) => !x.job) || (workers.size < size ? spawn(v) : null);
      if (!w) return;
      const j = queue.shift();
      clearTimeout(w.idle); w.job = j;
      w.timer = setTimeout(() => { w.stale = true; finish(w, { error: 'timeout' }); }, timeoutMs);
      w.t.postMessage({ id: j.id, setup: j.setup, log: j.log, maxTicks: j.maxTicks });
    }
  }
  return {
    // {hash: отпечаток sim.js+config.js, v: RULES_V} или null, если файлов нет
    version: () => { try { return version(); } catch { return null; } },
    // -> {result, ms} | {error: busy|timeout|bad_log|too_fast|sim|no_sim}. Никогда не бросает.
    run: ({ setup, log, maxTicks = 12000 }) => new Promise((resolve) => {
      if (queue.length >= maxQueue) return resolve({ error: 'busy' });
      queue.push({ id: ++seq, setup, log, maxTicks, resolve }); pump();
    }),
    stats: () => ({ workers: workers.size, queue: queue.length }),
    close: () => { for (const w of [...workers]) kill(w); },
  };
}
