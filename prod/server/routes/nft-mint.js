// Подписанный запрос из игры на минт NFT-скина Royal Tap (NoobGems), 12.12.2026.
// POST /api/nft-mint/ticket {skin} | {bind:true} -> {ok, ticket}. Формат как в сервисе минта (royaltap/ticket.cjs):
// base64url(JSON).base64url(ed25519), JSON = {v:1, p:<tid>, s:<skin>, own:[скины игрока], n:<hex>, i:<сек>, e:<i+900>}.
// Приватный ключ только у прод-игры (ROYALTAP_TICKET_KEY в .env.prod), у сервиса минта публичный.
// Минт - только из скина, купленного/натапанного в игре и ещё не выпускавшегося. Скин, полученный по купленному NFT, второй раз не минтится.
import { Router } from 'express';
import crypto from 'node:crypto';
import { earnedSkinState } from '../skin-earned.js'; // тестовым аккаунтам - только полученные скины (13.12)
import { followEnabled } from '../nft-skins-follow.js';
import db from '../db.js';
import { puzzle, puzzlesOn, isSolved, READY, NO_PUZZLE } from '../nft-puzzles.js'; // 14.12: минт только после головоломки (Олег)

const ALL = ['ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast', 'istanbul'];
const LAMP_NEEDS = ALL.filter((x) => x !== 'istanbul');
const TTL = 15 * 60;
const b64 = (b) => Buffer.from(b).toString('base64url');

let keyCache = null;
function privateKey() {
  if (keyCache) return keyCache;
  const pem = String(process.env.ROYALTAP_TICKET_KEY || '').replace(/\\n/g, '\n').trim();
  if (!pem) return null;
  try { keyCache = crypto.createPrivateKey(pem); } catch { return null; }
  return keyCache;
}
function signTicket(claims, key) {
  const body = b64(JSON.stringify(claims));
  return body + '.' + b64(crypto.sign(null, Buffer.from(body), key));
}

const router = Router();

router.post('/ticket', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  const bind = !!(req.body && req.body.bind); // только привязать кошелёк (купил NFT скина): такой запрос не даёт минт (own пуст)
  const skin = bind ? 'ice' : String((req.body && req.body.skin) || '');
  if (!ALL.includes(skin)) return res.status(400).json({ ok: false, error: 'unknown_skin' });
  const key = privateKey();
  if (!key || !followEnabled()) return res.status(503).json({ ok: false, error: 'mint_unavailable' });
  const send = (own) => {
    const now = Math.floor(Date.now() / 1000);
    res.json({ ok: true, ticket: signTicket({ v: 1, p: tid, s: skin, own, n: crypto.randomBytes(12).toString('hex'), i: now, e: now + TTL }, key), expiresAt: now + TTL });
  };
  if (bind) return send([]);
  try {
    const st = await earnedSkinState(tid);
    if (st.unknown) return res.status(503).json({ ok: false, error: 'mint_unavailable' });
    if (st.paused.includes(skin)) return res.status(403).json({ ok: false, error: 'skin_not_owned', paused: true });
    if (st.tokenized.includes(skin)) return res.status(409).json({ ok: false, error: 'already_minted' });
    if (!st.base.includes(skin)) return res.status(403).json({ ok: false, error: st.owned.includes(skin) ? 'nft_only' : 'skin_not_owned' });
    const missing = skin === 'istanbul' ? LAMP_NEEDS.filter((x) => !st.holds.includes(x)) : [];
    if (missing.length) return res.status(403).json({ ok: false, error: 'lamp_needs_all_previous', missing });
    if (puzzlesOn() && !NO_PUZZLE.has(skin) && !(READY.has(skin) && await isSolved(db.pool, tid, skin))) return res.status(403).json({ ok: false, error: 'puzzle_required', ready: READY.has(skin) });
    send(st.owned);
  } catch (e) { console.error('[nft-mint] ticket', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});

// Головоломка перед минтом: {skin, op: state|warm|reveal|answer, answer?}. Решать может только хозяин скина.
router.post('/puzzle', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  const { skin, op, answer } = req.body || {};
  if (!ALL.includes(skin) || !['state', 'warm', 'reveal', 'answer', 'fail'].includes(op)) return res.status(400).json({ ok: false, error: 'bad_request' });
  try {
    if (op === 'warm' || op === 'reveal') { // 20.12: у готики нет прогрева - владение проверяем и на reveal
      const st = await earnedSkinState(tid);
      if (!st.unknown && !st.owned.includes(skin)) return res.status(403).json({ ok: false, error: 'skin_not_owned' });
    }
    res.json(await puzzle(db.pool, tid, skin, op, answer));
  } catch (e) { console.error('[nft-puzzle]', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});

export default router;
