// Newbie / starter quests.
//
// These are fixed, small-scope tasks designed to walk a brand-new player
// through the core game loop and put a usable resource floor on their
// account before the global emission pool starts diluting their share.
// Rewards are issued OUT-OF-POOL — they bypass the share-of-pool
// emission cap so the newbie experience stays predictable regardless of
// veteran load on the system.
//
// Eligibility:
//   - All quests except `q_th_4` are claimable only while the player is
//     classified as a newbie (see economy-cap.isNewbiePlayer).
//   - `q_th_4` is the "graduation" quest and is always claimable once
//     completed (think of it as the reward for leaving the newbie pool
//     into the main one).
//
// Progress storage:
//   - `player.questsClaimed: { [id]: timestamp }` — claimed history.
//   - All progress is computed on-the-fly from buildings/troops/etc.,
//     so no separate state to migrate. Write-amplification stays low.

import db from './db.js';
import { calculatePlayerPower } from './game.js';
import { getClanForPlayer } from './clan.js';
import { isNewbiePlayer } from './economy-cap.js';

// 2026-05-06 economy patch: starter quest rewards reduced 10x in
// response to community feedback (Telegram poll). Original rewards
// (50k–300k) were enough to seed a brand-new player with hundreds of
// thousands of resources in their first hour, which inflated the
// economy and let new accounts skip the natural early-game grind.
// New scale (5k–30k) still gives a meaningful head-start without
// distorting market/production balance for everyone else.
const QUEST_DEFS = [
  {
    id: 'q_first_market_3',
    title: 'Развивай рынок',
    description: 'Прокачай Рынок до 3 уровня.',
    target: 3,
    reward: { gold: 5_000 },
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'market');
      return Math.min(3, b?.level || 0);
    },
  },
  {
    id: 'q_first_mill_3',
    title: 'Мельница на ходу',
    description: 'Прокачай Мельницу до 3 уровня.',
    target: 3,
    reward: { food: 5_000 },
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'mill');
      return Math.min(3, b?.level || 0);
    },
  },
  {
    id: 'q_first_sawmill_3',
    title: 'Строй из своего',
    description: 'Прокачай Лесопилку до 3 уровня.',
    target: 3,
    reward: { wood: 5_000 },
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'sawmill');
      return Math.min(3, b?.level || 0);
    },
  },
  {
    id: 'q_first_mine_3',
    title: 'Глубже копай',
    description: 'Прокачай Шахту до 3 уровня.',
    target: 3,
    reward: { ore: 5_000 },
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'mine');
      return Math.min(3, b?.level || 0);
    },
  },
  {
    id: 'q_th_3',
    title: 'Каменный город',
    description: 'Прокачай Ратушу до 3 уровня.',
    target: 3,
    reward: { gold: 10_000, food: 10_000, wood: 10_000, ore: 10_000 },
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'townhall');
      return Math.min(3, b?.level || 0);
    },
  },
  {
    id: 'q_join_clan',
    title: 'Найди братьев',
    description: 'Вступи в любой клан.',
    target: 1,
    reward: { gold: 10_000, food: 10_000, wood: 10_000, ore: 10_000 },
    progress(player) {
      try {
        const clan = getClanForPlayer(player.id || player.telegramId);
        return clan ? 1 : 0;
      } catch { return 0; }
    },
  },
  {
    id: 'q_first_pvp_win',
    title: 'Первая победа',
    description: 'Выиграй один бой против другого игрока.',
    target: 1,
    reward: { gold: 10_000, food: 5_000, wood: 5_000, ore: 5_000 },
    progress(player) {
      // We track battlesWon globally; first pvp win counts. battlesWon
      // includes bot wins too, but for newbies that's fine — the goal
      // is to nudge them into combat at all.
      return Math.min(1, Number(player.battlesWon || 0) > 0 ? 1 : 0);
    },
  },
  {
    id: 'q_first_shop_buy',
    title: 'Загляни на рынок',
    description: 'Сделай первую покупку в магазине предметов.',
    target: 1,
    reward: { gold: 5_000, food: 5_000, wood: 5_000, ore: 5_000 },
    progress(player) {
      const hist = Array.isArray(player.walletHistory) ? player.walletHistory : [];
      const hasShop = hist.some(h => h && (
        h.type === 'shop_buy' ||
        h.type === 'shop_pack' ||
        h.type === 'pack_buy_ingame' ||
        h.type === 'trader_buy'
      ));
      return hasShop ? 1 : 0;
    },
  },
  {
    id: 'q_first_craft',
    title: 'Мастеровой',
    description: 'Создай первый предмет в мастерской.',
    target: 1,
    reward: { gold: 5_000, food: 5_000, wood: 5_000, ore: 5_000 },
    progress(player) {
      // Crafting writes to either inventory items (consumables) or
      // artifactInventory (artifacts). Either non-empty signals that
      // the player has interacted with the craft system at least once.
      const cnt = Number(player.craftCount || 0);
      if (cnt > 0) return 1;
      const arts = Array.isArray(player.artifactInventory) ? player.artifactInventory.length : 0;
      return arts > 0 ? 1 : 0;
    },
  },
  {
    id: 'q_power_1000',
    title: 'Сила тысячи',
    description: 'Достигни 1 000 очков мощи.',
    target: 1000,
    reward: { gold: 20_000, food: 20_000, wood: 20_000, ore: 20_000 },
    progress(player, buildings) {
      try {
        const power = calculatePlayerPower(player, buildings);
        return Math.min(1000, Math.floor(power || 0));
      } catch { return 0; }
    },
  },
  {
    id: 'q_th_4',
    title: 'Город мастеров',
    description: 'Прокачай Ратушу до 4 уровня. Этот квест завершает обучение.',
    target: 4,
    reward: { gold: 30_000, food: 30_000, wood: 30_000, ore: 30_000 },
    graduate: true, // claimable even after newbie window expires
    progress(player, buildings) {
      const b = buildings.find(x => x.type === 'townhall');
      return Math.min(4, b?.level || 0);
    },
  },
];

const QUEST_BY_ID = Object.fromEntries(QUEST_DEFS.map(q => [q.id, q]));

export function listQuests() {
  return QUEST_DEFS.map(q => ({
    id: q.id,
    title: q.title,
    description: q.description,
    target: q.target,
    reward: q.reward,
    graduate: !!q.graduate,
  }));
}

export function getQuestProgress(player, buildings) {
  const claimed = (player && player.questsClaimed) || {};
  const isNewbie = isNewbiePlayer(player, buildings);
  return QUEST_DEFS.map(q => {
    let cur = 0;
    try { cur = Number(q.progress(player, buildings) || 0); } catch { cur = 0; }
    const completed = cur >= q.target;
    const claimedAt = claimed[q.id] || null;
    const eligible = !!q.graduate || isNewbie || !!claimedAt;
    return {
      id: q.id,
      title: q.title,
      description: q.description,
      target: q.target,
      current: Math.min(q.target, cur),
      reward: q.reward,
      graduate: !!q.graduate,
      completed,
      claimed: !!claimedAt,
      claimedAt,
      eligible,
    };
  });
}

export function claimQuest(telegramId, questId) {
  const q = QUEST_BY_ID[questId];
  if (!q) return { ok: false, error: 'unknown_quest' };

  const player = db.getOrCreatePlayer(telegramId);
  const buildings = db.getPlayerBuildings(telegramId);

  const claimed = { ...(player.questsClaimed || {}) };
  if (claimed[questId]) {
    return { ok: false, error: 'already_claimed' };
  }

  const isNewbie = isNewbiePlayer(player, buildings);
  if (!q.graduate && !isNewbie) {
    return { ok: false, error: 'newbie_only', message: 'This quest is for new accounts only.' };
  }

  let cur = 0;
  try { cur = Number(q.progress(player, buildings) || 0); } catch { cur = 0; }
  if (cur < q.target) {
    return { ok: false, error: 'not_completed', current: cur, target: q.target };
  }

  // Issue reward — bypasses pool by direct mutation. Resources only
  // (no TON / no items) so risk surface is small.
  const newRes = { ...(player.resources || {}) };
  for (const [r, amt] of Object.entries(q.reward || {})) {
    if (!['gold', 'food', 'wood', 'ore'].includes(r)) continue;
    newRes[r] = +(Number(newRes[r] || 0) + Number(amt || 0)).toFixed(1);
  }

  claimed[questId] = Math.floor(Date.now() / 1000);
  db.updatePlayer(telegramId, {
    resources: newRes,
    questsClaimed: claimed,
  });

  return {
    ok: true,
    questId,
    reward: q.reward,
    newResources: newRes,
  };
}

// Compute rewards for all completed-but-unclaimed newbie (non-graduate) quests.
// Pure — no DB writes. Used by packs.applyPack so a starter pack that jumps the
// Town Hall past the newbie threshold (e.g. Realm → TH5) doesn't lock the player
// out of quests they just completed. Returns merged resources + claimed set.
export function collectCompletedNewbieQuestRewards(player, buildings, resources, claimed) {
  const res = { ...(resources || {}) };
  const clm = { ...(claimed || {}) };
  const granted = [];
  for (const q of QUEST_DEFS) {
    if (q.graduate) continue; // q_th_4 остаётся доступен сам по себе
    if (clm[q.id]) continue;
    let cur = 0;
    try { cur = Number(q.progress(player, buildings) || 0); } catch { cur = 0; }
    if (cur < q.target) continue;
    for (const [r, amt] of Object.entries(q.reward || {})) {
      if (!['gold', 'food', 'wood', 'ore'].includes(r)) continue;
      res[r] = +(Number(res[r] || 0) + Number(amt || 0)).toFixed(1);
    }
    clm[q.id] = Math.floor(Date.now() / 1000);
    granted.push({ id: q.id, reward: q.reward });
  }
  return { granted, resources: res, claimed: clm };
}

export const QUEST_RESOURCES = ['gold', 'food', 'wood', 'ore'];
