# -*- coding: utf-8 -*-
# New players start with 3000 wood / 2000 ore (so they can build the warehouse and open presale
# chests). One-time migration grants +3000 wood / +2000 ore to every chest buyer who has no
# warehouse yet (Oleg 28.08.2026: "всем кто купил и нет склада").
import io, sys
F = '/root/projects/crownville/prod/server/db.js'
def read(p):
    with io.open(p,'r',encoding='utf-8') as f: return f.read()
def write(p,s):
    with io.open(p,'w',encoding='utf-8',newline='') as f: f.write(s)
def must(c,m):
    if not c: print('FAIL: '+m); sys.exit(1)

s = read(F)
must('_migratePresaleBuildResources' not in s, 'already patched')

# 1) new-player starting resources: 3000 wood / 2000 ore
OLD = "const BETA_START_RESOURCES = { gold: 0, food: 0, ore: 0, wood: 0 };"
must(OLD in s, 'BETA_START_RESOURCES anchor')
s = s.replace(OLD, "const BETA_START_RESOURCES = { gold: 0, food: 0, ore: 2000, wood: 3000 };", 1)

# 2) call the migration at startup (after the veteran-newbie one)
CALL = "    this._migrateRemoveVeteranNewbieDomes();"
must(CALL in s, 'migration call-site anchor')
s = s.replace(CALL, CALL + "\n    this._migratePresaleBuildResources();", 1)

# 3) migration method (insert before _migrateInventory)
ANCHOR = "  _migrateInventory() {"
must(ANCHOR in s, '_migrateInventory anchor')
METHOD = r'''  // Grant +3000 wood / +2000 ore ONCE to every presale-chest buyer who has no warehouse yet,
  // so they can build the warehouse and open their chests (Oleg 28.08.2026). Idempotent via flag.
  _migratePresaleBuildResources() {
    if (this.data.settings.presaleBuildRes20260828) return;
    const withWarehouse = new Set();
    for (const b of Object.values(this.data.buildings || {})) {
      if (b && b.type === 'warehouse') withWarehouse.add(String(b.playerId || b.player_id || ''));
    }
    let n = 0;
    for (const p of Object.values(this.data.players)) {
      if (!p || p.isBot) continue;
      const pid = String(p.id || p.telegramId || '');
      if (!pid) continue;
      const bought = p.presaleChestsGranted && typeof p.presaleChestsGranted === 'object' && Object.keys(p.presaleChestsGranted).length;
      if (!bought) continue;
      if (withWarehouse.has(pid)) continue;
      if (!p.resources) p.resources = { gold: 0, food: 0, ore: 0, wood: 0 };
      p.resources.wood = +(((Number(p.resources.wood) || 0)) + 3000).toFixed(1);
      p.resources.ore = +(((Number(p.resources.ore) || 0)) + 2000).toFixed(1);
      this._writePlayer(pid);
      n++;
      console.log(`[presale-build-res] ${pid} +3000 wood +2000 ore (bought chest, no warehouse)`);
    }
    this.setSetting('presaleBuildRes20260828', true);
    console.log(`[presale-build-res] migration done: ${n} buyers granted build resources`);
  }

'''
s = s.replace(ANCHOR, METHOD + ANCHOR, 1)
write(F, s)
print('db.js patched: start-res 3000/2000 + presale-build-res migration')
