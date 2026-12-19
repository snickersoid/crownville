/*  Подмена графики на свои картинки (PNG / SVG / WebP).
 *
 *  Впиши путь к файлу вместо null — картинка заменит процедурную заглушку.
 *  Путь считается от index.html, например 'assets/basilisk.png'.
 *  Каждая картинка вписывается в свой прямоугольник из Sprites.BOXES (размеры — в README.md).
 *  Прозрачный фон обязателен для всего, кроме background.
 *
 *  Направления:
 *   - василиски и вылупыш нарисованы ЛИЦОМ ВПРАВО; правые зеркалятся сами;
 *   - ловец: catcher_ul / catcher_dl — смотрит ВЛЕВО (корзина вверху / внизу);
 *     если catcher_ur / catcher_dr не заданы, берутся левые и зеркалятся.
 */
window.SPRITE_BASE = '';

window.SPRITE_MANIFEST = {
  background: null,   // 800×500, стена + пол (лотки, окно и насесты рисуются поверх)
  window:     null,   // 124×88, рама окна с небом; проём 104×70 со смещением 10,10
  perch:      null,   // 104×36, жердь под василиском
  tray:       null,   // 220×26, жёлоб (тянется по длине лотка)

  // Малыш-василиск из игры Basilisk (зелёный, обычный) — на всех четырёх насестах
  basilisk:   'assets/basilisk-common.webp',     // 96×104, общий для всех четырёх
  basilisk_1: null,                              // верх-лево (свой, если нужен другой)
  basilisk_2: null,                              // низ-лево
  basilisk_3: null,                              // верх-право
  basilisk_4: null,                              // низ-право
  // в assets лежат и другие уровни: basilisk-silver / -gold / -platinum.webp (смотрят влево)

  catcher_ul: null,   // 240×280, корзина вверх-влево
  catcher_dl: null,   // 240×280, корзина вниз-влево
  catcher_ur: null,
  catcher_dr: null,

  watcher:    null,                              // 96×70, наблюдатель в окне
  egg:        'assets/egg.webp',                 // 30×30, яйцо василиска из игры
  egg_gold:   'assets/egg_gold.webp',            // золотое яйцо из игры Basilisk (каждое 30-е)
  egg_broken: null,                              // 64×28, разбитое яйцо на полу
  hatchling:  'assets/basilisk-common.webp',     // 44×44, вылупыш убегает по полу
  miss_icon:  'assets/basilisk-common.webp',     // 40×40, значок штрафа
};

// Куда смотрит картинка (по умолчанию 'right'). Картинки «лицом влево» игра отзеркалит сама.
window.SPRITE_FACING = {
  basilisk:  'left',
  hatchling: 'left',
  miss_icon: 'left',
};
