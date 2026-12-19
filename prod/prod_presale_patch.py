# -*- coding: utf-8 -*-
# PROD rollout of Survivors presale chests: server routes + internal grant, api, WarehousePanel v3.
# Prod differs from stage only in the WarehousePanel import anchor (SkinShop, no HydraMarket).
import io, sys
ROOT = '/root/projects/crownville/prod'
def read(p):
    with io.open(p,'r',encoding='utf-8') as f: return f.read()
def write(p,s):
    with io.open(p,'w',encoding='utf-8',newline='') as f: f.write(s)
def must(c,m):
    if not c: print('FAIL: '+m); sys.exit(1)

# ---- server/routes/game.js ----
g = read(ROOT + '/server/routes/game.js')
must('presale-chests' not in g, 'game.js already patched')
a = "import db from '../db.js';"
must(a in g, 'game.js db import anchor')
g = g.replace(a, a + "\nimport { listPresaleChests, openPresaleChest as _openPresaleChest } from '../presale-chests.js';", 1)
a2 = "export default router;"
must(a2 in g, 'game.js export anchor')
ROUTES = r'''// ── Survivors presale founder chests (Склад → Драгоценности) ──
router.get('/presale/chests', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try { res.json({ ok: true, chests: listPresaleChests(tid) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/presale/chest/open', async (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const opened = await _openPresaleChest(tid, req.body?.chestId || null);
    if (!opened) return res.status(404).json({ error: 'chest_not_found' });
    res.json({ ok: true, opened });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

'''
g = g.replace(a2, ROUTES + a2, 1)
write(ROOT + '/server/routes/game.js', g)
print('game.js patched')

# ---- server/index.js ----
ix = read(ROOT + '/server/index.js')
must('presale-grant' not in ix, 'index.js already patched')
a = "import xgameRoutes from './routes/xgame.js';"
must(a in ix, 'index.js xgame import anchor')
ix = ix.replace(a, a + "\nimport { grantPresaleChests, openPresaleChest as _internalOpenPresaleChest } from './presale-chests.js';", 1)
a2 = "app.use('/api/market', telegramAuth, apiLimiter, marketRoutes);"
must(a2 in ix, 'index.js market mount anchor')
INTERNAL = r'''// Internal: grant/open Survivors presale chests (secret-guarded — same secret as hydra bridge).
app.post('/api/internal/presale-grant', partnerLimiter, async (req, res) => {
  try {
    let sec = '';
    try { sec = JSON.parse(_rfsHM('/app/server/data/hydra-mr.json', 'utf8')).secret; } catch (e) {}
    if (!sec || req.get('X-Hydra-Secret') !== sec) return res.status(403).json({ error: 'forbidden' });
    const { action, tgid, tiers, chestId, force } = req.body || {};
    if (!tgid) return res.status(400).json({ error: 'tgid required' });
    if (action === 'open') {
      const opened = await _internalOpenPresaleChest(String(tgid), chestId || null);
      return res.json({ ok: !!opened, opened: opened || null });
    }
    const r = grantPresaleChests(String(tgid), Array.isArray(tiers) ? tiers : [], !!force);
    res.json(r);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
'''
ix = ix.replace(a2, INTERNAL + a2, 1)
write(ROOT + '/server/index.js', ix)
print('index.js patched')

# ---- client/src/api.js ----
ap = read(ROOT + '/client/src/api.js')
must('presale/chests' not in ap, 'api.js already patched')
a = "export function fetchGameState(telegramId, username, ref) {"
must(a in ap, 'api.js fetchGameState anchor')
API = r'''export function getPresaleChests() {
  return request('/presale/chests', { retry: true });
}
export function openPresaleChest(chestId) {
  return request('/presale/chest/open', { method: 'POST', body: JSON.stringify({ chestId }) });
}

'''
ap = ap.replace(a, API + a, 1)
write(ROOT + '/client/src/api.js', ap)
print('api.js patched')

# ---- client/src/components/WarehousePanel.jsx (v3) ----
w = read(ROOT + '/client/src/components/WarehousePanel.jsx')
must('presaleChests' not in w, 'WarehousePanel already patched')
# prod imports SkinShop (not HydraMarket) — anchor on SkinShop
a = "import SkinShop from './SkinShop';"
must(a in w, 'WH SkinShop import anchor')
w = w.replace(a, a + "\nimport { getPresaleChests, openPresaleChest as apiOpenPresaleChest } from '../api';", 1)
a = "const RES_KEYS = ['gold', 'food', 'wood', 'ore'];"
must(a in w, 'RES_KEYS anchor')
w = w.replace(a, a + r"""
const ART_RARITY_RU = { common: 'обычных', uncommon: 'необычных', rare: 'редких', epic: 'эпических', legendary: 'легендарных' };
const ART_RARITY_COLOR = { common: '#b0b6bd', uncommon: '#5ad663', rare: '#5aa8ff', epic: '#c07cff', legendary: '#ffa83a' };
const PC_CHEST_IMG = { wooden: '/assets/league-chest-wooden.png', bronze: '/assets/league-chest-bronze.png', silver: '/assets/league-chest-silver.png', gold: '/assets/league-chest-gold.png', platinum: '/assets/league-chest-platinum.png' };
const pcChestImg = (skin) => PC_CHEST_IMG[skin] || '/assets/league-chest.png';
const PC_HYDRA_IC = '/assets/hydra/crown_aura.png';
const PC_CONFETTI_C = ['#ffd36b', '#7b4dff', '#5ad663', '#5aa8ff', '#ff6b9d', '#ffa83a'];""", 1)
a = "const [founderTiers, setFounderTiers] = useState([]);"
must(a in w, 'founderTiers state anchor')
w = w.replace(a, a + "\n  const [presaleChests, setPresaleChests] = useState([]);\n  const [chestBusy, setChestBusy] = useState(null);\n  const [chestReveal, setChestReveal] = useState(null);", 1)
a = "      .catch(() => { /* founder medals are optional decoration */ });\n  }, []);"
must(a in w, 'founder effect anchor')
w = w.replace(a, a + r"""
  const reloadChests = () => {
    getPresaleChests().then((d) => { if (Array.isArray(d?.chests)) setPresaleChests(d.chests); }).catch(() => {});
  };
  const openChest = async (chest) => {
    if (chestBusy) return;
    setChestBusy(chest.id);
    try {
      const d = await apiOpenPresaleChest(chest.id);
      if (d?.ok && d.opened) { setChestReveal(d.opened); reloadChests(); }
    } catch (_) { /* ignore */ }
    finally { setChestBusy(null); }
  };
  useEffect(() => { reloadChests(); }, []);""", 1)
a = "<div className=\"wh-stub__desc\">{t('warehouse.gemsDesc')}</div>"
must(a in w, 'gemsDesc anchor')
RENDER = a + r"""
          <style>{`
            @keyframes pcFloat { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-4px)} }
            @keyframes pcOvIn { from{opacity:0} to{opacity:1} }
            @keyframes pcPop { 0%{transform:scale(.6);opacity:0} 60%{transform:scale(1.05)} 100%{transform:scale(1);opacity:1} }
            @keyframes pcBurst { 0%{transform:scale(.3) rotate(0);opacity:.9} 100%{transform:scale(1.7) rotate(140deg);opacity:0} }
            @keyframes pcChestPop { 0%{transform:scale(.4) rotate(-8deg)} 55%{transform:scale(1.15) rotate(4deg)} 100%{transform:scale(1) rotate(0)} }
            @keyframes pcItemIn { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:translateY(0)} }
            @keyframes pcConf { 0%{transform:translateY(-14px) rotate(0);opacity:1} 100%{transform:translateY(340px) translateX(var(--dx)) rotate(var(--rz));opacity:0} }
            @keyframes pcFlash { 0%{opacity:.85} 100%{opacity:0} }
            .pc-card{background:linear-gradient(160deg,rgba(40,32,66,.85),rgba(20,26,42,.85));border:1px solid #4a3b7a;border-radius:14px;padding:12px 10px;text-align:center;transition:transform .15s,box-shadow .15s}
            .pc-card:hover{transform:translateY(-3px);box-shadow:0 8px 22px rgba(123,77,255,.35)}
            .pc-card__img{width:84px;height:84px;object-fit:contain;filter:drop-shadow(0 4px 10px rgba(0,0,0,.5));animation:pcFloat 3s ease-in-out infinite}
            .pc-card__name{font-weight:800;font-size:12.5px;color:#f0ecff;margin:6px 0 4px}
            .pc-chip{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:#cdbcff;margin:1px 3px}
            .pc-gem{display:inline-block;width:12px;height:12px;transform:rotate(45deg);border-radius:3px;box-shadow:0 0 6px currentColor}
            .pc-ic-hydra{width:16px;height:16px;border-radius:4px;object-fit:cover;vertical-align:middle}
            .pc-open{margin-top:9px;width:100%;padding:8px 0;border-radius:9px;border:none;font-weight:800;cursor:pointer;background:linear-gradient(90deg,#7b4dff,#a06bff);color:#fff;box-shadow:0 3px 10px rgba(123,77,255,.4)}
            .pc-open:disabled{opacity:.6}
            .pc-ov{position:fixed;inset:0;background:rgba(4,2,12,.72);display:flex;align-items:center;justify-content:center;z-index:60;animation:pcOvIn .2s ease}
            .pc-reveal{position:relative;overflow:hidden;background:linear-gradient(165deg,#1d1730,#120e1f);border:1px solid #6b4bc0;border-radius:20px;padding:22px;max-width:330px;width:88%;text-align:center;animation:pcPop .45s cubic-bezier(.2,1.4,.4,1);box-shadow:0 0 40px rgba(123,77,255,.5)}
            .pc-burst{position:absolute;top:6px;left:50%;width:180px;height:180px;margin-left:-90px;border-radius:50%;background:radial-gradient(circle,rgba(160,110,255,.6),transparent 65%);animation:pcBurst .85s ease-out forwards;pointer-events:none}
            .pc-flash{position:absolute;inset:0;background:radial-gradient(circle at 50% 32%,rgba(255,255,255,.9),transparent 60%);animation:pcFlash .5s ease-out forwards;pointer-events:none;border-radius:20px}
            .pc-confetti{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:20px}
            .pc-confetti i{position:absolute;top:0;width:8px;height:13px;border-radius:2px;animation:pcConf linear forwards}
            .pc-reveal__chest{width:112px;height:112px;object-fit:contain;position:relative;animation:pcChestPop .55s cubic-bezier(.2,1.5,.4,1);filter:drop-shadow(0 6px 16px rgba(123,77,255,.6))}
            .pc-reveal__title{font-weight:800;color:#fff;font-size:16px;margin:6px 0 12px;position:relative}
            .pc-item{display:flex;align-items:center;justify-content:center;gap:7px;font-size:14px;color:#e7ddff;padding:5px 0;opacity:0;animation:pcItemIn .4s ease forwards;position:relative}
            .pc-item--hydra{color:#ffd36b;font-weight:700}
            .pc-reveal__btn{margin-top:16px;padding:10px 26px;border-radius:10px;border:none;background:linear-gradient(90deg,#7b4dff,#a06bff);color:#fff;font-weight:800;font-size:15px;cursor:pointer;box-shadow:0 4px 14px rgba(123,77,255,.5);position:relative}
          `}</style>
          {presaleChests.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10, margin: '12px 0' }}>
              {presaleChests.map((c) => (
                <div key={c.id} className="pc-card">
                  <img className="pc-card__img" src={pcChestImg(c.skin)} alt="" draggable="false" onError={(e) => { e.currentTarget.src = '/assets/league-chest.png'; }} />
                  <div className="pc-card__name">{c.name}</div>
                  <div>
                    <span className="pc-chip"><ResIcon res="gold" size={13} /> {formatNumber(c.gold)}</span>
                    <span className="pc-chip"><ResIcon res="food" size={13} /> {formatNumber(Math.floor((c.gold || 0) / 10))}</span>
                    <span className="pc-chip"><span className="pc-gem" style={{ background: ART_RARITY_COLOR[c.artRarity], color: ART_RARITY_COLOR[c.artRarity] }} /> {c.artCount} {ART_RARITY_RU[c.artRarity] || ''}</span>
                    {c.hydra > 0 && <span className="pc-chip"><img className="pc-ic-hydra" src={PC_HYDRA_IC} alt="" /> {c.hydra} HydraNFT</span>}
                  </div>
                  <button className="pc-open" disabled={chestBusy === c.id} onClick={() => openChest(c)}>{chestBusy === c.id ? 'Открываю…' : 'Открыть'}</button>
                </div>
              ))}
            </div>
          )}
          {chestReveal && (
            <div className="pc-ov" onClick={() => setChestReveal(null)}>
              <div className="pc-reveal" onClick={(e) => e.stopPropagation()}>
                <div className="pc-flash" />
                <div className="pc-confetti">
                  {Array.from({ length: 40 }).map((_, i) => (
                    <i key={i} style={{ left: (Math.random() * 100) + '%', background: PC_CONFETTI_C[i % PC_CONFETTI_C.length], animationDelay: (Math.random() * 0.35) + 's', animationDuration: (0.9 + Math.random() * 0.9) + 's', '--dx': ((Math.random() - 0.5) * 150) + 'px', '--rz': (Math.random() * 540) + 'deg' }} />
                  ))}
                </div>
                <div className="pc-burst" />
                <img className="pc-reveal__chest" src={pcChestImg(chestReveal.skin)} alt="" draggable="false" onError={(e) => { e.currentTarget.src = '/assets/league-chest.png'; }} />
                <div className="pc-reveal__title">🎉 {chestReveal.name}</div>
                <div className="pc-item" style={{ animationDelay: '.15s' }}><ResIcon res="gold" size={20} /> +{formatNumber(chestReveal.gold)} золота</div>
                <div className="pc-item" style={{ animationDelay: '.28s' }}><ResIcon res="food" size={18} /><ResIcon res="wood" size={18} /><ResIcon res="ore" size={18} /> +{formatNumber(Math.floor((chestReveal.gold || 0) / 10))} каждого</div>
                <div className="pc-item" style={{ animationDelay: '.41s' }}><span className="pc-gem" style={{ background: ART_RARITY_COLOR[chestReveal.artRarity], color: ART_RARITY_COLOR[chestReveal.artRarity], width: 16, height: 16 }} /> +{chestReveal.artCount} {ART_RARITY_RU[chestReveal.artRarity] || ''} артефактов</div>
                {chestReveal.hydra > 0 && <div className="pc-item pc-item--hydra" style={{ animationDelay: '.54s' }}><img className="pc-ic-hydra" src={PC_HYDRA_IC} alt="" style={{ width: 22, height: 22 }} /> +{chestReveal.hydra} HydraNFT — {chestReveal.needWallet ? 'подключи кошелёк' : 'на кошелёк ✓'}</div>}
                <button className="pc-reveal__btn" onClick={() => setChestReveal(null)}>Забрал!</button>
              </div>
            </div>
          )}"""
w = w.replace(a, RENDER, 1)
write(ROOT + '/client/src/components/WarehousePanel.jsx', w)
print('WarehousePanel v3 patched')
print('ALL OK')
