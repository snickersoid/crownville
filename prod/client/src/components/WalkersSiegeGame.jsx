import { useRef, useEffect, useState } from 'react';
import { playAttackSfx } from '../utils/questAudio';
import { playClip, stopClip } from '../utils/sound';
import { useT } from '../i18n/index.jsx';
import { reinforceSiege as apiReinforceSiege } from '../api';

// Вибрация телефона на попадании катапульт (совпадает с тряской экрана).
// Приоритет — Telegram HapticFeedback (работает в mini-app), фолбэк — navigator.vibrate.
function hapticImpact(style = 'heavy') {
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (hf && typeof hf.impactOccurred === 'function') { hf.impactOccurred(style); return; }
  } catch (e) {}
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(style === 'heavy' ? 40 : 25);
  } catch (e) {}
}

// «Осада Стены Ходоками» — ПОЛНОЭКРАННЫЙ PvP-стиль (Olegka STAGE 2026-08-22, НОВАЯ концепция).
// Ходоки нападают СЛЕВА НАПРАВО. СПРАВА стоит ледяная Стена (реальный рендер, прозрачный фон),
// на её ярусах/платформе — лучники и катапульты. Ходоки валят из левого поля волнами.
//  • Когда Стена ослабевает до 50% — из ворот ВЫХОДЯТ пехота и конница в поле (при этом в поле
//    ещё ~половина орды Ходоков), и завязывается ближний бой.
// Canvas адаптивный (как BattleArena в PvP). Полностью клиентская анимация, без экономики/TON.

// ----- Орда Ходоков -----
const HORDE_TOTAL = 300000;              // всего Ходоков на Crownville (Olegka 18.09: орда добита до 300000)
const PER_WALKER = 700;                  // сколько «реальных» Ходоков = 1 спрайт на экране

// ----- Вылазка защитников (конница/пехота) -----
const SALLY_CAP = 12;                    // максимум своих в поле одновременно
const ON_SCREEN_CAP = 60;                // максимум спрайтов Ходоков на экране
const FIELD_LEFT = 12;                   // левая граница поля
const WALKER_STRENGTH_MULT = 1.005;      // Ходоки на 0.5% сильнее людей (Olegka STAGE 2026-08-22)
// Перспектива поля (Olegka STAGE 2026-09-16 «растяни эту свору по всему полю учитывая перспективу»):
// войска раскидываем по ВСЕЙ глубине поля (не в 5 тесных полос), и те, кто выбегает ВЫШЕ (дальше),
// рисуются в 1.5 раза МЕЛЬЧЕ тех, кто выбегает НИЖЕ (ближе). Работает и для Ходоков, и для людей.
const PERSP_FAR_SCALE = 1 / 1.5;         // масштаб самого дальнего (верхнего) юнита относительно ближнего
// Olegka STAGE 2026-09-16 «наступление ходоков по всей этой линии учитывая перспективу» — раскидываем орду
// по ВСЕЙ глубине поля (шире, чем было 130), чтобы фронт шёл по всей линии, а не узкой полосой.
const FIELD_DEPTH = 180;                 // вертикальный разброс глубины поля (в «логических» px, ×1.5 при рендере)
// Голем-осадный: останавливается в НЕСКОЛЬКИХ шагах от Стены и бьёт камнями с дистанции, не подходя вплотную
// и НЕ топчась (Olegka STAGE 2026-09-15 «доходя до стены не топтаться, остановиться не доходя и просто бросать камни»).
const GOLEM_STAND_GAP = 78;              // зазор (px·S) между Големом и лицевой гранью Стены
// Часть пехоты Ходоков, дойдя до Стены, начинает ЛЕЗТЬ по её лицевой грани вверх (Olegka STAGE 2026-09-15).
const CLIMB_FRAC = 0.4;                  // доля дошедшей пехоты, которая начинает карабкаться на Стену
const CLIMB_SPEED = 0.16;                // скорость подъёма (доля высоты стены в секунду)
// Доля пехоты Ходоков, которая ПРОРЫВАЕТСЯ к Стене мимо вылазки людей (не встаёт драться в поле),
// чтобы дойти до Стены и полезть по ней (Olegka STAGE 2026-09-16 «давай иногда пехотинцам прорываться
// к стене чтобы у них была возможность вскарабкиваться»). Прорвавшиеся всегда лезут на Стену.
const INF_BREAKTHROUGH_FRAC = 0.3;
// Число Големов за волну. Olegka STAGE 2026-09-16 откат кол-ва к прежнему (оставили только «выходят в разных
// местах и с разным временным отрезком» — раскидку с джиттером в startWave НЕ трогаем):
// волна 3 — 1, волна 4 — 2, волна 5+ — 3. До 3-й волны исполинов нет вовсе.
const golemsForWave = (n) => (n < 3 ? 0 : n === 3 ? 1 : n === 4 ? 2 : 3);

// Анимированный Голем — спрайт-лист siege-golem-anim.png (Olegka STAGE 2026-09-15, пересобран из присланного GIF doc-1789487241706):
// цикл «шаг с валуном → замах → бросок». 40 кадров сетка 8×5, каждый GOLEM_FW×GOLEM_FH px; фон вырезан в прозрачность.
// Исходный GIF: 121 кадр × 8.07с (~15 fps). 40 кадров равномерно выбраны из 121; GOLEM_FPS=5 => цикл 8.0с = РЕАЛЬНАЯ скорость GIF.
// ⚠️ НЕ УСКОРЯТЬ воспроизведение (Olegka 15.09 «не ускоряй воспроизведение этой гиф»).
// Olegka 15.09 «сделай чтобы Голем оочень медленно размахивался и бросал камень» ⇒ замах ЗАМЕДЛЕН.
// НО ходьба на том же медленном FPS выглядела «неправильно» (Olegka 15.09 «сделай чтобы нормально ходил
// как до последнего обновления, но замахивался как в последнем обновлении»). Поэтому теперь ДВЕ скорости:
// проходка (кадры 0..11) идёт на БЫСТРОМ GOLEM_WALK_FPS (как до обновления), а замах/бросок (кадры 12..39) —
// на МЕДЛЕННОМ GOLEM_THROW_FPS (слоу-мо, как в последнем обновлении). Анимация по чистому времени t
// (без старого runaway-bob, который раньше разгонял кадры), а разброс фаз между Големами — через golemPhase.
const GOLEM_COLS = 8, GOLEM_FRAMES = 40, GOLEM_FW = 240, GOLEM_FH = 170;
const GOLEM_WALK_FPS = 5;    // ходьба (Olegka STAGE 2026-09-16 откат скорости к прежней) — ноги в такт корпусу
const GOLEM_THROW_FPS = 2;   // замах/бросок — оочень медленно (слоу-мо, как в последнем обновлении)
// Голем швыряет камень МАКСИМУМ 5 раз за волну, после 5-го броска его «добивают» (Olegka STAGE 2026-09-15).
const GOLEM_MAX_THROWS = 5;
// Кадр, на котором Голем ВЫПУСКАЕТ валун из руки (ряд 4, столбец 1) — на нём и рождается летящий камень,
// чтобы «бросок» совпадал с рукой: несколько шагов → бросок → ещё несколько шагов → бросок (Olegka STAGE 2026-09-15).
const GOLEM_RELEASE_FRAME = 24;
// Голем должен ИДТИ дольше, чем кидает камень (Olegka STAGE 2026-09-15 «добавь кадры ходьбы… чтоб шёл дольше чем кидает»).
// Скорость GIF не ускоряем (GOLEM_FPS=5 как был) — вместо этого строим ПЛЕЙЛИСТ кадров: цикл ходьбы с валуном
// (кадры 0..11) повторяется GOLEM_WALK_REPEAT раз, затем один раз проигрывается связка замах→бросок→проходка (12..39).
// Итог: длинная ходьба → один бросок за цикл. Кадр выпуска (24) остаётся ровно один за цикл ⇒ логика броска не меняется.
const GOLEM_WALK_LOOP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; // проходка, валун у груди
// Olegka STAGE 2026-09-16 «кидая камень в 2 раза быстрее чем сейчас» — сокращаем цикл вдвое:
// одна проходка перед броском (было 3) + обрезанная доводка броска (без длинного «пустого» хвоста кадров) ⇒
// кадр выпуска (24) наступает вдвое чаще ⇒ Голем швыряет камни ~×2 чаще, оставаясь синхронным с рукой.
const GOLEM_WALK_REPEAT = 1;                                     // сколько проходок перед каждым броском (было 3)
const GOLEM_THROW_SEQ = Array.from({ length: 16 }, (_, i) => 12 + i); // 12..27: замах→бросок(24)→короткая доводка (обрезан хвост 28..39)
const GOLEM_PLAYLIST = [].concat(
  ...Array.from({ length: GOLEM_WALK_REPEAT }, () => GOLEM_WALK_LOOP),
  GOLEM_THROW_SEQ
);
const GOLEM_PLAYLIST_LEN = GOLEM_PLAYLIST.length;
// Когда Голем ВСТАЛ на исходную у Стены (holding) — больше НЕ перебирает ногами, а только кидает камни:
// зацикливаем ТОЛЬКО кадры броска (замах 12 → выпуск 24), без проходки (Olegka STAGE 2026-09-15
// «когда Голем подошёл к стене на исходную, отключи переберание ногами, оставь только кадры с бросанием камня»).
const GOLEM_WINDUP_START = 12;                                   // первый кадр замаха
const GOLEM_THROW_ONLY = Array.from({ length: GOLEM_RELEASE_FRAME - GOLEM_WINDUP_START + 1 }, (_, i) => GOLEM_WINDUP_START + i); // 12..24
// Длительность кадра (мс) зависит от того, ходьба это или замах: кадры проходки (<12) быстрые,
// кадры замаха/броска (>=12) медленные ⇒ «нормально ходит, но в слоу-мо размахивается».
const golemFrameDurMs = (frame) => 1000 / (frame < GOLEM_WINDUP_START ? GOLEM_WALK_FPS : GOLEM_THROW_FPS);
// Таймлайн последовательности кадров с ПЕРЕМЕННОЙ скоростью: у каждого кадра свой старт по времени.
const buildGolemTimeline = (frames) => {
  const starts = []; let acc = 0;
  for (const f of frames) { starts.push(acc); acc += golemFrameDurMs(f); }
  return { frames, starts, total: acc };
};
const GOLEM_PLAYLIST_TL = buildGolemTimeline(GOLEM_PLAYLIST);       // полный цикл: ходьба (быстро) + бросок (медленно)
const GOLEM_THROW_ONLY_TL = buildGolemTimeline(GOLEM_THROW_ONLY);   // на исходной у Стены: только замах→выпуск (медленно)
const golemFrameFromTL = (tl, tms) => {
  const p = ((tms % tl.total) + tl.total) % tl.total;
  let idx = 0;
  for (let i = tl.frames.length - 1; i >= 0; i--) { if (p >= tl.starts[i]) { idx = i; break; } }
  return tl.frames[idx];
};
// Текущий кадр спрайта Голема по РЕАЛЬНОМУ времени: ходьба на GOLEM_WALK_FPS, замах на GOLEM_THROW_FPS.
// phase — постоянный сдвиг фазы [0..1) (golemPhase, задан при спавне), чтобы разные Големы не двигались синхронно.
// ВАЖНО: раньше сюда шёл живой bob (рос каждый кадр) и НЕВОЛЬНО разгонял анимацию — теперь только t + фикс-фаза.
// holding=true → цикл ТОЛЬКО броска (стоит на месте, не топчется); иначе — полный плейлист (ходьба+бросок).
const golemFrameAt = (t, phase, holding) => {
  const tl = holding ? GOLEM_THROW_ONLY_TL : GOLEM_PLAYLIST_TL;
  return golemFrameFromTL(tl, t + (phase || 0) * tl.total);
};

// Анимированная КОННИЦА Ходоков — спрайт-лист siege-cavalry-anim.png (Olegka STAGE 2026-09-15,
// «двигайся так же как Голем на стейдже, переделай всё»): всадник-мертвяк на скачущем коне,
// собран из присланного GIF doc-1789497983290 (150 кадров × 9.99с ≈ 15 fps). 40 кадров сетка 8×5,
// каждый CAV_FW×CAV_FH px, фон вырезан в прозрачность. РЕАЛЬНАЯ анимация галопа в кадрах —
// как у Голема (не процедурная качка). CAV_FPS: 4→2.5→2 — слоу-мо как у Голема (Olegka STAGE 2026-09-15
// «конницу ходоков сделай слоумо на стейдж тоже как и Голема»). Кадр по ЧИСТОМУ времени (как golemFrameAt),
// bob-слагаемое убрано — оно НЕВОЛЬНО разгоняло галоп при качке (тот же runaway-bob, что чинили у Голема).
const CAV_COLS = 8, CAV_FRAMES = 40, CAV_FW = 286, CAV_FH = 180, CAV_FPS = 2;
const cavFrameAt = (t) =>
  (Math.floor(t / (1000 / CAV_FPS)) % CAV_FRAMES + CAV_FRAMES) % CAV_FRAMES;

// Анимированный ПЕХОТИНЕЦ Ходоков — спрайт-лист siege-infantry-anim.png (Olegka STAGE 2026-09-16,
// «разбей это видео на кадры и сделай анимированными ходоков-пехотинцев в ивенте осада»): ледяной
// воин-мертвяк с морозным копьём, шагающий цикл. Собран из присланного видео (video-1789542629293.mp4,
// 240 кадров × 10.0с ≈ 24 fps): взят каждый 6-й кадр = 40 кадров, сетка 8×5, каждый INF_FW×INF_FH px,
// фон вырезан в прозрачность (rembg + union-bbox фикс-кроп, как у Василиска/конницы). Копьё в кадре
// вытянуто вперёд ⇒ кадр ШИРЕ (аспект ~1.52), но высота = рост воина (голова→ступни). Кадр по ЧИСТОМУ
// времени (как cavFrameAt). INF_FPS=10 ⇒ 40/10 = 4с цикл (сжатие 10с→4с) = бодрый марш Ходоков.
// В видео воин уже смотрит ВПРАВО (навстречу Стене) ⇒ рисуем БЕЗ флипа (в отличие от старого статик-PNG, лицом ВЛЕВО).
const INF_COLS = 8, INF_FRAMES = 40, INF_FW = 274, INF_FH = 180, INF_FPS = 10;
const infFrameAt = (t) =>
  (Math.floor(t / (1000 / INF_FPS)) % INF_FRAMES + INF_FRAMES) % INF_FRAMES;

// Анимированный крылатый ВАСИЛИСК (Дракарис) — спрайт-лист basilisk-fly-anim.png (Olegka STAGE 2026-09-15,
// «нарежь кадры из видео, отдели от фона и вставь вместо статичного Василиска покадрово, как с Големом»):
// трёхглавый синий дракон машет крыльями, вырезан из присланного видео (video-1789504831453.mp4, 148 кадров × 6.08с
// ≈ 24 fps). 40 кадров равномерно, сетка 8×5, каждый BSK_FW×BSK_FH px, фон вырезан в прозрачность (rembg + largest-
// component + union-bbox фикс-кроп). BSK_FPS=6.5 ⇒ 40/6.5 ≈ 6.15с цикл = РЕАЛЬНАЯ скорость взмахов из видео.
// Морды дракона в видео уже смотрят ВЛЕВО (источник огня слева) ⇒ рисуем БЕЗ флипа (в отличие от старого статик-PNG).
const BSK_COLS = 8, BSK_FRAMES = 40, BSK_FW = 300, BSK_FH = 172, BSK_FPS = 6.5;
const bskFrameAt = (t) =>
  (Math.floor(t / (1000 / BSK_FPS)) % BSK_FRAMES + BSK_FRAMES) % BSK_FRAMES;

// ─── ОДНА баталия для ВСЕХ (Olegka 2026-09-17 «это должна быть одна баталия для всех») ───
// Раньше вся хореография осады шла через Math.random() без сида и по реальному времени кадра —
// у каждого зрителя выпадал СВОЙ случайный бой и СВОЙ исход. Теперь бой — чистая функция ОБЩЕГО
// сида (одинаков у всех: привязан к текущей зиме) при ФИКСИРОВАННОМ шаге симуляции ⇒ у всех
// разворачивается ИДЕНТИЧНАЯ баталия, а финал жёстко берётся с сервера (wall.holds), одинаков у всех.
// mulberry32 — быстрый детерминированный ГПСЧ.
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Свернуть произвольный сид (число/строка) в 32-битное зерно (FNV-1a).
function hashSeed(v) {
  const s = String(v == null ? 1 : v);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function loadImg(src) { const im = new Image(); im.src = src; return im; }
// cover-fit: какой кусок исходной картинки (sx,sy,sw,sh) занять весь dest-прямоугольник DW×DH
function coverRect(nw, nh, DW, DH) {
  const ia = nw / nh, ca = DW / DH;
  let sw, sh, sx, sy;
  if (ca > ia) { sw = nw; sh = sw / ca; sx = 0; sy = (nh - sh) / 2; }
  else { sh = nh; sw = sh * ca; sx = (nw - sw) / 2; sy = 0; }
  return { sx, sy, sw, sh };
}
function fmt(n) {
  const v = Math.max(0, Math.floor(n));
  if (v >= 1000) return v.toLocaleString('ru-RU');
  return String(v);
}

export default function WalkersSiegeGame({ onClose, isAmuletOwner = false, seed = 1, forcedOutcome = null, battleStartAt = 0, reinforce = null, onReinforced = null }) {
  const { t } = useT();
  // ── «Докинуть войско в бой» (Olegka 2026-09-18): бросить своё войско на орду →
  // случайное списание юнитов + игровой (несъёмный) ТОН, 0.005/юнит.
  const [rfBusy, setRfBusy] = useState(false);
  const [rfResult, setRfResult] = useState(null); // { units, reward }
  const [rfErr, setRfErr] = useState(null);
  const rfUsed = !!(reinforce && reinforce.used) || !!rfResult;
  const rfCanShow = !!(reinforce && reinforce.siegeNow);
  const throwArmy = async () => {
    if (rfBusy || rfUsed) return;
    setRfBusy(true); setRfErr(null);
    try {
      const res = await apiReinforceSiege();
      setRfResult({ units: res.units, reward: res.reward });
      try { playAttackSfx(); } catch { /* ignore */ }
      if (typeof onReinforced === 'function') onReinforced(res);
    } catch (e) {
      setRfErr((e && e.message) || t('wsg.rfError'));
    } finally {
      setRfBusy(false);
    }
  };
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const canvasRef = useRef(null);
  // Общий детерминированный ГПСЧ осады: все зрители сидят от ОДНОГО зерна (зима) ⇒ одинаковый бой.
  const rngRef = useRef(null);
  const rng = () => (rngRef.current || Math.random)();
  // Звук ликования толпы на время просмотра осады/битвы и предпросмотра (Olegka 2026-09-17
  // «вставь этот звук когда будет осада ходоков и мне в предпросмотр»). Оба сценария —
  // живая осада и приватный предпросмотр — открывают именно этот компонент, поэтому
  // играем при монтировании и глушим при закрытии. Уважает тумблер SFX/громкость.
  useEffect(() => {
    playClip('/sounds/cheer.mp3', { volMult: 1, loop: true });
    return () => stopClip();
  }, []);
  // Осаду в 00:00 воспроизводим на скорости ×1 (Olegka 2026-09-17 «всё-таки осаду в 00.00 нужно будет сделать скорость х1»).
  // Паузы больше нет (та же задача «кроме возможности ставить на паузу») — редактор расстановки на паузе убран. Кнопки ×1/×2/×4 остаются.
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(speed);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  const handleSpeed = (s) => { setSpeed(s); localStorage.setItem('cv_battle_speed', String(s)); };
  // Амулет Дракарис: появляется на Стене при HP<=10%, вызывает крылатого Василиска
  const [drakarisReady, setDrakarisReady] = useState(false);
  const drakarisReadyRef = useRef(false);

  const imgs = useRef(null);
  if (!imgs.current) {
    imgs.current = {
      // Ходоки (атакующая орда) — новые рендеры Olegka (STAGE 2026-08-23): ледяные мертвецы
      walkerInf: loadImg('/assets/battle/walker-infantry.png'),   // Ходок-пехотинец (идёт/бежит)
      walkerCav: loadImg('/assets/battle/walker-cavalry.png'),    // статик-фолбэк всадника (пока лист не загрузился)
      walkerCavAnim: loadImg('/assets/battle/siege-cavalry-anim.png'),  // АНИМ спрайт-лист конницы Ходоков (галоп, 8×5), Olegka STAGE 2026-09-15
      walkerInfAnim: loadImg('/assets/battle/siege-infantry-anim.png'), // АНИМ спрайт-лист пехотинца Ходоков (шаг, 8×5, из видео), Olegka STAGE 2026-09-16
      // Свои войска в вылазке (защитники Crownville) — остаются людьми-рыцарями
      infantry: loadImg('/assets/battle/unit-infantry.png'),
      cavalry: loadImg('/assets/battle/unit-cavalry.png'),
      archer: loadImg('/assets/battle/unit-archers.png'),
      catapult: loadImg('/assets/battle/unit-catapults.png'),
      catapultFired: loadImg('/assets/battle/unit-catapults-fired.png'),
      arrow: loadImg('/assets/battle/projectile-arrow.png'),
      rock: loadImg('/assets/battle/projectile-rock.png'),
      hit: loadImg('/assets/battle/hit-infantry.png'),
      hitCav: loadImg('/assets/battle/hit-cavalry.png'),
      hitBase: loadImg('/assets/battle/hit-base.png'),
      golem: loadImg('/assets/battle/siege-golem-anim.png'),  // Голем-гигант ×5 — АНИМИРОВАННЫЙ спрайт-лист (бросок валуна + шаг), Olegka STAGE 2026-09-15
      basilisk: loadImg('/assets/basilisk-boss.png'),         // статик-фолбэк Василиска (пока аним-лист не загрузился)
      basiliskAnim: loadImg('/assets/battle/basilisk-fly-anim.png'),  // АНИМ спрайт-лист крылатого Василиска (взмахи, 8×5, из видео), Olegka STAGE 2026-09-15
      amulet: loadImg('/assets/drakaris-amulet-cut.png'),     // Амулет Дракарис (кнопка на Стене при 10%)
      wall: loadImg('/assets/battle/siege-wall-clean.png'),   // Стена — вырез той же сцены, шашечки-фон СТЁРТ полностью
      bg: loadImg('/assets/battle/siege-bg-1.jpg'),           // фон «1» (заснеженная долина + Стена справа), одна сцена со Стеной
    };
  }

  // Свежее НАЧАЛЬНОЕ состояние баталии — вынесено в функцию, чтобы можно было ПЕРЕСОБРАТЬ
  // его для повтора (если баталия уже завершилась к моменту открытия — см. догон таймлайна).
  const makeState = () => ({
    walkers: [],
    sallies: [],       // свои войска в поле (конница/пехота)
    arrows: [],
    rocks: [],
    golemRocks: [],    // камни, которые кидают Големы-ходоки по Стене (аналог катапульт)
    flames: [],        // частицы огня Василиска (Дракарис)
    basilisk: null,    // крылатый Василиск, вызванный Амулетом Дракарис
    drakarisUsed: false,
    hits: [],
    snow: Array.from({ length: 110 }, (_, i) => ({
      fx: ((i * 137) % 1000) / 1000, fy: ((i * 53) % 1000) / 1000,
      vx: -18 - (i % 5) * 5, vy: 34 + (i % 7) * 7, r: 1.2 + (i % 3),
    })),
    defenders: null,
    wallHp: 100,
    wallMax: 100,
    wave: 1,
    remaining: HORDE_TOTAL,
    spawnQueue: [],
    betweenWaves: 1.4,
    shake: 0,
    bannerT: 2.6,
    sallyOut: false,
    sallyBannerT: 0,
    sallyCd: 0,
    intro: true,
    finished: false,
    caughtUp: false,      // догнали ли общий таймлайн (одна баталия для всех) — однократно
    simT: 0, simAcc: 0,   // накопленное игровое время (мс) и остаток фиксированного шага (сек)
    W: 400, H: 700, S: 1, groundY: 560, geom: null,
  });
  const g = useRef(null);
  if (!g.current) g.current = makeState();

  // Волны усилены: несколько ТЫСЯЧ Ходоков за волну (спрайтов до 60, каждый = 700 реальных).
  function startWave(st, n) {
    const count = Math.min(ON_SCREEN_CAP, 26 + (n - 1) * 9);
    st.spawnQueue = [];
    for (let i = 0; i < count; i++) st.spawnQueue.push({ t: i * 0.22, wave: n });
    // Големы: заданное число за волну (golemsForWave). Раскидываем их ВНУТРИ волны с РАЗНЫМ временным отрезком —
    // не строго равномерно, а с джиттером, чтобы исполины выходили вразнобой и в разных местах поля
    // (Olegka STAGE 2026-09-16 «пусть выходят в разных местах и с разным временным отрезком»). Не самым первым —
    // сначала выходит пехота. Стартуем чуть раньше первого (0.6 вместо 1.0), чтобы Големы уже были на поле.
    const gc = golemsForWave(n);
    const usedIdx = new Set();
    for (let k = 0; k < gc; k++) {
      const base = (count * (k + 0.6)) / (gc + 0.2);         // неравномерные опорные точки
      const jitter = (rng() - 0.5) * (count / (gc + 1)) * 0.9;  // разброс момента выхода
      let idx = Math.min(count - 1, Math.max(0, Math.round(base + jitter)));
      while (usedIdx.has(idx) && idx < count - 1) idx++;     // не сажаем двух Големов в одну запись очереди
      usedIdx.add(idx);
      if (st.spawnQueue[idx]) st.spawnQueue[idx].golem = true;
    }
    st.bannerT = 1.9;
  }

  function spawnWalker(st, opts) {
    const forceGiant = !!(opts && opts.forceGiant);
    const lane = st.walkers.length % 5;
    st.spawnCount = (st.spawnCount || 0) + 1;
    // ГОЛЕМ (в 5 раз больше, ×2 СИЛЬНЕЕ и ×2 живучее: hp 90, урон Стене 36) — ещё и «катапульта Ходоков»:
    // с дистанции кидает камни по Стене (throwCd). Големы больше НЕ спавнятся «каждый N-й» и НЕ парами —
    // их число за волну СТРОГО задано (golemsForWave) и помечается в очереди волны (forceGiant из startWave):
    // волна 3 — 1 Голем, волна 4 — 2, волна 5+ — 3 (Olegka STAGE 2026-09-16).
    const giant = forceGiant;
    const cav = !giant && (st.spawnCount % 2 === 0);   // конница со стороны Ходоков 50/50
    const kind = giant ? 'golem' : (cav ? 'cavalry' : 'infantry');
    // Часть пехоты-Ходоков НЕ идёт, а БЕЖИТ — вдвое быстрее обычного пехотинца (Olegka STAGE 2026-08-23)
    const INF_WALK = 34;                       // базовая скорость обычного (идущего) пехотинца
    const running = kind === 'infantry' && rng() < 0.45;
    // Голем ИДЁТ, а не топчется на месте (Olegka STAGE 2026-09-15 «сделай так, чтобы он шёл, а не топтался»):
    // при speed 5.5 ноги перебирали покадровый цикл ходьбы, но корпус почти не двигался по полю ⇒ «марш на месте».
    // Скорость корпуса Голема возвращена к прежней (Olegka STAGE 2026-09-16 откат скорости): 45 → 30.
    const baseSpeed = giant ? 30 : (cav ? 44 : (running ? INF_WALK * 2 : INF_WALK));
    // Часть Ходоков ВЫСЫПАЕТ из леса ВВЕРХУ (Olegka STAGE 2026-09-16 «чтобы ходоки ещё спаунились из деревьев вверху»):
    // спавнятся на дальнем плане (мелкие, малая depth), стартуют ВЫШЕ кромки поля и «спускаются» из леса в поле,
    // после чего идут на Стену как все. Голем всегда идёт по земле (не из леса).
    const fromTrees = !giant && rng() < 0.4;
    // Глубина в поле [0..1]: 0 = дальний (выбегает ВЫШЕ, мельче), 1 = ближний (выбегает НИЖЕ, крупнее).
    // Лесные Ходоки — из дальнего плана (верх поля), поэтому мелкая depth.
    const depth = fromTrees ? rng() * 0.28 : rng();
    st.walkers.push({
      fromTrees,
      descend: fromTrees ? (130 + rng() * 150) * st.S : 0,  // старт ВЫШЕ кромки леса; спускается к земле
      // Голем ОГРОМНЫЙ и медленный: пусть выходит СРАЗУ из-за левого края (ведущая половина уже видна),
      // а не бредёт долго до кромки экрана невидимым (Olegka STAGE 2026-09-15). Обычные Ходоки — как были.
      // Голем: шире разброс старта по X (-55..-150), чтобы пара-близнецы НЕ шли в ногу, а порознь —
      // один ведёт, другой отстаёт (Olegka STAGE 2026-09-16 «пусть ведут себя не синхронно, каждый сам по себе»).
      x: giant ? (-55 - rng() * 95) * st.S : -40 - rng() * 140,   // приходят из-за ЛЕВОГО края
      lane,
      depth,
      y: (depth - 0.5) * FIELD_DEPTH,                          // раскидан по всей глубине поля
      persp: PERSP_FAR_SCALE + (1 - PERSP_FAR_SCALE) * depth,  // верхние в 1.5× мельче нижних
      giant,
      kind,
      run: running,                          // бегущий Ходок (наклон вперёд + ×2 скорость)
      // Прорывающийся пехотинец: не встаёт драться с вылазкой людей в поле — прёт прямо к Стене и лезет на неё.
      breakthrough: kind === 'infantry' && rng() < INF_BREAKTHROUGH_FRAC,
      hp: giant ? 90 : (cav ? 3 : 2),        // Голем ×2 живучее (было 45)
      hpMax: giant ? 90 : (cav ? 3 : 2),
      wallDmg: giant ? 36 : (cav ? 4.5 : 3.2),   // Голем ×2 урона по Стене (было 18); крушит сильнее
      throwCd: giant ? (1.6 + rng() * 1.6) : 0,   // кулдаун броска камня (только Голем)
      golemPhase: giant ? rng() : 0,  // фикс-сдвиг фазы анимации Голема [0..1) (десинк между Големами)
      animOff: rng() * (INF_FRAMES * 1000 / INF_FPS),  // фикс-сдвиг фазы шага пехотинца (мс), чтобы Ходоки НЕ шагали в ногу

      throws: 0,                                          // сколько камней уже швырнул (кап GOLEM_MAX_THROWS)
      dead: false, deadT: 0,
      atWall: false,
      atkCd: 0.7 + rng() * 0.7,
      bob: rng() * 6.28,
      // Голему — ШИРЕ разброс скорости (0.65..1.35), чтобы близнецы двигались вразнобой (каждый сам по себе);
      // остальным как было (0.85..1.25). Вместе с разным стартом X, фазой анимации и кулдауном броска пара десинхронизирована.
      speed: baseSpeed * st.S * (giant ? (0.65 + rng() * 0.7) : (0.85 + rng() * 0.4)),  // конница быстрее, голем медленнее, бегуны ×2
    });
  }

  // Вылазка: из ворот выходит конник или пехотинец, бежит ВЛЕВО в поле на Ходоков.
  function spawnSally(st, type) {
    const geom = st.geom;
    if (!geom) return;
    const lane = st.sallies.length % 5;
    const cav = type === 'cavalry';
    // Люди — та же перспектива, что и Ходоки: раскидываем по всей глубине, верхние мельче нижних.
    const depth = rng();
    st.sallies.push({
      type,
      x: geom.gate - 4,
      lane,
      depth,
      y: (depth - 0.5) * FIELD_DEPTH,
      persp: PERSP_FAR_SCALE + (1 - PERSP_FAR_SCALE) * depth,
      hp: cav ? 4 : 4,   // конница людей менее стойкая (Olegka STAGE 2026-09-16, было 7)
      dmg: cav ? 2 : 1.4,
      speed: (cav ? 62 : 40) * st.S,
      atkCd: 0.5 + rng() * 0.4,
      dead: false, deadT: 0,
      bob: rng() * 6.28,
    });
  }

  // ⚡ ДРАКАРИС: игрок нажал Амулет → прилетает крылатый Василиск и сжигает Ходоков огнём
  const summonDrakaris = () => {
    if (!isAmuletOwner) return;   // призвать Василиска может ТОЛЬКО владелец Амулета (Olegka 2026-09-17)
    const st = g.current;
    if (st.drakarisUsed || st.finished || st.basilisk) return;
    st.drakarisUsed = true;
    setDrakarisReady(false); drakarisReadyRef.current = false;
    st.basilisk = {
      phase: 'enter',   // enter → breathe → leave
      t: 0,
      x: st.W + 160,    // влетает из-за правого края (со стороны Стены)
      y: -st.H * 0.2,   // сверху
      burnFront: st.W,  // фронт огня, ползёт влево по полю
      roared: false,
    };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let raf;
    let last = performance.now();
    // Сеем общий ГПСЧ от зерна зимы (одинаково у всех) ⇒ у всех идентичная баталия.
    rngRef.current = makeRng(hashSeed(seed));
    // Фиксированный шаг симуляции (сек): бой НЕ зависит от частоты кадров устройства —
    // одинаковое число тиков на одинаковое игровое время у любого зрителя ⇒ детерминизм.
    const FIXED_DT = 1 / 60;
    // Если сервер сказал, что Стена устоит (forcedOutcome==='held') — не даём HP осады упасть
    // до нуля: держим драматичный минимум, чтобы финал «устояла» был одинаков у всех зрителей.
    const WALL_HELD_FLOOR = 15;

    const drawImg = (img, x, y, w, h, flip) => {
      if (!img || !img.complete || !img.naturalWidth) return;
      ctx.save();
      if (flip) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, w, h); }
      else ctx.drawImage(img, x, y, w, h);
      ctx.restore();
    };
    const drawImgRot = (img, cx, cy, w, h, ang) => {
      if (!img || !img.complete || !img.naturalWidth) return;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
      ctx.drawImage(img, -w / 2, -h / 2, w, h); ctx.restore();
    };
    // Один кадр спрайт-листа (subrect sx,sy,sw,sh) в прямоугольник w×h с опциональным флипом (для анимированного Голема).
    const drawFrame = (img, sx, sy, sw, sh, x, y, w, h, flip) => {
      if (!img || !img.complete || !img.naturalWidth) return;
      ctx.save();
      if (flip) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h); }
      else ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
      ctx.restore();
    };

    const step = (t) => {
      const rdtRaw = (t - last) / 1000;
      last = t;
      const rdt = Math.min(0.05, rdtRaw);   // косметика (снег, тряска) — по реальному времени кадра
      let st = g.current;
      const spd = speedRef.current || 1;

      // ---------- адаптивный размер холста (как BattleArena в PvP) ----------
      const cssW = Math.max(240, canvas.clientWidth || 400);
      const cssH = Math.max(360, canvas.clientHeight || 700);
      if (canvas.width !== Math.round(cssW * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const W = cssW, H = cssH;
      const S = Math.max(0.75, Math.min(1.7, H / 720));
      const GROUND_Y = Math.round(H * 0.84);
      const WALKER_H = 30 * S;
      const ENGAGE = 30 * S;
      // Голем ОГРОМНЫЙ (высота WALKER_H*5): его радиус ближнего боя должен покрывать всю «подошву»
      // спрайта. Иначе пехота/конница людей, которых он топчет, стоят вне ENGAGE (30*S от ЦЕНТРА
      // Голема) — ни он их не бьёт, ни они его достают → люди «неуязвимые, стоят как вкопанные»
      // (Olegka STAGE 2026-09-16 «пехотинцы и конница людей неуязвимы, стоят как вкопанные, хотя их давит Голем»).
      const GOLEM_ENGAGE = 96 * S;
      const engageWith = (wk) => (wk && wk.kind === 'golem') ? GOLEM_ENGAGE : ENGAGE;
      const GRAVITY_ROCK = 560 * S;
      st.W = W; st.H = H; st.S = S; st.groundY = GROUND_Y;
      // Линия ближнего боя — держим фронт вылазки в ЦЕНТРЕ экрана, чтобы бой в поле был ВИДЕН (Olegka STAGE 2026-08-22)
      const MELEE_X = W * 0.38;

      // Фон и Стена — ОДНА сцена (картинка «1»). Обе рисуем одним cover-transform, поэтому
      // вырез Стены ложится ровно поверх Стены фона (совмещение 1:1, никаких «шашечек»).
      const DX = -12, DY = -12, DW = W + 24, DH = H + 24;
      let geom = null;
      const wspr = imgs.current.wall;
      if (wspr && wspr.complete && wspr.naturalWidth) {
        const cr = coverRect(wspr.naturalWidth, wspr.naturalHeight, DW, DH);
        // доля исходной картинки → координата на экране
        const mapf = (ifx, ify) => ({
          x: DX + ((ifx * wspr.naturalWidth - cr.sx) / cr.sw) * DW,
          y: DY + ((ify * wspr.naturalHeight - cr.sy) / cr.sh) * DH,
        });
        const front = W * 0.54;   // лицевая грань Стены (линия атаки); портрет → x = доля·W
        const gate = front;       // ворота (вылазка выходит отсюда)
        geom = { front, gate, mapf, cr, DX, DY, DW, DH };
      }
      st.geom = geom;
      const wallFront = geom ? geom.front : W * 0.6;
      if (geom && !st.defenders) {
        // защитники на ярусах Стены — по ДОЛЯМ исходной картинки (Olegka STAGE 2026-09-16, разметка на скрине).
        // scale = множитель размера. ⚠️ ПЕРСПЕКТИВА ИСПРАВЛЕНА (Olegka STAGE 2026-09-16 «оцени размеры всех
        // человеческих юнитов на этом скрине и перенеси их по дефолту»): Стена уходит ВВЕРХ-ВЛЕВО к далёкому
        // замку, ближняя высокая грань — СПРАВА-ВНИЗУ. Значит ближе (верх-право) = КРУПНЕЕ, дальше (низ-лево) =
        // мельче. Прежний градиент был ЗЕРКАЛЬНО НЕВЕРЕН (низ-лево крупнее) — Олег перетащил/сжал юниты в
        // редакторе. Новые scale замерены детектором спрайтов по его скрину (высоты лучников 17→58px низ-лево→
        // верх-право; катапульты ~0.5→0.95). Позиции ifx/ify не менял — только размеры.
        st.defenders = [
          // (1) ЛУЧНИКИ вдоль кромки Стены: от ДАЛЬНЕГО (низ-лево, мельче) к БЛИЖНЕМУ (верх-право, крупнее).
          { type: 'archer',   ifx: 0.522, ify: 0.317, scale: 0.45 },
          { type: 'archer',   ifx: 0.591, ify: 0.300, scale: 0.52 },
          { type: 'archer',   ifx: 0.628, ify: 0.288, scale: 0.60 },
          { type: 'archer',   ifx: 0.712, ify: 0.261, scale: 0.68 },
          { type: 'archer',   ifx: 0.752, ify: 0.242, scale: 0.78 },
          { type: 'archer',   ifx: 0.811, ify: 0.216, scale: 0.86 },
          { type: 'archer',   ifx: 0.867, ify: 0.191, scale: 0.95 },
          { type: 'archer',   ifx: 0.930, ify: 0.169, scale: 1.02 },
          // (3) КАТАПУЛЬТЫ людей (со своим расчётом-экипажем в спрайте) — 2 на средних платформах (дальше=мельче)
          //     + 2 на нижнем чёрном бастионе (ближе-справа=крупнее).
          { type: 'catapult', ifx: 0.532, ify: 0.370, scale: 0.48 },
          { type: 'catapult', ifx: 0.628, ify: 0.408, scale: 0.62 },
          { type: 'catapult', ifx: 0.800, ify: 0.557, scale: 0.82 },
          { type: 'catapult', ifx: 0.861, ify: 0.586, scale: 0.95 },
        ].map((d, i) => ({ ...d, cd: 0.6 + i * 0.35, fired: 0 }));
      }

      // ---------- снег ----------
      for (const s of st.snow) {
        s.fx += (s.vx * rdt) / W; s.fy += (s.vy * rdt) / H;
        if (s.fy > 1) { s.fy = 0; s.fx = Math.random(); }
        if (s.fx < 0) s.fx = 1;
      }

      // ─── ФИКСИРОВАННЫЙ ШАГ: вся боевая симуляция ниже — чистая функция сида и dt ───
      // Один и тот же сид + один и тот же шаг ⇒ у всех зрителей идентичная баталия.
      const simulate = (dt) => {
      st.simT = (st.simT || 0) + dt * 1000;   // накопленное игровое время (мс) для кадров анимаций
      if (geom && !st.finished) {
        if (st.intro) { st.intro = false; startWave(st, 1); }

        // ---------- спавн волн ----------
        if (st.spawnQueue.length) {
          for (const q of st.spawnQueue) q.t -= dt;
          while (st.spawnQueue.length && st.spawnQueue[0].t <= 0) {
            const q = st.spawnQueue[0];
            // Големов спавним ВСЕГДА (их за волну строго заданное число), пехоту/конницу — пока не упёрлись в лимит спрайтов.
            const capped = st.walkers.filter((w2) => !w2.dead).length >= ON_SCREEN_CAP;
            if (!capped || q.golem) spawnWalker(st, q.golem ? { forceGiant: true } : undefined);
            st.spawnQueue.shift();
          }
        } else {
          const anyAlive = st.walkers.some((w2) => !w2.dead);
          if (!anyAlive) {
            if (st.remaining <= 0) {
              st.finished = true;
              // Исход берём с сервера (одинаков у всех): если Стена ДОЛЖНА пасть — валим её,
              // даже если орда кончилась (Olegka «одна баталия для всех» — финал един для всех).
              if (forcedOutcome === 'breached') st.wallFell = true;
              st.bannerT = 999;
            } else {
              st.betweenWaves -= dt;
              if (st.betweenWaves <= 0) {
                st.wave += 1;
                st.betweenWaves = 2.2;
                // Стена больше НЕ чинится между волнами — урон копится и она может пасть до 0
                startWave(st, st.wave);
              }
            }
          }
        }
      }
      if (st.bannerT > 0 && st.bannerT < 900) st.bannerT -= dt;
      if (st.sallyBannerT > 0) st.sallyBannerT -= dt;

      const liveWalkers = st.walkers.filter((w2) => !w2.dead);
      const liveSallies = st.sallies.filter((s2) => !s2.dead);

      const killWalker = (wk) => {
        if (wk.dead) return;
        wk.dead = true; wk.deadT = 0;
        st.remaining = Math.max(0, st.remaining - PER_WALKER);
      };

      // ---------- ходоки ----------
      let atWallCount = 0;
      for (const wk of st.walkers) {
        if (wk.dead) { wk.deadT += dt; continue; }
        wk.bob += dt * 7;
        // Лесные Ходоки спускаются из кромки леса к земле (визуальный лифт спрайта гаснет за ~2-4с).
        if (wk.descend) wk.descend = Math.max(0, wk.descend - dt * 62 * st.S);
        const wy = GROUND_Y - WALKER_H * 0.5 + wk.y * 1.5;
        let foe = null, foeDist = engageWith(wk);
        // Прорывающийся пехотинец игнорирует вылазку людей в поле и прёт к Стене (пока не дошёл до неё).
        if (!(wk.breakthrough && !wk.atWall)) {
          for (const s2 of liveSallies) {
            const d = Math.abs(s2.x - wk.x);
            if (d < foeDist) { foeDist = d; foe = s2; }
          }
        }
        if (foe) {
          wk.atkCd -= dt;
          if (wk.atkCd <= 0) {
            wk.atkCd = 0.8 + rng() * 0.5;
            // Голем ДАВИТ (crush): одного удара хватает, чтобы уложить пехотинца/конника людей —
            // раньше все Ходоки били плоской «1», и исполин топтал людей без урона (Olegka STAGE 2026-09-16).
            // Пехота и конница ЛЮДЕЙ теперь УЯЗВИМЕЕ к пехоте/коннице Ходоков (Olegka STAGE 2026-09-16):
            // обычный Ходок бьёт своих людей ощутимо сильнее (конница Ходока — больнее пешего), Голем крушит.
            foe.hp -= (wk.giant ? 6 : (wk.kind === 'cavalry' ? 2.4 : 1.8)) * WALKER_STRENGTH_MULT;
            st.hits.push({ x: (wk.x + foe.x) / 2, y: wy - 8, t: 0, dur: 0.3, size: 24 * S });
            if (foe.hp <= 0) { foe.dead = true; foe.deadT = 0; }
          }
        } else if (!wk.atWall) {
          wk.x += wk.speed * dt;             // марш ВПРАВО (шагами) навстречу пехоте/коннице людей и Стене
          // Olegka STAGE 2026-09-16 «Голем должен идти шагами к месту где его встречает пехота и конница людей
          // и топтать их»: Голем БОЛЬШЕ НЕ встаёт поодаль от Стены — он идёт вперёд, пока не встретит людей
          // (тогда ветка foe выше топчет их в упор) либо не дойдёт до Стены. Кидает камни на ходу (см. ниже).
          const stopX = wallFront - wk.lane * 6;
          if (wk.x >= stopX) { wk.x = stopX; wk.atWall = true; }
        }
        if (wk.atWall) {
          atWallCount++;
          // Пехота Ходоков, дойдя до Стены, часть начинает КАРАБКАТЬСЯ по её лицевой грани вверх
          // (Olegka STAGE 2026-09-15 «пехотинцы ходоков могут начать залазить на стену»).
          if (wk.kind === 'infantry' && wk.climbTried == null) {
            wk.climbTried = true;
            // Прорвавшиеся до Стены — всегда лезут наверх; остальная дошедшая пехота — с вероятностью CLIMB_FRAC.
            if (wk.breakthrough || rng() < CLIMB_FRAC) {
              wk.climbing = true;
              wk.climb = 0;                                 // прогресс подъёма 0..climbTop
              wk.climbTop = 0.58 + rng() * 0.34;    // докуда долезет (доля высоты Стены)
            }
          }
          if (wk.climbing) wk.climb = Math.min(wk.climbTop, wk.climb + dt * CLIMB_SPEED);
          if (!foe) {
            wk.atkCd -= dt;
            if (wk.atkCd <= 0) {
              wk.atkCd = 1.0 + rng() * 0.6;
              if (!st.basilisk) st.wallHp = Math.max(0, st.wallHp - (wk.wallDmg || 0.7));
              // Исход осады един для всех и берётся с сервера: если Стена ДОЛЖНА устоять
              // (forcedOutcome==='held'), не даём HP упасть до нуля (держим драматичный минимум).
              if (forcedOutcome === 'held' && st.wallHp < WALL_HELD_FLOOR) st.wallHp = WALL_HELD_FLOOR;
              st.hits.push({ base: true, x: wallFront + 2, y: GROUND_Y - 40 - wk.lane * 6, t: 0, dur: 0.4, size: 40 * S });
              // Крепость Стены пробита до 0 → Стена ПАЛА под натиском Ходоков (только если не held).
              if (st.wallHp <= 0 && !st.finished && forcedOutcome !== 'held') { st.finished = true; st.wallFell = true; st.bannerT = 999; }
            }
          }
        }
        // ---------- КАТАПУЛЬТА ГОЛЕМА: бросок камня СИНХРОНЕН с кадром броска GIF ----------
        // Голем шагает с валуном несколько кадров, затем на кадре выпуска (GOLEM_RELEASE_FRAME)
        // отпускает камень — «несколько шагов и бросок, ещё несколько шагов, бросок».
        // Olegka STAGE 2026-09-16 «топтать их одновременно кидая камень» — убран гейт !foe: Голем кидает
        // камни в Стену ДАЖЕ пока топчет пехоту/конницу людей в упор. Частота бросков удвоена в GOLEM_PLAYLIST.
        if (wk.kind === 'golem' && !wk.atWall && wk.x > W * 0.1) {
          const gf = golemFrameAt(st.simT, wk.golemPhase, wk.holding);
          const released = gf === GOLEM_RELEASE_FRAME && wk.lastGolemFrame !== GOLEM_RELEASE_FRAME;
          wk.lastGolemFrame = gf;
          if (released) {
            const gh = WALKER_H * 5;                         // высота Голема
            const sx = wk.x + gh * 0.18, sy = GROUND_Y - gh * 0.72 + wk.y * 1.5;
            const targetX = wallFront + (rng() - 0.5) * 26;
            const T = 1.15;
            const vx = (targetX - sx) / T;
            const vy = (GROUND_Y - 46 - sy - 0.5 * GRAVITY_ROCK * T * T) / T;
            st.golemRocks.push({ x: sx, y: sy, vx, vy, spin: 0 });
            // Кап бросков: после 5-го камня Голема «добивают» в этой волне (Olegka STAGE 2026-09-15).
            wk.throws += 1;
            if (wk.throws >= GOLEM_MAX_THROWS) killWalker(wk);
          }
        }
      }

      // ---------- ВЫЛАЗКА: Стена ослабла до 50% → выходят конница и пехота ----------
      if (geom && !st.finished) {
        if (!st.sallyOut && st.wallHp <= 50) {
          st.sallyOut = true;
          st.sallyBannerT = 2.6;
          st.sallyCd = 0;
        }
        if (st.sallyOut) {
          st.sallyCd -= dt;
          const haveField = liveWalkers.length > 0;
          if (st.sallyCd <= 0 && liveSallies.length < SALLY_CAP && haveField) {
            spawnSally(st, (st.sallies.length % 3 === 0) ? 'cavalry' : 'infantry');
            st.sallyCd = 0.6 + rng() * 0.5;
          }
        }
      }

      // ---------- свои войска в поле (ближний бой) ----------
      for (const s2 of st.sallies) {
        if (s2.dead) { s2.deadT += dt; continue; }
        s2.bob += dt * 7;
        let foe = null, foeDist = 1e9;
        for (const wk of liveWalkers) {
          const d = Math.abs(wk.x - s2.x);
          if (d < foeDist) { foeDist = d; foe = wk; }
        }
        const sy = GROUND_Y - WALKER_H * 0.5 + s2.y * 1.5;
        // Против Голема радиус боя тот же большой (engageWith): человек, стоящий у «ноги» исполина,
        // должен бить его и погибать в давке, а не топтаться в недосягаемости (Olegka STAGE 2026-09-16).
        if (foe && foeDist < engageWith(foe)) {
          s2.atkCd -= dt;
          if (s2.atkCd <= 0) {
            s2.atkCd = 0.55 + rng() * 0.4;
            foe.hp -= s2.dmg;
            st.hits.push({ x: (s2.x + foe.x) / 2, y: sy - 8, t: 0, dur: 0.3, size: 24 * S, cav: s2.type === 'cavalry' });
            if (foe.hp <= 0) killWalker(foe);
          }
        } else if (foe) {
          s2.x += Math.sign(foe.x - s2.x) * s2.speed * dt;
        } else {
          if (s2.x < geom.gate - 40) s2.x += s2.speed * dt;   // нет цели — назад к воротам (вправо)
        }
        if (s2.x < MELEE_X) s2.x = MELEE_X;     // не убегают к левому краю — держат фронт в центре
        if (s2.x > geom.gate) s2.x = geom.gate;
      }

      // ---------- защитники стреляют (влево, в поле) ----------
      const targets = liveWalkers;
      if (geom && st.defenders) {
        for (const d of st.defenders) {
          // userX/userY — ручная позиция из редактора расстановки на паузе (перетаскивание), иначе — по долям картинки.
          const dp = (d.userX != null) ? { x: d.userX, y: d.userY } : geom.mapf(d.ifx, d.ify); const dfx = dp.x, dfy = dp.y;
          if (d.fired > 0) d.fired -= dt;
          d.cd -= dt;
          if (d.cd > 0 || !targets.length) continue;
          if (d.type === 'archer') {
            d.cd = 1.5 + rng() * 1.05;
            const tgt = targets[Math.floor(rng() * targets.length)];
            const sx = dfx - 4, sy = dfy - 8;
            const tx = tgt.x, ty = GROUND_Y - WALKER_H * 0.5 + tgt.y * 1.5;
            const ang = Math.atan2(ty - sy, tx - sx);
            const sp = 440 * S;
            st.arrows.push({ x: sx, y: sy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 2.4 });
          } else {
            d.cd = 3.6 + rng() * 1.95;
            d.fired = 0.5;
            const pool = targets;
            const avg = pool.reduce((a, b) => a + b.x, 0) / pool.length;
            const targetX = Math.max(FIELD_LEFT + 40, avg + (rng() - 0.5) * 70);
            const sx = dfx - 6, sy = dfy - 16;
            const T = 1.1;
            const vx = (targetX - sx) / T;
            const vy = (GROUND_Y - sy - 0.5 * GRAVITY_ROCK * T * T) / T;
            st.rocks.push({ x: sx, y: sy, vx, vy, spin: 0 });
          }
        }
      }

      // ---------- стрелы ----------
      for (const a of st.arrows) {
        a.x += a.vx * dt; a.y += a.vy * dt; a.life -= dt;
        for (const wk of targets) {
          if (wk.dead) continue;
          const wy = GROUND_Y - WALKER_H * 0.5 + wk.y * 1.5;
          const ddx = a.x - wk.x, ddy = a.y - wy;
          if (ddx * ddx + ddy * ddy < (24 * S) * (24 * S)) {
            wk.hp -= 1; a.life = -1;
            st.hits.push({ x: a.x, y: a.y, t: 0, dur: 0.32, size: 26 * S });
            if (wk.hp <= 0) killWalker(wk);
            break;
          }
        }
      }
      st.arrows = st.arrows.filter((a) => a.life > 0 && a.x > -20 && a.y < GROUND_Y + 12);

      // ---------- камни ----------
      for (const r of st.rocks) {
        r.vy += GRAVITY_ROCK * dt;
        r.x += r.vx * dt; r.y += r.vy * dt; r.spin += dt * 6;
        if (r.y >= GROUND_Y - 6) {
          r.dead = true;
          st.shake = 0.4;
          if (spd > 0) { playAttackSfx(); hapticImpact('heavy'); }
          st.hits.push({ x: r.x, y: GROUND_Y - 14, t: 0, dur: 0.5, size: 72 * S });
          for (const wk of targets) {
            if (wk.dead) continue;
            if (Math.abs(wk.x - r.x) < 58 * S) {
              wk.hp -= 3;
              if (wk.hp <= 0) killWalker(wk);
            }
          }
        }
      }
      st.rocks = st.rocks.filter((r) => !r.dead && r.x > -30);

      // ---------- камни Големов (летят ВПРАВО по Стене) ----------
      const GOLEM_ROCK_WALL_DMG = 9;
      for (const r of st.golemRocks) {
        r.vy += GRAVITY_ROCK * dt;
        r.x += r.vx * dt; r.y += r.vy * dt; r.spin += dt * 6;
        if (r.x >= wallFront - 6 && !st.finished) {
          r.dead = true;
          st.shake = 0.5;
          if (spd > 0) { playAttackSfx(); hapticImpact('heavy'); }
          if (!st.basilisk) st.wallHp = Math.max(0, st.wallHp - GOLEM_ROCK_WALL_DMG);
          if (forcedOutcome === 'held' && st.wallHp < WALL_HELD_FLOOR) st.wallHp = WALL_HELD_FLOOR;
          st.hits.push({ base: true, x: wallFront + 2, y: Math.min(GROUND_Y - 12, r.y), t: 0, dur: 0.5, size: 64 * S });
          if (st.wallHp <= 0 && !st.finished && forcedOutcome !== 'held') { st.finished = true; st.wallFell = true; st.bannerT = 999; }
        } else if (r.y >= GROUND_Y - 6) {
          r.dead = true;
          st.hits.push({ x: r.x, y: GROUND_Y - 14, t: 0, dur: 0.4, size: 56 * S });
        }
      }
      st.golemRocks = st.golemRocks.filter((r) => !r.dead && r.x < W + 40);

      // ================= ДРАКАРИС: крылатый Василиск сжигает Ходоков огнём =================
      // Кнопка-Амулет доступна, когда Стена <=10% (ещё стоит и не идёт призыв)
      {
        const canDrakaris = !st.drakarisUsed && !st.basilisk && !st.finished && st.wallHp > 0 && st.wallHp <= 10;
        if (canDrakaris !== drakarisReadyRef.current) { drakarisReadyRef.current = canDrakaris; setDrakarisReady(canDrakaris); }
      }
      if (st.basilisk) {
        const b = st.basilisk;
        b.t += dt;
        const BH = H * 0.17;                      // высота Василиска (ещё ×2 меньше по задаче Олега 2026-08-22)
        const BW = BH * (BSK_FW / BSK_FH);       // аспект берём у аним-листа Василиска
        const hoverX = W * 0.60, hoverY = H * 0.30;
        const headX = b.x - BW * 0.30, headY = b.y + BH * 0.30;   // морда Василиска слева — источник огня
        if (b.phase === 'enter') {
          const k = Math.min(1, b.t / 1.2), e = 1 - (1 - k) * (1 - k);
          b.x = (W + 160) + (hoverX - (W + 160)) * e;
          b.y = (-H * 0.2) + (hoverY - (-H * 0.2)) * e;
          if (k >= 1) { b.phase = 'breathe'; b.t = 0; b.burnFront = W; }
        } else if (b.phase === 'breathe') {
          if (!b.roared && spd > 0) { b.roared = true; try { playAttackSfx(); } catch (e) {} }
          b.y = hoverY + Math.sin(b.t * 3) * 6 * S;
          const BURN_DUR = 2.4;
          const prevFront = b.burnFront;
          b.burnFront = W - (W - FIELD_LEFT) * Math.min(1, b.t / BURN_DUR);
          // струя огня из пасти веером по выжигаемой полосе
          for (let i = 0; i < 5; i++) {
            const tx = b.burnFront + rng() * Math.max(30, prevFront - b.burnFront + 40);
            const ty = GROUND_Y - WALKER_H * (0.2 + rng() * 0.9);
            st.flames.push({ sx: headX, sy: headY, ex: tx, ey: ty, t: 0, life: 0.4 + rng() * 0.5, r: (14 + rng() * 18) * S });
          }
          // выжигаем Ходоков, до которых дошёл фронт огня
          for (const wk of st.walkers) {
            if (wk.dead) continue;
            if (wk.x >= b.burnFront - 20 * S) {
              killWalker(wk);
              st.hits.push({ x: wk.x, y: GROUND_Y - 18, t: 0, dur: 0.5, size: 46 * S });
              st.flames.push({ sx: wk.x, sy: GROUND_Y - WALKER_H * 0.5, ex: wk.x, ey: GROUND_Y - WALKER_H, t: 0, life: 0.6, r: 26 * S });
            }
          }
          if (b.t >= BURN_DUR + 0.2) { st.remaining = 0; b.phase = 'settle'; b.t = 0; }
        } else if (b.phase === 'settle') {
          // после победы Василиск НЕ улетает — снижается и остаётся на поле, чуть выше героев (задача Олега 2026-08-22)
          const k = Math.min(1, b.t / 1.0), e = 1 - (1 - k) * (1 - k);
          const restX = W * 0.5;
          const restY = GROUND_Y - WALKER_H * 1.1 - BH / 2;   // чуть выше пеших героев в поле
          b.x = hoverX + (restX - hoverX) * e;
          b.y = hoverY + (restY - hoverY) * e;
          if (k >= 1) { b.phase = 'rest'; b.t = 0; if (!st.finished) { st.finished = true; st.drakarisWin = true; st.bannerT = 999; } }
        } else if (b.phase === 'rest') {
          // остаётся на поле боя, мягко покачиваясь над героями
          b.x = W * 0.5;
          b.y = (GROUND_Y - WALKER_H * 1.1 - BH / 2) + Math.sin(b.t * 2) * 4 * S;
        }
      }
      for (const f of st.flames) f.t += dt;
      st.flames = st.flames.filter((f) => f.t < f.life);

      // ---------- уборка ----------
      st.walkers = st.walkers.filter((wk) => !(wk.dead && wk.deadT > 0.9));
      st.sallies = st.sallies.filter((s2) => !(s2.dead && s2.deadT > 0.9));
      for (const h of st.hits) h.t += dt;
      st.hits = st.hits.filter((h) => h.t < h.dur);
      };   // ← конец simulate(dt)

      // ── ОДНА БАТАЛИЯ ДЛЯ ВСЕХ: догоняем общий таймлайн (Olegka 2026-09-18) ──────────
      // Баталия привязана к battleStartAt (момент прихода Ходоков, 12.00 МСК). Кто открыл
      // на пару секунд / десятков секунд позже — досим. прокручиваем симуляцию до текущей
      // точки: он видит ПРОДОЛЖЕНИЕ той же битвы, а не новую. Детерминизм на сиде+FIXED_DT
      // гарантирует идентичность кадров. Догон делаем однократно и ТОЛЬКО когда есть геометрия
      // (Стена/защитники уже построены — иначе симуляция не сможет работать).
      if (!st.caughtUp && geom && st.defenders) {
        st.caughtUp = true;
        if (battleStartAt > 0) {
          const elapsedSec = Math.max(0, (Date.now() - battleStartAt) / 1000);
          let steps = Math.floor(elapsedSec / FIXED_DT);
          const MAX_STEPS = 60 * 60 * 8;   // потолок ~8 мин симуляции за раз (защита от фриза)
          if (steps > MAX_STEPS) steps = MAX_STEPS;
          for (let i = 0; i < steps && !st.finished; i++) simulate(FIXED_DT);
          if (st.finished) {
            // Баталия УЖЕ завершилась к моменту открытия — человек её не видел вживую ⇒
            // показываем ПОВТОР с начала (Olegka: «если человек не видел баталию, он может
            // посмотреть повтор»). Пересобираем состояние и играем от нуля, без догона.
            g.current = makeState();
            st = g.current;
            st.caughtUp = true;
            raf = requestAnimationFrame(step);
            return;   // этот кадр пропускаем — следующий стартует повтор заново
          }
        }
      }

      // Прокручиваем симуляцию фиксированными шагами по накопленному РЕАЛЬНОМУ времени×скорость.
      // Кол-во шагов на кадр зависит от fps устройства, но игровое время между шагами — константа
      // ⇒ бой детерминирован и одинаков у всех. Кап 8 шагов/кадр гасит «спираль смерти» при лагах.
      st.simAcc = (st.simAcc || 0) + Math.min(0.1, rdtRaw) * spd;
      let simSteps = 0;
      while (st.simAcc >= FIXED_DT && simSteps < 8) { simulate(FIXED_DT); st.simAcc -= FIXED_DT; simSteps++; }
      if (simSteps >= 8) st.simAcc = 0;
      if (st.shake > 0) st.shake -= rdt;

      // ================= РЕНДЕР (PvP-стиль, на весь экран) =================
      ctx.clearRect(0, 0, W, H);
      let shx = 0, shy = 0;
      if (st.shake > 0) { shx = (Math.random() - 0.5) * 9 * st.shake; shy = (Math.random() - 0.5) * 9 * st.shake; }
      ctx.save(); ctx.translate(shx, shy);

      // фон: сцена «1» (заснеженная долина + Стена справа) — cover-fit тем же прямоугольником, что и Стена
      const bg = imgs.current.bg;
      const BDX = -12, BDY = -12, BDW = W + 24, BDH = H + 24;
      if (bg && bg.complete && bg.naturalWidth) {
        const cr = coverRect(bg.naturalWidth, bg.naturalHeight, BDW, BDH);
        ctx.drawImage(bg, cr.sx, cr.sy, cr.sw, cr.sh, BDX, BDY, BDW, BDH);
      } else {
        const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
        sky.addColorStop(0, '#8ea3bd'); sky.addColorStop(1, '#cdd9e8');
        ctx.fillStyle = sky; ctx.fillRect(BDX, BDY, BDW, BDH);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.28)';   // лёгкий скрим, чтобы юниты читались, но сцена оставалась яркой
      ctx.fillRect(BDX, BDY, BDW, BDH);

      // Со стороны Ходоков (слева) — НИКАКИХ зданий (по задаче Олега). Долина и дальний
      // замок Crownville уже есть в самой сцене «1», отдельные спрайты домов убраны.

      // СТЕНА (вырез, шашечки стёрты) — тем же cover-transform, ложится ровно поверх Стены фона
      if (geom) {
        const im = imgs.current.wall;
        if (im && im.complete && im.naturalWidth) {
          ctx.drawImage(im, geom.cr.sx, geom.cr.sy, geom.cr.sw, geom.cr.sh, geom.DX, geom.DY, geom.DW, geom.DH);
        }
      }

      // все пешие юниты (свои + Ходоки) по y-порядку
      const units = [];
      for (const wk of st.walkers) units.push({ kind: 'walker', u: wk });
      for (const s2 of st.sallies) units.push({ kind: 'sally', u: s2 });
      units.sort((a, b) => a.u.y - b.u.y);
      for (const it of units) {
        const u = it.u;
        const isWalker = it.kind === 'walker';
        const spr = isWalker
          ? (u.kind === 'golem' ? imgs.current.golem
            : u.kind === 'cavalry' ? imgs.current.walkerCav
            : imgs.current.walkerInf)
          : (u.type === 'cavalry' ? imgs.current.cavalry : imgs.current.infantry);
        const isCavAnim = isWalker && u.kind === 'cavalry';
        const infSpr = imgs.current.walkerInfAnim;
        const isInfAnim = isWalker && u.kind === 'infantry' && infSpr && infSpr.complete && infSpr.naturalWidth;
        // Голем, конница и пехота Ходоков — спрайт-листы: пропорция по РАЗМЕРУ КАДРА, а не всего листа
        const aspect = u.giant ? (GOLEM_FW / GOLEM_FH)
          : isCavAnim ? (CAV_FW / CAV_FH)
          : isInfAnim ? (INF_FW / INF_FH)
          : (spr && spr.naturalWidth ? spr.naturalWidth / spr.naturalHeight : 0.7);
        // Перспектива: юниты, выбежавшие ВЫШЕ (дальше), рисуются мельче (persp<1), ближние — крупнее.
        const persp = u.persp || 1;
        // u.userScale — ручной масштаб юнита из редактора расстановки на паузе (Olegka STAGE 2026-09-16).
        const dh = (isWalker
          ? (u.giant ? WALKER_H * 5 : (u.kind === 'cavalry' ? WALKER_H + 16 * S : WALKER_H))
          : (u.type === 'cavalry' ? WALKER_H + 8 * S : WALKER_H)) * persp * (u.userScale || 1);
        const dw = dh * aspect;
        const baseY = GROUND_Y + u.y * 1.5;
        // Ходоки идут ВПРАВО, свои — ВЛЕВО (флип).
        // Спрайты по факту: пехотинец Ходока нарисован лицом ВЛЕВО → флипаем, чтобы шёл лицом вперёд.
        // Голем: разворачиваем В ДРУГУЮ СТОРОНУ — показываем как в исходном GIF, без зеркала (Olegka STAGE 2026-09-15).
        // u.userFlip — ручной разворот из редактора на паузе (долгий двойной тап), инвертирует базовый флип.
        // Статик walker-infantry.png нарисован лицом ВЛЕВО → флипаем. Аним-лист (из видео) уже смотрит
        // ВПРАВО (навстречу Стене) → НЕ флипаем (как у Василиска). Голем/конница — по-своему.
        const baseFlip = isWalker ? (u.kind === 'infantry' && !isInfAnim) : true;
        const flip = u.userFlip ? !baseFlip : baseFlip;
        // Кадр анимации Голема: общая формула golemFrameAt (та же, что синхронизирует бросок камня).
        const gFrame = u.giant ? golemFrameAt(st.simT, u.golemPhase, u.holding) : 0;
        const gsx = (gFrame % GOLEM_COLS) * GOLEM_FW, gsy = Math.floor(gFrame / GOLEM_COLS) * GOLEM_FH;
        // Кадр анимации конницы Ходоков — реальный галоп из GIF (как у Голема).
        const cFrame = isCavAnim ? cavFrameAt(st.simT) : 0;
        const csx = (cFrame % CAV_COLS) * CAV_FW, csy = Math.floor(cFrame / CAV_COLS) * CAV_FH;
        const cavSpr = imgs.current.walkerCavAnim;
        const cavReady = isCavAnim && cavSpr && cavSpr.complete && cavSpr.naturalWidth;
        // Кадр анимации пехотинца Ходоков — реальный шаг из видео; animOff десинхронизирует бойцов (не идут в ногу).
        const iFrame = isInfAnim ? infFrameAt(st.simT + (u.animOff || 0)) : 0;
        const isx = (iFrame % INF_COLS) * INF_FW, isy = Math.floor(iFrame / INF_COLS) * INF_FH;
        const paint = (X, Y) => u.giant
          ? drawFrame(spr, gsx, gsy, GOLEM_FW, GOLEM_FH, X, Y, dw, dh, flip)
          : cavReady
            ? drawFrame(cavSpr, csx, csy, CAV_FW, CAV_FH, X, Y, dw, dh, flip)
            : isInfAnim
              ? drawFrame(infSpr, isx, isy, INF_FW, INF_FH, X, Y, dw, dh, flip)
              : drawImg(spr, X, Y, dw, dh, flip);
        ctx.save();
        // тень на земле — кроме тех, кто уже лезет по Стене (они не касаются земли)
        if (!(isWalker && u.climbing)) {
          ctx.globalAlpha = u.dead ? Math.max(0, 0.35 - u.deadT / 2) : 0.3;
          ctx.fillStyle = '#000';
          ctx.beginPath(); ctx.ellipse(u.x, baseY - 1, dw * 0.45, 3.2, 0, 0, 6.28); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (u.dead) {
          ctx.globalAlpha = Math.max(0, 1 - u.deadT / 0.9);
          ctx.translate(u.x, baseY);
          ctx.rotate((u.lane % 2 ? 1 : -1) * Math.min(1.3, u.deadT * 2.2));
          paint(-dw / 2, -dh);
        } else if (isWalker && u.climbing && geom) {
          // Ходок-пехотинец ЛЕЗЕТ по лицевой грани Стены: поднимается вверх, прижимаясь к камню,
          // руки/ноги «перебирают» (Olegka STAGE 2026-09-15).
          const wallTopY = geom.mapf(0.80, 0.30).y;             // верх крепостного хода
          const cx = wallFront + 5 * S + (u.lane - 2) * 5 * S;  // прижат к лицевой грани, разброс по полосам
          const cy = GROUND_Y - (GROUND_Y - wallTopY) * u.climb;
          const grab = Math.sin(u.bob * 2) * 2.2;               // перехват рук по стене
          ctx.translate(cx, cy + grab);
          ctx.rotate(-0.14);                                    // крен к стене (лезет вверх-вправо)
          paint(-dw / 2, -dh);
        } else {
          // Конница Ходоков теперь АНИМИРОВАНА покадрово (galоп в самих кадрах, как у Голема) —
          // процедурную качку/поворот убрали, оставили лёгкий общий bob как у остальных (Olegka STAGE 2026-09-15).
          const bob = Math.sin(u.bob) * 1.6;
          const sway = (isWalker && u.atWall) ? Math.sin(u.bob * 1.6) * 3 : 0;
          const lift = (isWalker && u.descend) ? u.descend : 0;   // лесные Ходоки стартуют выше и спускаются
          if (isWalker && u.run && !u.atWall) {
            // бегущий Ходок — наклон корпуса вперёд (вправо, по ходу движения), чтобы бег читался
            ctx.save();
            ctx.translate(u.x, baseY);
            ctx.rotate(0.16);
            paint(-dw / 2 + sway, -dh + bob - lift);
            ctx.restore();
          } else {
            paint(u.x - dw / 2 + sway, baseY - dh + bob - lift);
          }
          // полоса HP гиганта (виден урон от катапульт — ~10 попаданий)
          if (isWalker && u.giant) {
            const bw2 = dw * 0.7, bx2 = u.x - bw2 / 2, by2 = baseY - dh + bob - 8;
            ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(bx2 - 1, by2 - 1, bw2 + 2, 6);
            ctx.fillStyle = '#e0483f'; ctx.fillRect(bx2, by2, bw2 * Math.max(0, u.hp / (u.hpMax || 30)), 4);
          }
        }
        ctx.restore();
      }

      // защитники на Стене (смотрят влево, в поле — флип)
      if (geom && st.defenders) {
        for (const d of st.defenders) {
          // userX/userY/userScale/userFlip — правки из редактора расстановки на паузе (Olegka STAGE 2026-09-16).
          const dp = (d.userX != null) ? { x: d.userX, y: d.userY } : geom.mapf(d.ifx, d.ify); const dfx = dp.x, dfy = dp.y;
          const sc = (d.scale || 1) * (d.userScale || 1);   // перспектива × ручной масштаб
          if (d.type === 'catapult') {
            const img = d.fired > 0 ? imgs.current.catapultFired : imgs.current.catapult;
            const w2 = 54 * S * sc, h2 = 54 * S * sc;
            drawImg(img, dfx - w2 * 0.38, dfy - h2 + 6, w2, h2, d.userFlip ? false : true);
          } else {
            const w2 = 32 * S * sc, h2 = 32 * S * sc;
            // Лучники ЗЕРКАЛЬНО развёрнуты (Olegka STAGE 2026-09-16 «зеркально их разверни»): flip=true по умолчанию.
            drawImg(imgs.current.archer, dfx - w2 * 0.5, dfy - h2 + 2, w2, h2, d.userFlip ? false : true);
          }
        }
      }

      // стрелы / камни
      for (const a of st.arrows) drawImgRot(imgs.current.arrow, a.x, a.y, 26 * S, 26 * S, Math.atan2(a.vy, a.vx));
      for (const r of st.rocks) drawImgRot(imgs.current.rock, r.x, r.y, 26 * S, 26 * S, r.spin);
      for (const r of st.golemRocks) drawImgRot(imgs.current.rock, r.x, r.y, 34 * S, 34 * S, r.spin);   // камни Голема крупнее

      // хиты (взрывы)
      for (const h of st.hits) {
        const k = h.t / h.dur;
        const a = k < 0.3 ? k / 0.3 : 1 - (k - 0.3) / 0.7;
        const img = h.base ? imgs.current.hitBase : (h.cav ? imgs.current.hitCav : imgs.current.hit);
        ctx.save(); ctx.globalAlpha = Math.max(0, a);
        const s = h.size * (0.6 + k * 0.7);
        drawImg(img, h.x - s / 2, h.y - s / 2, s, s, false);
        ctx.restore();
      }

      // ---- ДРАКАРИС: Василиск + огонь (поверх юнитов) ----
      if (st.basilisk) {
        const b = st.basilisk;
        const BH = H * 0.17;
        const anim = imgs.current.basiliskAnim;
        const useAnim = anim && anim.complete && anim.naturalWidth;
        const BW = BH * (BSK_FW / BSK_FH);
        // тень на земле под Василиском
        ctx.save(); ctx.globalAlpha = 0.25; ctx.fillStyle = '#000';
        ctx.beginPath(); ctx.ellipse(b.x, GROUND_Y - 2, BW * 0.32, 8, 0, 0, 6.28); ctx.fill(); ctx.restore();
        if (useAnim) {
          // покадровая анимация взмахов крыльев; морды уже смотрят влево → БЕЗ флипа
          const bf = bskFrameAt(st.simT);
          const bsx = (bf % BSK_COLS) * BSK_FW, bsy = Math.floor(bf / BSK_COLS) * BSK_FH;
          drawFrame(anim, bsx, bsy, BSK_FW, BSK_FH, b.x - BW / 2, b.y - BH / 2, BW, BH, false);
        } else {
          drawImg(imgs.current.basilisk, b.x - BW / 2, b.y - BH / 2, BW, BH, true);   // фолбэк: статик-Василиск (морды вправо → флип)
        }
      }
      if (st.flames.length) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const f of st.flames) {
          const k = f.t / f.life;
          const cx = f.sx + (f.ex - f.sx) * k, cy = f.sy + (f.ey - f.sy) * k;
          const rr = f.r * (0.6 + k * 0.9), a = (1 - k) * 0.9;
          const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
          grad.addColorStop(0, 'rgba(255,246,190,' + a + ')');
          grad.addColorStop(0.4, 'rgba(255,150,40,' + (a * 0.9) + ')');
          grad.addColorStop(1, 'rgba(200,40,10,0)');
          ctx.fillStyle = grad;
          ctx.beginPath(); ctx.arc(cx, cy, rr, 0, 6.29); ctx.fill();
        }
        ctx.restore();
      }

      // снег поверх
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (const s of st.snow) { ctx.beginPath(); ctx.arc(s.fx * W, s.fy * H, s.r, 0, 7); ctx.fill(); }

      ctx.restore();

      // ---- HUD (в PvP-стиле) ----
      const bw = Math.min(300, W * 0.62), bh = 16, bx = W / 2 - bw / 2, by = 14;
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
      ctx.fillStyle = '#2a2f3a'; ctx.fillRect(bx, by, bw, bh);
      const hp = st.wallHp / st.wallMax;
      ctx.fillStyle = hp > 0.5 ? '#5fe08a' : hp > 0.25 ? '#ffd34a' : '#e0483f';
      ctx.fillRect(bx, by, bw * hp, bh);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(tRef.current('wsg.wallHp', { pct: Math.round(hp * 100) }), W / 2, by + 13);

      // счётчик орды (справа) + номер волны (слева)
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(10, 10, 108, 24);
      ctx.fillStyle = '#ffe08a'; ctx.font = 'bold 13px sans-serif';
      ctx.fillText(tRef.current('wsg.wave', { n: st.wave }), 18, 27);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(W - 178, 10, 168, 24);
      ctx.fillStyle = '#ff8a7a'; ctx.font = 'bold 13px sans-serif';
      ctx.fillText(tRef.current('wsg.walkersLeft', { n: fmt(st.remaining) }), W - 18, 27);

      // баннер вылазки
      if (st.sallyBannerT > 0 && !st.finished && st.bannerT <= 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, st.sallyBannerT);
        ctx.fillStyle = 'rgba(10,14,24,0.55)'; ctx.fillRect(0, 40, W, 44);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd34a'; ctx.font = 'bold ' + Math.round(15 + 4 * S) + 'px sans-serif';
        ctx.fillText(tRef.current('wsg.sallyBanner'), W / 2, 68);
        ctx.restore();
      }

      // баннер: интро / волны / финал
      if (st.bannerT > 0) {
        ctx.save();
        ctx.globalAlpha = st.finished ? 1 : Math.min(1, st.bannerT);
        ctx.fillStyle = 'rgba(10,14,24,0.6)'; ctx.fillRect(0, H / 2 - 44, W, 88);
        ctx.textAlign = 'center';
        if (st.finished && st.wallFell) {
          ctx.fillStyle = '#ff6b5e'; ctx.font = 'bold ' + Math.round(26 + 8 * S) + 'px sans-serif';
          ctx.fillText(tRef.current('wsg.wallFellTitle'), W / 2, H / 2 + 2);
          ctx.fillStyle = '#dfe4ee'; ctx.font = 'bold 15px sans-serif';
          ctx.fillText(tRef.current('wsg.wallFellSub'), W / 2, H / 2 + 28);
        } else if (st.finished && st.drakarisWin) {
          ctx.fillStyle = '#ff9d3a'; ctx.font = 'bold ' + Math.round(26 + 8 * S) + 'px sans-serif';
          ctx.fillText(tRef.current('wsg.drakarisTitle'), W / 2, H / 2 + 2);
          ctx.fillStyle = '#ffe0b8'; ctx.font = 'bold 15px sans-serif';
          ctx.fillText(tRef.current('wsg.drakarisSub'), W / 2, H / 2 + 28);
        } else if (st.finished) {
          ctx.fillStyle = '#7dffb0'; ctx.font = 'bold ' + Math.round(26 + 8 * S) + 'px sans-serif';
          ctx.fillText(tRef.current('wsg.wallHeldTitle'), W / 2, H / 2 + 2);
          ctx.fillStyle = '#dfe4ee'; ctx.font = 'bold 15px sans-serif';
          ctx.fillText(tRef.current('wsg.wallHeldSub'), W / 2, H / 2 + 28);
        } else {
          ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(26 + 8 * S) + 'px sans-serif';
          ctx.fillText(tRef.current('wsg.waveBanner', { n: st.wave }), W / 2, H / 2 - 2);
          ctx.fillStyle = '#dfe4ee'; ctx.font = 'bold 15px sans-serif';
          ctx.fillText(st.wave === 1 ? tRef.current('wsg.waveSub1') : tRef.current('wsg.waveSubN'), W / 2, H / 2 + 24);
        }
        ctx.restore();
      }

      // Глушим ликование толпы, как только исход осады решён (Olegka 2026-09-17
      // «выключай звуки бьющейся толпы после поражения ходоков либо после поражения стены»).
      // st.finished покрывает все финалы: Стена устояла (Ходоки разбиты), Дракарис/Василиск,
      // и падение Стены. Однократно, чтобы не дёргать плеер каждый кадр.
      if (st.finished && !st.cheerStopped) { st.cheerStopped = true; stopClip(); }

      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="wsg-overlay wsg-fullscreen">
      <div className="wsg-fs-canvas-wrap">
        <canvas ref={canvasRef} className="wsg-fs-canvas" />
        {/* Кнопку Дракариса ВИДЯТ ВСЕ, когда она появляется в битве (HP Стены ≤10%),
            но НАЖАТЬ её может ТОЛЬКО владелец Амулета (Olegka 2026-09-17). У остальных — заблокирована. */}
        {drakarisReady && (
          <button
            className={`wsg-drakaris${isAmuletOwner ? '' : ' is-locked'}`}
            onClick={isAmuletOwner ? summonDrakaris : undefined}
            disabled={!isAmuletOwner}
            title={isAmuletOwner ? t('wsg.drakarisBtnTitle') : t('wsg.drakarisLockedTitle')}
          >
            <img src="/assets/drakaris-amulet-cut.png" alt={t('wsg.drakarisAlt')} />
            <span className="wsg-drakaris__label">{isAmuletOwner ? t('wsg.drakarisLabel') : t('wsg.drakarisLockedTitle')}</span>
          </button>
        )}
      </div>
      {/* «Докинуть войско в бой» (Olegka 2026-09-18): бросить своё войско на орду
          Ходоков → случайно спишется до 1000 юнитов, за каждого +0.005 игрового
          (несъёмного) ТОН на прокачки/ускорения. Одна попытка за осаду. */}
      {rfCanShow && (
        <div className="wsg-reinforce">
          {rfUsed ? (
            <div className="wsg-reinforce__done">
              {t('wsg.rfDone')
                .replace('{units}', String((rfResult && rfResult.units) || (reinforce && reinforce.units) || 0))
                .replace('{ton}', String((rfResult && rfResult.reward) || (reinforce && reinforce.reward) || 0))}
            </div>
          ) : (
            <>
              <button className="wsg-reinforce__btn" onClick={throwArmy} disabled={rfBusy}>
                <span className="wsg-reinforce__ico">⚔️</span>
                <span className="wsg-reinforce__label">{rfBusy ? t('wsg.rfBusy') : t('wsg.rfBtn')}</span>
                <span className="wsg-reinforce__hint">{t('wsg.rfHint')}</span>
              </button>
              {rfErr && <div className="wsg-reinforce__err">{rfErr}</div>}
            </>
          )}
        </div>
      )}
      {/* Olegka 17.09: убраны кнопки скорости ×1/×2/×3 — при осаде в 00:00 никаких кнопок,
          осталась только ✕ (выход) и Дракарис (жмёт владелец Амулета). Скорость фикс ×1. */}
      <div className="battle-controls">
        <button className="battle-controls__end" onClick={onClose}>✕</button>
      </div>
    </div>
  );
}
