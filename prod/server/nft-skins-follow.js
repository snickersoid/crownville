// «Скин следует за NFT» (решение владельца 12.12.2026, Royal Tap на NoobGems). Прод. Флаг ROYALTAP_FOLLOW=1; без него всё работает как раньше.
// Формула: owned = (куплено в игре - tokenized) ∪ holds ∪ (куплено заново). Отнимается только то, из чего игрок САМ выпустил NFT
// и потом продал/передал его; всё купленное и натапанное без минта остаётся. paused - NFT выставлен на продажу: скин не надеть, но он не потерян.
// Сервис минта (89): GET {ROYALTAP_API}/follow?player=<tid>, заголовок x-royaltap-key. Кэш 20 с; при ошибке/таймауте отдаём ПОСЛЕДНИЙ
// удачный ответ (скин из-за недоступности сервиса не отбираем); не было удачного - «без изменений».
// Тестовые аккаунты (SKIN_FREE_USERS: Олег, Дрон, Алексей) follow не касается - у них всегда все скины.
const API = () => String(process.env.ROYALTAP_API || 'https://nft.babayoga.pro/rt').replace(/\/+$/, '');
const KEY = () => String(process.env.ROYALTAP_FOLLOW_KEY || '');
const TEST_IDS = new Set([]); // = SKIN_FREE_USERS (routes/city-skins.js); 16.12.2026 пуст — разработчики как все
export const followEnabled = () => process.env.ROYALTAP_FOLLOW === '1' && KEY().length >= 24;

const TTL_MS = 20000, TIMEOUT_MS = 2000, PAUSE_MS = 5000;
const cache = new Map(); // tid -> { at, data(последний удачный), inflight }
let downUntil = 0, warnedAt = 0; // сервис не ответил: 5 с не дёргаем (запросы идут из транзакций тапалки)

export async function followStatus(tid) {
  if (!followEnabled()) return null;
  const id = String(tid || '');
  if (!/^\d{1,20}$/.test(id)) return null;
  const c = cache.get(id) || { at: 0, data: null, inflight: null };
  cache.set(id, c);
  if (c.data && Date.now() - c.at < TTL_MS) return c.data;
  if (Date.now() < downUntil) return c.data;
  if (!c.inflight) {
    c.inflight = (async () => {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
      try {
        const r = await fetch(API() + '/follow?player=' + encodeURIComponent(id), { headers: { 'x-royaltap-key': KEY() }, signal: ac.signal });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        if (!j || j.ok !== true) throw new Error('bad_body');
        c.data = {
          tokenized: Array.isArray(j.tokenized) ? j.tokenized.map(String) : [],
          holds: Array.isArray(j.holds) ? j.holds.map(String) : [],
          paused: Array.isArray(j.paused) ? j.paused.map(String) : [],
          wallets: Array.isArray(j.wallets) ? j.wallets : [],
        };
        c.at = Date.now();
      } catch (e) {
        downUntil = Date.now() + PAUSE_MS;
        if (Date.now() - warnedAt > 60000) { warnedAt = Date.now(); console.warn('[nft-follow] недоступен (' + (e && e.name === 'AbortError' ? 'timeout' : e && e.message) + '), отдаю прошлый ответ: ' + (c.data ? 'да' : 'нет')); }
      } finally { clearTimeout(t); c.inflight = null; }
      return c.data;
    })();
  }
  return c.inflight;
}

/** base - скины, купленные/натапанные в игре (массив id). rebought - купленные заново после продажи своего NFT. */
export async function applyFollow(tid, base, { isTest = false, rebought = [], strict = false } = {}) {
  if (!followEnabled() || isTest || (!strict && TEST_IDS.has(String(tid)))) // strict: skin-earned.js, обычные правила и для тестовых
    return { owned: base, paused: [], tokenized: [], holds: [], follow: false };
  const st = await followStatus(tid);
  if (!st) return { owned: base, paused: [], tokenized: [], holds: [], follow: true, unknown: true };
  const tok = new Set(st.tokenized), holds = new Set(st.holds), reb = new Set([...rebought].map(String));
  const owned = [...new Set([...base.filter((s) => !tok.has(s) || reb.has(s)), ...holds])];
  const paused = st.paused.filter((s) => !owned.includes(s));
  return { owned, paused, tokenized: [...tok], holds: [...holds], follow: true };
}

/** Из каких скинов у игрока NFT выпустить нельзя: уже выпускал, или скин есть только по чужому NFT (в игре не куплен). */
export const noMintSkins = (f, base) => (f && f.follow && !f.unknown) ? f.owned.filter((s) => !base.includes(s) || f.tokenized.includes(s)) : [];
