// Компоненты движка скинов (стейдж → прод 2026-12-02): фон-слой, снегопад, окно выбора,
// кнопка рейла и <SkinImg> — <img>, который берёт картинку через skinAsset().
import { forwardRef, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import {
  SKINS, skinBonusLabel, useSkin, setActiveSkin, isXmasNow, skinPreview, skinAsset, onSkinImgError, isSkinOwned,
  skinSaleOpen, setOwnedSkins, refreshOwnedSkins, skinPriceInfo,
} from './index';
import { buyCitySkin, buyCitySkinGram } from '../api';
import {
  getPlacedCastles, autoCastleOn, addCastleInstance, removeCastleInstance, castlePreview, CASTLE_DECOR_EVENT, CASTLE_MAX_LEVEL,
  castlesEnabled,
} from '../utils/castleDecor';

// <img> с подменой по скину и откатом на оригинал при ошибке загрузки.
// skinKey — подмена по ключу манифеста (когда файл оригинала общий у разных мест).
export const SkinImg = forwardRef(function SkinImg({ src, skinKey, ...rest }, ref) {
  useSkin();
  const s = skinAsset(src, skinKey);
  return <img ref={ref} {...rest} src={s} data-skin-orig={src} data-skinned={s !== src ? '1' : undefined} onError={onSkinImgError} />;
});

// Фон скина на главном экране: тот же слой, что сезонные постеры
// (.fair-title-video-wrap, z-index:-1 внутри .app), стоит ПОСЛЕ них в DOM —
// значит перекрывает их; ярмарку и бой App не пускает (условие снаружи).
// Портрет/широкий — CSS-переменные + media-запрос (skins.css).
// Порядок слоёв (все z-index:-1 внутри .app, выше по DOM = ниже): фон → сияние
// (aurora) → рождественский декор → морозная виньетка → снег. Всё — под
// интерфейсом и зданиями, касания не ловит. Слои aurora/виньетки появляются,
// только когда арт есть в карте (frames.aurora / frames['frost-vignette']).
export function SkinBackdrop() {
  const { bg, skin, decor, frames, xmas } = useSkin();
  if (!bg) return null;
  const garland = xmas && frames.garland;
  return (
    <>
      <div className="fair-title-video-wrap skin-bg" aria-hidden="true" data-skin={skin.id}>
        <div className="fair-title-poster skin-bg__img" />
      </div>
      {frames.aurora && <div className="skin-aurora" aria-hidden="true" />}
      {/* Рождественский декор (SkinDecor) с 04.12 рисует App → XmasDecorOverlay: его можно двигать */}
      {frames['frost-vignette'] && <div className="skin-frost" aria-hidden="true" />}
      {skin.map && skin.map.scene && (skin.map.scene.istanbul
        ? <SkinIstScene scene={skin.map.scene} />
        : skin.map.scene.coast
        ? <SkinCoastScene scene={skin.map.scene} />
        : skin.map.scene.atlantis
        ? <SkinAtlantisScene scene={skin.map.scene} />
        : skin.map.scene.zone
        ? <SkinZoneScene scene={skin.map.scene} />
        : <SkinScene scene={skin.map.scene} />)}
      {skin.snow && <SkinSnow />}
      {garland && <SkinGarland />}
      {xmas && <SkinSideDecor items={decor} />}
    </>
  );
}

// Сцена «Готики» (2026-12-04): туман-виньетка по краям + редкие летучие мыши и
// вороны по верхней трети фона. Только CSS transform/opacity (без filter: drop-shadow —
// он подвешивал Android), касания не ловит, при prefers-reduced-motion полёта нет (skins.css).
// Каждая птица летит ~55% цикла, остальное время — за краем экрана.
// top — % высоты .app: полоса неба под шапкой и «Нашими проектами» (выше их не видно)
const FLYERS = [
  { kind: 'bat', top: 27, size: 34, dur: 27, delay: -3, dir: 'r' },
  { kind: 'raven', top: 32, size: 46, dur: 41, delay: -23, dir: 'r' },
  { kind: 'bat', top: 38, size: 24, dur: 33, delay: -15, dir: 'l' },
];
// Предзагрузка кадров (04.12): ворон «исчезал-появлялся», пока кадры не догрузились —
// полёт стартует только когда все спрайты сцены загружены и декодированы.
function preloadImages(urls) {
  return Promise.all(urls.map((u) => new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const done = () => resolve(true);
    img.onload = () => { if (img.decode) img.decode().then(done, done); else done(); };
    img.onerror = () => resolve(false);
    img.src = u;
  })));
}
// Сцена «Киберпанка» (STAGE 2026-12-05): аэрокар и дроны по полосе неба над городом, по одному кадру
// (без взмахов), лёгкое покачивание. Одновременно в небе 1–2 (циклы и задержки разнесены).
// img — ключ scene.flyers (sync-skin-cyber.sh), flip — спрайт развёрнут по ходу полёта.
const CYBER_FLYERS = [
  { img: 'hovercar1', top: 25, size: 66, dur: 26, delay: -5, dir: 'r' },
  { img: 'drone1', top: 31, size: 42, dur: 34, delay: -21, dir: 'l', flip: true },
  { img: 'dronePatrol', top: 37, size: 34, dur: 39, delay: -12, dir: 'r' },
];
// Сцена «Аномальной зоны» (прод 2026-12-05): туман по краям, вихри/искры/костёр поверх нарисованных
// мест фона, вороньё по полосе неба у АЭС (листья и пепел убраны в проходе 2). Только transform/opacity (skins.css).
// Точки заданы в px портретного фона 1080×2338 и пересчитываются так же, как лежит сам фон
// (cover, по центру).
// Верх фона 1080×2338, лежащего cover по центру: одинаково для всех скинов (Олег 13.12.2026)
const bgTop = (r) => (r.height - 2338 * Math.max(r.width / 1080, r.height / 2338)) / 2;
const ZONE_SPOTS = [
  { key: 'vortexAmber', kind: 'vortex', x: 962, y: 2062, w: 165 },
  { key: 'sparksTeal', kind: 'sparks', x: 640, y: 860, w: 190, delay: -0.4 },
  { key: 'sparksAmber', kind: 'sparks', x: 940, y: 2030, w: 130, delay: -1.1 },
  { key: 'wisp', kind: 'wisp', x: 722, y: 765, w: 150 },
  { key: 'campfire', kind: 'fire', x: 304, y: 1452, w: 54 },
];
const ZONE_RAVENS = [
  { top: 28, size: 44, dur: 31, delay: -6, dir: 'r' },
  { top: 35, size: 30, dur: 43, delay: -27, dir: 'l' },
  { top: 41, size: 24, dur: 37, delay: -16, dir: 'r' },
];
export function SkinZoneScene({ scene }) {
  const ref = useRef(null);
  const [box, setBox] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    preloadImages(Object.values(scene).filter((v) => typeof v === 'string')).then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [scene]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height, dy: bgTop(r) });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { /* ignore */ }
    window.addEventListener('resize', upd);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', upd); };
  }, []);
  const k = box ? Math.max(box.w / 1080, box.h / 2338) : 0;
  const ox = box ? (box.w - 1080 * k) / 2 : 0;
  return (
    <>
      <div ref={ref} className="skin-zfx" aria-hidden="true">
        {ready && k > 0 && ZONE_SPOTS.map((s, i) => scene[s.key] && (
          <div key={i} className={`skin-zfx__spot skin-zfx__spot--${s.kind}`}
            style={{ left: ox + (s.x - s.w / 2) * k, top: box.dy + (s.y - s.w / 2) * k, width: s.w * k }}>
            <img src={scene[s.key]} alt="" draggable={false} style={s.delay ? { animationDelay: `${s.delay}s` } : undefined} />
          </div>
        ))}
      </div>
      {scene.fog && <div className="skin-fog" aria-hidden="true" style={{ backgroundImage: `url("${scene.fog}")` }} />}
      {ready && scene.raven1 && (
        <div className="skin-flyers skin-flyers--top" aria-hidden="true">
          {ZONE_RAVENS.map((x, i) => (
            <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--zone${x.dir === 'r' ? ' skin-fly--flip' : ''}`}
              style={{ top: `${x.top}%`, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob">
                <img className="skin-fly__f1" src={scene.raven1} alt="" draggable={false} />
                <img className="skin-fly__f2" src={scene.raven2 || scene.raven1} alt="" draggable={false} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Сцена «Атлантиды» (прод 2026-12-05): лучи и пузыри по краям, лучи с поверхности, пузыри, искры и медузы
// поверх нарисованных мест фона, стайки рыб, черепаха и субмарина по полосе воды. Только transform/opacity.
// Точки заданы в px портретного фона 1080×2338 (cover, по центру).
const ATL_SPOTS = [
  { key: 'rayBeam', kind: 'ray', x: 380, y: 420, w: 520 },
  { key: 'rayBeam', kind: 'ray', x: 800, y: 460, w: 420, delay: -3.5 },
  { key: 'sparkleGold', kind: 'spark', x: 540, y: 700, w: 170, delay: -0.5 },
  { key: 'sparkleTeal', kind: 'spark', x: 70, y: 1440, w: 150, delay: -1.8 },
  { key: 'sparkleTeal', kind: 'spark', x: 90, y: 2160, w: 160, delay: -2.7 },
  { key: 'bubbles', kind: 'rise', x: 930, y: 420, w: 120, delay: -1 },
  { key: 'bubbleStream', kind: 'rise', x: 120, y: 1700, w: 150, delay: -3.2 },
  { key: 'bubbles', kind: 'rise', x: 960, y: 1950, w: 130, delay: -5 },
  { key: 'jelly', kind: 'jelly', x: 185, y: 1010, w: 120 },
  { key: 'jelly', kind: 'jelly', x: 905, y: 1180, w: 90, delay: -2.4 },
];
// face — куда смотрит спрайт в файле; летящий в другую сторону зеркалится
const ATL_SWIM = [
  { img: 'fishOrange', face: 'r', top: 27, size: 62, dur: 31, delay: -7, dir: 'r' },
  { img: 'submarine', face: 'r', top: 31, size: 56, dur: 52, delay: -34, dir: 'r' },
  { img: 'fishSilver', face: 'l', top: 45, size: 58, dur: 27, delay: -17, dir: 'l' },
  { img: 'turtle', face: 'r', top: 57, size: 46, dur: 64, delay: -21, dir: 'r' },
];
export function SkinAtlantisScene({ scene }) {
  const ref = useRef(null);
  const [box, setBox] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    preloadImages(Object.values(scene).filter((v) => typeof v === 'string')).then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [scene]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height, dy: bgTop(r) });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { /* ignore */ }
    window.addEventListener('resize', upd);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', upd); };
  }, []);
  const k = box ? Math.max(box.w / 1080, box.h / 2338) : 0;
  const ox = box ? (box.w - 1080 * k) / 2 : 0;
  return (
    <>
      <div ref={ref} className="skin-afx" aria-hidden="true">
        {ready && k > 0 && ATL_SPOTS.map((s, i) => scene[s.key] && (
          <div key={i} className={`skin-afx__spot skin-afx__spot--${s.kind}`}
            style={{ left: ox + (s.x - s.w / 2) * k, top: box.dy + (s.y - s.w / 2) * k, width: s.w * k }}>
            <img src={scene[s.key]} alt="" draggable={false} style={s.delay ? { animationDelay: `${s.delay}s` } : undefined} />
          </div>
        ))}
      </div>
      {ready && scene.vignette && <div className="skin-atl-vig" aria-hidden="true" style={{ backgroundImage: `url("${scene.vignette}")` }} />}
      {ready && (
        <div className="skin-flyers" aria-hidden="true">
          {ATL_SWIM.map((x, i) => scene[x.img] && (
            <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--atl${x.face !== x.dir ? ' skin-fly--flip' : ''}`}
              style={{ top: `${x.top}%`, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob">
                <img src={scene[x.img]} alt="" draggable={false} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Сцена «Неонового берега» (прод 2026-12-07): закатное солнце, блики лагуны и неоновые огоньки на месте фона,
// чайки, гидроплан и фламинго в небе, катер и гидроцикл по воде. Только transform/opacity (skins.css).
// Точки — px портретного фона 1080×2338 (cover, по центру).
const CST_SPOTS = [
  { key: 'sunOrb', kind: 'sun', x: 930, y: 300, w: 300 },
  { key: 'glints', kind: 'glint', x: 520, y: 640, w: 260, delay: -0.6 },
  { key: 'glints', kind: 'glint', x: 680, y: 760, w: 180, delay: -2.1 },
  { key: 'neonRing', kind: 'ring', x: 781, y: 362, w: 250 },
  { key: 'sparkleGold', kind: 'spark', x: 541, y: 205, w: 110, delay: -1.2 },
  { key: 'sparkleTeal', kind: 'spark', x: 190, y: 360, w: 120, delay: -2.4 },
];
// face — куда смотрит спрайт в файле; y — px фона (вода/небо), а не доля экрана
const CST_FLY = [
  { img: 'seagull1', alt: 'seagull2', face: 'r', y: 470, size: 34, dur: 29, delay: -6, dir: 'r' },
  { img: 'seagull2', alt: 'seagull1', face: 'r', y: 580, size: 24, dur: 41, delay: -27, dir: 'l' },
];
// Фламинго летит ПОВЕРХ зданий — отдельным слоем (Олег 12.12)
const CST_TOP = [{ img: 'flamingo', face: 'r', y: 900, size: 40, dur: 55, delay: -31, dir: 'r' }];
// Лодки ходят только по воде: дорожка x1…x2 (px фона), y — ватерлиния; оба спрайта нарисованы носом ВПРАВО (Олег 12.12)
const CST_BOATS = [
  { img: 'speedboat', x1: 365, x2: 845, y: 588, size: 46, dur: 30, delay: -12, dir: 'l' },
  { img: 'jetski', x1: 385, x2: 640, y: 712, size: 32, dur: 21, delay: -6, dir: 'r' },
];
export function SkinCoastScene({ scene }) { // 12.12: лодки по воде, фламинго сверху
  const ref = useRef(null);
  const [box, setBox] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    preloadImages(Object.values(scene).filter((v) => typeof v === 'string')).then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [scene]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height, dy: bgTop(r) });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { /* ignore */ }
    window.addEventListener('resize', upd);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', upd); };
  }, []);
  const k = box ? Math.max(box.w / 1080, box.h / 2338) : 0;
  const ox = box ? (box.w - 1080 * k) / 2 : 0;
  return (
    <>
      <div ref={ref} className="skin-cfx" aria-hidden="true">
        {ready && k > 0 && CST_SPOTS.map((s, i) => scene[s.key] && (
          <div key={i} className={`skin-cfx__spot skin-cfx__spot--${s.kind}`}
            style={{ left: ox + (s.x - s.w / 2) * k, top: box.dy + (s.y - s.w / 2) * k, width: s.w * k }}>
            <img src={scene[s.key]} alt="" draggable={false} style={s.delay ? { animationDelay: `${s.delay}s` } : undefined} />
          </div>
        ))}
      </div>
      {ready && k > 0 && CST_BOATS.map((b) => scene[b.img] && (
        <div key={b.img} className="skin-cst-lane" aria-hidden="true" style={{ left: ox + b.x1 * k, width: (b.x2 - b.x1) * k, top: box.dy + b.y * k - b.size * 0.6, height: b.size * 0.6 }}>
          <div className={`skin-cst-boat skin-cst-boat--${b.dir}`} style={{ animationDuration: `${b.dur}s`, animationDelay: `${b.delay}s` }}>
            <img src={scene[b.img]} alt="" draggable={false} style={{ width: b.size }} />
          </div>
        </div>
      ))}
      {ready && k > 0 && (
        <div className="skin-flyers skin-flyers--top" aria-hidden="true">
          {CST_TOP.map((x, n) => scene[x.img] && (
            <div key={n} className={`skin-fly skin-fly--${x.dir} skin-fly--cst`} style={{ top: box.dy + x.y * k, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob"><img src={scene[x.img]} alt="" draggable={false} /></div>
            </div>
          ))}
        </div>
      )}
      {ready && scene.vignette && <div className="skin-cst-vig" aria-hidden="true" style={{ backgroundImage: `url("${scene.vignette}")` }} />}
      {ready && k > 0 && (
        <div className="skin-flyers skin-flyers--top" aria-hidden="true">
          {CST_FLY.map((x, i) => scene[x.img] && (
            <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--cst${x.face !== x.dir ? ' skin-fly--flip' : ''}`}
              style={{ top: box.dy + x.y * k, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob">
                {x.alt && scene[x.alt] ? (
                  <>
                    <img className="skin-fly__f1" src={scene[x.img]} alt="" draggable={false} />
                    <img className="skin-fly__f2" src={scene[x.alt]} alt="" draggable={false} />
                  </>
                ) : <img src={scene[x.img]} alt="" draggable={false} />}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Сцена «Стамбула» (прод 2026-12-07): закатное солнце и блики Босфора, чайки в небе, каик и дельфин на воде.
const IST_SPOTS = [
  { key: 'sunOrb', kind: 'sun', x: 548, y: 572, w: 300 },
  { key: 'glints', kind: 'glint', x: 560, y: 712, w: 300, delay: -0.6 },
  { key: 'glints', kind: 'glint', x: 640, y: 786, w: 220, delay: -2.1 },
  { key: 'sparkleGold', kind: 'spark', x: 450, y: 750, w: 130, delay: -1.2 },
  { key: 'sparkleTeal', kind: 'spark', x: 880, y: 780, w: 110, delay: -2.4 },
];
const IST_FLY = [
  { img: 'seagull1', alt: 'seagull2', face: 'l', y: 470, size: 32, dur: 29, delay: -6, dir: 'r' },
  { img: 'seagull2', alt: 'seagull1', face: 'l', y: 590, size: 22, dur: 38, delay: -27, dir: 'l' },
];
export function SkinIstScene({ scene }) {
  const ref = useRef(null);
  const [box, setBox] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    preloadImages(Object.values(scene).filter((v) => typeof v === 'string')).then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [scene]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => {
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height, dy: bgTop(r) });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { /* ignore */ }
    window.addEventListener('resize', upd);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', upd); };
  }, []);
  const k = box ? Math.max(box.w / 1080, box.h / 2338) : 0;
  const ox = box ? (box.w - 1080 * k) / 2 : 0;
  return (
    <>
      <div ref={ref} className="skin-cfx" aria-hidden="true">
        {ready && k > 0 && IST_SPOTS.map((s, i) => scene[s.key] && (
          <div key={i} className={`skin-cfx__spot skin-cfx__spot--${s.kind}`}
            style={{ left: ox + (s.x - s.w / 2) * k, top: box.dy + (s.y - s.w / 2) * k, width: s.w * k }}>
            <img src={scene[s.key]} alt="" draggable={false} style={s.delay ? { animationDelay: `${s.delay}s` } : undefined} />
          </div>
        ))}
      </div>
      {ready && scene.vignette && <div className="skin-ist-vig" aria-hidden="true" style={{ backgroundImage: `url("${scene.vignette}")` }} />}
      {ready && k > 0 && (
        <div className="skin-flyers skin-flyers--top" aria-hidden="true">
          {IST_FLY.map((x, i) => scene[x.img] && (
            <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--ist${x.face !== x.dir ? ' skin-fly--flip' : ''}`}
              style={{ top: box.dy + x.y * k, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob">
                {x.alt && scene[x.alt] ? (
                  <>
                    <img className="skin-fly__f1" src={scene[x.img]} alt="" draggable={false} />
                    <img className="skin-fly__f2" src={scene[x.alt]} alt="" draggable={false} />
                  </>
                ) : <img src={scene[x.img]} alt="" draggable={false} />}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function SkinScene({ scene }) {
  const f = scene.flyers || {};
  const cyber = !f.bat1 && !f.raven1;
  const cyb = cyber ? CYBER_FLYERS.filter((x) => f[x.img]) : [];
  // предзагружаем только то, что полетит
  const urls = cyber ? cyb.map((x) => f[x.img]) : Object.values(f).filter(Boolean);
  const key = urls.join('|');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    setReady(false);
    if (!urls.length) return undefined;
    preloadImages(urls).then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {scene.fog && <div className="skin-fog" aria-hidden="true" style={{ backgroundImage: `url("${scene.fog}")` }} />}
      {scene.vignette && <div className="skin-neon" aria-hidden="true" style={{ backgroundImage: `url("${scene.vignette}")` }} />}
      {scene.rain && (
        <div className="skin-rain" aria-hidden="true">
          <div className="skin-rain__sheet" style={{ backgroundImage: `url("${scene.rain}")` }} />
        </div>
      )}
      {ready && cyb.length > 0 && (
        <div className="skin-flyers" aria-hidden="true">
          {cyb.map((x, i) => (
            <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--cyb${x.flip ? ' skin-fly--flip' : ''}`}
              style={{ top: `${x.top}%`, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
              <div className="skin-fly__bob">
                <img src={f[x.img]} alt="" draggable={false} />
              </div>
            </div>
          ))}
        </div>
      )}
      {ready && (f.bat1 || f.raven1) && (
        <div className="skin-flyers skin-flyers--top" aria-hidden="true">
          {FLYERS.map((x, i) => {
            const fr = x.kind === 'bat' ? [f.bat1, f.bat2] : [f.raven1, f.raven2];
            if (!fr[0]) return null;
            return (
              <div key={i} className={`skin-fly skin-fly--${x.dir} skin-fly--${x.kind}`}
                style={{ top: `${x.top}%`, width: x.size, animationDuration: `${x.dur}s`, animationDelay: `${x.delay}s` }}>
                <div className="skin-fly__bob">
                  <img className="skin-fly__f1" src={fr[0]} alt="" draggable={false} />
                  <img className="skin-fly__f2" src={fr[1] || fr[0]} alt="" draggable={false} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

// Ёлка с подарками на боковом фоне широких экранов (итерация 4, п.9): слой в body
// слева от колонки, виден только на десктопе/альбоме (media в skins.css), касания
// не ловит. На телефоне display:none.
export function SkinSideDecor({ items }) {
  const tree = items.find((i) => i.id === 'tree');
  const gifts = items.find((i) => i.id === 'gifts');
  if (!tree || typeof document === 'undefined') return null;
  return createPortal(
    <div className="skin-side-decor" aria-hidden="true">
      <img className="skin-side-decor__tree" src={tree.url} alt="" draggable={false} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      {gifts && <img className="skin-side-decor__gifts" src={gifts.url} alt="" draggable={false} onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
    </div>,
    document.body,
  );
}

// Гирлянда под шапкой: абсолютный слой в .app сразу под полосой ресурсов (в потоке
// ничего не двигает), над сценой, под баннерами и рейлами, касания не ловит.
export function SkinGarland() {
  const [top, setTop] = useState(null);
  useEffect(() => {
    let ro = null; let raf = 0;
    const upd = () => {
      const rb = document.querySelector('.app .resource-bar');
      const app = document.querySelector('.app');
      if (!rb || !app) { setTop(null); return; }
      setTop(Math.round(rb.getBoundingClientRect().bottom - app.getBoundingClientRect().top));
    };
    raf = requestAnimationFrame(upd);
    try { ro = new ResizeObserver(upd); const a = document.querySelector('.app'); if (a) ro.observe(a); } catch { /* ignore */ }
    window.addEventListener('resize', upd);
    return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); window.removeEventListener('resize', upd); };
  }, []);
  if (top == null) return null;
  return <div className="skin-garland" aria-hidden="true" style={{ top }} />;
}

// Рождественский декор спрайтами: координаты в % портретного фона 1080×2340,
// который лежит на .app как cover + center top — пересчитываем так же, чтобы
// ёлка стояла на своём месте фона на любом экране. Спрайт, ушедший за видимую
// область (низ десктопной колонки), не рисуем.
const BG_W = 1080; const BG_H = 2340;
export function SkinDecor({ items }) {
  const ref = useRef(null);
  const [box, setBox] = useState(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => { const r = el.getBoundingClientRect(); setBox({ w: r.width, h: r.height }); };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { window.addEventListener('resize', upd); }
    return () => { if (ro) ro.disconnect(); else window.removeEventListener('resize', upd); };
  }, []);
  let sprites = null;
  if (box && box.w > 0 && box.h > 0) {
    const k = Math.max(box.w / BG_W, box.h / BG_H);
    const iw = BG_W * k; const ox = (box.w - iw) / 2; // center top
    const wideCol = box.w / box.h > 0.6; // десктоп/альбом: своя позиция (it.wide)
    sprites = items.map((raw) => {
      let it = raw;
      if (wideCol && raw.wide !== undefined) {
        if (!raw.wide) return null;
        it = { ...raw, ...raw.wide };
      }
      const w = (it.w / 100) * iw;
      const left = ox + (it.x / 100) * iw - w / 2;
      const bottom = (it.y / 100) * BG_H * k;
      if (bottom > box.h + 4 || bottom < 0) return null;
      return (
        <img key={it.id} className={`skin-decor__sprite skin-decor__sprite--${it.id}`} src={it.url} alt="" draggable={false}
          style={{ left: Math.round(left), top: Math.round(bottom), width: Math.round(w) }}
          onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      );
    });
  }
  return <div ref={ref} className="skin-decor" aria-hidden="true">{sprites}</div>;
}

// Лёгкий снегопад на canvas: над фоном, под интерфейсом, не ловит касания;
// пауза на скрытой вкладке, выключен при prefers-reduced-motion.
export function SkinSnow({ count = 50 }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return undefined;
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* ignore */ }
    if (reduce) return undefined;
    const ctx = cv.getContext('2d');
    if (!ctx) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let w = 0; let h = 0;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width)); h = Math.max(1, Math.round(r.height));
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const rnd = (a, b) => a + Math.random() * (b - a);
    const flakes = Array.from({ length: count }, () => ({
      x: rnd(0, w), y: rnd(0, h), r: rnd(0.8, 2.6), vy: rnd(18, 48), sw: rnd(0.4, 1.4),
      ph: rnd(0, Math.PI * 2), a: rnd(0.45, 0.95),
    }));
    let raf = 0; let last = performance.now(); let running = true;
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.ph += dt * f.sw;
        f.y += f.vy * dt;
        f.x += Math.sin(f.ph) * 12 * dt + 4 * dt;
        if (f.y > h + 4) { f.y = -4; f.x = rnd(0, w); }
        if (f.x > w + 4) f.x = -4;
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (running) raf = requestAnimationFrame(frame);
    };
    const start = () => { if (raf) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); };
    const stop = () => { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; };
    const onVis = () => { if (document.hidden) stop(); else start(); };
    document.addEventListener('visibilitychange', onVis);
    let ro = null;
    try { ro = new ResizeObserver(resize); ro.observe(cv); } catch { window.addEventListener('resize', resize); }
    if (!document.hidden) start();
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
      if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
    };
  }, [count]);
  return <canvas ref={ref} className="skin-snow" aria-hidden="true" />;
}

function fmtDay(ymd, lang) {
  try {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Intl.DateTimeFormat(lang || 'ru', { day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d));
  } catch { return ymd; }
}

// Значок «НОВОЕ» на кнопке «Скины» (прод 2026-12-02): виден, пока игрок ни разу
// не открыл окно выбора; первое открытие ставит cv_skins_seen в localStorage.
const SEEN_KEY = 'cv_skins_seen';
const SEEN_EVENT = 'cv-skins-seen';
function readSeen() {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
}
function markSkinsSeen() {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ }
  try { window.dispatchEvent(new Event(SEEN_EVENT)); } catch { /* ignore */ }
}

// Кнопка «Оформление» в правом рейле (иконка тоже по скину).
export const SkinRailButton = forwardRef(function SkinRailButton({ onClick }, ref) {
  const { t } = useT();
  useSkin();
  const [seen, setSeen] = useState(readSeen);
  useEffect(() => {
    const upd = () => setSeen(readSeen());
    window.addEventListener(SEEN_EVENT, upd);
    return () => window.removeEventListener(SEEN_EVENT, upd);
  }, []);
  const orig = '/assets/skins/ic-skins.svg';
  return (
    <button ref={ref} className="skins-float-btn" onClick={onClick} title={t('skins.title')} type="button">
      <img className="rail-ic" src={skinAsset(orig)} data-skin-orig={orig} onError={onSkinImgError} alt="" draggable={false} />
      <span className="skins-float-btn__tag">{t('skins.btn')}</span>
      {!seen && <span className="skins-float-btn__new">{t('skins.new')}</span>}
    </button>
  );
});

// Вкладка «Замки» (задача Олега 2026-12-02, STAGE): замки уровней 1–10; открыты
// 1..castleLevel (уровень Ратуши + Крепости), остальные затемнены с подписью.
// «Поставить» — замок на главный экран вместо стоящего (utils/castleDecor.js). Превью —
// маленькие webp, грузятся лениво (только когда открыта вкладка).
function CastlePicker({ castleLevel }) {
  const { t } = useT();
  useSkin();
  const [placed, setPlaced] = useState(() => getPlacedCastles());
  const [note, setNote] = useState('');
  useEffect(() => {
    const on = () => setPlaced(getPlacedCastles());
    window.addEventListener(CASTLE_DECOR_EVENT, on);
    return () => window.removeEventListener(CASTLE_DECOR_EVENT, on);
  }, []);
  useEffect(() => {
    if (!note) return undefined;
    const tm = setTimeout(() => setNote(''), 2600);
    return () => clearTimeout(tm);
  }, [note]);
  const lvl = Math.min(CASTLE_MAX_LEVEL, Math.max(1, castleLevel || 1));
  // На экране один замок (Олег 03.12): «Поставить» заменяет стоящий, у стоящего — «Убрать».
  const onScreen = placed[placed.length - 1] || (autoCastleOn(true) ? { instId: 'auto', lvl } : null); // стартовый замок тоже «стоит»
  const haptic = (k) => { try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(k); } catch { /* ignore */ } };
  const place = (n) => {
    addCastleInstance(n);
    haptic('light');
    setNote(t('skins.castlePlaced'));
  };
  const remove = () => {
    removeCastleInstance(onScreen && onScreen.instId);
    haptic('light');
    setNote(t('skins.castleRemoved'));
  };
  const levels = Array.from({ length: CASTLE_MAX_LEVEL }, (_, i) => i + 1);
  return (
    <>
      <div className="castle-picker__hint">{t('skins.castlesHint', { lvl })} {t('skins.castleOne')}</div>
      <div className="skin-picker__grid castle-picker__grid">
        {levels.map((n) => {
          const open = n <= lvl;
          const here = !!onScreen && onScreen.lvl === n;
          const prev = castlePreview(n);
          return (
            <div key={n} className={`skin-card castle-card${open ? '' : ' castle-card--locked'}${here ? ' skin-card--active castle-card--here' : ''}`}>
              <img className="castle-card__img" src={skinAsset(prev)} data-skin-orig={prev} onError={onSkinImgError}
                alt="" draggable={false} loading="lazy" decoding="async" />
              {!open && <span className="castle-card__lock" aria-hidden="true" />}
              <div className="skin-card__name">{t('skins.castleName', { n })}</div>
              <div className="skin-card__note">
                {open ? (here ? t('skins.castleStands') : ' ') : t('skins.castleLocked', { n })}
              </div>
              {open && (here ? (
                <button className="skin-card__btn castle-card__btn--remove" onClick={remove} type="button">
                  {t('skins.castleRemove')}
                </button>
              ) : (
                <button className="skin-card__btn" onClick={() => place(n)} type="button">
                  {t('skins.castlePlace')}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div className="castle-picker__howto">{t('skins.castleHowto')}</div>
      {note && <div className="castle-picker__toast" role="status">{note}</div>}
    </>
  );
}

// Окно выбора: карточки-превью + «Выбрать». Классика и лёд бесплатны; платный скин
// («Готика», 04.12) без владения показан «Скоро · 1000 CROWN» без кнопки покупки.
export function SkinPickerModal({ onClose, castleLevel = 1 }) {
  const { t, lang } = useT();
  const { id: activeId } = useSkin();
  const [tab, setTab] = useState('skins');
  useEffect(() => { markSkinsSeen(); }, []);
  const now = new Date();
  const pick = (id) => {
    setActiveSkin(id);
    try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('light'); } catch { /* ignore */ }
  };
  // Покупка платного скина (вариант А, 04.12): «Купить» → подтверждение → окно CrownPay → после оплаты «Ваш скин / Выбрать».
  const sale = skinSaleOpen();
  const [buy, setBuy] = useState(null);       // { id, stage: 'confirm' | 'paying' }
  const [buyMsg, setBuyMsg] = useState('');
  useEffect(() => { refreshOwnedSkins(); }, []);
  useEffect(() => { if (!buyMsg) return undefined; const tm = setTimeout(() => setBuyMsg(''), 5000); return () => clearTimeout(tm); }, [buyMsg]);
  // pay: 'gram' — списать GRAM со внутреннего баланса (напрямую); 'crown' — CROWN с кошелька (CrownPay).
  const startBuy = async (id, pay) => {
    if (buy && buy.stage === 'paying') return;
    setBuy({ id, stage: 'paying' });
    try {
      const r = pay === 'gram' ? await buyCitySkinGram(id) : await buyCitySkin(id, 'crown');
      if (r && Array.isArray(r.owned)) setOwnedSkins(r.owned); else refreshOwnedSkins();
      setBuyMsg(t('skins.bought'));
    } catch (e) {
      const code = e && e.data && e.data.error;
      if (code === 'not_enough_ton') setBuyMsg(t('skins.errNotEnoughTon'));
      else if (!(e && e.cancelled)) setBuyMsg(t('skins.buyFail'));
      refreshOwnedSkins();
    } finally { setBuy(null); }
  };
  const buySkin = buy && SKINS.find((x) => x.id === buy.id);
  const buyPi = (buySkin && skinPriceInfo(buySkin.id)) || {};
  const buyN = buyPi.gram || (buySkin && buySkin.price);
  const buyC = buyPi.crown ? Math.round(buyPi.crown) : '?';
  return createPortal(
    <div className="skin-picker" onClick={onClose}>
      <div className={`skin-picker__box skin-picker__box--${tab}`} onClick={(e) => e.stopPropagation()}>
        <div className="skin-picker__head">
          <span className="skin-picker__title">{t('skins.title')}</span>
          <button className="skin-picker__x" onClick={onClose} aria-label={t('skins.close')} type="button">×</button>
        </div>
        {castlesEnabled() && (
        <div className="skin-picker__tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'skins'} className={`skin-picker__tab${tab === 'skins' ? ' skin-picker__tab--on' : ''}`} onClick={() => setTab('skins')}>{t('skins.tabSkins')}</button>
          <button type="button" role="tab" aria-selected={tab === 'castles'} className={`skin-picker__tab${tab === 'castles' ? ' skin-picker__tab--on' : ''}`} onClick={() => setTab('castles')}>{t('skins.tabCastles')}</button>
        </div>
        )}
        {castlesEnabled() && tab === 'castles' ? (
          <>
            <CastlePicker castleLevel={castleLevel} />
            <div className="skin-picker__foot">{t('skins.castlesFree')}</div>
          </>
        ) : (<>
        <div className="skin-picker__grid">
          {SKINS.map((s) => {
            const active = s.id === activeId;
            const xmas = isXmasNow(s, now);
            // Платный скин: без владения — «Скоро · 1000 CROWN» (продажа выкл) или «Купить за 1000 CROWN» (GOTH_SALE=on)
            const locked = !!s.price && !isSkinOwned(s);
            const buyable = locked && sale && skinSaleOpen(s.id);   // продажа по скину (05.12)
            const paying = !!(buy && buy.id === s.id && buy.stage === 'paying');
            // цена: 5 TON (база) и ≈ CROWN по курсу с сервера
            const pi = s.price ? skinPriceInfo(s.id) : null;
            const pn = (pi && pi.gram) || s.price;
            const pc = pi && pi.crown ? Math.round(pi.crown) : 0;
            const note = (xmas && !locked) ? t('skins.xmas', { date: fmtDay(s.xmas.to, lang) }) // 12.12: у закрытого льда — цена, не праздник
              : s.price ? (locked ? (buyable ? (pc ? t('skins.priceSale', { n: pn, c: pc }) : t('skins.priceTon', { n: pn })) : t('skins.price', { n: pn })) : t('skins.owned')) : ' ';
            return (
              <div key={s.id} className={`skin-card${active ? ' skin-card--active' : ''}${locked ? ' skin-card--locked' : ''}`} data-skin-id={s.id}>
                <div className="skin-bonus-pic">
                  <img className="skin-card__img" src={skinPreview(s, now)} alt="" draggable={false} />
                  {skinBonusLabel(s.id, lang) && <span className="skin-bonus-tag">{skinBonusLabel(s.id, lang)}</span>}
                </div>
                {active && <span className="skin-card__check" aria-hidden="true" />}
                <div className="skin-card__name">{t('skins.name.' + s.id)}</div>
                <div className={`skin-card__note${s.price ? ' skin-card__note--price' : ''}`}>{note}</div>
                {buyable ? (
                  <button className="skin-card__btn skin-card__btn--buy" disabled={!!buy} onClick={() => setBuy({ id: s.id, stage: 'confirm' })} type="button">
                    {paying ? t('skins.buying') : t('skins.buy', { n: pn })}
                  </button>
                ) : (
                <button className="skin-card__btn" disabled={active || locked} onClick={() => { if (!locked) pick(s.id); }} type="button">
                  {locked ? t('skins.soon') : active ? t('skins.active') : t('skins.choose')}
                </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="skin-picker__foot">{t('skins.free')}</div>
        {buySkin && buy.stage === 'confirm' && (
          <div className="skin-buy" onClick={() => setBuy(null)}>
            <div className="skin-buy__box" role="dialog" onClick={(e) => e.stopPropagation()}>
              <div className="skin-buy__title">{t('skins.buyTitle', { name: t('skins.name.' + buySkin.id) })}</div>
              <div className="skin-buy__text">{t('skins.buyText', { n: buyN, c: buyC })}</div>
              <button className="skin-card__btn skin-buy__yes skin-buy__gram" onClick={() => startBuy(buySkin.id, 'gram')} type="button">
                {t('skins.buyGram', { n: buyN })}<span className="skin-buy__sub">{t('skins.buyGramHint')}</span>
              </button>
              {typeof buyC === 'number' && buyC > 0 && (
                <button className="skin-card__btn skin-buy__yes" onClick={() => startBuy(buySkin.id, 'crown')} type="button">
                  {t('skins.buyCrown', { c: buyC })}<span className="skin-buy__sub">{t('skins.buyCrownHint')}</span>
                </button>
              )}
              <button className="skin-buy__no" onClick={() => setBuy(null)} type="button">{t('skins.buyNo')}</button>
            </div>
          </div>
        )}
        {buyMsg && <div className="castle-picker__toast skin-buy__toast" role="status">{buyMsg}</div>}
        </>)}
      </div>
    </div>,
    document.body,
  );
}
