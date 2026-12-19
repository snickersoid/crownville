// Где стоит то, что игрок НЕ расставлял сам (Олег 13.12.2026: «зашёл — а у него куча всего налеплено»).
// Праздничный декор и стартовый замок живут узкой «улицей» под шаром Royal Tap и по верхним углам:
// шар, боковые кнопки, «Скины»/«Ходоки» и нижняя панель остаются свободными. Мало места — меньше предметов.
// Здания и сад по умолчанию не ставим никому: это игрок делает сам.
// Координаты — пиксели колонки .app; x — центр, y — «ноги», w — ширина. Зависят только от размера экрана, не от скина.
function zones(w, h) {
  const wide = w / h > 0.6;                        // компьютер/планшет: шар маленький, боковые кнопки снаружи
  const ball = wide ? w * 0.11 : w * 0.25;         // радиус шара (DOCK_SPOT в TapperModal), центр — середина экрана
  const top = h / 2 + ball + 44;                   // ниже подписи «Тапай!»
  const foot = h - 82;                             // над нижней панелью
  return { wide, ball, foot, band: Math.max(0, foot - top), ref: Math.min(w, h * 0.5) };
}

export function festivePlaces(w, h) {
  const { wide, ball, foot, band, ref } = zones(w, h);
  const out = {};
  if (!(w > 0 && h > 0)) return out;
  const lim = (share, aspect) => Math.round(Math.min(ref * share, band / aspect));  // aspect = высота/ширина картинки
  const tight = !wide && band < 150;               // низкий телефон: слева висит четвёртая боковая кнопка
  out.tree = { x: w * (wide ? 0.4 : tight ? 0.555 : 0.5), y: foot - 4, w: lim(0.17, 1.6) };
  if (band >= 150 || wide) {
    out.gHouse = { x: w * (wide ? 0.6 : 0.7), y: foot, w: lim(0.15, 1.25) };
    out.gMen = { x: w * (wide ? 0.78 : 0.87), y: foot, w: lim(0.1, 1.1) };
    out.gifts = { x: w * (wide ? 0.49 : 0.59), y: foot + 2, w: lim(0.07, 1) };
  }
  // верхние углы: между баннером «Наши проекты» и шаром
  if (h / 2 - ball - 215 >= 70) {
    const y = h / 2 - ball - 14;
    out.gCanes = { x: w * 0.13, y, w: Math.round(ref * 0.1) };
    out.gCupcake = { x: w * 0.87, y, w: Math.round(ref * 0.11) };
  }
  return out;
}

// Стартовый замок: слева от шара, у края; растёт вместе с уровнем города 1…10.
export function castlePlace(w, h, lvl) {
  const { wide, foot, band, ref } = zones(w, h);
  const tight = !wide && band < 150;
  const grow = 0.3 + (Math.min(10, Math.max(1, lvl)) - 1) * 0.012;
  const size = Math.round(Math.min(ref * grow, band * (tight ? 1.15 : 0.8)));
  // сбоку от шара, у левого края; на низких экранах — сразу правее боковых кнопок
  const x = tight ? 64 + size / 2 : Math.max(size / 2 + 6, w * (wide ? 0.18 : 0.2));
  return { x: Math.round(x), y: Math.round(foot + size * 0.06 - (tight || wide ? 0 : Math.min(34, (band - size) * 0.4))), w: size };
}
// Что на главном экране уже занято «по умолчанию»: шар, боковые кнопки, декор, замок. Нужно, когда новый предмет
// ищет себе место раньше, чем всё остальное успело нарисоваться. Прямоугольники { l, t, r, b } в пикселях .app.
export function busySpots(w, h) {
  const { wide, ball } = zones(w, h);
  const box = (x, y, bw, bh) => ({ l: x - bw / 2, t: y - bh, r: x + bw / 2, b: y });
  const out = [{ l: w / 2 - ball, t: h / 2 - ball, r: w / 2 + ball, b: h / 2 + ball + 36 }, { l: 0, t: 0, r: w, b: 206 }]; // шар и баннер «Наши проекты»
  // низкие телефоны: боковые кнопки выше, «Скины» и «Ходоки» в нижнем ряду (media в index.css)
  if (!wide && h <= 700) out.push({ l: 0, t: h / 2 - 125, r: 70, b: h / 2 + 125 }, { l: w - 70, t: h / 2 - 125, r: w, b: h / 2 + 125 }, { l: w - 118, t: h - 150, r: w, b: h - 80 });
  else if (!wide) out.push({ l: 0, t: h / 2 - 70, r: 70, b: h / 2 + 170 }, { l: w - 70, t: h / 2 - 110, r: w, b: h / 2 + 140 }, { l: w - 150, t: h - 220, r: w, b: h - 145 });
  const f = festivePlaces(w, h);
  for (const k of Object.keys(f)) out.push(box(f[k].x, f[k].y, f[k].w, f[k].w * (k === 'tree' ? 1.5 : 1.15)));
  const c = castlePlace(w, h, 6); out.push(box(c.x, c.y, c.w, c.w));
  return out;
}
