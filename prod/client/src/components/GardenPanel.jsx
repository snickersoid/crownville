import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import * as api from '../api';
import { useT } from '../i18n';
import GardenGuide from './GardenGuide';
import { guideText } from './gardenGuideText';
import { SkinImg } from '../skins/SkinLayer'; // 11.12: картинки сада по скину города (Олег)
import {
  placedCountFor, addGardenInstance, removeLastInstance,
  addFreeGardenInstance, freePlacedCount, freePlacedCountFor, removeLastFreeInstance,
  FREE_PLACE_LIMIT, GARDEN_DECOR_EVENT,
} from '../utils/gardenDecor';

// Садоводство — магазин косметических декораций титульной страницы
// (задача Олега 2026-08-29 / 2026-08-30, STAGE). Каждый лот можно купить ДО 10
// копий; купленное ставится на титульную (несколько копий сразу), там его
// таскают / зеркалят (удержание 3с) / вращают / масштабируют жестами. Хижина —
// отдельный лот только за TON (0.2 за штуку).

const MAX_PER = 10;

function fmtGold(v) {
  if (v >= 1000000) return (v / 1000000).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (v >= 1000) return Math.round(v / 1000) + 'K';
  return String(Math.floor(v || 0));
}

const ERR_RU = {
  get not_enough_gold() { return trx("Не хватает золота"); },
  get not_enough_ton() { return trx("Не хватает GRAM"); },
  get max_owned() { return trx("Куплен максимум"); },
  get already_owned() { return trx("Уже куплено"); },
  get unknown_item() { return trx("Неизвестный объект"); },
  get no_player() { return trx("Игрок не найден"); },
};

export default function GardenPanel({ onClose, onReload }) {
  const { lang } = useT();
  const [guide, setGuide] = useState(false);
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [, setPlacedTick] = useState(0);
  // Окно открывается по отпусканию пальца; «клик» этого же касания прилетает уже в фон и закрывал магазин сразу (13.12.2026).
  const [openedAt] = useState(() => Date.now());
  const closeByBackdrop = () => { if (Date.now() - openedAt > 400) onClose?.(); };

  const load = useCallback(async () => {
    try {
      const s = await api.getGardenState();
      setState(s);
    } catch (e) {
      setErr(trx("Не удалось загрузить"));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // перерисовка при изменении расстановки
  useEffect(() => {
    const on = () => setPlacedTick((t) => t + 1);
    window.addEventListener(GARDEN_DECOR_EVENT, on);
    return () => window.removeEventListener(GARDEN_DECOR_EVENT, on);
  }, []);

  const counts = state?.ownedCounts || {};

  const buy = async (item, currency) => {
    setErr('');
    setBusy(item.id + ':' + currency);
    try {
      const s = await api.buyGardenItem(item.id, currency);
      setState(s);
      // сразу поставим купленную копию на титульную, чтобы игрок её увидел
      addGardenInstance({ id: item.id, img: item.img, rotatable: item.rotatable });
      setPlacedTick((t) => t + 1);
      onReload?.();
    } catch (e) {
      const code = e?.data?.error || e?.message || '';
      setErr(ERR_RU[code] || trx("Ошибка покупки"));
    } finally {
      setBusy('');
    }
  };

  const placeMore = (item) => {
    if (placedCountFor(item.id) >= (counts[item.id] || 0)) return;
    addGardenInstance({ id: item.id, img: item.img, rotatable: item.rotatable });
    setPlacedTick((t) => t + 1);
  };
  const placeLess = (item) => {
    removeLastInstance(item.id);
    setPlacedTick((t) => t + 1);
  };
  // Бесплатная расстановка (задача Олега 2026-08-31): не больше FREE_PLACE_LIMIT
  // объектов на титульной без покупки. Хижины (kind 'hut') — только за покупку.
  const freeUsed = freePlacedCount();
  const placeFree = (item) => {
    setErr('');
    const inst = addFreeGardenInstance({ id: item.id, img: item.img, rotatable: item.rotatable });
    if (!inst) { setErr(trx("Бесплатно можно поставить не больше {0} объектов", [FREE_PLACE_LIMIT])); return; }
    setPlacedTick((t) => t + 1);
    onReload?.();
  };
  // Убрать бесплатную копию обратно «на склад» (задача Олега 2026-08-31): освобождает
  // бесплатный слот, чтобы поставить другой объект.
  const unplaceFree = (item) => {
    setErr('');
    removeLastFreeInstance(item.id);
    setPlacedTick((t) => t + 1);
    onReload?.();
  };

  const catalog = state?.catalog || [];
  const decor = catalog.filter((c) => c.kind === 'decor');
  const bushes = catalog.filter((c) => c.kind === 'bush');
  const trees = catalog.filter((c) => c.kind === 'tree');
  const huts = catalog.filter((c) => c.kind === 'hut');

  const renderItem = (item) => {
    const maxPer = item.maxPer || MAX_PER;
    const ownedN = counts[item.id] || 0;
    const placedN = placedCountFor(item.id);
    const freeN = freePlacedCountFor(item.id);
    const atMax = ownedN >= maxPer;
    const canGold = item.priceGold != null; // хижина — только TON
    // Хижины/домики ставятся ТОЛЬКО за покупку (без бесплатного лимита).
    const canFree = item.kind !== 'hut';
    return (
      <div key={item.id} className="garden-card">
        <div className="garden-card__imgwrap">
          <SkinImg className="garden-card__img" src={item.img} alt="" />
          {ownedN > 0 && <span className="garden-card__count">{ownedN}/{maxPer}</span>}
        </div>
        <div className="garden-card__name">{item.name}</div>

        <div className="garden-card__buys">
          {canGold && (
            <button
              className="garden-card__buy garden-card__buy--gold"
              disabled={!!busy || atMax}
              onClick={() => buy(item, 'gold')}
            >
              🪙 {fmtGold(item.priceGold)}
            </button>
          )}
          <button
            className="garden-card__buy garden-card__buy--ton"
            disabled={!!busy || atMax}
            onClick={() => buy(item, 'ton')}
          >
            💎 {item.priceTon} GRAM
          </button>
          {canFree && (
            <button
              className="garden-card__buy garden-card__buy--free"
              disabled={!!busy || freeUsed >= FREE_PLACE_LIMIT}
              onClick={() => placeFree(item)}
              title={trx("Бесплатно можно поставить не больше {0} объектов", [FREE_PLACE_LIMIT])}
            >{trx("🆓 Бесплатно")}</button>
          )}
          {atMax && <div className="garden-card__max">{trx("Максимум {0}", [maxPer])}</div>}
        </div>

        {/* Бесплатно поставленные копии можно убрать обратно на склад и выбрать
            другой объект (задача Олега 2026-08-31). */}
        {canFree && freeN > 0 && (
          <div className="garden-card__place-ctl">
            <button className="garden-card__pm" onClick={() => unplaceFree(item)}>−</button>
            <span className="garden-card__placed">{trx("🆓 На титульной: {0}", [freeN])}</span>
            <button
              className="garden-card__pm"
              disabled={freeUsed >= FREE_PLACE_LIMIT}
              onClick={() => placeFree(item)}
            >＋</button>
          </div>
        )}

        {ownedN > 0 && (
          <div className="garden-card__place-ctl">
            <button
              className="garden-card__pm"
              disabled={placedN <= 0}
              onClick={() => placeLess(item)}
            >−</button>
            <span className="garden-card__placed">{trx("На титульной: {0}/{1}", [placedN, ownedN])}</span>
            <button
              className="garden-card__pm"
              disabled={placedN >= ownedN}
              onClick={() => placeMore(item)}
            >＋</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="garden-modal" onClick={closeByBackdrop}>
      <div className="garden-modal__box" onClick={(e) => e.stopPropagation()}>
        <div className="garden-modal__head">
          <span className="garden-modal__title">{trx("🌳 Садоводство")}</span>
          <button className="garden-modal__close" onClick={onClose}>✕</button>
        </div>

        <div className="garden-modal__bal">
          <span>🪙 {fmtGold(state?.gold || 0)}</span>
          <span>💎 {(+(state?.tons || 0)).toFixed(3)} GRAM</span>
          <span>🆓 {freeUsed}/{FREE_PLACE_LIMIT}</span>
        </div>

        {/* Памятка текстом заменена наглядной (GardenGuide, 13.12.2026) */}
        <button type="button" className="gg-open" onClick={() => setGuide(true)}>{guideText(lang).open}</button>
        {guide && <GardenGuide onClose={() => setGuide(false)} />}

        {err && <div className="garden-modal__err">{err}</div>}

        {decor.length > 0 && (
          <>
            <div className="garden-modal__section">{trx("Декорации")}</div>
            <div className="garden-grid">{decor.map(renderItem)}</div>
          </>
        )}

        {huts.length > 0 && (
          <>
            <div className="garden-modal__section">{trx("Домики (доп., 500K / 0.5 GRAM)")}</div>
            <div className="garden-grid">{huts.map(renderItem)}</div>
          </>
        )}

        {bushes.length > 0 && (
          <>
            <div className="garden-modal__section">{trx("Кусты")}</div>
            <div className="garden-grid">{bushes.map(renderItem)}</div>
          </>
        )}

        {trees.length > 0 && (
          <>
            <div className="garden-modal__section">{trx("Деревья")}</div>
            <div className="garden-grid">{trees.map(renderItem)}</div>
          </>
        )}
      </div>
    </div>
  );
}
