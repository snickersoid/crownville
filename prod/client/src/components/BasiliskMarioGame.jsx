import { useRef, useEffect, useState, useCallback } from 'react';
import { playJumpSfx, playAttackSfx, playVictoryFanfare, playDefeatMusic, startSunsetRomance, stopSunsetRomance, playFallingRoar } from '../utils/questAudio';
import { useT } from '../i18n/index.jsx';

// Мини-игра «Пробуждение Василиска» — платформер в стиле Марио.
// Рыцарь (спрайт Пехотинца) должен пробежать под прыгающим Василиском
// (спрайт HydraNFT) и дёрнуть рычаг позади него: пол отъезжает, Василиск
// проваливается, появляется сундук. Управление: вперёд / назад / прыжок.
// Полностью клиентская игра, без экономики/GRAM.

const W = 800;
const H = 450;
const GROUND_Y = 360;          // верх пола (ноги стоят тут)

const KNIGHT_W = 52;
const KNIGHT_H = 78;
const JUMP_V = -620;
const GRAVITY = 1500;

const BOSS_W = 200;
const BOSS_H = 170;
const BOSS_X = 500;            // левый край спрайта босса
const BOSS_HIT_W = 118;        // узкий хитбокс тела
const BOSS_GRAVITY = 1300;

const LEVER_X = 742;

const FIRE_SPEED = 250;
const FIRE_R = 15;

// Сложность зависит от «обвеса HydraNFT» на рыцаре (Olegka 2026-08-16).
// Без HydraNFT Василиск усилен почти до непроходимости: 1 жизнь, крошечное окно
// между прыжками, низкий прыжок (щель под ним минимальна), шквал огня. С обвесом
// HydraNFT рыцарь становится героем: быстрее, живучее (5 жизней), Василиск дольше
// телеграфит и прыгает выше — щель проходима, а огня меньше.
const TUNE_HYDRA = {
  lives: 5,
  knightSpeed: 340,
  bossJumpV: -820,   // прыгает выше → под ним большая щель
  bossIdle: 1.45,    // дольше стоит перед прыжком (окно для пробежки)
  bossCrouch: 0.32,
  clearUnder: 34,    // прощающее окно прохода под боссом
  fireMax: 1,        // максимум 1 файрбол на экране
  spitChance: 0.5,   // и плюётся не каждый цикл
  invuln: 1.4,       // дольше неуязвим после удара
};
const TUNE_BARE = {
  lives: 1,
  knightSpeed: 250,
  bossJumpV: -520,   // низкий прыжок → щель под ним крошечная
  bossIdle: 0.5,     // почти нет окна между прыжками
  bossCrouch: 0.1,
  clearUnder: 12,    // жёсткое окно прохода
  fireMax: 3,        // шквал огня
  spitChance: 1,     // плюётся каждый цикл
  invuln: 0.8,
};

// Показатели рыцаря МЕНЯЮТСЯ в зависимости от того, насколько одет герой
// 8-го уровня (Olegka 2026-08-16): чем больше HydraNFT надето (0..12) + реликт,
// тем сильнее/живучее рыцарь. Плавная интерполяция между «голым» и «полным
// обвесом», а не бинарный переход.
const lerp = (a, b, t) => a + (b - a) * t;
function tuneForGear(scale) {
  const s = Math.max(0, Math.min(1, scale));
  return {
    lives: Math.max(1, Math.round(lerp(TUNE_BARE.lives, TUNE_HYDRA.lives, s))),
    knightSpeed: lerp(TUNE_BARE.knightSpeed, TUNE_HYDRA.knightSpeed, s),
    bossJumpV: lerp(TUNE_BARE.bossJumpV, TUNE_HYDRA.bossJumpV, s),
    bossIdle: lerp(TUNE_BARE.bossIdle, TUNE_HYDRA.bossIdle, s),
    bossCrouch: lerp(TUNE_BARE.bossCrouch, TUNE_HYDRA.bossCrouch, s),
    clearUnder: lerp(TUNE_BARE.clearUnder, TUNE_HYDRA.clearUnder, s),
    fireMax: Math.max(1, Math.round(lerp(TUNE_BARE.fireMax, TUNE_HYDRA.fireMax, s))),
    spitChance: lerp(TUNE_BARE.spitChance, TUNE_HYDRA.spitChance, s),
    invuln: lerp(TUNE_BARE.invuln, TUNE_HYDRA.invuln, s),
  };
}

function loadImg(src) {
  const img = new Image();
  img.src = src;
  return img;
}

// onWin/onLose: если переданы — режим «на ставку» (встроен в Хранителя Сокровищ):
// победа спасает добычу захода, поражение/сдача — сжигает её. Без них — обычная
// клиентская игра, где закрытие ничего не решает.
export default function BasiliskMarioGame({ onClose, onWin, onLose, onGreedy, hasHydra, hydraCount, relikt, forcedWin, winChance }) {
  const { t } = useT();
  // t доступен внутри тела компонента; для строк, рисуемых внутри игрового цикла
  // (useEffect с deps []), держим свежий t в ref.
  const tRef = useRef(t);
  tRef.current = t;
  const staked = typeof onWin === 'function' || typeof onLose === 'function';
  // Исход предопределён сервером по снаряжению рыцаря (forcedWin) — «по снаряге».
  // Olegka (STAGE 2026-08-16): игрок сам выбирает КАК смотреть схватку —
  // «Авто-бой» (кинематографичная авто-анимация) или «Вручную» (сам ведёт рыцаря).
  const predetermined = forcedWin === true || forcedWin === false;
  // Режим боя выбирается в интро. По умолчанию не выбран (показываем выбор).
  const [mode, setMode] = useState(null); // 'auto' | 'manual'
  const modeRef = useRef(null);
  // В авто-режиме управление отдаётся кинематографичному контроллеру (autoRef).
  const autoRef = useRef(undefined);
  // Судьба схватки, предопределённая сервером (forcedWin). Заперта на весь бой —
  // и в АВТО, и ВРУЧНУЮ визуальный исход обязан совпасть с ней, иначе игрок
  // «победит» рычагом, а сервер засчитает поражение (баг Olegka STAGE 2026-08-17).
  const fateRef = useRef(undefined);
  // Насколько одет герой 8-го уровня: 0..12 HydraNFT (×0.85) + реликт (×0.15).
  const hydra = Math.max(0, Math.min(12, Number(hydraCount) || 0));
  const hasHydraGear = hasHydra || hydra > 0;
  const gearScale = Math.min(1, (hydra / 12) * 0.85 + (relikt ? 0.15 : 0));
  // Показатели рыцаря = снаряжение героя. В авто-режиме визуал схватки тем
  // «геройнее», чем полнее обвес; голый рыцарь мучается против ярости Василиска.
  const T = tuneForGear(gearScale);
  const winPct = Math.round((Number(winChance) || 0) * 100);
  const tuneRef = useRef(T);
  tuneRef.current = T;
  const canvasRef = useRef(null);
  const [phase, setPhase] = useState('intro'); // intro | playing | won | lost
  const phaseRef = useRef('intro');
  const [lives, setLives] = useState(T.lives);

  // Изображения
  const imgs = useRef(null);
  if (!imgs.current) {
    imgs.current = {
      knight: loadImg('/assets/battle/unit-infantry.png'),
      boss: loadImg('/assets/basilisk-boss.png'),
      chest: loadImg('/assets/treasure-chest.png'),
      secret: loadImg('/assets/secret-gold-room.png'),
    };
  }

  // Игровое состояние (мутабельное, вне React — чтобы не ре-рендерить каждый кадр)
  const g = useRef(null);
  const input = useRef({ left: false, right: false, jump: false });

  const resetGame = useCallback(() => {
    const tn = tuneRef.current;
    // Кинематографичная авто-схватка: параметры «драмы» зависят от исхода
    // (forcedWin) и обвеса героя (gearScale). Голому — дольше мучиться, больше
    // ударов, энергия почти в ноль («на тоненьком»); одетому — легче и живучее.
    const win0 = autoRef.current === true;
    const auto = {
      phase: 'run',
      t: 0,
      timer: 0,
      struggleDur: win0 ? lerp(1.4, 3.6, 1 - gearScale) : lerp(1.6, 2.8, 1 - gearScale),
      energy: 1,
      drainRate: win0 ? lerp(0.12, 0.26, 1 - gearScale) : 0.3,
      minEnergy: win0 ? lerp(0.3, 0.06, 1 - gearScale) : 0,
      hitClock: 0.7,
      fireClock: 0.2,
      hitChance: win0 ? lerp(0.2, 0.6, 1 - gearScale) : 0.8,
      windup: 0.7,
    };
    g.current = {
      knight: { x: 60, y: GROUND_Y - KNIGHT_H, vy: 0, onGround: true, face: 1, hurt: 0 },
      boss: { state: 'idle', timer: tn.bossIdle, jumpY: 0, vy: 0, falling: false, fallY: 0, angle: 0, x: BOSS_X },
      fires: [],
      lives: tn.lives,
      trapOpen: 0,     // 0..1 открытие люка
      chestY: 60,      // подъём сундука (offset снизу)
      chestUp: 0,
      won: false,
      lost: false,
      lever: 0,        // 0..1 наклон рычага
      shake: 0,
      // Секретная комната (Olegka STAGE 2026-08-17): в РУЧНОМ режиме три прыжка
      // подряд ВЛЕВО (в сторону от Василиска) проваливают рыцаря в тайную комнату
      // с горой золота. Считаем серию левых прыжков; секрет находится один раз.
      leftJumps: 0,
      secretFound: false,
      // «Жадный» финал (Olegka STAGE 2026-08-18): из тайной комнаты игрок может
      // выбрать «забрать сокровища сейчас». Тогда рыцарь освобождается, а игрок
      // сам становится Василиском (greedy≠null) и должен дёрнуть рычаг и спрыгнуть
      // в пекло. Итог — потеря добычи захода, рыцарь уезжает с незнакомкой.
      greedy: null,        // {phase:'speak'|'control'|'fall', t, leverPulled, fired}
      knightGone: false,   // рыцарь исчез (сказал «Спасибо, Жадина!»)
      knightFade: 0,       // 0..1 растворение рыцаря на фазе «speak»
      auto,
    };
    setLives(tn.lives);
  }, []);

  const start = useCallback((chosenMode) => {
    const m = chosenMode || 'manual';
    modeRef.current = m;
    setMode(m);
    // Авто-контроллер включается только в авто-бою и только если исход предопределён.
    autoRef.current = (m === 'auto' && predetermined) ? forcedWin : undefined;
    // Судьба заперта на весь бой (и в ручном режиме тоже).
    fateRef.current = predetermined ? forcedWin : undefined;
    resetGame();
    phaseRef.current = 'playing';
    setPhase('playing');
  }, [resetGame, predetermined, forcedWin]);

  // Ввод с клавиатуры (для десктоп-теста)
  useEffect(() => {
    const kd = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a') input.current.left = true;
      else if (e.key === 'ArrowRight' || e.key === 'd') input.current.right = true;
      else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w') { input.current.jump = true; e.preventDefault(); }
    };
    const ku = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a') input.current.left = false;
      else if (e.key === 'ArrowRight' || e.key === 'd') input.current.right = false;
      else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w') input.current.jump = false;
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, []);

  // Игровой цикл
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let raf;
    let last = performance.now();

    const drawImgFlip = (img, x, y, w, h, flip) => {
      if (!img || !img.complete || !img.naturalWidth) return;
      ctx.save();
      if (flip) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, w, h); }
      else ctx.drawImage(img, x, y, w, h);
      ctx.restore();
    };

    const step = (t) => {
      const dt = Math.min(0.033, (t - last) / 1000);
      last = t;
      const st = g.current;
      const tn = tuneRef.current;

      if (st && phaseRef.current === 'playing') {
        const isAuto = autoRef.current === true || autoRef.current === false;
        // В авто-режиме рыцарём управляет кинематографичный контроллер (ниже),
        // ручной ввод игнорируется. Право/прыжок задаёт сама схватка.
        if (isAuto) { input.current.left = false; input.current.jump = false; }

        // ============ «ЖАДНЫЙ» ФИНАЛ: игрок — Василиск ============
        // Olegka (STAGE 2026-08-18): выбрав в тайной комнате «забрать сокровища
        // сейчас», игрок попадает в тело Василиска. Рыцарь благодарит и исчезает,
        // а игрок-Василиск обязан доковылять до рычага, дёрнуть его и спрыгнуть в
        // открывшееся пекло — освободиться от вечных мук. Итог — потеря добычи.
        if (st.greedy) {
          const b = st.boss;
          const gp = st.greedy;
          gp.t += dt;
          const trapX = BOSS_X - 4, trapW = BOSS_W + 8;
          if (gp.phase === 'speak') {
            // Рыцарь произносит «Спасибо, Жадина!» и растворяется.
            input.current.left = false; input.current.right = false; input.current.jump = false;
            st.knightFade = Math.min(1, (st.knightFade || 0) + dt / 1.5);
            if (gp.t >= 2.6) { gp.phase = 'control'; st.knightGone = true; }
          } else if (gp.phase === 'control' || gp.phase === 'fall') {
            if (gp.phase === 'control') {
              let mv = 0;
              if (input.current.left) mv -= 1;
              if (input.current.right) mv += 1;
              b.x += mv * 240 * dt;
              if (b.x < 16) b.x = 16;
              if (b.x > W - BOSS_W - 16) b.x = W - BOSS_W - 16;
              if (input.current.jump && b.onGround) {
                b.vy = -720; b.onGround = false; playJumpSfx(); input.current.jump = false;
              }
            }
            // гравитация Василиска (jumpY — высота над полом)
            b.vy += BOSS_GRAVITY * dt;
            b.jumpY += -b.vy * dt;
            // дёрнуть рычаг, дотянувшись до него правым краем туши
            const bc = b.x + BOSS_W / 2;
            if (!gp.leverPulled && b.x + BOSS_W >= LEVER_X) {
              gp.leverPulled = true; st.shake = 0.3; playAttackSfx();
            }
            if (gp.leverPulled) {
              st.lever = Math.min(1, st.lever + dt * 3);
              st.trapOpen = Math.min(1, st.trapOpen + dt * 1.2);
            }
            // приземление: если завис над открытым люком — проваливается в пекло
            const overTrap = st.trapOpen >= 0.9 && bc > trapX + 24 && bc < trapX + trapW - 24;
            if (b.jumpY <= 0) {
              if (gp.phase === 'control' && overTrap) {
                gp.phase = 'fall'; b.falling = true; b.fallY = 0; b.vy = 60; st.shake = 0.5;
                playFallingRoar(); // Василиск (игрок в его теле) проваливается в пекло
              } else { b.jumpY = 0; b.vy = 0; b.onGround = true; }
            }
            if (gp.phase === 'fall') {
              b.vy += 1500 * dt;
              b.fallY += b.vy * dt;
              b.angle += dt * 2.4;
              if (b.fallY > 320 && !gp.fired) {
                gp.fired = true;
                phaseRef.current = 'greedyEnd'; setPhase('greedyEnd');
              }
            }
          }
        } else {
        // ---- Рыцарь ----
        const k = st.knight;
        let mv = 0;
        if (input.current.left) mv -= 1;
        if (input.current.right) mv += 1;
        if (mv !== 0) k.face = mv;
        k.x += mv * tn.knightSpeed * dt;
        if (input.current.jump && k.onGround) {
          k.vy = JUMP_V; k.onGround = false;
          playJumpSfx();
          // Секрет: три прыжка ПОДРЯД влево (от Василиска) → тайная комната с
          // золотом. Только вручную; прыжок вправо/на месте сбрасывает серию.
          if (!isAuto && modeRef.current === 'manual' && !st.secretFound) {
            if (mv < 0) {
              st.leftJumps = (st.leftJumps || 0) + 1;
              if (st.leftJumps >= 3) {
                st.secretFound = true;
                input.current.jump = false;
                phaseRef.current = 'secret'; setPhase('secret');
              }
            } else {
              st.leftJumps = 0;
            }
          }
        }
        k.vy += GRAVITY * dt;
        k.y += k.vy * dt;
        if (k.y >= GROUND_Y - KNIGHT_H) { k.y = GROUND_Y - KNIGHT_H; k.vy = 0; k.onGround = true; }
        if (k.x < 10) k.x = 10;
        if (k.x > W - KNIGHT_W - 10) k.x = W - KNIGHT_W - 10;
        if (k.hurt > 0) k.hurt -= dt;

        // ---- Авто-схватка по снаряжению (кинематографично) ----
        // Судьбу решил сервер (forcedWin), но путь к ней — это настоящая драка:
        // рыцарь бежит к Василиску, перепрыгивает его огонь, теряет энергию под
        // шквалом, «на тоненьком» прорывается и дёргает рычаг — или падает, если
        // снаряжения не хватило. Насколько тяжело даётся победа зависит от
        // обвеса героя (gearScale): голому каждый удар в кровь, одетому — легче.
        if (isAuto && !st.won && !st.lost && st.auto) {
          const a = st.auto;
          const win = autoRef.current === true;
          a.t += dt;
          const kc = k.x + KNIGHT_W / 2;
          const frontLine = BOSS_X - 96;         // «передовая» перед пастью Василиска
          // рефлекс: перепрыгнуть налетающий файрбол
          if (k.onGround) {
            for (const f of st.fires) {
              const d = f.x - kc;
              if (f.vx < 0 && d > 4 && d < 78) { k.vy = JUMP_V; k.onGround = false; playJumpSfx(); break; }
            }
          }
          if (a.phase === 'run') {
            input.current.right = true;
            if (kc >= frontLine) { a.phase = 'struggle'; a.timer = a.struggleDur; input.current.right = false; }
          } else if (a.phase === 'struggle') {
            // Схватка: держится у передовой, качается в напряжении, дерётся.
            input.current.right = false;
            a.timer -= dt;
            const target = frontLine + Math.sin(a.t * 3.2) * 12;
            if (k.onGround) k.x += (target - k.x) * Math.min(1, dt * 6);
            // Василиск поливает огнём — есть что перепрыгивать
            a.fireClock -= dt;
            if (a.fireClock <= 0 && st.fires.length < 4) {
              a.fireClock = lerp(0.85, 0.4, 1 - gearScale);
              st.fires.push({ x: BOSS_X + 10, y: GROUND_Y - 34, vx: -FIRE_SPEED });
              playAttackSfx();
            }
            // иногда удар всё же достаёт: теряет энергию, отлетает назад
            a.hitClock -= dt;
            if (a.hitClock <= 0) {
              a.hitClock = lerp(0.85, 0.5, 1 - gearScale);
              if (Math.random() < a.hitChance) {
                k.hurt = 0.35; st.shake = 0.3;
                k.vy = -230; k.onGround = false; k.x -= 30;
                a.energy -= lerp(0.13, 0.24, 1 - gearScale);
              }
            }
            a.energy = Math.max(a.minEnergy, a.energy - dt * a.drainRate);
            if (a.timer <= 0) { a.phase = 'breakthrough'; a.timer = a.windup; }
          } else if (a.phase === 'breakthrough') {
            a.timer -= dt;
            if (win) {
              // короткий замах на последних силах, затем рывок к рычагу
              if (a.timer > 0) { input.current.right = false; k.hurt = Math.max(k.hurt, 0.2); }
              else {
                input.current.right = true;
                // перепрыгнуть Василиска на пути к рычагу
                if (k.onGround && kc > BOSS_X - 60 && kc < BOSS_X + BOSS_W) { k.vy = JUMP_V; k.onGround = false; playJumpSfx(); }
              }
            } else {
              // сил не хватило — Василиск обрушивается, рыцарь падает
              input.current.right = false;
              a.energy = Math.max(0, a.energy - dt * 1.2);
              if (a.timer <= 0) {
                k.hurt = tn.invuln; st.shake = 0.45;
                k.x = frontLine - KNIGHT_W / 2; k.vy = -300; k.onGround = false;
                a.energy = 0; st.lives = 0; setLives(0);
                st.lost = true; phaseRef.current = 'lost'; setPhase('lost');
              }
            }
          }
        }

        // ---- Босс (машина состояний) ----
        const b = st.boss;
        if (!b.falling) {
          b.timer -= dt;
          if (b.state === 'idle') {
            // плюётся огнём (частота/кол-во зависят от сложности)
            if (b.timer < tn.bossIdle - 0.3 && !b._spat && st.fires.length < tn.fireMax) {
              b._spat = true;
              if (Math.random() < tn.spitChance) {
                st.fires.push({ x: BOSS_X + 10, y: GROUND_Y - 34, vx: -FIRE_SPEED });
                playAttackSfx();
              }
            }
            if (b.timer <= 0) { b.state = 'crouch'; b.timer = tn.bossCrouch; b._spat = false; }
          } else if (b.state === 'crouch') {
            if (b.timer <= 0) { b.state = 'jump'; b.vy = tn.bossJumpV; }
          } else if (b.state === 'jump') {
            b.vy += BOSS_GRAVITY * dt;
            b.jumpY += -b.vy * dt; // vy<0 (вверх) → jumpY растёт; vy>0 (вниз) → падает
            if (b.jumpY <= 0) { b.jumpY = 0; b.state = 'idle'; b.timer = tn.bossIdle; b.vy = 0; }
          }
        }
        // crouch «приседание» визуально сжимает высоту — считаем bossBottom
        const bossBottom = GROUND_Y - b.jumpY;
        const bossTop = bossBottom - BOSS_H;
        const bx = BOSS_X + (BOSS_W - BOSS_HIT_W) / 2;

        // ---- Рычаг / победа ----
        // fateRef===false → судьба предрешила поражение: рычаг заклинило, Василиск
        // обрушивается на рыцаря (иначе игрок «выиграл» бы визуально, а сервер
        // засчитал бы поражение — рассинхрон). fateRef===true/undefined → рычаг работает.
        if (!st.won && !st.lost && k.x + KNIGHT_W / 2 >= LEVER_X && k.x > BOSS_X + 60) {
          if (fateRef.current === false) {
            k.hurt = tn.invuln; st.shake = 0.5;
            k.x = LEVER_X - 90; k.vy = -300; k.onGround = false;
            st.lives = 0; setLives(0);
            st.lost = true; phaseRef.current = 'lost'; setPhase('lost');
          } else {
            st.won = true;
            b.falling = true;
            b.vy = 0;
            st.shake = 0.4;
            playFallingRoar(); // Василиск рухнул в открывшийся люк
          }
        }

        // ---- Столкновение рыцаря с боссом ---- (в авто-режиме урон не считаем)
        if (!isAuto && !st.won && k.hurt <= 0 && !b.falling) {
          const overlapX = k.x + KNIGHT_W > bx && k.x < bx + BOSS_HIT_W;
          const bossLow = bossBottom > k.y + tn.clearUnder; // низ босса ниже головы рыцаря
          if (overlapX && bossLow) {
            // удар: отбрасывает влево от босса
            k.hurt = tn.invuln;
            st.shake = 0.25;
            k.x = bx - KNIGHT_W - 4;
            k.vy = -260;
            k.onGround = false;
            st.lives -= 1;
            // Ручной режим: рыцарь УЯЗВИМ и может ПОГИБНУТЬ, даже если снаряжение
            // сулило победу (Olegka STAGE 2026-08-17). «Почти неуязвим» — за счёт
            // запаса жизней/неуязвимости от обвеса HydraNFT, а не бессмертия; клампа
            // «жизнь не опускается ниже 1 при судьбе-победе» больше нет. Сервер
            // /resolve засчитает ручную гибель как поражение (флаг knightDied).
            setLives(st.lives);
            if (st.lives <= 0) { st.lost = true; phaseRef.current = 'lost'; setPhase('lost'); }
          }
        }

        // ---- Файрболы ----
        for (const f of st.fires) f.x += f.vx * dt;
        st.fires = st.fires.filter((f) => f.x > -30);
        if (!isAuto && !st.won && k.hurt <= 0) {
          for (const f of st.fires) {
            if (Math.abs((f.x) - (k.x + KNIGHT_W / 2)) < FIRE_R + KNIGHT_W / 2 - 6 &&
                (f.y) > k.y + 6 && (f.y) < k.y + KNIGHT_H) {
              k.hurt = tn.invuln;
              st.shake = 0.25;
              k.vy = -220; k.onGround = false;
              f.x = -999;
              st.lives -= 1;
              // Ручной режим: огонь тоже реально жжёт — жизни тратятся, рыцарь
              // может погибнуть даже при судьбе-победе (Olegka STAGE 2026-08-17).
              setLives(st.lives);
              if (st.lives <= 0) { st.lost = true; phaseRef.current = 'lost'; setPhase('lost'); }
              break;
            }
          }
        }
        } // конец обычной боёвки (else к st.greedy)
      }

      // ---- Анимация победы ----
      if (st && st.won) {
        const b = st.boss;
        st.lever = Math.min(1, st.lever + dt * 4);
        st.trapOpen = Math.min(1, st.trapOpen + dt * 1.4);
        if (st.trapOpen > 0.35) {
          b.falling = true;
          b.vy += 1400 * dt;
          b.fallY += b.vy * dt;
          b.angle += dt * 2.2;
        }
        if (st.trapOpen >= 1 && b.fallY > 120) {
          st.chestUp = Math.min(1, st.chestUp + dt * 1.6);
          if (st.chestUp >= 1 && phaseRef.current === 'playing') {
            phaseRef.current = 'won';
            setTimeout(() => setPhase('won'), 350);
          }
        }
      }
      if (g.current && g.current.shake > 0) g.current.shake -= dt;

      // ================= РЕНДЕР =================
      ctx.clearRect(0, 0, W, H);
      let sx = 0, sy = 0;
      if (st && st.shake > 0) { sx = (Math.random() - 0.5) * 10 * st.shake; sy = (Math.random() - 0.5) * 10 * st.shake; }
      ctx.save();
      ctx.translate(sx, sy);

      // фон-пещера
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0a0f18'); bg.addColorStop(1, '#161022');
      ctx.fillStyle = bg; ctx.fillRect(-20, -20, W + 40, H + 40);
      // кирпичная стена сверху
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      for (let yy = 0; yy < GROUND_Y - 40; yy += 34) {
        for (let xx = ((yy / 34) % 2 ? 20 : 0) - 40; xx < W; xx += 70) {
          ctx.fillRect(xx, yy, 66, 30);
        }
      }
      // лава/бездна под полом
      const lava = ctx.createLinearGradient(0, GROUND_Y, 0, H);
      lava.addColorStop(0, '#3a0d06'); lava.addColorStop(1, '#e0483f');
      ctx.fillStyle = lava; ctx.fillRect(-20, GROUND_Y + 6, W + 40, H);

      if (st) {
        const b = st.boss;
        const bossBottom = GROUND_Y - b.jumpY;
        // В «жадном» финале Василиском управляет игрок — рисуем его по b.x.
        const bossDrawX = st.greedy ? b.x : BOSS_X;
        // ----- пол (с люком под боссом) -----
        const trapX = BOSS_X - 4, trapW = BOSS_W + 8;
        ctx.fillStyle = '#5a5f6b';
        ctx.fillRect(-20, GROUND_Y, W + 40, 16);
        ctx.fillStyle = '#3f434d';
        ctx.fillRect(-20, GROUND_Y + 12, W + 40, 8);
        // красная кромка пола (как в Марио-замке)
        ctx.fillStyle = '#e0483f';
        for (let xx = -20; xx < W + 20; xx += 22) ctx.fillRect(xx, GROUND_Y, 11, 6);
        // люк-створки
        if (st.trapOpen > 0) {
          ctx.clearRect(trapX, GROUND_Y, trapW, 22);
          const lava2 = ctx.createLinearGradient(0, GROUND_Y, 0, H);
          lava2.addColorStop(0, '#3a0d06'); lava2.addColorStop(1, '#e0483f');
          ctx.fillStyle = lava2; ctx.fillRect(trapX, GROUND_Y, trapW, H - GROUND_Y);
          const half = trapW / 2;
          const slide = st.trapOpen * (half + 6);
          ctx.fillStyle = '#5a5f6b';
          ctx.fillRect(trapX - slide, GROUND_Y, half, 20);
          ctx.fillRect(trapX + half + slide, GROUND_Y, half, 20);
        }

        // ----- Василиск -----
        if (b.falling && st.trapOpen > 0.35) {
          ctx.save();
          const cx = bossDrawX + BOSS_W / 2, cy = bossBottom - BOSS_H / 2 + b.fallY;
          ctx.translate(cx, cy); ctx.rotate(b.angle);
          drawImgFlip(imgs.current.boss, -BOSS_W / 2, -BOSS_H / 2, BOSS_W, BOSS_H, true);
          ctx.restore();
        } else if (!st.won || b.fallY === 0) {
          // приседание чуть сжимает
          const crouch = b.state === 'crouch' ? 0.86 : 1;
          const dh = BOSS_H * crouch;
          drawImgFlip(imgs.current.boss, bossDrawX, bossBottom - dh, BOSS_W, dh, true); // flip: смотрит влево
        }

        // ----- рычаг (позади босса) -----
        ctx.save();
        ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 6; ctx.lineCap = 'round';
        const lvX = LEVER_X + 20, lvY = GROUND_Y;
        // база
        ctx.fillStyle = '#7a5a2a'; ctx.fillRect(lvX - 10, lvY - 14, 20, 14);
        // ручка (наклон при активации)
        const ang = -0.9 + st.lever * 1.8;
        ctx.beginPath(); ctx.moveTo(lvX, lvY - 10);
        ctx.lineTo(lvX + Math.sin(ang) * 40, lvY - 10 - Math.cos(ang) * 40);
        ctx.stroke();
        ctx.fillStyle = '#e0483f';
        ctx.beginPath();
        ctx.arc(lvX + Math.sin(ang) * 40, lvY - 10 - Math.cos(ang) * 40, 8, 0, 7);
        ctx.fill();
        // подсказка «дёрни рычаг»
        if (!st.won && !(st.greedy && st.greedy.leverPulled)) {
          ctx.fillStyle = 'rgba(255,224,138,' + (0.55 + 0.35 * Math.sin(t / 200)) + ')';
          ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(tRef.current('bmg.lever'), lvX, lvY - 60);
        }
        ctx.restore();

        // ----- сундук (после победы) -----
        if (st.chestUp > 0) {
          const cw = 120, ch = 120;
          const cxx = BOSS_X + BOSS_W / 2 - cw / 2;
          const cyy = GROUND_Y - ch * st.chestUp + 8;
          // сияние
          ctx.save();
          const gl = ctx.createRadialGradient(cxx + cw / 2, cyy + ch / 2, 4, cxx + cw / 2, cyy + ch / 2, 90);
          gl.addColorStop(0, 'rgba(255,224,138,0.5)'); gl.addColorStop(1, 'rgba(255,224,138,0)');
          ctx.fillStyle = gl; ctx.fillRect(cxx - 40, cyy - 40, cw + 80, ch + 80);
          ctx.restore();
          if (imgs.current.chest.complete) ctx.drawImage(imgs.current.chest, cxx, cyy, cw, ch);
        }

        // ----- файрболы -----
        for (const f of st.fires) {
          if (f.x < -50) continue;
          const gr = ctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, FIRE_R);
          gr.addColorStop(0, '#fff2a0'); gr.addColorStop(0.5, '#ff8a2a'); gr.addColorStop(1, '#e0483f');
          ctx.fillStyle = gr;
          ctx.beginPath(); ctx.arc(f.x, f.y, FIRE_R, 0, 7); ctx.fill();
        }

        // ----- рыцарь ----- (в «жадном» финале рыцарь освобождается и исчезает)
        const k = st.knight;
        if (st.knightGone) {
          // рыцарь исчез — рисуем только инструкцию для игрока-Василиска
        } else if (st.greedy && st.greedy.phase === 'speak') {
          // Рыцарь благодарит игрока и растворяется: реплика в окошке + фейд.
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - st.knightFade);
          drawImgFlip(imgs.current.knight, k.x, k.y, KNIGHT_W, KNIGHT_H, false);
          ctx.restore();
          // облачко реплики над рыцарем
          const say = tRef.current('bmg.knightThanks');
          ctx.save();
          ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'left';
          const tw = ctx.measureText(say).width;
          let bx = k.x - 20, by = k.y - 58;
          if (bx + tw + 24 > W) bx = W - tw - 26;
          if (bx < 6) bx = 6;
          ctx.globalAlpha = Math.max(0, 1 - st.knightFade * 0.7);
          ctx.fillStyle = 'rgba(20,14,32,0.92)';
          ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 2;
          const bw = tw + 22, bh = 34;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 8);
          else ctx.rect(bx, by, bw, bh);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#ffe08a';
          ctx.fillText(say, bx + 11, by + 22);
          ctx.restore();
        } else {
        // Обвес HydraNFT: изумрудно-золотая аура вокруг рыцаря-героя. Яркость
        // и радиус растут с тем, насколько одет герой (gearScale).
        if (hasHydraGear) {
          const cx = k.x + KNIGHT_W / 2, cy = k.y + KNIGHT_H / 2;
          const pulse = 0.55 + 0.25 * Math.sin(t / 160);
          const gi = 0.4 + 0.6 * gearScale;                 // интенсивность обвеса
          const rad = KNIGHT_W * (0.95 + 0.4 * gearScale);
          const au = ctx.createRadialGradient(cx, cy, 6, cx, cy, rad);
          au.addColorStop(0, 'rgba(120,255,190,' + (0.42 * pulse * gi) + ')');
          au.addColorStop(0.55, 'rgba(255,224,138,' + (0.28 * pulse * gi) + ')');
          au.addColorStop(1, 'rgba(120,255,190,0)');
          ctx.save();
          ctx.fillStyle = au;
          ctx.beginPath(); ctx.arc(cx, cy, rad, 0, 7); ctx.fill();
          ctx.restore();
        }
        ctx.save();
        if (k.hurt > 0 && Math.floor(t / 80) % 2 === 0) ctx.globalAlpha = 0.4;
        drawImgFlip(imgs.current.knight, k.x, k.y, KNIGHT_W, KNIGHT_H, k.face < 0);
        ctx.restore();
        }

        // Подсказку «дёрни рычаг» вверху НЕ пишем — игрок сам должен догадаться
        // (Olegka STAGE 2026-08-18). Рычаг подписан у самого себя («РЫЧАГ»),
        // этого достаточно, чтобы сообразить.

        // ----- HUD жизни ----- (в «жадном» финале жизней у Василиска нет)
        if (!st.greedy) {
        ctx.font = '20px sans-serif'; ctx.textAlign = 'left';
        let hs = '';
        for (let i = 0; i < st.lives; i++) hs += '❤️';
        ctx.fillText(hs, 12, 28);
        // ----- HUD энергия (авто-схватка: «теряет энергию») -----
        if (st.auto) {
          const ew = 156, eh = 12, ex = 12, ey = 40;
          const en = Math.max(0, Math.min(1, st.auto.energy));
          const col = en > 0.5 ? '#5fe08a' : en > 0.22 ? '#ffd34a' : '#e0483f';
          ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(ex - 2, ey - 2, ew + 4, eh + 4);
          ctx.fillStyle = '#2a2f3a'; ctx.fillRect(ex, ey, ew, eh);
          ctx.fillStyle = col; ctx.fillRect(ex, ey, ew * en, eh);
          ctx.font = 'bold 12px sans-serif'; ctx.fillStyle = '#dfe4ee'; ctx.textAlign = 'left';
          ctx.fillText(tRef.current('bmg.energy'), ex + ew + 8, ey + 11);
          if (en <= 0.2 && st.auto.phase !== 'run' && !st.won) {
            ctx.fillStyle = 'rgba(255,120,90,' + (0.6 + 0.4 * Math.sin(t / 120)) + ')';
            ctx.font = 'bold 15px sans-serif';
            ctx.fillText(tRef.current('bmg.onTheEdge'), ex, ey + 32);
          }
        }
        if (hasHydraGear) {
          ctx.font = 'bold 14px sans-serif';
          ctx.fillStyle = '#8effc0';
          ctx.fillText(tRef.current('bmg.gearHud', { hydra }) + (relikt ? tRef.current('bmg.gearReliktSuffix') : ''), 12, st.auto ? 84 : 52);
        }
        } // конец HUD (скрыт в «жадном» финале)
      }

      ctx.restore();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Кнопки управления (мышь/тач)
  const hold = (key, val) => (e) => { e.preventDefault(); input.current[key] = val; };
  const tapJump = (e) => { e.preventDefault(); input.current.jump = true; setTimeout(() => { input.current.jump = false; }, 130); };

  // В режиме «на ставку» закрытие = сдача (добыча сгорает); фон не закрывает окно
  // случайным тапом. В обычном режиме — просто закрыть.
  const forfeit = () => { if (staked) (onLose || onClose)(); else onClose(); };

  // После поражения в режиме «на ставку» сразу передаём управление Хранителю
  // Сокровищ — он показывает кат-сцену с могилкой рыцаря. Свой промежуточный
  // экран поражения не показываем, чтобы кат-сцена открывалась сразу (Olegka
  // STAGE 2026-08-17).
  const lostFiredRef = useRef(false);
  useEffect(() => {
    if (phase === 'lost' && staked && onLose && !lostFiredRef.current) {
      lostFiredRef.current = true;
      onLose({ knightDied: true });
    }
  }, [phase, staked, onLose]);

  // Музыкальные вставки итога боя (Olegka STAGE 2026-08-18): победа — фанфары,
  // поражение — печальный мотив. В свободном (не quest) режиме победа = уезд в
  // закат, поэтому вслед за фанфарами подключаем романтическую мелодию.
  useEffect(() => {
    if (phase === 'won') {
      playVictoryFanfare();
      if (!staked) {
        const t = setTimeout(() => startSunsetRomance(), 1700);
        return () => { clearTimeout(t); stopSunsetRomance(); };
      }
    } else if (phase === 'lost' && !staked) {
      // в quest-режиме поражение проигрывается в кат-сцене могилы (BankBasiliskPanel)
      playDefeatMusic();
    }
  }, [phase, staked]);

  // Вернуться из секретной комнаты обратно к схватке с Василиском — выбор «за
  // любовь незнакомки»: рыцарь продолжает бой.
  const resumeFromSecret = () => {
    input.current.left = false; input.current.right = false; input.current.jump = false;
    if (g.current) g.current.leftJumps = 0;
    phaseRef.current = 'playing'; setPhase('playing');
  };

  // Выбор «забрать сокровища сейчас» (жадность) — рыцарь освобождается и исчезает,
  // а игрок сам становится Василиском. Никаких жизней/огня: доковылять до рычага,
  // дёрнуть его и спрыгнуть в пекло (Olegka STAGE 2026-08-18).
  const startGreedy = () => {
    input.current.left = false; input.current.right = false; input.current.jump = false;
    const st = g.current;
    if (st) {
      st.greedy = { phase: 'speak', t: 0, leverPulled: false, fired: false };
      st.knightGone = false; st.knightFade = 0;
      st.fires = [];
      st.won = false; st.lost = false;
      st.lever = 0; st.trapOpen = 0; st.chestUp = 0;
      const b = st.boss;
      b.x = BOSS_X; b.jumpY = 0; b.vy = 0; b.onGround = true;
      b.state = 'idle'; b.falling = false; b.fallY = 0; b.angle = 0;
    }
    phaseRef.current = 'playing'; setPhase('playing');
  };

  // Василиск спрыгнул в пекло — «жадный» финал. Отдаём исход Хранителю Сокровищ
  // (потеря добычи + кат-сцена «Не будь жадным»). Если onGreedy не передан —
  // деградируем в обычное поражение.
  const greedyFiredRef = useRef(false);
  useEffect(() => {
    if (phase === 'greedyEnd' && !greedyFiredRef.current) {
      greedyFiredRef.current = true;
      playDefeatMusic();
      if (onGreedy) onGreedy();
      else (onLose || onClose)?.({ knightDied: true });
    }
  }, [phase, onGreedy, onLose]);

  return (
    <div className="bmg-overlay" onClick={staked ? undefined : onClose}>
      <div className="bmg-wrap" onClick={(e) => e.stopPropagation()}>
        <button className="bmg-close" onClick={forfeit}>✕</button>
        <div className={`bmg-stage ${phase === 'intro' ? 'bmg-stage--intro' : ''} ${(phase === 'won' || phase === 'lost' || phase === 'secret') ? 'bmg-stage--cinema' : ''}`}>
          <canvas ref={canvasRef} width={W} height={H} className="bmg-canvas" />

          {phase === 'intro' && (
            <div className="bmg-modal bmg-modal--intro bmg-modal--cave">
              <img className="bmg-intro-boss" src="/assets/basilisk-angry-3heads.png" alt={t('bmg.bossAlt')} />
              <div className="bmg-modal__title">{t('bmg.awoke')}</div>
              <div className="bmg-modal__text bmg-modal__text--wide">
                {predetermined && (
                  <p>
                    <span dangerouslySetInnerHTML={{ __html: t('bmg.outcomeGear') }} />{' '}
                    <b style={{ color: winPct >= 50 ? '#8effc0' : '#ffae6b' }}>
                      {t('bmg.chance', { winPct })}
                    </b>
                    {winPct < 50 && (
                      <> <span style={{ color: '#ffae6b' }}>{t('bmg.boostHint')}</span></>
                    )}
                  </p>
                )}
                <p>
                  {hasHydraGear ? (
                    <b style={{ color: '#8effc0' }}>{t('bmg.knightGeared', { gear: `${hydra}/12${relikt ? t('bmg.gearReliktSuffix') : ''}` })}</b>
                  ) : (
                    <b style={{ color: '#ffae6b' }}>{t('bmg.knightBare')}</b>
                  )}
                </p>
                {staked && <p><b>{t('bmg.stakeWarn')}</b></p>}
              </div>

              {predetermined ? (
                <>
                  <div className="bmg-modal__hint">{t('bmg.chooseHow')}</div>
                  <div className="bmg-modal__row bmg-choice">
                    <button className="bmg-btn" onClick={() => start('auto')}>{t('bmg.autoBattle')}</button>
                    <button className="bmg-btn bmg-btn--ghost" onClick={() => start('manual')}>{t('bmg.manual')}</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="bmg-modal__hint">{t('bmg.controlsHint')}</div>
                  <button className="bmg-btn" onClick={() => start('manual')}>{t('bmg.play')}</button>
                </>
              )}
            </div>
          )}
          {phase === 'secret' && (
            <div className="bmg-modal bmg-modal--cinema bmg-modal--secret">
              <div className="bmg-cutscene bmg-cutscene--secret">
                <img className="bmg-cutscene__img" src="/assets/secret-gold-room.png" alt="" />
                <div className="bmg-cutscene__cap">
                  {t('bmg.secretCap')}
                </div>
              </div>
              <div className="bmg-modal__row bmg-choice">
                <button className="bmg-btn" onClick={resumeFromSecret}>{t('bmg.forLove')}</button>
                <button className="bmg-btn bmg-btn--ghost" onClick={startGreedy}>{t('bmg.takeGold')}</button>
              </div>
            </div>
          )}
          {phase === 'won' && (
            <div className="bmg-modal bmg-modal--cinema">
              <div className="bmg-cutscene">
                {/* В квесте (staked) кат-сцену «уезд с незнакомкой» показываем ТОЛЬКО
                    один раз — когда рыцарь уже вернулся в заставку и забирает
                    сокровища (BankBasiliskPanel → cutscene 'ride'). Здесь, сразу
                    после победы над Василиском, показываем только сундук, без
                    дубля уезда (Olegka STAGE 2026-08-17). */}
                <img className="bmg-cutscene__img" src={staked ? '/assets/treasure-chest.png' : '/assets/basilisk-ending-win.png'} alt="" />
                <div className="bmg-cutscene__cap">{staked
                  ? t('bmg.winCapStaked')
                  : t('bmg.winCapFree')}</div>
              </div>
              <div className="bmg-modal__title bmg-win">{t('bmg.victory')}</div>
              {staked ? (
                <button className="bmg-btn" onClick={onWin}>{t('bmg.escapeLoot')}</button>
              ) : (
                <div className="bmg-modal__row">
                  <button className="bmg-btn bmg-btn--ghost" onClick={() => start('manual')}>{t('bmg.again')}</button>
                  <button className="bmg-btn" onClick={onClose}>{t('bmg.claim')}</button>
                </div>
              )}
            </div>
          )}
          {phase === 'lost' && !staked && (
            <div className="bmg-modal bmg-modal--cinema">
              <div className="bmg-cutscene">
                <img className="bmg-cutscene__img" src="/assets/basilisk-ending-rip.png" alt="" />
                <div className="bmg-cutscene__cap">{t('bmg.loseCap')}</div>
              </div>
              <div className="bmg-modal__title bmg-lose">{t('bmg.defeat')}</div>
              <div className="bmg-modal__text">
                {t('bmg.loseText')}
                {staked ? t('bmg.loseTextStaked') : t('bmg.loseTextFree')}
              </div>
              {staked ? (
                <button className="bmg-btn" onClick={() => onLose({ knightDied: true })}>{t('bmg.leaveEmpty')}</button>
              ) : (
                <button className="bmg-btn" onClick={() => start('manual')}>{t('bmg.again')}</button>
              )}
            </div>
          )}
        </div>

        {phase === 'playing' && mode === 'manual' && (
          <div className="bmg-controls">
            <div className="bmg-dpad">
              <button className="bmg-ctl"
                onPointerDown={hold('left', true)} onPointerUp={hold('left', false)}
                onPointerLeave={hold('left', false)} onPointerCancel={hold('left', false)}>◀</button>
              <button className="bmg-ctl"
                onPointerDown={hold('right', true)} onPointerUp={hold('right', false)}
                onPointerLeave={hold('right', false)} onPointerCancel={hold('right', false)}>▶</button>
            </div>
            <button className="bmg-ctl bmg-ctl--jump" onPointerDown={tapJump}>⤴</button>
          </div>
        )}
      </div>
    </div>
  );
}
