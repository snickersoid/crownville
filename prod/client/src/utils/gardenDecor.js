// Садоводство — расстановка купленных декораций на титульной странице
// (задача Олега 2026-08-29, STAGE). Какие объекты сейчас стоят на титульной —
// храним ЛОКАЛЬНО на устройстве (как титульные здания), чтобы не трогать
// сервер/экономику: сервер знает только про владение (player.gardenOwned).
// Позиция/масштаб/зеркало/поворот каждого объекта живут в useFloatDrag
// (floatpos:/floatscale:/floatmirror:/floatrotate: по ключу garden-<instId>).
//
// С 2026-08-30 можно ставить НЕСКОЛЬКО копий одного элемента (до 10 куплено):
// у каждой поставленной копии свой instId, поэтому позиции независимы. Первая
// копия элемента получает instId = id (совместимость со старыми сохранёнными
// позициями garden-<id>), следующие — id#2, id#3 …
const KEY = 'cv_garden_placed'; // массив { instId, id, img, rotatable, free }
export const GARDEN_DECOR_EVENT = 'cv-garden-decor-changed';

// Сколько объектов разрешено ставить на титульную БЕСПЛАТНО (задача Олега
// 2026-08-31: «разрешено бесплатно ставить не более 2х объектов»). Всё сверх
// этого — за покупку в магазине (декор/доп.хижины).
export const FREE_PLACE_LIMIT = 2;

// «Новый мир» (Олег 12.12.2026): один раз снимаем с титульной всё расставленное — предметы возвращаются на склад сада.
// Купленное (player.gardenOwned на сервере) не трогаем; прежняя расстановка — в cv_garden_placed_before1212.
const RESET_FLAG = 'cv_garden_reset_1212';
function resetOnce() {
  try {
    if (localStorage.getItem(RESET_FLAG)) return;
    const old = localStorage.getItem(KEY);
    if (old) { localStorage.setItem('cv_garden_placed_before1212', old); localStorage.removeItem(KEY); }
    localStorage.setItem(RESET_FLAG, '1');
  } catch { /* ignore */ }
}

function read() {
  resetOnce();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr
          .filter((e) => e && e.id)
          .map((e) => ({ instId: e.instId || e.id, id: e.id, img: e.img, rotatable: e.rotatable, free: !!e.free }));
      }
    }
  } catch {}
  return [];
}

function write(arr) {
  try {
    const clean = (arr || []).filter((e) => e && e.id);
    if (clean.length) localStorage.setItem(KEY, JSON.stringify(clean));
    else localStorage.removeItem(KEY);
  } catch {}
  try { window.dispatchEvent(new Event(GARDEN_DECOR_EVENT)); } catch {}
}

export function getPlacedGarden() {
  return read();
}

// Сколько копий элемента сейчас стоит на титульной.
export function placedCountFor(id) {
  return read().filter((e) => e.id === id).length;
}

export function isGardenPlaced(id) {
  return read().some((e) => e.id === id);
}

// Крупные декорации (ворота/арена/грядки/тропинки/овчарня/хижина) можно вращать;
// растения (кусты/деревья) — нельзя. Признак берём из entry (каталог), а для
// старых записей — по префиксу id.
export function isRotatableGarden(entry) {
  if (entry && typeof entry.rotatable === 'boolean') return entry.rotatable;
  return String(entry?.id || '').startsWith('garden-decor-');
}

// Уникальный instId для новой копии: первая = id (совместимость), далее id#N.
function nextInstId(id, existing) {
  if (!existing.some((e) => e.instId === id)) return id;
  let n = 2;
  while (existing.some((e) => e.instId === `${id}#${n}`)) n += 1;
  return `${id}#${n}`;
}

// Поставить ещё одну копию элемента на титульную. Возвращает instId копии.
export function addGardenInstance(entry) {
  if (!entry || !entry.id) return null;
  const arr = read();
  const instId = nextInstId(entry.id, arr);
  arr.push({ instId, id: entry.id, img: entry.img, rotatable: isRotatableGarden(entry) });
  write(arr);
  return instId;
}

// Сколько сейчас стоит БЕСПЛАТНЫХ объектов на титульной.
export function freePlacedCount() {
  return read().filter((e) => e.free).length;
}

// Сколько БЕСПЛАТНЫХ копий данного элемента стоит на титульной (задача Олега
// 2026-08-31: убирать бесплатные обратно на склад и выбирать другие).
export function freePlacedCountFor(id) {
  return read().filter((e) => e.free && e.id === id).length;
}

// Убрать ПОСЛЕДНЮЮ бесплатную копию элемента (возвращает её «на склад» — освобождает
// бесплатный слот, чтобы поставить другой объект).
export function removeLastFreeInstance(id) {
  const arr = read();
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (arr[i].free && arr[i].id === id) { arr.splice(i, 1); break; }
  }
  write(arr);
}

// Сколько «мест под здание» (фундаментов) выставлено на титульной (задача Олега
// 2026-08-31): без фундамента здание на титульной закрепить нельзя.
const FOUNDATION_ID = 'garden-decor-foundation';
export function placedFoundationCount() {
  return read().filter((e) => e.id === FOUNDATION_ID).length;
}

// Поставить объект БЕСПЛАТНО (без покупки). Лимит FREE_PLACE_LIMIT штук
// одновременно на титульной. Возвращает instId либо null, если лимит исчерпан.
export function addFreeGardenInstance(entry) {
  if (!entry || !entry.id) return null;
  const arr = read();
  if (arr.filter((e) => e.free).length >= FREE_PLACE_LIMIT) return null;
  const instId = nextInstId(entry.id, arr);
  arr.push({ instId, id: entry.id, img: entry.img, rotatable: isRotatableGarden(entry), free: true });
  write(arr);
  return instId;
}

// Убрать ПОСЛЕДНЮЮ поставленную копию элемента.
export function removeLastInstance(id) {
  const arr = read();
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (arr[i].id === id) { arr.splice(i, 1); break; }
  }
  write(arr);
}

// Совместимость: поставить/убрать (одну копию) — используется, если копий ещё нет.
export function toggleGardenPlaced(entry) {
  if (!entry || !entry.id) return false;
  if (isGardenPlaced(entry.id)) { removeLastInstance(entry.id); return false; }
  addGardenInstance(entry);
  return true;
}

// Убрать ВСЕ копии объекта (напр. после сброса).
export function removeGardenPlaced(id) {
  write(read().filter((e) => e.id !== id));
}

// Убрать КОНКРЕТНУЮ поставленную копию по instId (задача Олега 2026-08-31:
// долгое зажатие объекта → красный крестик → вернуть его на склад в Садоводство).
// Просто снимаем копию с титульной; владение (player.gardenOwned) не трогаем, так
// что объект снова доступен в магазине-складе для повторной расстановки.
export function removeInstanceById(instId) {
  if (!instId) return;
  write(read().filter((e) => e.instId !== instId));
}
