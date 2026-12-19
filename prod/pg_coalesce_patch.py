# -*- coding: utf-8 -*-
# Coalesce per-key PG writes (player state + settings): rapid changes collapse to the latest
# state (2 writes max per burst instead of N), and JSON.stringify happens lazily inside the task
# so heavy states (e.g. 737 kB) aren't serialized on every intermediate change. Fixes event-loop
# stalls + PG saturation that hang heavy players (Dron: 715 artifacts) during rapid actions.
import io, sys
F = '/root/projects/crownville/prod/server/db.js'
def read(p):
    with io.open(p,'r',encoding='utf-8') as f: return f.read()
def write(p,s):
    with io.open(p,'w',encoding='utf-8',newline='') as f: f.write(s)
def must(c,m):
    if not c: print('FAIL: '+m); sys.exit(1)

s = read(F)
must('coalesce rapid writes' not in s, 'db.js already patched')

OLD_SER = """  _pgSerialize(lockKey, task) {
    if (!this._pgLocks) this._pgLocks = new Map();
    const prior = this._pgLocks.get(lockKey) || Promise.resolve();
    const next = prior
      .then(task, task) // run task whether prior resolved or rejected
      .catch(err => console.error(`[db] PG write error (${lockKey}): ${err.message}`));
    this._pgLocks.set(lockKey, next);
    // Opportunistic cleanup: drop the lock entry once it settles, so the
    // map can't grow unbounded as players come and go. If a new write
    // comes in while next is still pending, set() above replaces it; if
    // it arrives between then and delete we just chain off Promise.resolve.
    next.finally(() => {
      if (this._pgLocks.get(lockKey) === next) this._pgLocks.delete(lockKey);
    });
    return next;
  }"""
NEW_SER = """  _pgSerialize(lockKey, task) {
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
  }"""
must(OLD_SER in s, '_pgSerialize exact block not found')
s = s.replace(OLD_SER, NEW_SER, 1)

OLD_WP = """  _writePlayer(id) {
    const p = this.data.players[id];
    if (!p || !this.pool) return;
    const snap = JSON.stringify(p);
    this._pgSerialize(`player:${id}`, () =>
      this.pool.query(
        'INSERT INTO players(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
        [id, snap]
      )
    );
  }"""
NEW_WP = """  _writePlayer(id) {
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
  }"""
must(OLD_WP in s, '_writePlayer exact block not found')
s = s.replace(OLD_WP, NEW_WP, 1)

write(F, s)
print('db.js: coalesced+lazy PG writes patched')
