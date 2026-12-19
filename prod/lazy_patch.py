# -*- coding: utf-8 -*-
# Adds lazy presale-chest grant: first warehouse open by a not-yet-checked player pulls their
# presale badges from MR and grants owed chests. Applied to prod (server-only, docker cp + restart).
import io, sys
ROOT = '/root/projects/crownville/prod'
def read(p):
    with io.open(p,'r',encoding='utf-8') as f: return f.read()
def write(p,s):
    with io.open(p,'w',encoding='utf-8',newline='') as f: f.write(s)
def must(c,m):
    if not c: print('FAIL: '+m); sys.exit(1)

# --- presale-chests.js: add ensurePresaleChests before listPresaleChests ---
pc = read(ROOT + '/server/presale-chests.js')
if 'ensurePresaleChests' not in pc:
    a = "export function listPresaleChests(playerId) {"
    must(a in pc, 'listPresaleChests anchor')
    FN = r'''// Lazy grant: the first time a not-yet-checked player opens the warehouse, pull their presale
// badges from MR and grant any owed chests. `presaleChecked` ensures MR is hit at most once per
// player. Covers buyers who had no Crownville account at mass-grant time + all future buyers.
export async function ensurePresaleChests(playerId) {
  const p = db.getPlayer(playerId);
  if (!p) return;
  if (p.presaleChecked || (p.presaleChestsGranted && Object.keys(p.presaleChestsGranted).length)) return;
  try {
    const r = await fetch('https://memberrewards.pro/api/survivors/presale/me?tgid=' + encodeURIComponent(String(playerId)));
    const j = await r.json();
    const badges = Array.isArray(j && j.badges) ? j.badges.map(Number).filter((t) => PRESALE_TIERS[t]) : [];
    if (badges.length) grantPresaleChests(playerId, badges);
    db.updatePlayer(playerId, { presaleChecked: true });
  } catch (_) { /* leave unchecked — retry on next open */ }
}

'''
    pc = pc.replace(a, FN + a, 1)
    write(ROOT + '/server/presale-chests.js', pc)
    print('presale-chests.js: ensurePresaleChests added')
else:
    print('presale-chests.js already has ensurePresaleChests')

# --- game.js: import ensurePresaleChests + make /presale/chests lazy ---
g = read(ROOT + '/server/routes/game.js')
imp = "import { listPresaleChests, openPresaleChest as _openPresaleChest } from '../presale-chests.js';"
must(imp in g or 'ensurePresaleChests' in g, 'game.js presale import anchor')
if 'ensurePresaleChests' not in g:
    g = g.replace(imp, "import { listPresaleChests, openPresaleChest as _openPresaleChest, ensurePresaleChests } from '../presale-chests.js';", 1)
    old_route = r"""router.get('/presale/chests', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try { res.json({ ok: true, chests: listPresaleChests(tid) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});"""
    new_route = r"""router.get('/presale/chests', async (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try { await ensurePresaleChests(tid); res.json({ ok: true, chests: listPresaleChests(tid) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});"""
    must(old_route in g, 'game.js /presale/chests route anchor')
    g = g.replace(old_route, new_route, 1)
    write(ROOT + '/server/routes/game.js', g)
    print('game.js: lazy route wired')
else:
    print('game.js already wired')
print('OK')
