// Скины, которые игрок ПОЛУЧИЛ: натапал, купил в игре или держит чужую NFT (Олег 13.12.2026).
// У тестовых аккаунтов (SKIN_FREE_USERS: Олег, Дрон, Алексей) открыты все скины только для проверки вида:
// бонус к добыче и минт NFT им полагаются лишь от полученных скинов. Для остальных игроков ответ прежний.
import db from './db.js';
import { applyFollow } from './nft-skins-follow.js';

export async function earnedSkinState(tid) {
  tid = String(tid || '');
  const m = await import('./routes/city-skins.js');
  if (!m.SKIN_FREE_USERS.map(String).includes(tid)) {
    return m.citySkinState ? m.citySkinState(tid) : m.ownedSkinsFor(tid); // прод : стейдж
  }
  const { tapperOwnedSkins, tapperRebought, iceFree } = await import('./routes/tapper.js');
  // owned_skins (покупки за GRAM) есть только на проде; 42P01 = таблицы нет. Другие ошибки - наружу, владение неизвестно.
  const paid = await db.pool.query('SELECT skin FROM owned_skins WHERE telegram_id = $1', [tid])
    .catch((e) => { if (e.code === '42P01') return { rows: [] }; throw e; });
  const base = [...new Set([...await tapperOwnedSkins(tid), ...paid.rows.map((x) => x.skin), ...(iceFree(tid) ? ['ice'] : [])])];
  const f = await applyFollow(tid, base, { rebought: await tapperRebought(tid), strict: true });
  // NFT, выпущенная им из тестового скина, правом не считается; купленная у другого игрока - считается
  const own = f.owned.filter((s) => base.includes(s) || !f.tokenized.includes(s));
  return { ...f, base, owned: own };
}
