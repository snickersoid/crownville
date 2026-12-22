import { trx } from '../i18n/tx.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as api from '../api';
import {
  getPaths, addPath, pathLengthCm, GARDEN_PATH_EVENT,
  GARDEN_PATH_WIDTH, GARDEN_PATH_MAX_WIDTH, GARDEN_PX_PER_CM, gardenPerspFactor,
  planErase, applyErase, ERASE_RADIUS,
} from '../utils/gardenPath';
import { useSkin, skinAsset } from '../skins';

// Садоводство — «дорожки» (задача Олега 2026-08-31, STAGE, photo мозаичная каменная
// тропинка). Игрок в режиме сада ставит палец на газон и ведёт — под пальцем растёт
// УЗКАЯ тропинка, идёт сантиметромер, при отпускании предлагается купить её по
// 10000 голд / 0.01 TON за 1 см. Каждый штрих — отдельное ОТВЕТВЛЕНИЕ; при слиянии
// ветки рисуются СЛОЯМИ и сливаются в единое цельное покрытие (см. PathComposition).
// Полотно — каменная мозаичная плитка цветом «как мост» (path-tile.png), лёгкий наклон.
// Геометрия хранится локально (см. gardenPath.js).
// Олег 2026-08-31 (photo): убраны клумбы по бордюру, кирпич перекрашен под мост,
// тропинка сделана уже, а пересекающиеся ветки сливаются в одну композицию.

// Строит замкнутый контур-«ленту» вдоль ломаной pts с ПЕРЕМЕННОЙ полушириной
// halfAt(i) в каждой точке. Так дорожка сужается кверху (перспектива): точки выше
// по сцене (дальше) получают меньшую полуширину. Раньше ширину задавал stroke —
// но у stroke ширина постоянна вдоль пути, поэтому рисуем заливаемый полигон.
function ribbonD(pts, halfAt) {
  const n = pts ? pts.length : 0;
  if (n < 2) return '';
  const nrmX = new Array(n);
  const nrmY = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    nrmX[i] = -dy; // перпендикуляр к направлению
    nrmY[i] = dx;
  }
  let d = '';
  for (let i = 0; i < n; i += 1) {
    const h = halfAt(i);
    const x = pts[i].x + nrmX[i] * h;
    const y = pts[i].y + nrmY[i] * h;
    d += `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    const h = halfAt(i);
    const x = pts[i].x - nrmX[i] * h;
    const y = pts[i].y - nrmY[i] * h;
    d += `L ${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  return `${d}Z`;
}

// Композиция дорожек: ВСЕ ответвления рисуются СЛОЯМИ — сначала все тени, затем все
// каменные бордюры, затем всё полотно поверх. На пересечениях полотно одной ветки
// перекрывает бордюр другой, поэтому дорожки СЛИВАЮТСЯ в единое цельное покрытие без
// швов (задача Олега 2026-08-31: «при слиянии — как единая композиция»).
// Перспектива (Олег 2026-08-31, video): полуширина каждой точки умножается на
// gardenPerspFactor(y) → дорожка сужается ровно в 1.5 раза к верху сцены, «уходя вдаль».
export function PathComposition({ paths, w, patId, viewH }) {
  const list = (paths || []).filter((p) => p && p.length >= 2);
  if (!list.length) return null;
  w = Math.min(w || GARDEN_PATH_WIDTH, GARDEN_PATH_MAX_WIDTH); // потолок ширины
  // Для каждой ветки — свой набор перспективных факторов по точкам.
  const factors = list.map((pts) => pts.map((p) => gardenPerspFactor(p.y, viewH)));
  // Фабрика halfAt: (полуширина ядра + extra) × перспективный фактор точки.
  const half = (bi, extra) => (i) => (w / 2 + extra) * factors[bi][i];
  const ribbons = (extra) => list.map((pts, bi) => ribbonD(pts, half(bi, extra)));
  const shadow = ribbons(2);
  const bord1 = ribbons(2);
  const bord2 = ribbons(1);
  const face = ribbons(0);
  return (
    <g>
      {/* мягкая тень под всей тропинкой — «лежит» на газоне */}
      {shadow.map((d, i) => (
        <path key={`sh${i}`} d={d} fill="rgba(0,0,0,0.28)" stroke="none" transform="translate(0,3)" />
      ))}
      {/* каменный бордюрчик (в цвет моста) */}
      {bord1.map((d, i) => (
        <path key={`b1${i}`} d={d} fill="#b3a88c" stroke="none" />
      ))}
      {bord2.map((d, i) => (
        <path key={`b2${i}`} d={d} fill="#6a6150" stroke="none" />
      ))}
      {/* каменное мозаичное полотно — поверх всех бордюров → пересечения без шва */}
      {face.map((d, i) => (
        <path key={`s${i}`} d={d} fill={`url(#${patId})`} stroke="none" />
      ))}
    </g>
  );
}

// Мозаичная плитка с лёгким наклоном (наклончик — по просьбе Олега «как на картинке»).
export function TilePattern({ id, size = 30 }) {
  useSkin(); // скин (STAGE 2026-12-02): плитка дорожки через skinAsset
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={size} height={size} patternTransform="rotate(-16)">
      <image href={skinAsset('/assets/garden/path-tile.png')} x="0" y="0" width={size} height={size} preserveAspectRatio="xMidYMid slice" />
    </pattern>
  );
}

// ── Постоянный слой уже проложенных дорожек (внутри .village-view) ────────────
export function GardenPathLayer() {
  const [paths, setPaths] = useState(() => getPaths());
  const [viewH, setViewH] = useState(480); // высота сцены для перспективы
  const svgRef = useRef(null);
  useEffect(() => {
    const on = () => setPaths(getPaths());
    const measure = () => {
      const el = svgRef.current;
      const h = el ? el.clientHeight : 0;
      if (h) setViewH(h);
    };
    measure();
    window.addEventListener(GARDEN_PATH_EVENT, on);
    window.addEventListener('storage', on);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener(GARDEN_PATH_EVENT, on);
      window.removeEventListener('storage', on);
      window.removeEventListener('resize', measure);
    };
  }, []);
  if (!paths.length) return null;
  return (
    <svg
      ref={svgRef}
      className="garden-path-layer"
      width="100%"
      height="100%"
      /* zIndex:-1 → тропинка ложится ПОД домиками (как на фото: выходит из-за зданий),
         оставаясь над газоном; перекрывает правило .village-view>*{z-index:1}. */
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible', zIndex: -1 }}
    >
      <defs><TilePattern id="gpTileLayer" /></defs>
      <PathComposition paths={paths.map((p) => p.pts)} w={GARDEN_PATH_WIDTH} patId="gpTileLayer" viewH={viewH} />
    </svg>
  );
}

const ERR_RU = {
  get not_enough_gold() { return trx("Не хватает золота"); },
  get not_enough_ton() { return trx("Не хватает GRAM"); },
  get no_player() { return trx("Игрок не найден"); },
};

function fmtGold(v) {
  if (v >= 1000000) return (v / 1000000).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (v >= 1000) return Math.round(v / 1000) + 'K';
  return String(Math.floor(v || 0));
}

// ── Режим рисования дорожки (оверлей поверх сцены, внутри .village-view) ──────
// Новая логика (Олег 2026-08-31): каждый штрих — ОТВЕТВЛЕНИЕ, которое копится в
// ЕДИНУЮ КОМПОЗИЦИЮ (не оплачивается сразу). Можно нарисовать сколько угодно
// ответвлений, посмотреть ПРЕДПРОСМОТР (чистая сцена без ловца пальца), а затем
// СЛИТЬ всё в одну композицию и оплатить ОДНОЙ покупкой по суммарной длине.
export default function GardenPathDraw({ onDone, onReload, initialMode = 'draw' }) {
  const [pts, setPts] = useState([]);          // текущий штрих (в процессе)
  const [branches, setBranches] = useState([]); // накопленные ответвления (не оплачены)
  const [phase, setPhase] = useState('idle');  // idle | drawing | preview | confirm
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [wallet, setWallet] = useState({ gold: 0, tons: 0, goldPerCm: 10000, tonPerCm: 0.01 });
  const [viewH, setViewH] = useState(480); // высота сцены для перспективы дорожки
  // Режим «стёрки» уже проложенных дорожек (Олег 2026-09-01, photo).
  const [mode, setMode] = useState(initialMode === 'erase' ? 'erase' : 'draw'); // draw | erase
  const [erasePhase, setErasePhase] = useState('idle'); // idle | selecting | menu
  const [eraseBrush, setEraseBrush] = useState([]);     // трасса пальца-стёрки
  const [eraseSel, setEraseSel] = useState(null);       // { removed, kept } предпросмотр
  const boxRef = useRef(null);
  const drawing = useRef(false);
  const erasing = useRef(false);
  const ptsRef = useRef([]);
  const eraseRef = useRef([]);
  const branchesRef = useRef([]);

  useEffect(() => {
    let alive = true;
    api.getGardenState().then((s) => {
      if (!alive) return;
      setWallet({
        gold: s?.gold || 0,
        tons: +(s?.tons || 0),
        goldPerCm: s?.pathPriceGoldPerCm || 10000,
        tonPerCm: s?.pathPriceTonPerCm || 0.01,
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Замер высоты сцены для перспективного сужения дорожки (верх сцены «дальше»).
  useEffect(() => {
    const measure = () => {
      const h = boxRef.current ? boxRef.current.clientHeight : 0;
      if (h) setViewH(h);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const toLocal = useCallback((e) => {
    const r = boxRef.current ? boxRef.current.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }, []);

  const onDown = useCallback((e) => {
    if (mode === 'erase') {
      if (erasePhase === 'menu') return; // меню открыто — не начинаем новое выделение
      e.preventDefault();
      e.stopPropagation();
      erasing.current = true;
      const p = toLocal(e);
      eraseRef.current = [p];
      setEraseBrush([p]);
      setEraseSel(planErase([p], ERASE_RADIUS));
      setErasePhase('selecting');
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      return;
    }
    if (phase === 'confirm' || phase === 'preview') return;
    e.preventDefault();
    e.stopPropagation();
    drawing.current = true;
    const p = toLocal(e);
    ptsRef.current = [p];
    setPts([p]);
    setPhase('drawing');
    setErr('');
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  }, [mode, erasePhase, phase, toLocal]);

  const onMove = useCallback((e) => {
    if (mode === 'erase') {
      if (!erasing.current) return;
      e.preventDefault();
      e.stopPropagation();
      const p = toLocal(e);
      const arr = eraseRef.current;
      const last = arr[arr.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 4) {
        arr.push(p);
        setEraseBrush([...arr]);
        setEraseSel(planErase(arr, ERASE_RADIUS));
      }
      return;
    }
    if (!drawing.current) return;
    e.preventDefault();
    e.stopPropagation();
    const p = toLocal(e);
    const arr = ptsRef.current;
    const last = arr[arr.length - 1];
    // прореживаем: добавляем точку только если сдвинулись заметно (сглаживание)
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 4) {
      arr.push(p);
      setPts([...arr]);
    }
  }, [mode, toLocal]);

  const onUp = useCallback((e) => {
    if (mode === 'erase') {
      if (!erasing.current) return;
      erasing.current = false;
      e.preventDefault();
      e.stopPropagation();
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
      const sel = planErase(eraseRef.current, ERASE_RADIUS);
      setEraseSel(sel);
      // Есть что удалять → показываем меню Удалить/Отмена, иначе сбрасываем.
      setErasePhase(sel.removed.length ? 'menu' : 'idle');
      return;
    }
    if (!drawing.current) return;
    drawing.current = false;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    // Готовый штрих (≥2 точки) уходит в накопитель ответвлений — оплата будет позже.
    if (ptsRef.current.length >= 2) {
      branchesRef.current = [...branchesRef.current, ptsRef.current];
      setBranches([...branchesRef.current]);
    }
    ptsRef.current = [];
    setPts([]);
    setPhase('idle');
  }, [mode]);

  // Суммарная длина всей композиции (все ответвления вместе).
  const totalCm = branches.reduce((s, b) => s + pathLengthCm(b), 0) + pathLengthCm(pts);
  const cmR = Math.max(1, Math.round(totalCm));
  const priceGold = cmR * wallet.goldPerCm;
  const priceTon = +(cmR * wallet.tonPerCm).toFixed(2);
  const hasComposition = branches.length > 0;

  // Полный сброс — стереть всю неоплаченную композицию.
  const resetAll = useCallback(() => {
    ptsRef.current = [];
    branchesRef.current = [];
    setPts([]);
    setBranches([]);
    setPhase('idle');
    setErr('');
  }, []);

  // Убрать последнее ответвление.
  const undoLast = useCallback(() => {
    branchesRef.current = branchesRef.current.slice(0, -1);
    setBranches([...branchesRef.current]);
  }, []);

  // Сбросить текущее выделение стёрки (кнопка «Отмена» / бэкдроп).
  const cancelErase = useCallback(() => {
    erasing.current = false;
    eraseRef.current = [];
    setEraseBrush([]);
    setEraseSel(null);
    setErasePhase('idle');
  }, []);

  // Удалить выделенный участок(и) уже проложенной дорожки.
  const confirmErase = useCallback(() => {
    applyErase(eraseRef.current, ERASE_RADIUS);
    eraseRef.current = [];
    setEraseBrush([]);
    setEraseSel(null);
    setErasePhase('idle');
    onReload?.();
  }, [onReload]);

  // Переключить рисование ↔ стёрка (неоплаченная композиция сохраняется).
  const toggleMode = useCallback(() => {
    drawing.current = false;
    ptsRef.current = [];
    setPts([]);
    setPhase('idle');
    cancelErase();
    setMode((m) => (m === 'erase' ? 'draw' : 'erase'));
  }, [cancelErase]);

  const removedCount = eraseSel ? eraseSel.removed.length : 0;

  // Слить всю композицию и оплатить ОДНОЙ покупкой по суммарной длине.
  const buy = useCallback(async (currency) => {
    if (!branchesRef.current.length) return;
    setErr('');
    setBusy(currency);
    try {
      await api.buyGardenPath(cmR, currency);
      // Комитим все ответвления в постоянный слой — они сольются в одну композицию.
      branchesRef.current.forEach((b) => addPath(b, GARDEN_PATH_WIDTH));
      onReload?.();
      resetAll();
      onDone?.();
    } catch (ex) {
      const code = ex?.data?.error || ex?.message || '';
      setErr(ERR_RU[code] || trx("Ошибка покупки"));
      setPhase('confirm');
    } finally {
      setBusy('');
    }
  }, [cmR, onReload, resetAll, onDone]);

  const enoughGold = wallet.gold >= priceGold;
  const enoughTon = wallet.tons >= priceTon;

  return (
    <>
      {/* Полотно рисования поверх сцены — ловит палец по всему газону.
          В режиме предпросмотра/оплаты ловец выключен (видно чистую композицию). */}
      <div
        ref={boxRef}
        className="garden-path-draw"
        style={{ position: 'absolute', inset: 0, zIndex: 5000, touchAction: 'none', pointerEvents: (phase === 'confirm' || phase === 'preview' || erasePhase === 'menu') ? 'none' : 'auto' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <defs><TilePattern id="gpTileDraw" /></defs>
          {/* в режиме рисования — сливаем ответвления + текущий штрих в композицию */}
          {mode === 'draw' && (
            <PathComposition paths={[...branches, pts]} w={GARDEN_PATH_WIDTH} patId="gpTileDraw" viewH={viewH} />
          )}
          {/* в режиме стёрки — трасса пальца и голубая подсветка выделенных участков */}
          {mode === 'erase' && (
            <g>
              {eraseBrush.length >= 1 && (
                <polyline
                  points={eraseBrush.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke="rgba(56,160,255,0.30)"
                  strokeWidth={ERASE_RADIUS * 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {eraseSel && eraseSel.removed.map((r, i) => (
                r.pts.length >= 2 ? (
                  <path
                    key={`erh${i}`}
                    d={ribbonD(r.pts, (k) => (GARDEN_PATH_WIDTH / 2 + 4) * gardenPerspFactor(r.pts[k].y, viewH))}
                    fill="rgba(56,160,255,0.5)"
                    stroke="rgba(30,120,220,0.95)"
                    strokeWidth="2"
                  />
                ) : (
                  <circle key={`erh${i}`} cx={r.pts[0].x} cy={r.pts[0].y} r={GARDEN_PATH_WIDTH / 2 + 4} fill="rgba(56,160,255,0.5)" stroke="rgba(30,120,220,0.95)" strokeWidth="2" />
                )
              ))}
            </g>
          )}
        </svg>
      </div>

      {/* ЕДИНОЕ верхнее окно (Олег 2026-08-31, photo: «объедини эти 2 окошка вверху
          экрана») — сантиметромер, подсказка И кнопки управления композицией в ОДНОМ
          окне сверху. Портал в body — не прячется app--garden-mode. */}
      {createPortal(
        <div className="garden-path-hud">
          <div className="garden-path-hud__row">
            <span className="garden-path-hud__title">{mode === 'erase' ? trx("🧽 Стёрка") : trx("🧱 Дорожка")}</span>
            {mode === 'draw' && <span className="garden-path-hud__cm">{trx("{0} см", [totalCm >= 0.05 ? totalCm.toFixed(1) : '0'])}</span>}
            {mode === 'draw' && hasComposition && <span className="garden-path-hud__badge">×{branches.length}</span>}
            <button
              type="button"
              className="garden-path-hud__btn"
              style={{ marginLeft: 'auto' }}
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.stopPropagation(); toggleMode(); }}
            >{mode === 'erase' ? trx("✏️ Рисовать") : trx("🧽 Стереть")}</button>
            <button
              type="button"
              className="garden-path-hud__x"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.stopPropagation(); onDone?.(); }}
            >✕</button>
          </div>
          <div className="garden-path-hud__hint">
            {mode === 'erase'
              ? trx("Проведи пальцем по дорожке, которую хочешь убрать — участок подсветится голубым, затем подтверди удаление.")
              : (phase === 'preview'
                ? trx("👁 Предпросмотр · {0} см · ×{1}", [cmR, branches.length])
                : trx("Веди пальцем — ляжет тропинка. Начни от готовой → выйдет ответвление. Рисуй сколько нужно, всё сольётся в одну композицию, потом оплатишь разом."))}
          </div>

          {/* Кнопки управления композицией — здесь же, в верхнем окне */}
          {mode === 'draw' && hasComposition && phase !== 'confirm' && (
            <div className="garden-path-hud__bar">
              {phase === 'preview' ? (
                <>
                  <button
                    type="button"
                    className="garden-path-hud__btn"
                    onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); setPhase('idle'); }}
                  >{trx("✏️ Рисовать дальше")}</button>
                  <button
                    type="button"
                    className="garden-path-hud__btn garden-path-hud__btn--pay"
                    onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); setErr(''); setPhase('confirm'); }}
                  >{trx("💰 Оплатить")}</button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="garden-path-hud__btn"
                    onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); undoLast(); }}
                  >{trx("↩ Отменить")}</button>
                  <button
                    type="button"
                    className="garden-path-hud__btn"
                    onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); setPhase('preview'); }}
                  >{trx("👁 Предпросмотр")}</button>
                  <button
                    type="button"
                    className="garden-path-hud__btn garden-path-hud__btn--pay"
                    onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); setErr(''); setPhase('confirm'); }}
                  >{trx("💰 Слить и оплатить")}</button>
                </>
              )}
            </div>
          )}
        </div>,
        document.body,
      )}

      {/* Меню «Удалить / Отмену» выделенного участка дорожки (Олег 2026-09-01) */}
      {erasePhase === 'menu' && createPortal(
        <div className="garden-path-modal" onClick={(e) => { if (e.target === e.currentTarget) cancelErase(); }}>
          <div className="garden-path-modal__box">
            <div className="garden-path-modal__title">{trx("🧽 Удалить участок дорожки?")}</div>
            <div className="garden-path-modal__len">{trx("Выделено участков:")}{' '}<b>{removedCount}</b></div>
            <div className="garden-path-modal__buys">
              <button
                className="garden-path-modal__buy"
                style={{ background: 'linear-gradient(180deg,#e8564b,#c23127)' }}
                onClick={confirmErase}
              >{trx("🗑 Удалить")}</button>
            </div>
            <div className="garden-path-modal__actions">
              <button className="garden-path-modal__close" onClick={cancelErase}>{trx("Отмена")}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Диалог оплаты всей композиции разом */}
      {phase === 'confirm' && createPortal(
        <div className="garden-path-modal" onClick={(e) => { if (e.target === e.currentTarget && !busy) setPhase('idle'); }}>
          <div className="garden-path-modal__box">
            <div className="garden-path-modal__title">{trx("🧱 Оплатить дорожки")}</div>
            <div className="garden-path-modal__len">{trx("Композиция:")}{' '}<b>{branches.length}</b>{' '}{trx("шт ·")}{' '}<b>{trx("{0} см", [cmR])}</b></div>
            <div className="garden-path-modal__bal">🪙 {fmtGold(wallet.gold)} · 💎 {wallet.tons.toFixed(3)} GRAM</div>
            {err && <div className="garden-path-modal__err">{err}</div>}
            <div className="garden-path-modal__buys">
              <button
                className="garden-path-modal__buy garden-path-modal__buy--gold"
                disabled={!!busy || !enoughGold}
                onClick={() => buy('gold')}
              >🪙 {fmtGold(priceGold)}</button>
              <button
                className="garden-path-modal__buy garden-path-modal__buy--ton"
                disabled={!!busy || !enoughTon}
                onClick={() => buy('ton')}
              >💎 {priceTon} GRAM</button>
            </div>
            {!enoughGold && <div className="garden-path-modal__note">{trx("Не хватает золота на дорожку")}</div>}
            <div className="garden-path-modal__actions">
              <button className="garden-path-modal__redo" disabled={!!busy} onClick={() => setPhase('idle')}>{trx("← Назад")}</button>
              <button className="garden-path-modal__close" disabled={!!busy} onClick={resetAll}>{trx("↺ Стереть всё")}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
