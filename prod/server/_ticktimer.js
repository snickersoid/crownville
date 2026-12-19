// TEMP diagnostic (2026-08-24): time periodic ticks to find the ~35s event-loop
// freeze reported by players ("зависает каждую минуту"). Logs only when a tick
// blocks the event loop for >=300ms. Safe to remove once the culprit is fixed.
export function tt(name, fn) {
  const t0 = Date.now();
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.finally(() => {
        const d = Date.now() - t0;
        if (d >= 300) console.log(`[TICKPROF] ${name} ${d}ms (async)`);
      });
    }
    return r;
  } finally {
    const d = Date.now() - t0;
    if (d >= 300) console.log(`[TICKPROF] ${name} ${d}ms`);
  }
}
