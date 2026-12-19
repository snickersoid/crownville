/*  Game — логика и отрисовка «Яиц Василиска» по канону механики ИМ-02.
 *
 *  Время идёт «полутактами»: такт T делится на 4, у каждого лотка своя фаза.
 *  Яйца одного лотка сдвигаются раз в такт, лотки звучат по очереди — как на оригинальной консоли.
 *  Лоток: 5 шагов (0..4), после шага 4 яйцо падает — в корзину или на пол.
 */
(function (global) {
  'use strict';

  const W = 800, H = 500;
  const INK = '#1f241d';
  const FONT = '"Russo One", "Arial Black", system-ui, sans-serif';
  const STEPS = 5;

  // ---------------------------------------------------------------- геометрия сцены
  // 0 — верх-лево, 1 — низ-лево, 2 — верх-право, 3 — низ-право
  const TRAYS = [
    { a: { x: 118, y: 174 }, b: { x: 318, y: 238 }, perch: { x: 78, y: 170 },  flip: false, floorX: 300 },
    { a: { x: 118, y: 324 }, b: { x: 318, y: 388 }, perch: { x: 78, y: 320 },  flip: false, floorX: 300 },
    { a: { x: 682, y: 174 }, b: { x: 482, y: 238 }, perch: { x: 722, y: 170 }, flip: true,  floorX: 500 },
    { a: { x: 682, y: 324 }, b: { x: 482, y: 388 }, perch: { x: 722, y: 320 }, flip: true,  floorX: 500 },
  ];
  const CATCHER = { x: 400, y: 478 };
  const WIN = { x: 150, y: 6, clip: { x: 160, y: 16, w: 104, h: 68 }, anchor: { x: 212, y: 86 } };
  const FLOOR_Y = 488;
  const MISS_X = [625, 680, 735], MISS_Y = 440;
  const DIG = { x: 650, y: 8, w: 28, h: 44, gap: 7 };

  const SEGMAP = {
    ' ': '', '-': 'g',
    0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc',
    5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcfgd',
  };

  function eggPoint(tray, pos) {
    const T = TRAYS[tray];
    const k = 0.1 + 0.2 * pos;
    return { x: T.a.x + (T.b.x - T.a.x) * k, y: T.a.y + (T.b.y - T.a.y) * k - 19 };
  }
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------- состояние
  const S = {
    mode: 'clock',          // clock | start | play | miss | pause | over
    modeT: 0,
    game: 'A',
    score: 0,
    halves: 0,              // штраф в половинках: 2 = целый, 6 = конец игры
    eggs: [],               // { tray, pos }
    catcher: 0,
    sub: 0,
    acc: 0,
    T: 720,
    targetT: 720,
    lift: [-1e9, -1e9, -1e9, -1e9],
    watcher: { on: false, p: 0, timer: 2500 },
    miss: null,
    bonusAt: -1e9,
    demoTimer: 1500,
    best: 0,
    spawned: 0,             // яиц скатилось за партию (золотые — по списку сервера, см. GOLD-SRV)
    gold: 0,                // золотых поймано за партию
    goldAt: -1e9,
  };
  // GOLD-SRV (Олег 24.11): какие яйца золотые, решает сервер (Game.goldOf от bank.js, ~1 из 60, до 10 в сутки).
  // Без входа (демо) — просто случайно 1 из 60, первое не раньше 60-го.
  const GOLD_EVERY = 60;
  const GOLD_FROM = 60;
  let now = 0;

  let canvas, ctx, scale = 1;
  let staticLayer = null, overlay = null, staticVersion = -1, dirty = true;

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, String(val));
    } catch (e) { /* приватный режим */ }
    return null;
  }

  function setMode(m) { S.mode = m; S.modeT = now; }

  // ---------------------------------------------------------------- темп
  /** Ускорение каждые 25 очков; на каждой новой сотне — лёгкий откат. */
  function tempo() {
    const base = S.game === 'A' ? 720 : 580;
    const hundreds = Math.floor(S.score / 100);
    const steps = Math.floor((S.score % 100) / 25);
    return Math.max(250, base * Math.pow(0.9, hundreds) * Math.pow(0.955, steps));
  }

  // ---------------------------------------------------------------- ход игры
  function start(game) {
    S.game = game;
    S.score = 0;
    S.halves = 0;
    S.eggs = [];
    S.spawned = 0;
    S.gold = 0;
    if (Game.onStart) Game.onStart(game);
    S.sub = 0;
    S.acc = 0;
    S.T = S.targetT = tempo();
    S.miss = null;
    S.watcher.on = false;
    S.watcher.timer = rand(3000, 6000);
    setMode('start');
    Snd.start();
  }

  function nextMove(tray, s) {
    const d = (tray - (s % 4) + 4) % 4;
    return s + (d === 0 ? 4 : d);
  }

  function trySpawn(k) {
    const s = S.sub;
    if (S.eggs.some((e) => e.tray === k && e.pos <= 1)) return;

    const active = new Set(S.eggs.map((e) => e.tray));
    const maxTrays = S.game === 'A' ? 3 : 4;
    if (!active.has(k) && active.size >= maxTrays) return;

    const cap = S.game === 'A' ? Math.min(6, 2 + Math.floor(S.score / 40)) : Math.min(8, 3 + Math.floor(S.score / 35));
    if (S.eggs.length >= cap) return;

    // Падения разных яиц не должны совпадать: ловец успевает перебежать.
    const subDur = S.T / 4;
    const minGap = Math.max(2, Math.ceil(280 / subDur));
    const fall = s + 4 + (STEPS - 1) * 4;
    for (const e of S.eggs) {
      const f = nextMove(e.tray, s) + (STEPS - 1 - e.pos) * 4;
      if (Math.abs(f - fall) < minGap) return;
    }

    const p = S.eggs.length === 0 ? 1
      : (S.game === 'A' ? 0.22 : 0.3) + Math.min(S.score, 400) * 0.0006;
    if (Math.random() > p) return;

    S.spawned++;
    const srv = Game.goldOf ? Game.goldOf(S.spawned) : null;   // true/false — решил сервер, null — сервера нет
    S.eggs.push({ tray: k, pos: 0, gold: srv !== null ? !!srv : (S.spawned >= GOLD_FROM && Math.random() < 1 / GOLD_EVERY) });
    S.lift[k] = now;
  }

  function subtick() {
    const k = S.sub % 4;
    let moved = false, fell = -1, gold = false;
    for (let i = 0; i < S.eggs.length; i++) {
      const e = S.eggs[i];
      if (e.tray !== k) continue;
      e.pos++;
      moved = true;
      if (e.pos >= STEPS) fell = i;
    }
    if (fell >= 0) {
      gold = !!S.eggs[fell].gold;
      S.eggs.splice(fell, 1);
      if (S.catcher === k) {
        catchEgg(gold);
      } else {
        S.sub++;
        breakEgg(k, gold);
        return;
      }
    } else if (moved) {
      Snd.lane(k);
    }
    trySpawn(k);
    S.T += (S.targetT - S.T) * 0.08;
    S.sub++;
  }

  function catchEgg(gold) {
    S.score = (S.score + 1) % 1000;
    Snd.catch();
    if (gold) { S.gold++; S.goldAt = now; Snd.fanfare(); }
    if (Game.onCatch) Game.onCatch(!!gold);
    if (S.score === 200 || S.score === 500) {
      S.halves = 0;
      S.bonusAt = now;
      Snd.fanfare();
    }
    S.targetT = tempo();
  }

  function breakEgg(k, gold) {
    const half = S.watcher.p > 0.5;
    S.halves = Math.min(6, S.halves + (half ? 1 : 2));
    S.miss = { tray: k, half, gold: !!gold, dur: half ? 2200 : 1400 };
    setMode('miss');
    Snd.crash();
    if (half) Snd.hatch();
    if (Game.onPenalty) Game.onPenalty(half, k);
  }

  function gameOver() {
    setMode('over');
    Snd.over();
    if (Game.onOver) Game.onOver();
    if (S.score > S.best) { S.best = S.score; store('bsk-eggs-best', S.best); }
  }

  function update(dt) {
    const w = S.watcher;
    if (S.mode === 'play' || S.mode === 'clock') {
      w.timer -= dt;
      if (w.timer <= 0) {
        w.on = !w.on;
        w.timer = w.on ? rand(2500, 5500) : rand(4500, 11000);
      }
    }
    const target = w.on ? 1 : 0;
    const step = dt / 320;
    w.p = w.p < target ? Math.min(target, w.p + step) : Math.max(target, w.p - step);

    switch (S.mode) {
      case 'start':
        if (now - S.modeT > 1000) { setMode('play'); S.acc = 0; }
        break;
      case 'play': {
        S.acc += dt;
        let guard = 0;
        while (S.mode === 'play' && S.acc >= S.T / 4 && guard++ < 8) {
          S.acc -= S.T / 4;
          subtick();
        }
        break;
      }
      case 'miss':
        if (now - S.modeT > S.miss.dur) {
          S.eggs = [];
          S.miss = null;
          S.acc = 0;
          if (S.halves >= 6) gameOver(); else setMode('play');
        }
        break;
      case 'clock':
        S.demoTimer -= dt;
        if (S.demoTimer <= 0) {
          S.demoTimer = rand(1400, 2800);
          S.catcher = (Math.random() * 4) | 0;
        }
        break;
    }
  }

  // ---------------------------------------------------------------- отрисовка
  function makeLayer() {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const x = c.getContext('2d');
    x.setTransform(scale, 0, 0, scale, 0, 0);
    return { c, x };
  }

  function buildStatic() {
    const { c, x } = makeLayer();
    Sprites.draw(x, 'background', 0, 0);
    Sprites.draw(x, 'window', WIN.x, WIN.y);
    for (let i = 0; i < 4; i++) {
      const T = TRAYS[i];
      Sprites.draw(x, 'perch', T.perch.x, T.perch.y, { flip: T.flip });
      const L = T.flip ? T.b : T.a, R = T.flip ? T.a : T.b;
      Sprites.draw(x, 'tray', L.x, L.y, {
        rot: Math.atan2(R.y - L.y, R.x - L.x),
        len: Math.hypot(R.x - L.x, R.y - L.y),
      });
      // «погасшие сегменты» — призраки всех позиций яиц, как на ЖК
      for (let p = 0; p < STEPS; p++) {
        const e = eggPoint(i, p);
        Sprites.draw(x, 'egg', e.x, e.y, { rot: p * 1.1 * (T.flip ? -1 : 1), ghost: true, alpha: 0.07 });
      }
    }
    staticLayer = c;

    const ov = makeLayer();
    const o = ov.x;
    const glare = o.createLinearGradient(0, 0, W * 0.6, H);
    glare.addColorStop(0, 'rgba(255,255,255,.16)');
    glare.addColorStop(0.35, 'rgba(255,255,255,.03)');
    glare.addColorStop(0.36, 'rgba(255,255,255,0)');
    o.fillStyle = glare; o.fillRect(0, 0, W, H);
    const vig = o.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.62);
    vig.addColorStop(0, 'rgba(30,20,10,0)'); vig.addColorStop(1, 'rgba(30,20,10,.28)');
    o.fillStyle = vig; o.fillRect(0, 0, W, H);
    o.fillStyle = 'rgba(0,0,0,.035)';
    for (let y = 0; y < H; y += 3) o.fillRect(0, y, W, 1);
    overlay = ov.c;

    staticVersion = Sprites.version;
    dirty = false;
  }

  function lit(c, on) { c.globalAlpha = on ? 1 : 0.075; }

  function text(c, str, x, y, on, size, align) {
    c.font = `${size || 15}px ${FONT}`;
    c.textAlign = align || 'center';
    c.textBaseline = 'middle';
    c.fillStyle = INK;
    lit(c, on);
    c.fillText(str, x, y);
    c.globalAlpha = 1;
  }

  function digit(c, x, y, w, h, ch) {
    const t = w * 0.2, g = t * 0.16;
    const on = SEGMAP[ch] || '';
    const hs = (cy) => [[x + t / 2 + g, cy], [x + t + g, cy - t / 2], [x + w - t - g, cy - t / 2], [x + w - t / 2 - g, cy], [x + w - t - g, cy + t / 2], [x + t + g, cy + t / 2]];
    const vs = (cx, y0, y1) => [[cx, y0 + g], [cx + t / 2, y0 + t / 2 + g], [cx + t / 2, y1 - t / 2 - g], [cx, y1 - g], [cx - t / 2, y1 - t / 2 - g], [cx - t / 2, y0 + t / 2 + g]];
    const segs = {
      a: hs(y + t / 2), g: hs(y + h / 2), d: hs(y + h - t / 2),
      f: vs(x + t / 2, y + t / 2, y + h / 2), b: vs(x + w - t / 2, y + t / 2, y + h / 2),
      e: vs(x + t / 2, y + h / 2, y + h - t / 2), c: vs(x + w - t / 2, y + h / 2, y + h - t / 2),
    };
    c.save();
    c.translate(x + w / 2, y + h / 2);
    c.transform(1, 0, -0.09, 1, 0, 0);
    c.translate(-(x + w / 2), -(y + h / 2));
    c.fillStyle = INK;
    for (const k of 'abcdefg') {
      lit(c, on.includes(k));
      c.beginPath();
      segs[k].forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
      c.closePath();
      c.fill();
    }
    c.restore();
    c.globalAlpha = 1;
  }

  function digits(c, str, colon) {
    for (let i = 0; i < 4; i++) {
      digit(c, DIG.x + i * (DIG.w + DIG.gap), DIG.y, DIG.w, DIG.h, str[i] || ' ');
    }
    const cx = DIG.x + 2 * DIG.w + DIG.gap * 1.5 - 2;
    c.fillStyle = INK;
    lit(c, colon);
    c.fillRect(cx - 2.5, DIG.y + DIG.h * 0.3, 5, 5);
    c.fillRect(cx - 4, DIG.y + DIG.h * 0.66, 5, 5);
    c.globalAlpha = 1;
  }

  function speaker(c, x, y, on) {
    c.fillStyle = INK;
    c.strokeStyle = INK;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x - 9, y - 4); c.lineTo(x - 4, y - 4); c.lineTo(x + 2, y - 9);
    c.lineTo(x + 2, y + 9); c.lineTo(x - 4, y + 4); c.lineTo(x - 9, y + 4);
    c.closePath(); c.fill();
    c.beginPath();
    if (on) {
      c.arc(x + 4, y, 5, -0.9, 0.9);
      c.moveTo(x + 7.5, y - 8.5); c.arc(x + 4, y, 9.5, -1.0, 1.0);
    } else {
      c.moveTo(x + 6, y - 5); c.lineTo(x + 14, y + 5);
      c.moveTo(x + 14, y - 5); c.lineTo(x + 6, y + 5);
    }
    c.stroke();
  }

  function render() {
    if (dirty || staticVersion !== Sprites.version || !staticLayer) buildStatic();
    const c = ctx;
    const t = now / 1000;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(staticLayer, 0, 0);
    c.setTransform(scale, 0, 0, scale, 0, 0);

    const all = S.mode === 'start';
    const inGame = S.mode !== 'clock';

    // наблюдатель выглядывает из окна
    c.save();
    c.beginPath();
    c.rect(WIN.clip.x, WIN.clip.y, WIN.clip.w, WIN.clip.h);
    c.clip();
    const wp = all ? 1 : S.watcher.p;
    const ease = wp * wp * (3 - 2 * wp);
    if (ease > 0.01) Sprites.draw(c, 'watcher', WIN.anchor.x, WIN.anchor.y + (1 - ease) * 70, { t });
    c.restore();

    // василиски: приподнимаются, когда сносят яйцо
    for (let i = 0; i < 4; i++) {
      const T = TRAYS[i];
      const k = (now - S.lift[i]) / 460;
      const lift = k >= 0 && k < 1 ? Math.sin(k * Math.PI) : 0;
      const art = Sprites.has('basilisk');
      Sprites.drawBasilisk(c, i, T.perch.x, T.perch.y + (art ? 20 : 0), { flip: T.flip, t, lift, scale: art ? 1.1 : 0.9 });
    }

    // яйца
    if (all) {
      for (let i = 0; i < 4; i++) for (let p = 0; p < STEPS; p++) drawEgg(c, i, p);
    } else {
      for (const e of S.eggs) drawEgg(c, e.tray, e.pos, e.gold);
    }

    // ловец
    Sprites.drawCatcher(c, S.catcher, CATCHER.x, CATCHER.y, { t, eggs: inGame ? Math.min(3, S.score) : 2 });

    // промах: яйцо падает, разбивается, при выглянувшем наблюдателе убегает вылупыш
    if (S.mode === 'miss' && S.miss) drawMiss(c, t);

    drawHud(c, all);

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(overlay, 0, 0);
  }

  function drawEgg(c, tray, pos, gold) {
    const p = eggPoint(tray, pos);
    const o = { rot: pos * 1.1 * (TRAYS[tray].flip ? -1 : 1) };
    if (gold) { goldGlow(c, p.x, p.y); drawGold(c, p.x, p.y, o); return; }
    Sprites.draw(c, 'egg', p.x, p.y, o);
  }

  /** Золотое яйцо: своя картинка egg_gold, без неё — обычное с золотым сиянием. */
  function drawGold(c, x, y, o) {
    Sprites.draw(c, Sprites.has('egg_gold') ? 'egg_gold' : 'egg', x, y, Object.assign({ box: 'egg' }, o));
  }
  function goldGlow(c, x, y) {
    const r = 26 + Math.sin(now / 160) * 3;
    const g = c.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, 'rgba(255,214,90,.75)');
    g.addColorStop(1, 'rgba(255,214,90,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }

  function drawMiss(c, t) {
    const m = S.miss;
    const T = TRAYS[m.tray];
    const e = now - S.modeT;
    const fx = T.floorX;
    if (e < 260) {
      const k = e / 260;
      const sy = T.b.y - 17, ey = FLOOR_Y - 14;
      const ex = T.b.x + (fx - T.b.x) * k, eY = sy + (ey - sy) * k * k;
      if (m.gold) drawGold(c, ex, eY, { rot: k * 4 }); else Sprites.draw(c, 'egg', ex, eY, { rot: k * 4 });
      return;
    }
    Sprites.draw(c, 'egg_broken', fx, FLOOR_Y, {});
    if (m.half && e > 520) {
      const k = Math.min(1, (e - 520) / 1500);
      const dir = T.flip ? 1 : -1;
      const hop = Sprites.has('hatchling') ? Math.abs(Math.sin(e / 70)) * 6 : 0;
      Sprites.draw(c, 'hatchling', fx + dir * k * 380, FLOOR_Y - hop, { flip: dir < 0, run: e / 45, t, variant: m.tray });
    }
  }

  function drawHud(c, all) {
    const inGame = S.mode !== 'clock';
    const clockish = S.mode === 'clock' || S.mode === 'pause';
    const blink = Math.floor(now / 400) % 2 === 0;

    // режим и звук
    text(c, 'ИГРА А', 322, 24, all || (inGame && S.game === 'A'), 15);
    text(c, 'ИГРА Б', 482, 24, all || (inGame && S.game === 'B'), 15);
    speaker(c, 548, 24, Snd.enabled);

    // табло: очки или часы
    if (all) {
      digits(c, '8888', true);
    } else if (clockish) {
      const d = new Date();
      const h = d.getHours() % 12 || 12;
      const mm = String(d.getMinutes()).padStart(2, '0');
      digits(c, String(h).padStart(2, ' ') + mm, d.getSeconds() % 2 === 0);
      text(c, 'ДП', DIG.x - 10, DIG.y + 10, d.getHours() < 12, 13, 'right');
      text(c, 'ПП', DIG.x - 10, DIG.y + 33, d.getHours() >= 12, 13, 'right');
    } else {
      const over = S.mode === 'over' && now - S.modeT < 4000;
      const bonus = now - S.bonusAt < 1600;
      const show = !(over || bonus) || blink;
      digits(c, show ? String(S.score).padStart(4, ' ') : '    ', false);
    }
    if (!clockish && !all) {
      text(c, 'ДП', DIG.x - 10, DIG.y + 10, false, 13, 'right');
      text(c, 'ПП', DIG.x - 10, DIG.y + 33, false, 13, 'right');
    }

    // золотые яйца за партию (каждое 30-е — золотое)
    if (inGame || all) {
      const fresh = now - S.goldAt < 1600;
      if (fresh || all || S.gold > 0) {
        if (!all) goldGlow(c, 28, 26);
        drawGold(c, 28, 26, { scale: 0.8 });
        if (!fresh || blink) text(c, '× ' + (all ? 8 : S.gold), 48, 27, true, 15, 'left');
      }
    }

    // штрафы: целые горят, половинка мигает
    const full = Math.floor(S.halves / 2);
    const half = S.halves % 2 === 1;
    for (let i = 0; i < 3; i++) {
      const on = all || i < full;
      const isHalf = !all && half && i === full;
      if (on || (isHalf && blink)) {
        Sprites.draw(c, 'miss_icon', MISS_X[i], MISS_Y, {});
      } else {
        Sprites.draw(c, 'miss_icon', MISS_X[i], MISS_Y, { ghost: true, alpha: 0.08 });
      }
    }

    // подсказки в центре
    if (S.mode === 'clock') {
      text(c, 'НАЖМИ «ИГРА А» ИЛИ «ИГРА Б»', 400, 186, blink, 14);
      if (S.best > 0) text(c, 'РЕКОРД ' + S.best, 400, 208, true, 13);
    } else if (S.mode === 'pause') {
      text(c, 'ПАУЗА', 400, 186, true, 18);
      text(c, '«ВРЕМЯ» — ПРОДОЛЖИТЬ', 400, 208, true, 12);
    } else if (S.mode === 'over') {
      text(c, 'ИГРА ОКОНЧЕНА', 400, 186, true, 18);
      text(c, 'РЕКОРД ' + S.best, 400, 208, true, 13);
    }
    // начисление на баланс Basilisk (строку пишет bank.js)
    if (Game.bankLine && (S.mode === 'over' || S.mode === 'pause')) text(c, Game.bankLine, 400, 232, true, 12);
  }

  // ---------------------------------------------------------------- цикл и размеры
  let last = 0;
  function frame(ts) {
    const dt = Math.min(100, last ? ts - last : 16);
    last = ts;
    now = ts;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2.5, global.devicePixelRatio || 1);
    const w = Math.max(160, Math.round(r.width * dpr));
    const h = Math.round(w * H / W);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      scale = w / W;
      dirty = true;
    }
  }

  // ---------------------------------------------------------------- публичное API
  const Game = {
    W, H, TRAYS, state: S,
    onPenalty: null,
    onStart: null,          // (game) — новая партия
    goldOf: null,           // (номер упавшего яйца) → true/false по списку сервера, null — списка нет
    onCatch: null,          // (gold) — яйцо в корзине
    onOver: null,           // партия окончена
    bankLine: '',           // строка о начислении на баланс

    init(cv) {
      canvas = cv;
      ctx = canvas.getContext('2d');
      S.best = parseInt(store('bsk-eggs-best'), 10) || 0;
      Snd.enabled = store('bsk-eggs-sound') !== '0';
      resize();
      if (global.ResizeObserver) new ResizeObserver(resize).observe(canvas);
      global.addEventListener('resize', resize);
      requestAnimationFrame(frame);
    },

    start(game) { start(game); },

    move(pos) {
      if (pos < 0 || pos > 3) return;
      S.catcher = pos;
      if (S.mode === 'clock') S.demoTimer = 4000;
    },

    timeButton() {
      if (S.mode === 'play' || S.mode === 'start') { setMode('pause'); Snd.click(); }
      else if (S.mode === 'pause') { setMode('play'); S.acc = 0; Snd.click(); }
      else if (S.mode === 'over') { setMode('clock'); Snd.click(); }
      else Snd.click();
    },

    toggleSound() {
      Snd.setEnabled(!Snd.enabled);
      store('bsk-eggs-sound', Snd.enabled ? '1' : '0');
    },

    /** Пересобрать фон после замены картинок. */
    invalidate() { dirty = true; },

    /** Точка игрового поля (800×500) → координаты окна браузера. */
    toClient(x, y) {
      const r = canvas.getBoundingClientRect();
      return { x: r.left + (x / W) * r.width, y: r.top + (y / H) * r.height };
    },

    /** Четверть экрана по координатам касания: 0..3. */
    quadrant(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const right = clientX - r.left > r.width / 2;
      const down = clientY - r.top > r.height / 2;
      return (right ? 2 : 0) + (down ? 1 : 0);
    },
  };

  global.Game = Game;
})(window);
