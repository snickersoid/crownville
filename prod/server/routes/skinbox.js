// Скинбокс — магазин и управление КОСМЕТИЧЕСКИМИ скинами (Olegka 2026-08-27).
//
// Скины ничего не дают в игре — только картинка на карточке разведки и в слоте
// склада «Скинбокс». Покупка/продажа за ГОЛД (экономика, без TON). Владение
// хранится на игроке: player.skinsOwned (массив slug), player.skinEquipped (slug|null).
import { Router } from 'express';
import db from '../db.js';
import { creditSystem, debitSystem } from '../system-treasury.js';
import { assertNotDemo } from '../demo.js';
import {
  getSkinCatalog, getCatalogSkin, ownedSkinSlugs, ownedSkinInfos, equippedSkinSlug,
  isKnownSkin, SKIN_SELL_FRACTION,
} from '../skinbox.js';

const router = Router();

function getTid(req) { return req.telegramId || null; }

// Состояние для клиента: каталог, что во владении, что надето, баланс голда.
function skinState(player, tid) {
  return {
    catalog: getSkinCatalog(),
    owned: ownedSkinSlugs(player, tid),
    ownedInfo: ownedSkinInfos(player, tid),
    equipped: equippedSkinSlug(player, tid),
    gold: Math.floor(player?.resources?.gold || 0),
    tons: +(Number(player?.tons) || 0).toFixed(6),
    sellFraction: SKIN_SELL_FRACTION,
  };
}

// Текущее состояние скинбокса.
router.get('/state', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });
  res.json(skinState(player, tid));
});

// Купить скин за голд.
router.post('/buy', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });
  if (assertNotDemo(player, res)) return;

  const slug = String(req.body?.slug || '');
  const skin = getCatalogSkin(slug);
  if (!skin) return res.status(400).json({ error: 'unknown_skin' });

  const ownedList = ownedSkinSlugs(player, tid);
  const owned = new Set(ownedList);
  // Купить можно много скинов (Olegka 2026-08-28), но по ОДНОМУ каждого —
  // повторная покупка того же скина отклоняется.
  if (owned.has(slug)) return res.status(400).json({ error: 'already_owned' });

  // Способ оплаты: 'ton' (если у скина есть priceTon) или 'gold' (по умолчанию).
  const priceTon = Number(skin.priceTon) || 0;
  const payTon = String(req.body?.pay || '') === 'ton' && priceTon > 0;

  const skinsOwned = [...(Array.isArray(player.skinsOwned) ? player.skinsOwned : []), slug];

  if (payTon) {
    // Оплата во внутриигровом TON-балансе (player.tons) — это сток TON в казну
    // игры (SYSTEM), НЕ вывод и НЕ трата с кошелька. Учитываем бронь lockedTons.
    const locked = Math.max(0, Number(player.lockedTons) || 0);
    const availTon = Math.max(0, +(((Number(player.tons) || 0) - locked)).toFixed(6));
    if (availTon < priceTon) {
      return res.status(400).json({ error: 'not_enough_ton', need: priceTon, have: availTon });
    }
    const newTons = +(((Number(player.tons) || 0) - priceTon)).toFixed(6);
    // Скин падает в слот раздела «Skin» (не надеваем автоматически — игрок сам
    // «устанавливает в Скинбокс», Olegka 2026-08-28).
    db.updatePlayer(tid, { tons: newTons, skinsOwned });
    creditSystem({ tons: priceTon, source: `skin_buy ${slug}` });
  } else {
    const have = player.resources?.gold || 0;
    if (have < skin.priceGold) {
      return res.status(400).json({ error: 'not_enough_gold', need: skin.priceGold, have: Math.floor(have) });
    }
    const newGold = Math.max(0, +((have - skin.priceGold).toFixed(1)));
    const newRes = { ...(player.resources || {}), gold: newGold };
    // Скин падает в слот раздела «Skin» — надеть в Скинбокс игрок может вручную.
    db.updatePlayer(tid, { resources: newRes, skinsOwned });
    creditSystem({ gold: skin.priceGold, source: `skin_buy ${slug}` });
  }

  res.json(skinState(db.getPlayer(tid), tid));
});

// Обратный выкуп скинов ОТКЛЮЧЁН (Olegka 2026-08-28: «Скины мы только продаём,
// но не выкупаем обратно»). Скины — sell-only со стороны игры: игрок может купить,
// но продать назад системе нельзя.
router.post('/sell', (req, res) => {
  return res.status(400).json({ error: 'skin_buyback_disabled' });
});

// Надеть/снять скин (slug пустой = снять).
router.post('/equip', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });

  const slug = req.body?.slug ? String(req.body.slug) : null;
  if (slug) {
    if (!isKnownSkin(slug)) return res.status(400).json({ error: 'unknown_skin' });
    const owned = new Set(ownedSkinSlugs(player, tid));
    if (!owned.has(slug)) return res.status(400).json({ error: 'not_owned' });
  }
  db.updatePlayer(tid, { skinEquipped: slug });
  res.json(skinState(db.getPlayer(tid), tid));
});

export default router;
