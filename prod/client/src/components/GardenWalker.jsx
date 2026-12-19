import { useEffect, useRef } from 'react';
import { getPaths, GARDEN_PATH_EVENT, gardenPerspFactor } from '../utils/gardenPath';
import { useSkin, skinAsset } from '../skins';
import { useT } from '../i18n';
import { catchWalkerPrize } from './TapperModal';   // «Королевский тап»: поймал Ходока — приз (07.12.2026)

// «Ходок» на титульной странице (задача Олега 2026-09-02, PROD).
// По просьбе владельца: по титульной сцене ВРЕМЯ ОТ ВРЕМЕНИ проходит человечек —
// если игрок проложил садовые дорожки, он гуляет ПО ДОРОЖКАМ (как по лабиринту,
// перебирая ветки), если дорожек нет — просто по полянке (мягкая дуга поперёк
// сцены). Появляется сам, гуляет «сессию» и уходит, затем возвращается спустя
// паузу — не мозолит глаза постоянно. Это чисто визуальный, ambient-персонаж:
// без покупки/перетаскивания/боёв (в отличие от стейдж-версии).
//
// Координаты и геометрия дорожек живут в системе координат .village-view (px при
// zoom=1) — тот же приём, что у GardenPathLayer: спрайт едет/масштабируется вместе
// со сценой при пане/зуме. Перспектива — общий хелпер gardenPerspFactor: у низа
// сцены человечек натурального роста, у верха (дальше) — мельче.

// Покадровая анимация бега (задача Olegka 2026-09-16, PROD): владелец прислал видео
// бегущего Ходока с копьём — нарезал 40 кадров (rembg + largest-component, чёрный фон
// и снежинка убраны), собрал в спрайтшит walker-hodok-anim.png (8×5). Статичная
// walker-hodok.png осталась фолбэком, если лист не подгрузился. Кадр гоняется фазой
// шага, лицом по ходу движения (спрайт нарисован ВПРАВО → зеркалим при движении влево).
const SHEET_IMG = '/assets/garden/walker-hodok-anim.png?v=2'; // 18.11: лист ужат 6248×3310 → 1872×990 (83 МБ в памяти GPU → 7 МБ), тормоза на телефонах
const SHEET_COLS = 8;
const SHEET_ROWS = 5;
const SHEET_N = SHEET_COLS * SHEET_ROWS;   // 40 кадров бегового цикла
const SHEET_ASPECT = 781 / 662;            // аспект ячейки (копьё делает кадр шире)
const RUN_FPS = 14;                        // темп перебора ног при беге
const WALKER_H = 56;                              // высота спрайт-бокса, px
const WALKER_W = Math.round(WALKER_H * SHEET_ASPECT); // аспект кадра листа
const BASE_SCALE = 0.5;      // базовый масштаб (как на стейдже — «вдвое меньше»)
const SPEED = 23;            // px/сек вдоль тропинки — медленно, вальяжно
const STEP_LEN = 24;         // длина шага в px → частота walk-cycle
const LOOK_MS = 1100;        // короткая пауза-осмотр посреди пути
const THINK_MS = 1500;       // «осматривается» 🔍 на конце ветки
const FADE_MS = 900;         // плавное появление/уход

// «Время от времени»: гуляет одну сессию, затем прячется на паузу и возвращается.
const SESSION_MIN = 26000;   // мин. длительность прогулки, мс
const SESSION_MAX = 52000;   // макс. длительность прогулки, мс
const AWAY_MIN = 450000;     // мин. пауза между появлениями, мс (12.12 Олег: Ходок в 10 раз реже)
const AWAY_MAX = 1100000;    // макс. пауза между появлениями, мс (12.12 Олег: Ходок в 10 раз реже)
const FIRST_MIN = 6000;      // первое появление после загрузки — не сразу
const FIRST_MAX = 20000;

const rnd = (a, b) => a + Math.random() * (b - a);

// Длина ломаной по сегментам (кумулятивно).
function measureRoute(pts) {
  const seg = [0];
  for (let i = 1; i < pts.length; i += 1) {
    seg.push(seg[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return { pts, cum: seg, total: seg[seg.length - 1] || 0 };
}

// Точка на маршруте по пройденной длине s (+ касательная для разворота лицом).
function posAt(route, s) {
  const { pts, cum, total } = route;
  s = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < cum.length && cum[i] < s) i += 1;
  if (i >= pts.length) i = pts.length - 1;
  const a = pts[i - 1];
  const b = pts[i];
  const segLen = cum[i] - cum[i - 1] || 1;
  const t = (s - cum[i - 1]) / segLen;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: b.x - a.x, dy: b.y - a.y };
}

// Дефолтный маршрут по «полянке» (если игрок ещё не рисовал дорожек) — мягкая дуга
// поперёк сцены, чтобы Ходок был виден и «жил» на титульной даже без тропинок.
function lawnRoute(w, h) {
  const y = h * 0.62;
  const x0 = w * 0.14;
  const x1 = w * 0.86;
  const pts = [];
  const N = 24;
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    pts.push({ x: x0 + (x1 - x0) * t, y: y + Math.sin(t * Math.PI) * -h * 0.06 });
  }
  return pts;
}

export default function GardenWalker() {
  useSkin();
  const { lang } = useT();
  const rootRef = useRef(null);   // абсолютный контейнер (позиция Ходока)
  const flipRef = useRef(null);   // обёртка разворота лицом (scaleX)
  const bobRef = useRef(null);    // подскок + покачивание корпуса при шаге
  const frameRef = useRef(null);  // окно спрайтшита (текущий кадр бега)
  const bubbleRef = useRef(null);
  const S = useRef({
    routes: [], visited: [], ri: 0, s: 0, dir: 1, mode: 'away',
    phase: 0, facing: 1, t0: 0, lookAt: 220, viewW: 360, viewH: 480,
    wakeAt: 0, sleepAt: 0, next: null, from: null, target: null, travelDur: 0.6,
    anim: 0,   // накопитель кадра бега (float)
  });

  // Собрать маршруты из проложенных дорожек (или дефолтный по полянке).
  const rebuild = () => {
    const el = rootRef.current;
    const view = el && el.closest('.village-view');
    const w = view ? view.clientWidth : 360;
    const h = view ? view.clientHeight : 480;
    const paths = getPaths().map((p) => p.pts).filter((a) => a && a.length >= 2);
    const src = paths.length ? paths : [lawnRoute(w, h)];
    const st = S.current;
    st.viewW = w; st.viewH = h;
    st.routes = src.map(measureRoute).filter((r) => r.total > 20);
    if (!st.routes.length) st.routes = [measureRoute(lawnRoute(w, h))];
    st.visited = st.routes.map((_, i) => (st.visited && st.visited[i]) || 0);
    if (st.ri >= st.routes.length) { st.ri = 0; st.s = 0; st.dir = 1; }
  };

  // Выбрать следующий конец тропинки для перехода: перебираем ВСЕ концы всех веток,
  // предпочитая наименее исхоженные ветки и ближайший конец → покрываем весь лабиринт.
  const chooseNext = (st, cp) => {
    let best = null;
    let bestKey = Infinity;
    for (let i = 0; i < st.routes.length; i += 1) {
      const r = st.routes[i];
      const ends = [
        { end: 0, x: r.pts[0].x, y: r.pts[0].y },
        { end: 1, x: r.pts[r.pts.length - 1].x, y: r.pts[r.pts.length - 1].y },
      ];
      for (const e of ends) {
        const here = i === st.ri
          && ((st.dir > 0 && e.end === 1) || (st.dir < 0 && e.end === 0));
        if (here) continue;
        const dist = Math.hypot(e.x - cp.x, e.y - cp.y);
        const key = st.visited[i] * 100000 + dist;
        if (key < bestKey) { bestKey = key; best = { ri: i, end: e.end, x: e.x, y: e.y, dist }; }
      }
    }
    return best;
  };

  useEffect(() => {
    rebuild();
    const onPaths = () => rebuild();
    window.addEventListener(GARDEN_PATH_EVENT, onPaths);
    window.addEventListener('resize', onPaths);

    // Стартуем «в отлучке» — первое появление через небольшую случайную задержку.
    const st0 = S.current;
    st0.mode = 'away';
    st0.wakeAt = performance.now() + rnd(FIRST_MIN, FIRST_MAX);

    let raf = 0;
    let last = 0;

    const perspScale = (y) => BASE_SCALE * gardenPerspFactor(y, S.current.viewH || 480);
    const place = (x, y, mul, opacity) => {
      const el = rootRef.current;
      if (!el) return;
      const scale = perspScale(y) * mul;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${scale})`;
      el.style.opacity = opacity;
    };
    // Беговая качка теперь ЗАШИТА в кадрах спрайтшита (подскок/наклон корпуса рисует
    // сам ролик), поэтому процедурный bob убран — оставлен лишь лёгкий «осмотр» на
    // паузах (setGait(0, extra)), чтобы Ходок не был совсем деревянным, когда стоит.
    const setGait = (sw, extra = 0) => {
      const b = bobRef.current;
      if (!b) return;
      b.style.transform = extra ? `rotate(${extra}deg)` : '';
    };
    // Показать кадр бега idx (0..SHEET_N-1) через background-position в процентах —
    // не зависит от масштаба спрайта (перспектива/зум сцены).
    const showFrame = (idx) => {
      const el = frameRef.current;
      if (!el) return;
      const i = ((idx % SHEET_N) + SHEET_N) % SHEET_N;
      const col = i % SHEET_COLS;
      const row = Math.floor(i / SHEET_COLS);
      el.style.backgroundPosition = `${(col / (SHEET_COLS - 1)) * 100}% ${(row / (SHEET_ROWS - 1)) * 100}%`;
    };
    // Прокрутить беговой цикл на dt секунд (вызывается только при движении).
    const stepAnim = (dt) => {
      const st = S.current;
      st.anim += dt * RUN_FPS;
      showFrame(Math.floor(st.anim));
    };
    const setFacing = (f) => {
      const st = S.current;
      if (f !== 0 && f !== st.facing) {
        st.facing = f;
        // спрайт нарисован лицом ВПРАВО → f<0 зеркалим по X
        if (flipRef.current) flipRef.current.style.transform = f < 0 ? 'scaleX(-1)' : 'scaleX(1)';
      }
    };
    const bubble = (on, emoji) => {
      if (!bubbleRef.current) return;
      if (emoji) bubbleRef.current.textContent = emoji;
      bubbleRef.current.style.opacity = on ? '1' : '0';
    };

    // Начать новую прогулку: пересобрать маршруты (дорожки могли измениться), выбрать
    // случайную ветку и точку старта, назначить длительность сессии.
    const wake = (ts) => {
      const st = S.current;
      rebuild();
      st.ri = Math.floor(Math.random() * st.routes.length);
      st.dir = Math.random() < 0.5 ? 1 : -1;
      const total = st.routes[st.ri].total || 0;
      st.s = st.dir > 0 ? 0 : total;
      st.phase = 0;
      st.lookAt = st.s + 160 + Math.random() * 200;
      st.mode = 'walk';
      st.t0 = ts;                 // начало плавного появления
      st.sleepAt = ts + rnd(SESSION_MIN, SESSION_MAX);
    };

    const startTravel = (st, ts, cp) => {
      const nx = chooseNext(st, cp);
      if (!nx) { st.dir = -st.dir; st.mode = 'walk'; return; }
      const route = st.routes[nx.ri];
      st.next = { ri: nx.ri, s: nx.end === 0 ? 0 : route.total, dir: nx.end === 0 ? 1 : -1 };
      st.from = { x: cp.x, y: cp.y };
      st.target = { x: nx.x, y: nx.y };
      st.travelDur = Math.max(0.25, Math.min(2.6, nx.dist / SPEED));
      st.t0 = ts;
      st.mode = 'travel';
    };

    // Плавность появления/ухода: множитель прозрачности сессии (0..1).
    const sessionFade = (st, ts) => {
      if (st.fading) return Math.max(0, 1 - (ts - st.fadeT0) / FADE_MS);
      return Math.min(1, (ts - st.t0) / FADE_MS);
    };

    const frame = (ts) => {
      const st = S.current;
      if (!last) last = ts;
      let dt = (ts - last) / 1000;
      last = ts;
      if (dt > 0.05) dt = 0.05; // защита от «скачка» после сворачивания вкладки

      if (st.mode === 'away') {
        // Прячемся вне сцены, ждём времени следующего появления.
        place(-9999, -9999, 1, '0');
        if (ts >= st.wakeAt) { st.fading = false; wake(ts); }
        raf = requestAnimationFrame(frame);
        return;
      }

      // Пора заканчивать сессию → плавно исчезаем и уходим «в отлучку».
      if (!st.fading && ts >= st.sleepAt) { st.fading = true; st.fadeT0 = ts; }
      if (st.fading && ts - st.fadeT0 >= FADE_MS) {
        st.mode = 'away';
        st.wakeAt = ts + rnd(AWAY_MIN, AWAY_MAX);
        place(-9999, -9999, 1, '0');
        raf = requestAnimationFrame(frame);
        return;
      }
      const op = String(sessionFade(st, ts));

      const route = st.routes[st.ri];
      if (!route) { raf = requestAnimationFrame(frame); return; }

      if (st.mode === 'walk') {
        st.s += SPEED * dt * st.dir;
        st.phase += (SPEED * dt) / STEP_LEN * Math.PI;
        const p = posAt(route, st.s);
        const moveDx = st.dir * p.dx;
        if (Math.abs(moveDx) > 0.01) setFacing(moveDx >= 0 ? 1 : -1);
        stepAnim(dt);
        bubble(false);
        place(p.x, p.y, 1, op);
        if ((st.dir > 0 && st.s >= route.total) || (st.dir < 0 && st.s <= 0)) {
          // Конец ветки — осмотреться, затем перейти на следующую тропинку.
          st.s = Math.max(0, Math.min(route.total, st.s));
          st.mode = 'think'; st.t0think = ts;
        } else if (st.s >= st.lookAt) {
          st.lookAt = st.s + 160 + Math.random() * 240;
          st.mode = 'look'; st.t0think = ts;
        }
      } else if (st.mode === 'look') {
        const p = posAt(route, st.s);
        setGait(0, Math.sin(ts / 300) * 2.4);
        bubble(true, '🔍');
        place(p.x, p.y, 1, op);
        if (ts - st.t0think >= LOOK_MS) st.mode = 'walk';
      } else if (st.mode === 'think') {
        const p = posAt(route, st.s);
        setGait(0, Math.sin(ts / 260) * 3);
        bubble(true, '🔍');
        place(p.x, p.y, 1, op);
        if (ts - st.t0think >= THINK_MS) startTravel(st, ts, posAt(route, st.s));
      } else if (st.mode === 'travel') {
        // Плавный переход к концу другой ветки (по газону между тропинками).
        const k = Math.max(0, Math.min(1, (ts - st.t0) / st.travelDur));
        const a = st.from; const b = st.target;
        const x = a.x + (b.x - a.x) * k;
        const y = a.y + (b.y - a.y) * k;
        st.phase += (SPEED * dt) / STEP_LEN * Math.PI;
        if (Math.abs(b.x - a.x) > 0.5) setFacing(b.x >= a.x ? 1 : -1);
        stepAnim(dt);
        bubble(false);
        place(x, y, 1, op);
        if (k >= 1 && st.next) {
          st.ri = st.next.ri; st.s = st.next.s; st.dir = st.next.dir;
          st.visited[st.ri] = (st.visited[st.ri] || 0) + 1;
          st.lookAt = st.s + 160 + Math.random() * 240;
          st.next = null; st.mode = 'walk';
        }
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(GARDEN_PATH_EVENT, onPaths);
      window.removeEventListener('resize', onPaths);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Спрайт Ходока (картинка со скрина). flipRef разворачивает лицом по ходу движения,
  // bobRef даёт подскок/покачивание корпуса в такт шагам. Ambient-персонаж не ловит
  // палец (pointerEvents:none) — чтобы не мешать жестам/тапам по титульной.
  return (
    <div
      className="garden-walker garden-walker--ambient"
      ref={rootRef}
      style={{
        position: 'absolute', left: 0, top: 0, width: WALKER_W, height: WALKER_H,
        pointerEvents: 'none', zIndex: 4, willChange: 'transform, opacity',
        transformOrigin: 'center bottom', transform: 'translate(-9999px,-9999px)', opacity: 0,
      }}
    >
      {/* Зона поимки Ходока (сам персонаж ambient и пальца не ловит; ловит только эта зона) */}
      <div
        className="garden-walker__hit"
        onPointerDown={(e) => {
          e.stopPropagation(); e.preventDefault();
          const st = S.current;
          if (st.mode === 'away' || st.fading) return;
          if (bubbleRef.current) { bubbleRef.current.textContent = '🎁'; bubbleRef.current.style.opacity = '1'; }
          st.fading = true; st.fadeT0 = performance.now();
          catchWalkerPrize(lang);
        }}
      />
      <div ref={bubbleRef} className="garden-walker__bubble" style={{
        position: 'absolute', left: '50%', top: -8, transform: 'translate(-50%,-100%)',
        fontSize: 18, opacity: 0, transition: 'opacity .2s', pointerEvents: 'none',
        filter: 'drop-shadow(0 1px 1px rgba(0,0,0,.4))',
      }}>🔍</div>
      <div ref={bobRef} style={{ width: '100%', height: '100%', transformOrigin: 'center bottom' }}>
        <div ref={flipRef} style={{ width: '100%', height: '100%', transformOrigin: 'center bottom' }}>
          {/* Окно спрайтшита: одна ячейка 8×5, кадр задаётся background-position (в %),
              размер листа — в % высоты/ширины бокса → перспектива/зум не искажают. */}
          <div
            ref={frameRef}
            style={{
              width: '100%', height: '100%', display: 'block',
              backgroundImage: `url(${skinAsset(SHEET_IMG)})`, /* скин: лист той же сетки 8×5 */
              backgroundRepeat: 'no-repeat',
              backgroundSize: `${SHEET_COLS * 100}% ${SHEET_ROWS * 100}%`,
              backgroundPosition: '0% 0%',
              filter: 'drop-shadow(0 3px 2px rgba(0,0,0,0.28))',
            }}
          />
        </div>
      </div>
    </div>
  );
}
