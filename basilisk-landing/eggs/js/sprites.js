/*  Sprites — вся графика «Яиц Василиска».
 *
 *  Любой спрайт подменяется картинкой: путь в js/assets.config.js → Sprites.load().
 *  Пока картинки нет, рисуется процедурная иллюстрация на Canvas (функции в PROC).
 *  Картинка вписывается ровно в прямоугольник BOXES[key]; точка привязки (ax, ay)
 *  задана долями ширины/высоты — именно в неё приходят координаты x, y из игры.
 */
(function (global) {
  'use strict';

  const INK = '#1d1915';
  const TAU = Math.PI * 2;

  const BOXES = {
    background: { w: 800, h: 500, ax: 0,   ay: 0 },
    window:     { w: 124, h: 88,  ax: 0,   ay: 0 },
    perch:      { w: 104, h: 36,  ax: 0.5, ay: 0 },
    tray:       { w: 220, h: 26,  ax: 0,   ay: 0.5 },
    // fit: картинка вписывается с сохранением пропорций (иначе растягивается на весь прямоугольник)
    basilisk:   { w: 96,  h: 104, ax: 0.5, ay: 1,   fit: true },  // лапы по центру низа
    catcher:    { w: 240, h: 280, ax: 0.5, ay: 1,   fit: true },  // ноги по центру низа
    watcher:    { w: 96,  h: 70,  ax: 0.5, ay: 1,   fit: true },
    egg:        { w: 36,  h: 36,  ax: 0.5, ay: 0.5, fit: true },
    egg_broken: { w: 64,  h: 28,  ax: 0.5, ay: 1,   fit: true },
    hatchling:  { w: 44,  h: 44,  ax: 0.5, ay: 1,   fit: true },
    miss_icon:  { w: 40,  h: 40,  ax: 0.5, ay: 0.5, fit: true },
  };

  // Куда смотрит картинка. Игра считает, что спрайт смотрит вправо, и зеркалит правых;
  // картинку «лицом влево» отзеркалит в обратную сторону сама.
  const FACING = Object.assign({}, global.SPRITE_FACING || {});

  // Окраска четырёх василисков: изумрудный, янтарный, аметистовый, лазурный
  const PAL = [
    { body: '#34a36f', light: '#7fd39a', dark: '#1c6a45', belly: '#d4ea94', wing: '#1f5c84', wing2: '#3f8fc0' },
    { body: '#d6902e', light: '#f2c26a', dark: '#8f5714', belly: '#f6e2a0', wing: '#7a2f1a', wing2: '#b4542e' },
    { body: '#8160c9', light: '#b39ae8', dark: '#4b3592', belly: '#e1d3f5', wing: '#226b66', wing2: '#3aa093' },
    { body: '#3f93b6', light: '#86c8e0', dark: '#205e7a', belly: '#c6ecf2', wing: '#7d2738', wing2: '#b0414f' },
  ];

  const images = Object.create(null);

  // ---------------------------------------------------------------- helpers
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function ell(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot || 0, 0, TAU);
  }
  function ink(ctx, w, color) {
    ctx.lineWidth = w;
    ctx.strokeStyle = color || INK;
    ctx.stroke();
  }
  /** Толстая линия с контуром: сначала чёрная, потом цветная поверх. */
  function limb(ctx, a, b, wOut, wIn, color) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineCap = 'round';
    ink(ctx, wOut);
    ink(ctx, wIn, color);
  }
  /** Локоть/колено по двум длинам (простая IK). bend = ±1 — в какую сторону гнуть. */
  function ik(s, h, a, b, bend) {
    const dx = h.x - s.x, dy = h.y - s.y;
    const d = Math.max(1, Math.min(Math.hypot(dx, dy), a + b - 0.5));
    const cosA = (a * a + d * d - b * b) / (2 * a * d);
    const ang = Math.atan2(dy, dx) + bend * Math.acos(Math.max(-1, Math.min(1, cosA)));
    return { x: s.x + Math.cos(ang) * a, y: s.y + Math.sin(ang) * a };
  }
  function crown(ctx, x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x - s, y + s * 0.55);
    ctx.lineTo(x - s, y - s * 0.35);
    ctx.lineTo(x - s * 0.5, y + s * 0.05);
    ctx.lineTo(x, y - s * 0.7);
    ctx.lineTo(x + s * 0.5, y + s * 0.05);
    ctx.lineTo(x + s, y - s * 0.35);
    ctx.lineTo(x + s, y + s * 0.55);
    ctx.closePath();
    ctx.fillStyle = '#e9b93a';
    ctx.fill();
    ink(ctx, Math.max(1, s * 0.16));
  }

  // ---------------------------------------------------------------- процедурные спрайты
  const PROC = {};

  /* Фон: каменная стена башни, гобелен с короной, дощатый пол */
  PROC.background = function (ctx) {
    let g = ctx.createLinearGradient(0, 0, 0, 470);
    g.addColorStop(0, '#efe4c2');
    g.addColorStop(1, '#d4c08e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 800, 470);

    // кладка
    ctx.strokeStyle = 'rgba(96, 70, 34, .13)';
    ctx.lineWidth = 1.5;
    for (let row = 0, y = 0; y < 470; row++, y += 34) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(800, y); ctx.stroke();
      for (let x = (row % 2) * 45; x < 800; x += 90) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 34); ctx.stroke();
      }
    }
    // световое пятно от факелов
    const rg = ctx.createRadialGradient(400, 210, 30, 400, 230, 430);
    rg.addColorStop(0, 'rgba(255, 244, 205, .45)');
    rg.addColorStop(1, 'rgba(90, 55, 20, .2)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 800, 470);

    // гобелен
    ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(362, 44); ctx.lineTo(438, 44); ink(ctx, 5, '#5a3a1c');
    ctx.beginPath();
    ctx.moveTo(370, 46); ctx.lineTo(430, 46); ctx.lineTo(430, 140);
    ctx.lineTo(400, 124); ctx.lineTo(370, 140); ctx.closePath();
    g = ctx.createLinearGradient(370, 0, 430, 0);
    g.addColorStop(0, '#7f141b'); g.addColorStop(0.5, '#b0242c'); g.addColorStop(1, '#7f141b');
    ctx.fillStyle = g; ctx.fill(); ink(ctx, 2.5);
    ctx.beginPath();
    ctx.moveTo(375, 52); ctx.lineTo(425, 52); ctx.lineTo(425, 131); ctx.lineTo(400, 117); ctx.lineTo(375, 131); ctx.closePath();
    ink(ctx, 1.5, '#e2b33c');
    crown(ctx, 400, 82, 15);
    ell(ctx, 400, 103, 5, 6.5); ctx.fillStyle = '#7d4bc0'; ctx.fill(); ink(ctx, 1.2);

    // пол
    g = ctx.createLinearGradient(0, 470, 0, 500);
    g.addColorStop(0, '#7d512b'); g.addColorStop(1, '#4b2e17');
    ctx.fillStyle = g;
    ctx.fillRect(0, 468, 800, 32);
    ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 1.5;
    for (let x = 30; x < 800; x += 64) {
      ctx.beginPath(); ctx.moveTo(x, 470); ctx.lineTo(x - 8, 500); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, 469); ctx.lineTo(800, 469); ink(ctx, 3);
  };

  /* Окно наблюдателя: рама, ночное небо, луна */
  PROC.window = function (ctx) {
    rr(ctx, 0, 0, 124, 86, 7);
    const wood = ctx.createLinearGradient(0, 0, 0, 86);
    wood.addColorStop(0, '#83552c'); wood.addColorStop(1, '#5b3818');
    ctx.fillStyle = wood; ctx.fill(); ink(ctx, 3);
    const sky = ctx.createLinearGradient(0, 10, 0, 80);
    sky.addColorStop(0, '#182253'); sky.addColorStop(1, '#4d63a3');
    ctx.fillStyle = sky;
    ctx.fillRect(10, 10, 104, 70);
    // звёзды и луна
    ctx.fillStyle = '#fff6cf';
    [[24, 20], [44, 30], [60, 16], [78, 40], [30, 44], [104, 52]].forEach(([x, y]) => ctx.fillRect(x, y, 2, 2));
    const glow = ctx.createRadialGradient(94, 26, 4, 94, 26, 22);
    glow.addColorStop(0, 'rgba(255,245,200,.6)'); glow.addColorStop(1, 'rgba(255,245,200,0)');
    ctx.fillStyle = glow; ctx.fillRect(70, 10, 44, 40);
    ell(ctx, 94, 26, 8, 8); ctx.fillStyle = '#f7f0c9'; ctx.fill();
    // силуэт гор
    ctx.beginPath();
    ctx.moveTo(10, 80); ctx.lineTo(10, 66); ctx.lineTo(32, 54); ctx.lineTo(50, 64); ctx.lineTo(72, 50);
    ctx.lineTo(96, 66); ctx.lineTo(114, 58); ctx.lineTo(114, 80); ctx.closePath();
    ctx.fillStyle = '#26305c'; ctx.fill();
    ctx.strokeRect(10, 10, 104, 70);
    ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.strokeRect(10, 10, 104, 70);
    // подоконник
    rr(ctx, -4, 76, 132, 11, 3);
    ctx.fillStyle = '#9a6634'; ctx.fill(); ink(ctx, 2.5);
  };

  /* Жердь под василиском (якорь — середина верхней кромки) */
  PROC.perch = function (ctx) {
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-40, 11); ctx.lineTo(-40, 34); ctx.lineTo(-14, 11); ctx.closePath();
    ctx.fillStyle = '#6a4321'; ctx.fill(); ink(ctx, 2.5);
    rr(ctx, -52, 0, 104, 12, 4);
    const g = ctx.createLinearGradient(0, 0, 0, 12);
    g.addColorStop(0, '#b3793e'); g.addColorStop(1, '#7c4e24');
    ctx.fillStyle = g; ctx.fill(); ink(ctx, 2.5);
    ctx.beginPath(); ctx.moveTo(-44, 5); ctx.lineTo(-10, 5); ctx.moveTo(6, 7); ctx.lineTo(40, 7);
    ink(ctx, 1, 'rgba(0,0,0,.3)');
  };

  /* Жёлоб (от точки привязки вправо на o.len) */
  PROC.tray = function (ctx, o) {
    const len = o.len || 220;
    rr(ctx, -6, -8, len + 12, 16, 6);
    const g = ctx.createLinearGradient(0, -8, 0, 8);
    g.addColorStop(0, '#c08c50'); g.addColorStop(1, '#774c25');
    ctx.fillStyle = g; ctx.fill(); ink(ctx, 2.5);
    ctx.beginPath(); ctx.moveTo(2, -3); ctx.lineTo(len - 2, -3); ink(ctx, 3, 'rgba(40, 20, 5, .45)');
    ctx.beginPath(); ctx.moveTo(2, -6); ctx.lineTo(len - 2, -6); ink(ctx, 1.2, 'rgba(255,255,255,.3)');
  };

  /* Василиск: петух-ящер с гребнем, чешуёй, крыльями и змеиным хвостом. Смотрит вправо. */
  PROC.basilisk = function (ctx, o) {
    const v = (o.variant || 0) % PAL.length;
    const p = PAL[v];
    const t = o.t || 0;
    const lift = o.lift || 0;
    const bob = Math.sin(t * 2.1 + v * 1.7) * 1.2 - lift * 8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // хвост-змея с жалом
    const sway = Math.sin(t * 1.6 + v) * 3 + lift * 4;
    ctx.save();
    ctx.translate(0, bob * 0.6);
    const tail = new Path2D();
    const tx = -40 + sway, ty = -36 + sway * 0.6;
    tail.moveTo(-14, -30);
    tail.bezierCurveTo(-44, -28, -62, -6, -42, -2);
    tail.bezierCurveTo(-26, 1, -24, -20, tx, ty);
    ctx.lineWidth = 14; ctx.strokeStyle = INK; ctx.stroke(tail);
    ctx.lineWidth = 9; ctx.strokeStyle = p.body; ctx.stroke(tail);
    ctx.setLineDash([2, 4]);
    ctx.lineWidth = 2.4; ctx.strokeStyle = p.dark; ctx.stroke(tail);
    ctx.setLineDash([]);
    ctx.translate(tx, ty);
    ctx.rotate(Math.atan2(ty + 20, tx + 24));
    ctx.beginPath();
    ctx.moveTo(10, 0); ctx.lineTo(-3, -7); ctx.lineTo(0, 0); ctx.lineTo(-3, 7); ctx.closePath();
    ctx.fillStyle = p.dark; ctx.fill(); ink(ctx, 2);
    ctx.restore();

    // лапы
    const hipY = -20 + bob;
    const sw = o.run != null ? Math.sin(o.run) * 7 : 0;
    const leg = (hx, fx) => {
      limb(ctx, { x: hx, y: hipY }, { x: fx, y: -2 }, 6.5, 3.4, '#e3a33b');
      ctx.beginPath();
      ctx.moveTo(fx, -2); ctx.lineTo(fx + 7, 0);
      ctx.moveTo(fx, -2); ctx.lineTo(fx + 3, 1);
      ctx.moveTo(fx, -2); ctx.lineTo(fx - 5, 0);
      ink(ctx, 2.4);
    };
    leg(8, 10 - sw);
    leg(-5, -7 + sw);

    ctx.save();
    ctx.translate(0, bob);

    // шея
    limb(ctx, { x: 10, y: -40 }, { x: 22, y: -60 }, 18, 12.5, p.body);

    // гребень спины
    for (const th of [-2.75, -2.4, -2.05, -1.7]) {
      const px = 25 * Math.cos(th), py = -34 + 21 * Math.sin(th);
      let nx = Math.cos(th) / 25, ny = Math.sin(th) / 21;
      const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
      ctx.beginPath();
      ctx.moveTo(px - ny * 4.5, py + nx * 4.5);
      ctx.lineTo(px + nx * 9, py + ny * 9);
      ctx.lineTo(px + ny * 4.5, py - nx * 4.5);
      ctx.closePath();
      ctx.fillStyle = p.dark; ctx.fill(); ink(ctx, 2);
    }

    // тело
    const bg = ctx.createRadialGradient(-6, -44, 3, 0, -34, 30);
    bg.addColorStop(0, p.light); bg.addColorStop(0.55, p.body); bg.addColorStop(1, p.dark);
    ell(ctx, 0, -34, 25, 21);
    ctx.fillStyle = bg; ctx.fill();
    // чешуя
    ctx.save();
    ell(ctx, 0, -34, 25, 21); ctx.clip();
    ctx.strokeStyle = 'rgba(0, 0, 0, .2)'; ctx.lineWidth = 1.2;
    for (let row = 0, y = -54; y < -10; row++, y += 6) {
      for (let x = -28 + (row % 2) * 4; x < 28; x += 8) {
        ctx.beginPath(); ctx.arc(x, y, 4, 0.15, Math.PI - 0.15); ctx.stroke();
      }
    }
    // грудка
    ell(ctx, 12, -29, 12, 15, -0.3);
    ctx.fillStyle = p.belly; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.14)'; ctx.lineWidth = 1.3;
    for (let y = -40; y < -14; y += 5) { ctx.beginPath(); ctx.moveTo(2, y); ctx.lineTo(24, y + 2); ctx.stroke(); }
    ctx.restore();
    ell(ctx, 0, -34, 25, 21); ink(ctx, 3);

    // крыло (поднимается при снесении яйца)
    ctx.save();
    ctx.translate(6, -45);
    ctx.rotate(lift * 0.9 + Math.sin(t * 2.6 + v) * 0.03);
    const wg = new Path2D();
    wg.moveTo(0, 0);
    wg.bezierCurveTo(-8, -9, -28, -9, -36, 2);
    wg.lineTo(-29, 4); wg.lineTo(-33, 11); wg.lineTo(-24, 10); wg.lineTo(-26, 17);
    wg.lineTo(-16, 14); wg.lineTo(-15, 20);
    wg.bezierCurveTo(-5, 17, 4, 9, 0, 0);
    wg.closePath();
    const wgr = ctx.createLinearGradient(0, -6, -20, 20);
    wgr.addColorStop(0, p.wing2); wgr.addColorStop(1, p.wing);
    ctx.fillStyle = wgr; ctx.fill(wg);
    ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke(wg);
    ctx.beginPath();
    ctx.moveTo(-4, 4); ctx.lineTo(-27, 6);
    ctx.moveTo(-4, 9); ctx.lineTo(-21, 12);
    ink(ctx, 1.3, 'rgba(0,0,0,.35)');
    ctx.restore();

    // гребень
    ctx.beginPath();
    ctx.moveTo(14, -68);
    ctx.quadraticCurveTo(11, -80, 19, -80);
    ctx.quadraticCurveTo(20, -89, 26, -84);
    ctx.quadraticCurveTo(31, -92, 33, -83);
    ctx.quadraticCurveTo(40, -82, 35, -70);
    ctx.closePath();
    const cg = ctx.createLinearGradient(0, -90, 0, -68);
    cg.addColorStop(0, '#ff5a5f'); cg.addColorStop(1, '#b51d26');
    ctx.fillStyle = cg; ctx.fill(); ink(ctx, 2.5);

    // голова
    ell(ctx, 24, -63, 11.5, 11);
    const hg = ctx.createRadialGradient(20, -68, 2, 24, -63, 13);
    hg.addColorStop(0, p.light); hg.addColorStop(1, p.body);
    ctx.fillStyle = hg; ctx.fill(); ink(ctx, 3);

    // клюв
    ctx.beginPath();
    ctx.moveTo(33, -67.5); ctx.lineTo(46.5, -62.5); ctx.lineTo(33, -57.5); ctx.closePath();
    ctx.fillStyle = '#f0b52e'; ctx.fill(); ink(ctx, 2.2);
    ctx.beginPath(); ctx.moveTo(34, -62.5); ctx.lineTo(43, -62.5); ink(ctx, 1.2);
    // бородка
    ell(ctx, 32, -53.5, 3.6, 5.6);
    ctx.fillStyle = '#d62b33'; ctx.fill(); ink(ctx, 2);

    // глаз со змеиным зрачком
    const blink = ((t + v * 0.73) % 4.1) < 0.13;
    if (blink) {
      ctx.beginPath(); ctx.moveTo(23, -66); ctx.lineTo(31, -66); ink(ctx, 2);
    } else {
      ell(ctx, 27, -66, 4.4, 4.4); ctx.fillStyle = '#ffd43b'; ctx.fill(); ink(ctx, 1.6);
      ell(ctx, 27.8, -66, 1.15, 3.4); ctx.fillStyle = INK; ctx.fill();
      ell(ctx, 25.8, -67.8, 0.95, 0.95); ctx.fillStyle = '#fff'; ctx.fill();
    }
    ctx.beginPath(); ctx.moveTo(21.5, -71.5); ctx.lineTo(31.5, -70.5); ink(ctx, 2.2);

    ctx.restore();
  };

  /* Драконье яйцо */
  function eggPath() {
    const e = new Path2D();
    e.moveTo(0, -13.5);
    e.bezierCurveTo(7.5, -13.5, 10.5, -1, 10.5, 4);
    e.bezierCurveTo(10.5, 11, 5.5, 14, 0, 14);
    e.bezierCurveTo(-5.5, 14, -10.5, 11, -10.5, 4);
    e.bezierCurveTo(-10.5, -1, -7.5, -13.5, 0, -13.5);
    e.closePath();
    return e;
  }
  const EGG = eggPath();

  PROC.egg = function (ctx, o) {
    if (o.ghost) { ctx.fillStyle = INK; ctx.fill(EGG); return; }
    const g = ctx.createRadialGradient(-3, -5, 1, 0, 0, 16);
    g.addColorStop(0, '#c9a0f0'); g.addColorStop(0.45, '#7440b4'); g.addColorStop(1, '#371a69');
    ctx.fillStyle = g; ctx.fill(EGG);
    ctx.save();
    ctx.clip(EGG);
    ctx.strokeStyle = 'rgba(240, 200, 90, .75)'; ctx.lineWidth = 1.1;
    for (let row = 0, y = -8; y < 14; row++, y += 5) {
      for (let x = -12 + (row % 2) * 3; x < 12; x += 6) {
        ctx.beginPath(); ctx.arc(x, y, 3, 0.2, Math.PI - 0.2); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke(EGG);
    ell(ctx, -4, -6, 2.2, 4, -0.3); ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
  };

  /* Разбитое яйцо: желток светится, скорлупа пополам */
  PROC.egg_broken = function (ctx) {
    const glow = ctx.createRadialGradient(0, -6, 2, 0, -6, 30);
    glow.addColorStop(0, 'rgba(255, 200, 60, .55)'); glow.addColorStop(1, 'rgba(255, 200, 60, 0)');
    ctx.fillStyle = glow; ctx.fillRect(-32, -28, 64, 28);
    ell(ctx, 0, -4, 25, 5.5); ctx.fillStyle = 'rgba(255, 252, 235, .92)'; ctx.fill(); ink(ctx, 1.6);
    ell(ctx, 2, -6, 9.5, 5);
    const y = ctx.createRadialGradient(0, -8, 1, 2, -6, 10);
    y.addColorStop(0, '#fff2a8'); y.addColorStop(1, '#f2950f');
    ctx.fillStyle = y; ctx.fill(); ink(ctx, 1.6);
    const shell = (sx, rot) => {
      ctx.save(); ctx.translate(sx, -8); ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-8, 0); ctx.quadraticCurveTo(-8, 10, 0, 10); ctx.quadraticCurveTo(8, 10, 8, 0);
      ctx.lineTo(5, -3); ctx.lineTo(2, 1); ctx.lineTo(-1, -4); ctx.lineTo(-4, 0); ctx.closePath();
      ctx.fillStyle = images.egg ? '#4f8a35' : '#6a3aa8'; ctx.fill(); ink(ctx, 2);
      ctx.restore();
    };
    shell(-20, -0.5);
    shell(19, 0.7);
  };

  /* Вылупыш — маленький василиск (бежит, если задан o.run) */
  PROC.hatchling = function (ctx, o) {
    ctx.save();
    ctx.translate(0, o.run != null ? -Math.abs(Math.sin(o.run)) * 3 : 0);
    ctx.scale(0.42, 0.42);
    PROC.basilisk(ctx, { variant: o.variant, t: o.t, run: o.run });
    ctx.restore();
  };

  /* Значок штрафа */
  PROC.miss_icon = function (ctx, o) {
    ctx.save();
    ctx.translate(-2, 16);
    ctx.scale(0.36, 0.36);
    if (o.ghost) {
      ctx.globalAlpha *= 1;
      ell(ctx, 0, -34, 25, 21); ctx.fillStyle = INK; ctx.fill();
      ell(ctx, 24, -63, 11.5, 11); ctx.fill();
      limb(ctx, { x: 10, y: -40 }, { x: 22, y: -60 }, 16, 16, INK);
    } else {
      PROC.basilisk(ctx, { variant: 0, t: 0 });
    }
    ctx.restore();
  };

  /* Наблюдатель в окне — сова-смотритель (якорь — низ по центру) */
  PROC.watcher = function (ctx, o) {
    const t = o.t || 0;
    ctx.lineJoin = 'round';
    // ушки
    ctx.beginPath();
    ctx.moveTo(-22, -46); ctx.lineTo(-20, -62); ctx.lineTo(-9, -52);
    ctx.moveTo(22, -46); ctx.lineTo(20, -62); ctx.lineTo(9, -52);
    ctx.fillStyle = '#6d4426'; ctx.fill(); ink(ctx, 2.2);
    // тело
    ell(ctx, 0, -28, 28, 30);
    const g = ctx.createRadialGradient(-8, -40, 4, 0, -28, 34);
    g.addColorStop(0, '#b07a48'); g.addColorStop(1, '#6a4122');
    ctx.fillStyle = g; ctx.fill(); ink(ctx, 2.6);
    // грудка с пестринами
    ell(ctx, 0, -12, 16, 13); ctx.fillStyle = '#e8d2a6'; ctx.fill();
    ctx.strokeStyle = '#8a5e36'; ctx.lineWidth = 1.5;
    for (const [x, y] of [[-7, -16], [0, -12], [7, -16], [-4, -6], [4, -6]]) {
      ctx.beginPath(); ctx.moveTo(x - 2.5, y - 2); ctx.lineTo(x, y); ctx.lineTo(x + 2.5, y - 2); ctx.stroke();
    }
    // лицевой диск
    ell(ctx, -11, -36, 12.5, 12); ctx.fillStyle = '#ecd7ae'; ctx.fill(); ink(ctx, 1.6);
    ell(ctx, 11, -36, 12.5, 12); ctx.fill(); ink(ctx, 1.6);
    // глаза: смотрят вниз-вправо, на поле
    const blink = (t % 3.7) < 0.14;
    for (const ex of [-11, 11]) {
      if (blink) {
        ctx.beginPath(); ctx.moveTo(ex - 7, -36); ctx.lineTo(ex + 7, -36); ink(ctx, 2.2);
      } else {
        ell(ctx, ex, -36, 8, 8); ctx.fillStyle = '#ffcb2e'; ctx.fill(); ink(ctx, 1.8);
        ell(ctx, ex + 2.2, -34.5, 3.8, 3.8); ctx.fillStyle = INK; ctx.fill();
        ell(ctx, ex + 0.8, -36.5, 1.2, 1.2); ctx.fillStyle = '#fff'; ctx.fill();
      }
    }
    // клюв
    ctx.beginPath(); ctx.moveTo(-4, -30); ctx.lineTo(4, -30); ctx.lineTo(0, -21); ctx.closePath();
    ctx.fillStyle = '#e9a22b'; ctx.fill(); ink(ctx, 1.8);
    // когти на подоконнике
    ctx.beginPath();
    for (const x of [-12, -8, 8, 12]) { ctx.moveTo(x, -4); ctx.lineTo(x, 1); }
    ink(ctx, 2.4, '#3a2a18');
  };

  /* Ловец — рыцарь-страж с плетёной корзиной. Поза 0 — корзина вверх-влево, 1 — вниз-влево. */
  PROC.catcher = function (ctx, o) {
    const up = !((o.pose || 0) & 1);
    const t = o.t || 0;
    const br = Math.sin(t * 2.4) * 1.2;
    const B = up ? { x: -78, y: -228 } : { x: -78, y: -78 };
    const lean = up ? -8 : -12;
    const hipY = up ? -72 : -66;
    const shY = (up ? -158 : -134) + br;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // ноги
    const legFn = (hx, kx, ky, fx, front) => {
      const h = { x: hx, y: hipY }, k = { x: kx, y: ky }, f = { x: fx, y: -7 };
      limb(ctx, h, k, 19, 14, front ? '#5d4838' : '#4a3a2d');
      limb(ctx, k, f, 17, 12, front ? '#aeb7c0' : '#8d969f');
      ell(ctx, kx, ky, 6.5, 6.5); ctx.fillStyle = front ? '#d1d8df' : '#a9b1b9'; ctx.fill(); ink(ctx, 2);
      ctx.beginPath();
      ctx.moveTo(fx + 8, -14); ctx.lineTo(fx + 8, 0); ctx.lineTo(fx - 20, 0);
      ctx.quadraticCurveTo(fx - 22, -8, fx - 8, -10); ctx.lineTo(fx - 6, -14); ctx.closePath();
      ctx.fillStyle = front ? '#3e2b20' : '#2e2018'; ctx.fill(); ink(ctx, 2.4);
    };
    legFn(9, up ? 14 : 18, up ? -36 : -34, 18, false);
    legFn(-7, up ? -14 : -26, up ? -36 : -38, -18, true);

    // дальняя рука
    const arm = (s, h, color) => {
      const e = ik(s, h, 54, 58, -1);
      limb(ctx, s, e, 15, 10, color);
      limb(ctx, e, h, 14, 9, color);
      ell(ctx, h.x, h.y, 6.5, 6.5); ctx.fillStyle = '#c9d0d7'; ctx.fill(); ink(ctx, 2);
    };
    arm({ x: lean + 12, y: shY + 10 }, { x: B.x + 24, y: B.y + 2 }, '#7e868f');

    // корпус: кольчуга + красная котта с короной
    ctx.save();
    ctx.translate(lean, 0);
    const tor = new Path2D();
    tor.moveTo(-24, shY + 4);
    tor.quadraticCurveTo(0, shY - 6, 24, shY + 4);
    tor.lineTo(21, hipY + 4);
    tor.quadraticCurveTo(0, hipY + 10, -21, hipY + 4);
    tor.closePath();
    ctx.fillStyle = '#9aa2ab'; ctx.fill(tor);
    ctx.save(); ctx.clip(tor);
    ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 1;
    for (let y = shY; y < hipY + 10; y += 4) { ctx.beginPath(); ctx.moveTo(-26, y); ctx.lineTo(26, y); ctx.stroke(); }
    ctx.restore();
    ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke(tor);

    const tab = new Path2D();
    tab.moveTo(-15, shY + 1); tab.lineTo(15, shY + 1);
    tab.lineTo(18, hipY + 20); tab.lineTo(0, hipY + 27); tab.lineTo(-18, hipY + 20);
    tab.closePath();
    const tg = ctx.createLinearGradient(-18, 0, 18, 0);
    tg.addColorStop(0, '#8a1a22'); tg.addColorStop(0.5, '#c8333c'); tg.addColorStop(1, '#8a1a22');
    ctx.fillStyle = tg; ctx.fill(tab);
    ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.stroke(tab);
    ctx.lineWidth = 1.6; ctx.strokeStyle = '#e2b33c'; ctx.stroke(tab);
    crown(ctx, 0, shY + 32, 9);
    // пояс
    rr(ctx, -22, hipY - 7, 44, 8, 2);
    ctx.fillStyle = '#4a3020'; ctx.fill(); ink(ctx, 2);
    rr(ctx, -4, hipY - 8, 8, 10, 1.5);
    ctx.fillStyle = '#e2b33c'; ctx.fill(); ink(ctx, 1.6);
    // наплечники
    for (const sx of [-21, 21]) {
      ell(ctx, sx, shY + 7, 11, 7.5, sx < 0 ? -0.3 : 0.3);
      ctx.fillStyle = '#c4ccd4'; ctx.fill(); ink(ctx, 2.4);
    }
    ctx.restore();

    // голова в шлеме с плюмажем
    const hx = lean - 2, hy = shY - 28;
    const look = up ? -1.6 : 1.6;
    ctx.fillStyle = '#e2b088';
    ctx.fillRect(hx - 6, hy + 14, 12, 14);
    ell(ctx, hx, hy + 2, 19, 21); ctx.fillStyle = '#f2caa1'; ctx.fill(); ink(ctx, 2.5);
    const sway = Math.sin(t * 3) * 2;
    ctx.beginPath();
    ctx.moveTo(hx + 2, hy - 22);
    ctx.bezierCurveTo(hx + 10, hy - 44, hx + 36, hy - 42, hx + 42 + sway, hy - 16);
    ctx.bezierCurveTo(hx + 30, hy - 28, hx + 14, hy - 28, hx + 6, hy - 18);
    ctx.closePath();
    ctx.fillStyle = '#cf2f37'; ctx.fill(); ink(ctx, 2.2);
    ctx.beginPath();
    ctx.arc(hx, hy - 1, 22, Math.PI, TAU);
    ctx.lineTo(hx + 22, hy + 16); ctx.lineTo(hx + 13, hy + 14); ctx.lineTo(hx + 12, hy - 1);
    ctx.closePath();
    const steel = ctx.createLinearGradient(hx - 20, hy - 24, hx + 16, hy + 8);
    steel.addColorStop(0, '#eef2f5'); steel.addColorStop(1, '#8a939c');
    ctx.fillStyle = steel; ctx.fill(); ink(ctx, 2.5);
    rr(ctx, hx - 24, hy - 6, 48, 7, 3); ctx.fillStyle = '#b8c0c8'; ctx.fill(); ink(ctx, 2);
    rr(ctx, hx - 15, hy - 3, 5, 15, 2); ctx.fillStyle = '#c9d0d7'; ctx.fill(); ink(ctx, 1.8);
    // лицо (смотрит на корзину)
    for (const ex of [hx - 9, hx + 1]) {
      ell(ctx, ex, hy + 4, 3.4, 4); ctx.fillStyle = '#fff'; ctx.fill(); ink(ctx, 1.4);
      ell(ctx, ex - 1.2, hy + 4 + look, 1.9, 1.9); ctx.fillStyle = INK; ctx.fill();
    }
    ell(ctx, hx - 17, hy + 10, 4.5, 4); ctx.fillStyle = '#e9a983'; ctx.fill(); ink(ctx, 1.6);
    ctx.beginPath();
    ctx.moveTo(hx - 18, hy + 15);
    ctx.quadraticCurveTo(hx - 11, hy + 12, hx - 4, hy + 15);
    ctx.quadraticCurveTo(hx - 2, hy + 20, hx - 8, hy + 18);
    ctx.quadraticCurveTo(hx - 12, hy + 17, hx - 15, hy + 20);
    ctx.quadraticCurveTo(hx - 21, hy + 19, hx - 18, hy + 15);
    ctx.fillStyle = '#7a4a22'; ctx.fill(); ink(ctx, 1.4);
    ell(ctx, hx + 8, hy + 12, 3.5, 2.5); ctx.fillStyle = 'rgba(230, 110, 100, .45)'; ctx.fill();

    // корзина
    ctx.save();
    ctx.translate(B.x, B.y);
    ctx.rotate(up ? -0.18 : -0.08);
    ell(ctx, 0, -10, 28, 7); ctx.fillStyle = '#4e2f12'; ctx.fill();
    const n = Math.min(3, o.eggs || 0);
    for (let i = 0; i < n; i++) {
      if (images.egg) {
        Sprites.draw(ctx, 'egg', -11 + i * 11, -14 + (i % 2) * 2, { rot: -0.3 + i * 0.3, scale: 0.62 });
      } else {
        ctx.save(); ctx.translate(-11 + i * 11, -14 + (i % 2) * 2); ctx.rotate(-0.3 + i * 0.3); ctx.scale(0.62, 0.62);
        PROC.egg(ctx, {});
        ctx.restore();
      }
    }
    const body = new Path2D();
    body.moveTo(-29, -10); body.lineTo(29, -10); body.lineTo(21, 16);
    body.quadraticCurveTo(0, 23, -21, 16); body.closePath();
    const bgr = ctx.createLinearGradient(0, -10, 0, 20);
    bgr.addColorStop(0, '#d6a05a'); bgr.addColorStop(1, '#94602a');
    ctx.fillStyle = bgr; ctx.fill(body);
    ctx.save(); ctx.clip(body);
    ctx.strokeStyle = 'rgba(70, 35, 8, .55)'; ctx.lineWidth = 1.4;
    for (let y = -4; y < 20; y += 6) { ctx.beginPath(); ctx.moveTo(-30, y); ctx.quadraticCurveTo(0, y + 3, 30, y); ctx.stroke(); }
    for (let x = -24; x < 28; x += 8) { ctx.beginPath(); ctx.moveTo(x, -10); ctx.lineTo(x * 0.75, 20); ctx.stroke(); }
    ctx.restore();
    ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke(body);
    ctx.beginPath(); ctx.ellipse(0, -10, 28, 7, 0, 0, Math.PI);
    ink(ctx, 5.5); ink(ctx, 3, '#a8712f');
    ctx.restore();

    // ближняя рука поверх корзины
    arm({ x: lean - 18, y: shY + 10 }, { x: B.x - 20, y: B.y - 6 }, '#b9c0c8');
  };

  // ---------------------------------------------------------------- API
  const Sprites = {
    INK,
    BOXES,
    PAL,
    images,
    version: 0,

    /** Загрузка внешних картинок. manifest: { key: 'path.png' | null }. */
    load(manifest, base) {
      const jobs = Object.keys(manifest || {})
        .filter((k) => manifest[k])
        .map((k) => new Promise((resolve) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => { images[k] = img; this.version++; resolve(true); };
          img.onerror = () => { console.warn('[Sprites] не загрузилась картинка', k, manifest[k]); resolve(false); };
          img.src = (base || '') + manifest[k];
        }));
      return Promise.all(jobs);
    },

    /** Подставить уже загруженную картинку (например, из Gemini) прямо из кода. */
    set(key, img) { images[key] = img; this.version++; },

    has(key) { return !!images[key]; },

    /**
     * Нарисовать спрайт.
     * o: { flip, rot, scale, alpha, t, ghost, len, box, ... } — всё остальное уходит в процедурную функцию.
     * o.box — чей прямоугольник/процедуру брать (для вариантов вида basilisk_2).
     */
    draw(ctx, key, x, y, o = {}) {
      const boxKey = o.box || key;
      const box = BOXES[boxKey];
      const img = images[key];
      const s = o.scale || 1;
      const flip = img && FACING[key] === 'left' ? !o.flip : !!o.flip;
      ctx.save();
      ctx.translate(x, y);
      if (o.rot) ctx.rotate(o.rot);
      ctx.scale((flip ? -1 : 1) * s, s);
      if (o.alpha != null) ctx.globalAlpha *= o.alpha;
      if (img && box) {
        if (box.fit) {
          const k = Math.min(box.w / img.naturalWidth, box.h / img.naturalHeight);
          const w = img.naturalWidth * k, h = img.naturalHeight * k;
          ctx.drawImage(img, -box.ax * w, -box.ay * h, w, h);
        } else {
          const sx = o.len ? o.len / box.w : 1;
          ctx.scale(sx, 1);
          ctx.drawImage(img, -box.ax * box.w, -box.ay * box.h, box.w, box.h);
        }
      } else if (PROC[boxKey]) {
        PROC[boxKey](ctx, o);
      }
      ctx.restore();
    },

    /** Василиск i (0..3). Свой файл basilisk_N, иначе общий basilisk, иначе процедурный. */
    drawBasilisk(ctx, i, x, y, o = {}) {
      const own = 'basilisk_' + (i + 1);
      const key = images[own] ? own : 'basilisk';
      if (images[key]) {
        // картинка: дышит, а снеся яйцо — подпрыгивает и чуть наклоняется к жёлобу
        const t = o.t || 0, lift = o.lift || 0;
        const dy = Math.sin(t * 2.1 + i * 1.7) * 1.2 - lift * 10;
        const tilt = -lift * 0.1 * (o.flip ? -1 : 1);
        this.draw(ctx, key, x, y + dy, Object.assign({}, o, { box: 'basilisk', variant: i, rot: tilt }));
        return;
      }
      this.draw(ctx, key, x, y, Object.assign({}, o, { box: 'basilisk', variant: i }));
    },

    /** Ловец в позе 0..3 (верх-лево, низ-лево, верх-право, низ-право). */
    drawCatcher(ctx, pose, x, y, o = {}) {
      const names = ['catcher_ul', 'catcher_dl', 'catcher_ur', 'catcher_dr'];
      let key = names[pose];
      let flip = false;
      if (!images[key] && pose >= 2 && images[names[pose - 2]]) { key = names[pose - 2]; flip = true; }
      if (!images[key]) { key = 'catcher'; flip = pose >= 2; }
      this.draw(ctx, key, x, y, Object.assign({}, o, { box: 'catcher', pose: pose & 1, flip }));
    },
  };

  global.Sprites = Sprites;
})(window);
