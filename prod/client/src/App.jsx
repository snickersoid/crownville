import { trx, trResponse } from './i18n/tx.js';
import { useState, useEffect, useRef, useCallback, cloneElement, lazy, Suspense, memo } from 'react';
import { createPortal } from 'react-dom';
import { useFloatDrag, resetFloatLayout, forgetFloatZ } from './hooks/useFloatDrag';
import { TonConnectUIProvider } from '@tonconnect/ui-react';
import CrownPayHost from './components/CrownPayHost';
import { useGame } from './hooks/useGame';
import { useUiJitter } from './hooks/useUiJitter';
import { useTelegramViewport } from './hooks/useTelegramViewport';
import { useT } from './i18n';
import { tBuildingName, tTroopName } from './i18n/translate.js';
import { getTitleBuildings, toggleTitleBuilding, TITLE_BUILDING_EVENT } from './utils/titleBuilding';
import { getPaths } from './utils/gardenPath';
import { festivePlaces, castlePlace, busySpots } from './utils/festivePlaces'; // что стоит само и где (13.12.2026)
import { openCrownMiner } from './utils/crownMiner';
import { getPlacedGarden, GARDEN_DECOR_EVENT, isRotatableGarden, removeInstanceById } from './utils/gardenDecor';
import { getPlacedCastles, CASTLE_DECOR_EVENT, removeCastleInstance, castleImg, castleFallback, castleLevelFrom, castlesEnabled, autoCastleOn, AUTO_CASTLE_ID } from './utils/castleDecor';
import GardenPanel from './components/GardenPanel';
import GardenModeFab from './components/GardenModeFab';
import GardenPathDraw, { GardenPathLayer } from './components/GardenPathDraw';
import GardenWalker from './components/GardenWalker';
import SiegeBanner from './components/SiegeBanner';
import { UiIconsProvider } from './contexts/UiIconsContext';
// Движок скинов (стейдж → прод 2026-12-02): все картинки главного экрана — через skinAsset.
import { useSkin, skinAsset } from './skins';
import { cardsTourneyOn, cardsTourneyLabel } from './utils/cardsTourney';
import { SkinImg, SkinBackdrop, SkinPickerModal, SkinRailButton } from './skins/SkinLayer';
import { KingdomSync } from './utils/kingdomView'; // витрина королевств (13.12.2026): снимок титульной; data-kv — метки предметов
import './skins/skins.css';
import TapperModal, { TapperFab } from './components/TapperModal';   // «Королевский тап» (07.12.2026)
import TopBar from './components/TopBar';
import ResourceBar from './components/ResourceBar';
import TownHallScreen, { LAUNCH_TS, useCountdown } from './components/TownHallScreen';
import BottomNav from './components/BottomNav';
import GameIcon from './components/GameIcon';
import ResourceGroupPanel from './components/ResourceGroupPanel';
// Тяжёлые панели, открывающиеся по требованию, грузим отдельными чанками
// (code-splitting): первый экран не тянет весь 3.26МБ-бандл → «летает» на
// медленной/VPN-сети (задача Олега 2026-08-26). См. lazyPanel() ниже.
const BuildPanel = lazyPanel(() => import('./components/BuildPanel'));
const TroopExchangePanel = lazyPanel(() => import('./components/TroopExchangePanel'));
const MarketPanel = lazyPanel(() => import('./components/MarketPanel'));
const BankPanel = lazyPanel(() => import('./components/BankPanel'));
const WarehousePanel = lazyPanel(() => import('./components/WarehousePanel'));
const QuestsPanel = lazyPanel(() => import('./components/QuestsPanel'));
const TasksPanel = lazyPanel(() => import('./components/TasksPanel'));

const BattleScreen = lazyPanel(() => import('./components/BattleScreen'));
import { getKingBattleReplay, feedWinterEggs, feedUnemployedWinterEggs, feedWinterTroops, stickSpearInHearth, openLeagueChest, fetchTreasuryBanner, fetchWalkersState, fetchTreasuryBuyout } from './api';
import WinterHearth from './components/WinterHearth';
import GameOverScreen from './components/GameOverScreen';
import BirthdayScreen from './components/BirthdayScreen';
const WalkersPanel = lazyPanel(() => import('./components/WalkersPanel'));
const WalkersSiegeGame = lazyPanel(() => import('./components/WalkersSiegeGame'));
const SiegePanel = lazyPanel(() => import('./components/SiegePanel'));
const FortressPanel = lazyPanel(() => import('./components/FortressPanel'));
const ValleyScreen = lazyPanel(() => import('./components/ValleyScreen')); // «Битва за долину» 15.12
const RubezhScreen = lazyPanel(() => import('./components/RubezhScreen')); // RUBEZH-2612
const RUBEZH_NAME = { ru: 'Рубеж', en: 'The Outpost', uk: 'Рубіж', tr: 'Sınır', pt: 'A Fronteira', es: 'La Frontera', ar: 'الثغر' };
const RUBEZH_DEMO = { ru: 'ДЕМО', en: 'DEMO', uk: 'ДЕМО', tr: 'DEMO', pt: 'DEMO', es: 'DEMO', ar: 'تجريبي' };
import LootNotification from './components/LootNotification';
import AnniversaryIntro, { shouldShowAnniversary } from './components/AnniversaryIntro';
const PacksScreen = lazyPanel(() => import('./components/PacksScreen'));
const KingPanel = lazyPanel(() => import('./components/KingPanel'));
const BankBasiliskPanel = lazyPanel(() => import('./components/BankBasiliskPanel'));
const ClanPanel = lazyPanel(() => import('./components/ClanPanel'));
const TournamentPanel = lazyPanel(() => import('./components/TournamentPanel'));
const FairPanel = lazyPanel(() => import('./components/FairPanel'));
import LitePanel from './components/LitePanel';
import DemoBanner from './components/DemoBanner';
import SurvivalPromo from './components/SurvivalPromo';
import GameLinks from './components/GameLinks';
const ShopPanel = lazyPanel(() => import('./components/ItemShopPanel'));
const UpgradesGroupView = lazyPanel(() => import('./components/UpgradesGroupView'));
const HeroHouseView = lazyPanel(() => import('./components/HeroHouseView'));
const RankingsPanel = lazyPanel(() => import('./components/RankingsPanel'));
import ArmyCapBanner from './components/ArmyCapBanner';

// Подписи плавающих кнопок титульной. Модульная функция (не хук): эти кнопки рендерятся в разных
// компонентах файла, часть без t() в области видимости. Язык берём тот же, что i18n (localStorage cv_lang).
const FAB_LABELS = {
  walkers: { ru: 'Ходоки', en: 'Walkers', uk: 'Ходоки', es: 'Caminantes', pt: 'Caminhantes', tr: 'Yürüyenler', ar: 'الزاحفون' },
  siege: { ru: 'Осада', en: 'Siege', uk: 'Облога', es: 'Asedio', pt: 'Cerco', tr: 'Kuşatma', ar: 'الحصار' },
  cards: { ru: 'Карты', en: 'Cards', uk: 'Карти', es: 'Cartas', pt: 'Cartas', tr: 'Kartlar', ar: 'البطاقات' },
  tavern: { ru: 'Таверна', en: 'Tavern', uk: 'Таверна', es: 'Taberna', pt: 'Taverna', tr: 'Meyhane', ar: 'الحانة' },
  garden: { ru: 'Сад', en: 'Garden', uk: 'Сад', es: 'Jardín', pt: 'Jardim', tr: 'Bahçe', ar: 'الحديقة' },
};
function fabT(key) {
  let lang = 'ru';
  try { lang = localStorage.getItem('cv_lang') || (window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || 'ru').slice(0, 2); } catch (e) { /* приватный режим */ }
  const m = FAB_LABELS[key] || {};
  return m[lang] || m.ru || key;
}

const ArmyTransitionPanel = lazyPanel(() => import('./components/ArmyTransitionPanel'));

// HOC: оборачивает лениво-подгружаемую панель в собственный Suspense, чтобы во
// время докачки её чанка мигал только небольшой лоадер на месте панели, а не
// весь экран. Идентичность компонента стабильна (создаётся на уровне модуля).
function PanelFallback() {
  // Страховка от «вечного спиннера»: если чанк не догрузился за 8с (флаки-VPN,
  // Telegram in-app browser), показываем кнопку перезагрузки, чтобы игрок никогда
  // не залипал на крутилке (жалоба Олега 2026-08-27 «зависание не ушло»).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(id);
  }, []);
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      display: 'flex', flexDirection: 'column', gap: 18, alignItems: 'center', justifyContent: 'center',
      background: 'rgba(6,16,8,0.55)', pointerEvents: slow ? 'auto' : 'none',
    }}>
      <div style={{
        width: 46, height: 46, borderRadius: '50%',
        border: '4px solid rgba(226,213,160,0.25)',
        borderTopColor: '#e2d5a0', animation: 'cvSpin 0.8s linear infinite',
      }} />
      {slow && (
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: '10px 22px', borderRadius: 10, border: 'none',
            background: 'linear-gradient(135deg, #d4a017, #b8860b)',
            color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer',
          }}
        >{trx("🔄 Обновить")}</button>
      )}
      <style>{'@keyframes cvSpin{to{transform:rotate(360deg)}}'}</style>
    </div>
  );
}
// Докачка чанка панели по флаки-сети может зависнуть НАВСЕГДА: dynamic import()
// не отклоняется по таймауту, поэтому глобальный ErrorBoundary не срабатывает, а
// Suspense крутит спиннер бесконечно (корень «зависания» после code-split
// 2026-08-26). Оборачиваем импорт в гонку с таймаутом + ретраи; при финальном
// провале — один принудительный reload (свежий манифест чанков после деплоя).
// Guard в sessionStorage не даёт зациклить перезагрузку.
function importWithRecovery(importFn, tries = 3) {
  const TIMEOUT_MS = 15000;
  const attempt = (n) => Promise.race([
    importFn(),
    new Promise((_, rej) => setTimeout(() => rej(new Error('cv-chunk-timeout')), TIMEOUT_MS)),
  ]).catch((err) => {
    if (n > 1) return new Promise((res) => setTimeout(res, 700)).then(() => attempt(n - 1));
    // Попытки исчерпаны: вероятно устаревший/битый чанк — один тихий reload.
    try {
      const KEY = 'cv_chunk_reload_at';
      const last = +(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last > 20000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        window.location.reload();
        return new Promise(() => {}); // держим промис висящим — страница перезагружается
      }
    } catch { /* sessionStorage недоступен — пробросим ошибку в ErrorBoundary */ }
    throw err;
  });
  return attempt(tries);
}
// ПЕРФ 2026-12-02: Lazy.preload() — фоновый прогрев чанка панели (тем же
// import(), значит тем же чанком). Если модуль уже загружен к моменту монтирования
// панели, рендерим его напрямую — без кадра-спиннера Suspense. Выбор фиксируется
// на монтировании инстанса (useState), чтобы тип компонента не менялся на лету.
// Ошибка прогрева глушится и НЕ запускает reload из importWithRecovery — при
// реальном открытии панели сработает обычный путь с ретраями.
function lazyPanel(importFn) {
  let resolved = null;
  const C = lazy(() => importWithRecovery(importFn).then((m) => {
    if (!resolved && m && m.default) resolved = m.default;
    return m;
  }));
  function Lazy(props) {
    const [Ready] = useState(() => resolved);
    return (
      <Suspense fallback={<PanelFallback />}>
        {Ready ? <Ready {...props} /> : <C {...props} />}
      </Suspense>
    );
  }
  Lazy.preload = () => {
    if (resolved) return Promise.resolve();
    return importFn().then((m) => {
      if (!resolved && m && m.default) resolved = m.default;
    }).catch(() => {});
  };
  return Lazy;
}

// Одно прикреплённое титульное здание: рисуется крупно поверх фона, таскается и
// масштабируется щипком (до ×2 / ÷2 от текущего размера, задача Олега 2026-08-26).
// Свой useFloatDrag на каждое здание (id = тип), поэтому вынесено в компонент —
// хук зовётся ровно один раз на инстанс. index задаёт стартовый разлёт трёх
// зданий, чтобы они не слипались в одну точку при первом закреплении.
// Куда встаёт только что поставленное (13.12.2026): раньше — в середину экрана, под шар Royal Tap, и игрок его не видел.
// Теперь — в свободную полосу под шаром. fx — доля ширины, up — высота центра над нижней панелью в долях ширины.
// Зовётся один раз, когда предмет впервые появляется (useFloatDrag): перебираем места в полосе под шаром и выше
// и берём то, где меньше всего занято другими предметами, шаром и кнопками. share — ширина предмета в долях экрана.
function freeSpot(share, node) {
  try {
    const app = document.querySelector('#root .app'); const st = app.querySelector('.title-stack');
    const a = app.getBoundingClientRect(); const s = st.getBoundingClientRect(); const k = a.width / app.clientWidth || 1;
    if (!s.height) return null;
    const W = app.clientWidth; const H = app.clientHeight; const size = Math.min(W * share, 260);
    const cx = (s.left - a.left + s.width / 2) / k; const cy = (s.top - a.top + s.height * 0.75) / k; // слой предмета: нижняя половина .title-stack
    const busy = [...app.querySelectorAll('[data-kv], .tp-dock-ball .tp-obj'), ...document.querySelectorAll('.float-rail__slot:not(:empty), .skins-fab-slot, .walkers-fab')]
      .filter((n) => n !== node).map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0)
      .map((r) => ({ l: (r.left - a.left) / k, t: (r.top - a.top) / k, r: (r.right - a.left) / k, b: (r.bottom - a.top) / k }))
      .concat(busySpots(W, H));
    let best = null;
    for (let y = H - 84 - size / 2; y > H * 0.2; y -= 22) for (const fx of [0.5, 0.36, 0.64, 0.22, 0.78, 0.12, 0.88]) {
      const x = Math.max(size / 2 + 4, Math.min(W - size / 2 - 4, W * fx)); const up = (H - y) / H;
      if (y - size / 2 < H * 0.2) continue;
      let cost = up * 0.12 * size * size;
      for (const b of busy) cost += Math.max(0, Math.min(x + size / 2, b.r) - Math.max(x - size / 2, b.l)) * Math.max(0, Math.min(y + size / 2, b.b) - Math.max(y - size / 2, b.t));
      if (!best || cost < best.cost) best = { cost, x, y };
    }
    return best && { dx: Math.round(best.x - cx), dy: Math.round(best.y - cy) };
  } catch { return null; }
}
const PINNED_DEFAULT_OFFSETS = [{ dx: 0, dy: 0 }, { dx: -110, dy: 74 }, { dx: 110, dy: 74 }];
// Кастомные рендеры ресурсных зданий (задача Олега 2026-08-31: Шахта / Лесопилка /
// Мельница 6-го ур. тоже можно закреплять на титульной). Пиновка зданий работала
// и раньше, но ресурсные показывались крупным эмодзи — рисуем их аккуратными
// картинками-рендерами (Supercell-style, без фона).
const BUILDING_RENDER_IMG = {
  mill: '/assets/buildings/mill_render.png',
  sawmill: '/assets/buildings/sawmill_render.png',
  mine: '/assets/buildings/mine_render.png',
};
function PinnedBuilding({ entry, index, buildingsByType, buildingTypes, onOpenBuilding }) {
  // Жесты по зданию (задача Олега 2026-08-31): ОДИН тап — войти в здание,
  // ДВОЙНОЙ тап — зеркало, ТРОЙНОЙ тап — вернуть исходный вид. Плюс щипок (размер)
  // и удержание 3с (тоже зеркало). mirror:true нужен, чтобы отражение сохранялось
  // между перезапусками (loadMirror на монтировании).
  const owned = buildingsByType?.[entry.type] || [];
  // Закреплённый Рудник 6-го уровня — портал в бота CrownMiner (задача Олега
  // 2026-08-31): тап по нему на титульной открывает бота, а не карточку здания.
  const isMinerPortal = entry.type === 'mine' && (owned[0]?.level || 0) >= 6;
  const dragRef = useFloatDrag(`title-building-${entry.type}`, 'translate(-50%, -50%)', {
    stack: true,
    pinch: true,
    mirror: true,
    tapGestures: true,
    onTap: () => { if (isMinerPortal) openCrownMiner(); else onOpenBuilding?.(entry.type); },
    minScale: 0.5,
    maxScale: 2,
    defaultOffset: (node) => freeSpot(window.innerHeight < 700 ? 0.25 : 0.33, node) || PINNED_DEFAULT_OFFSETS[index],
    onRemove: () => toggleTitleBuilding({ type: entry.type }), // крестик = снять с главного экрана (вернуть — в карточке здания)
  });
  if (!owned.length) return null;
  // Рендер = арт 6-го уровня; ниже — картинка своего уровня из icon (Олег 13.12.2026).
  const renderImg = (owned[0]?.level || 1) >= 6 ? BUILDING_RENDER_IMG[entry.type] : null;
  const icon = owned[0]?.icon || buildingTypes?.[entry.type]?.icon || entry.icon;
  if (!renderImg && !icon) return null;
  // Иконки зданий обычно эмодзи (🏛️ и т.п.); загруженные картинки (/uploads/… или
  // http), кастомные рендеры ресурсных зданий и icy-рендеры замороженных Рынка/
  // Ратуши (/assets/…) — как <img>.
  const isImg = !!renderImg || (typeof icon === 'string' && (icon.startsWith('/uploads/') || icon.startsWith('/assets/') || icon.startsWith('http')));
  const imgSrc = renderImg || icon;
  return isImg ? (
    <SkinImg
      ref={dragRef}
      data-kv={`b:${entry.type}`}
      data-kv-float={`title-building-${entry.type}`}
      src={imgSrc}
      alt=""
      className="village-overlay__img village-overlay__img--pinned"
      style={{ width: '48%' }}
    />
  ) : (
    <span
      ref={dragRef}
      data-kv={`b:${entry.type}`}
      data-kv-float={`title-building-${entry.type}`}
      className="village-overlay__img village-overlay__img--pinned"
      style={{ fontSize: '34vw', lineHeight: 1, cursor: 'pointer' }}
    >
      {icon}
    </span>
  );
}

// ПЕРФ 2026-12-02: memo + стабильный onOpenBuilding из App → сцена с зданиями
// не перерисовывается на каждый рендер App.
const VillageOverlay = memo(function VillageOverlay({ buildings, buildingsByType, buildingTypes, onOpenBuilding, season }) {
  const thLvl = (buildings || []).find(b => b.type === 'townhall')?.level || 1;
  const fortLvl = (buildings || []).find(b => b.type === 'fortress')?.level || 0;
  const lvl = Math.min(10, Math.max(1, thLvl + fortLvl));

  const [imgFailed, setImgFailed] = useState({});

  // Титульные здания, выбранные игроком долгим нажатием на карточку — до 3 штук
  // (задача Олега 2026-08-11 / 2026-08-26). Перерисовываемся по событию из titleBuilding.js.
  const [pinned, setPinned] = useState(() => getTitleBuildings());
  useEffect(() => {
    let prev = getTitleBuildings() || [];
    const onChange = () => {
      const cur = getTitleBuildings() || [];
      cur.filter((e) => !prev.some((x) => x.type === e.type)).forEach((e) => forgetFloatZ(`title-building-${e.type}`)); // закрепили заново — встаёт сверху
      prev = cur; setPinned(cur);
    };
    window.addEventListener(TITLE_BUILDING_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener(TITLE_BUILDING_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, []);

  // Если игрок прикрепил здания — показываем их крупно вместо замка, каждое
  // кликабельно, перетаскиваемо и масштабируемо щипком.
  const validPinned = (pinned || []).filter((e) => (buildingsByType?.[e.type] || []).length > 0);
  if (validPinned.length) {
    return (
      <div className="village-overlay village-overlay--multi">
        {validPinned.map((entry, i) => (
          <PinnedBuilding
            key={entry.type}
            entry={entry}
            index={i}
            buildingsByType={buildingsByType}
            buildingTypes={buildingTypes}
            onOpenBuilding={onOpenBuilding}
          />
        ))}
      </div>
    );
  }

  // Замки убраны из игры полностью (задача Олега 2026-08-31: «эти все замки убирай
  // из игры полностью, от маленького до большого убери, не грузи ими игру»).
  // Дефолтный рендер деревни/замка (/assets/village-N.png, уровни 1..10) больше не
  // показываем — только пин-здания игрока (блок validPinned выше) и садоводство.
  return null;
});

// Садоводство — купленные декорации (участки/кустики/деревья), расставленные
// игроком на титульной странице (задача Олега 2026-08-29 → на прод 2026-08-31).
// Каждый объект таскается, масштабируется и вращается ДВУМЯ пальцами и зеркалится
// удержанием 3с — свой useFloatDrag(pinch+mirror+rotate). index задаёт стартовый
// разлёт, чтобы новые объекты не слипались в одну точку.
const GARDEN_DEFAULT_OFFSETS = [
  { dx: -120, dy: 30 }, { dx: 120, dy: 30 }, { dx: -60, dy: 110 }, { dx: 60, dy: 110 },
  { dx: -150, dy: -40 }, { dx: 150, dy: -40 }, { dx: 0, dy: 70 }, { dx: 0, dy: -60 },
  { dx: -90, dy: -110 }, { dx: 90, dy: -110 }, { dx: -180, dy: 90 }, { dx: 180, dy: 90 },
];
function PinnedGarden({ entry, index }) {
  const canRotate = isRotatableGarden(entry);
  const dragRef = useFloatDrag(`garden-${entry.instId || entry.id}`, 'translate(-50%, -50%)', {
    stack: true,
    pinch: true,
    mirror: true,
    tapGestures: true, // двойной тап — зеркало, тройной — исходный размер (Олег 2026-08-30)
    rotate: canRotate,
    minScale: 0.4,
    maxScale: 3,
    defaultOffset: (node) => freeSpot(0.22, node) || GARDEN_DEFAULT_OFFSETS[index % GARDEN_DEFAULT_OFFSETS.length],
    // Долгое зажатие → красный крестик; тап по нему снимает эту копию с титульной
    // и возвращает объект на склад в Садоводство (задача Олега 2026-08-31).
    onRemove: () => removeInstanceById(entry.instId || entry.id),
  });
  if (!entry.img) return null;
  // entry.img лежит в localStorage (путь оригинала) — скин подменяем при выводе.
  return (
    <SkinImg
      ref={dragRef}
      data-kv={`g:${entry.id}`}
      data-kv-float={`garden-${entry.instId || entry.id}`}
      src={entry.img}
      alt=""
      className="village-overlay__img--pinned garden-overlay__item"
      // порядок перекрытия — общая стопка титульной (useFloatDrag, opts.stack)
      draggable={false}
    />
  );
}
function GardenOverlay() {
  const [placed, setPlaced] = useState(() => getPlacedGarden());
  useEffect(() => {
    const on = () => setPlaced(getPlacedGarden());
    window.addEventListener(GARDEN_DECOR_EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(GARDEN_DECOR_EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  if (!placed.length) return null;
  return (
    <div className="village-overlay garden-overlay">
      {placed.map((e, i) => <PinnedGarden key={e.instId || e.id} entry={e} index={i} />)}
    </div>
  );
}

// Замки уровней, поставленные игроком из вкладки «Замки» окна «Оформление города»
// (задача Олега 2026-12-02, STAGE). Та же механика, что у сада: свой useFloatDrag
// на копию — палец двигает, щипок масштабирует (0.3–3), двойной тап — зеркало,
// долгое нажатие — крестик «убрать» (ничего не тратит, замок остаётся в списке).
// Узел — <div> с картинкой внутри: крестик дописывается ВНУТРЬ узла, а в <img> он
// не отрисовался бы. Касания ловит только сам замок (pointer-events слоя — none).
// Картинка по скину выбирается при выводе (skinAsset), в записи — только уровень.
// Место по умолчанию (03.12): не центр сцены (там костёр с ∞), а свободная зона
// нижней части сцены по центру-слева. Сдвиг — в долях ширины колонки .app
// (на телефоне 390 px ≈ −45 / +85 px), дальше useFloatDrag держит в рамке.
function castleDefaultOffset() {
  let w = 390;
  try { w = document.querySelector('.app')?.clientWidth || window.innerWidth || 390; } catch { /* ignore */ }
  w = Math.min(w, 640);
  return { dx: -Math.round(w * 0.115), dy: Math.round(w * 0.22) };
}
function PinnedCastle({ entry, index, offset, width }) {
  useSkin();
  const dragRef = useFloatDrag(`castle-${entry.instId}`, 'translate(-50%, -50%)', {
    stack: true,
    pinch: true,
    mirror: true,
    tapGestures: true,
    minScale: 0.3,
    maxScale: 3,
    defaultOffset: offset || castleDefaultOffset(),
    onRemove: () => removeCastleInstance(entry.instId),
  });
  const orig = castleImg(entry.lvl);
  const src = skinAsset(orig);
  return (
    <div ref={dragRef} className="village-overlay__img--pinned castle-overlay__item" style={width ? { width } : undefined} data-castle-lvl={entry.lvl} data-kv={`c:${entry.lvl}`} data-kv-float={`castle-${entry.instId}`}>
      <img
        className="castle-overlay__img"
        src={src}
        alt=""
        draggable={false}
        decoding="async"
        onError={(e) => {
          // ледяной не загрузился → классический webp → исходный PNG уровня
          const img = e.currentTarget;
          const cur = img.getAttribute('src');
          if (cur !== orig && cur !== castleFallback(entry.lvl)) img.setAttribute('src', orig);
          else if (cur !== castleFallback(entry.lvl)) img.setAttribute('src', castleFallback(entry.lvl));
        }}
      />
      {/* 03.12: касания ловит только «тело» замка, прозрачные поля картинки — нет */}
      <span className="castle-overlay__hit" aria-hidden="true" />
    </div>
  );
}
// Размер колонки .app и центр слоя предметов в её координатах (без зума сцены сада).
function useSceneBox(ref) {
  const [box, setBox] = useState(null);
  useEffect(() => {
    const el = ref.current;
    const app = el && el.closest('.app');
    if (!el || !app) return undefined;
    const upd = () => {
      const a = app.getBoundingClientRect(); const o = el.getBoundingClientRect();
      const s = (app.clientWidth && a.width / app.clientWidth) || 1;
      setBox({ w: app.clientWidth, h: app.clientHeight, cx: (o.left - a.left) / s + el.offsetWidth / 2, cy: (o.top - a.top) / s + el.offsetHeight / 2 });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(app); ro.observe(el); } catch { window.addEventListener('resize', upd); }
    return () => { if (ro) ro.disconnect(); else window.removeEventListener('resize', upd); };
  }, [ref]);
  return box && box.w > 0 && box.h > 0 ? box : null;
}
// Стартовый замок новичка: сам встаёт слева от шара и растёт с уровнем города.
function useRestoreEpoch() {
  const [n, setN] = useState(0);
  useEffect(() => { const on = () => setN((x) => x + 1); window.addEventListener('cv-layout-restored', on); return () => window.removeEventListener('cv-layout-restored', on); }, []);
  return n;
}
function AutoCastle({ lvl }) {
  const epoch = useRestoreEpoch();
  const ref = useRef(null);
  const box = useSceneBox(ref);
  const p = box && castlePlace(box.w, box.h, lvl);
  return (
    <div ref={ref} className="village-overlay castle-overlay">
      {p && <PinnedCastle key={`${epoch}|${box.w}x${box.h}|${Math.round(box.cx)},${Math.round(box.cy)}`} entry={{ instId: AUTO_CASTLE_ID, lvl }} index={0} width={p.w}
        offset={{ dx: Math.round(p.x - box.cx), dy: Math.round(p.y - p.w / 2 - box.cy) }} />}
    </div>
  );
}
function PlacedCastle({ entry, index }) {
  const ref = useRef(null);
  const box = useSceneBox(ref);
  const p = box && castlePlace(box.w, box.h, entry.lvl);
  return (
    <div ref={ref} className="village-overlay castle-overlay">
      {p && <PinnedCastle key={`${box.w}x${box.h}|${Math.round(box.cx)},${Math.round(box.cy)}`} entry={entry} index={index} width={p.w}
        offset={{ dx: Math.round(p.x - box.cx), dy: Math.round(p.y - p.w / 2 - box.cy) }} />}
    </div>
  );
}
function CastleOverlay({ lvl }) {
  const epoch = useRestoreEpoch();
  const [placed, setPlaced] = useState(() => getPlacedCastles());
  useEffect(() => {
    const on = () => setPlaced(getPlacedCastles());
    window.addEventListener(CASTLE_DECOR_EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(CASTLE_DECOR_EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  if (!placed.length) {
    const customized = getTitleBuildings().length > 0 || getPlacedGarden().length > 0 || getPaths().length > 0;
    return autoCastleOn(customized) ? <AutoCastle lvl={lvl} /> : null;
  }
  if (placed[0].instId.startsWith('c')) return <PlacedCastle key={placed[0].instId + epoch} entry={placed[0]} index={0} />;
  return (
    <div className="village-overlay castle-overlay">
      {placed.map((e, i) => <PinnedCastle key={e.instId} entry={e} index={i} />)}
    </div>
  );
}

// Новогодний декор скина (ёлка, подарки, фонари, снеговик, пряничный домик и т.п.) —
// задача Олега 2026-12-04, дополнено 13.12 (Дрон): двигать, увеличивать И убирать
// «как и остальное». Раньше спрайты лежали в фоновом слое SkinDecor (касания не
// ловил), теперь — здесь, в сцене, с той же механикой, что у замков: палец двигает,
// щипок масштабирует (0.3–3), двойной тап — зеркало, тройной — исходный размер,
// долгое зажатие — крестик ✕, которым элемент убирается. Место по умолчанию — прежнее
// место на фоне: координаты в % портретного фона 1080×2340 (cover, center top на .app),
// x — центр, y — «ноги». Узел опирается «ногами» на точку (base translate(-50%,-100%)),
// сдвиг до неё — defaultOffset от центра .village-overlay. Скрытый декор возвращает
// кнопка «🔄 вернуть всё» (idIsResettable теперь сбрасывает и xmas-*).
function PinnedXmasDecor({ item, offset, width }) {
  const dragRef = useFloatDrag(`xmas-${item.id}`, 'translate(-50%, -100%)', {
    stack: 'base', // внизу, пока не тронули; тронутый последним предмет — сверху (Олег 12.12)
    pinch: true,
    mirror: true,
    tapGestures: true,
    minScale: 0.3,
    maxScale: 3,
    defaultOffset: offset,
  });
  return (
    <div ref={dragRef} className="village-overlay__img--pinned xmas-overlay__item" style={{ width }} data-xmas={item.id} data-kv={`x:${item.id}`} data-kv-float={`xmas-${item.id}`}>
      <img className="xmas-overlay__img" src={item.url} alt="" draggable={false} decoding="async"
        onError={(e) => { e.currentTarget.style.display = 'none'; }} />
    </div>
  );
}
function XmasDecorOverlay() {
  const { decor } = useSkin();
  const ref = useRef(null);
  const box = useSceneBox(ref);
  const places = box ? festivePlaces(box.w, box.h) : {};
  const epoch = useRestoreEpoch();
  return (
    <div ref={ref} className="village-overlay xmas-overlay">
      {box && decor.map((it) => {
        // без своего места (тесный экран, лишние предметы) показываем только то, что игрок двигал сам
        let moved = false;
        try { moved = localStorage.getItem(`floatpos:xmas-${it.id}`) != null; } catch { /* ignore */ }
        const p = places[it.id] || (moved ? { x: box.cx, y: box.cy, w: Math.round(box.w * 0.12) } : null);
        if (!p) return null;
        return <PinnedXmasDecor key={`${epoch}${it.id}-${box.w}x${box.h}|${Math.round(box.cx)},${Math.round(box.cy)}`} item={it} width={p.w} offset={{ dx: Math.round(p.x - box.cx), dy: Math.round(p.y - box.cy) }} />;
      })}
    </div>
  );
}
// Кнопка «Сад» на титульной (правый рейл): тап — магазин декораций, удержание —
// вход в режим Садоводства. Задача Олега 2026-08-31: кнопку можно ТАСКАТЬ по
// экрану, как остальные плавающие кнопки (useFloatDrag), позиция запоминается.
// noHide — по долгому тапу НЕ показываем крестик-скрытие: долгое удержание здесь
// означает «войти в режим сада». Движение пальца отменяет таймер входа (это драг).
function GardenFloatButton({ onOpenShop, onEnterGarden }) {
  const dragRef = useFloatDrag('garden-rail', '', { noHide: true });
  const lp = useRef({ timer: null, fired: false, moved: false, sx: 0, sy: 0 });
  const onDown = (e) => {
    const s = lp.current;
    s.fired = false; s.moved = false; s.sx = e.clientX; s.sy = e.clientY;
    if (s.timer) clearTimeout(s.timer);
    if (document.body.classList.contains('tp-docked')) return; // режим тапа: удержание не уводит в сад
    s.timer = setTimeout(() => { if (!s.moved) { s.fired = true; onEnterGarden?.(); } }, 550);
  };
  const onMove = (e) => {
    const s = lp.current;
    if (!s.timer) return;
    if (Math.hypot(e.clientX - s.sx, e.clientY - s.sy) > 12) {
      s.moved = true; clearTimeout(s.timer); s.timer = null;
    }
  };
  const clearTimer = () => { const s = lp.current; if (s.timer) { clearTimeout(s.timer); s.timer = null; } };
  const onClick = (e) => {
    const s = lp.current;
    if (s.fired || s.moved) { e.preventDefault(); e.stopPropagation(); s.fired = false; return; }
    onOpenShop?.();
  };
  return (
    <button
      ref={dragRef}
      className="garden-float-btn"
      title={trx("Садоводство (удержи — режим сада)")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onClick={onClick}
    >
      <SkinImg className="garden-float-btn__img" src="/assets/garden/garden-premium-arbor.png" skinKey="rail.right.garden" alt="" draggable={false} />
      <span className="garden-float-btn__tag">{fabT('garden')}</span>
    </button>
  );
}

const RESOURCE_GROUP_CHILDREN = ['mill', 'sawmill', 'mine'];
// ПЕРФ 2026-12-02: константы вместо литералов в JSX — memo(BottomNav) не сбивается.
const EMPTY_NAV_ITEMS = [];
const ONBOARD_IDS_TOWNHALL = ['townhall'];
const ONBOARD_IDS_HUT = ['townhall', 'hut'];
const BARRACKS_GROUP_CHILDREN = ['infantry', 'archers', 'cavalry', 'catapults'];
const MILITARY_GROUP_CHILDREN = ['infantry', 'archers', 'cavalry', 'catapults', 'fortress'];
const UPGRADES_GROUP_CHILDREN = ['forge', 'laboratory'];

const IS_STAGE = window.location.hostname.includes('stage');
const IS_TEST  = window.location.hostname.includes('test');
const BOT_LINK = IS_STAGE
  ? 'https://t.me/crownvillestagebot'
  : IS_TEST
    ? 'https://t.me/CrownvilleTesterBot'
    : 'https://t.me/crownvillebot';
const BOT_HANDLE = IS_STAGE
  ? '@crownvillestagebot'
  : IS_TEST
    ? '@CrownvilleTesterBot'
    : '@crownvillebot';
// NOTG-2012: вне Telegram (нет initData) загрузка не висит вечно: через 2.5 с показываем «Игра открывается в Telegram».
function LoadingBody({ children }) {
  const [late, setLate] = useState(false);
  const noTg = !window.Telegram?.WebApp?.initData;
  useEffect(() => {
    if (!noTg) return undefined;
    const id = setTimeout(() => setLate(true), 2500);
    return () => clearTimeout(id);
  }, [noTg]);
  if (!(noTg && late)) return children;
  const ru = /^(ru|uk|be|kk)/i.test(navigator.language || '');
  return (
    <>
      <div className="loading-crown">👑</div>
      <h1 className="loading-title">Crownville</h1>
      <p className="error-text" style={{ marginBottom: 16, maxWidth: 320, textAlign: 'center', color: '#fff', fontSize: 17, fontWeight: 600, textShadow: '0 1px 8px rgba(0,0,0,.75)' }}>
        {trx("Игра открывается в Telegram")}
      </p>
      <a href={BOT_LINK} style={{ display: 'inline-block', marginTop: 8, padding: '12px 32px', borderRadius: 12, background: 'var(--gold, #d4a017)', color: '#111', fontWeight: 700, fontSize: 16, textDecoration: 'none' }}>
        🏰 {trx("Открыть")} {BOT_HANDLE}
      </a>
      <GameLinks variant="splash" />
    </>
  );
}

const MANIFEST_URL = IS_STAGE
  ? 'https://stage.crownville.online/tonconnect-manifest.json'
  : 'https://crownville.online/tonconnect-manifest.json';

const TC_UI_PREFS = {
  actionsConfiguration: {
    twaReturnUrl: BOT_LINK,
  },
  restoreConnection: true,
};

function GraceBanner({ graceEndsAt, graceMultiplier }) {
  const { t, lang } = useT();
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem('grace_banner_dismissed') === '1'; } catch { return false; }
  });
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  useEffect(() => {
    const iv = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60000);
    return () => clearInterval(iv);
  }, []);
  const remaining = graceEndsAt - now;
  if (remaining <= 0) return null;
  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);
  const pct = Math.round((graceMultiplier || 0) * 100);
  const wikiBase = 'https://wiki.crownville.online/#';
  const wikiUrl = lang === 'en' ? `${wikiBase}/rebalance` : `${wikiBase}/${lang}/rebalance`;
  const openWiki = () => window.open(wikiUrl, '_blank');
  const dismiss = (e) => {
    e.stopPropagation();
    setDismissed(true);
    try { localStorage.setItem('grace_banner_dismissed', '1'); } catch {}
  };
  if (dismissed) {
    return (
      <div className="grace-banner grace-banner--mini" onClick={() => { setDismissed(false); try { localStorage.removeItem('grace_banner_dismissed'); } catch {} }}>
        <span className="grace-banner__icon">🛡️</span>
        <span className="grace-banner__mini-text">{pct}% · {days}{t('common.day')} {hours}{t('common.hour')}</span>
      </div>
    );
  }
  return (
    <div className="grace-banner" onClick={openWiki} style={{ cursor: 'pointer' }}>
      <span className="grace-banner__icon">🛡️</span>
      <div className="grace-banner__text">
        <div className="grace-banner__title">{(t('rebalance.gracePeriodActiveLinear') || 'Transition period — penalties at {pct}%').replace('{pct}', pct)}</div>
        <div className="grace-banner__timer">{(t('rebalance.gracePeriodEnds') || 'Ends in {days}d {hours}h').replace('{days}', days).replace('{hours}', hours)}</div>
      </div>
      <button className="grace-banner__close" onClick={dismiss}>✕</button>
    </div>
  );
}

// Баннер на входе «Сегодня можешь забрать Василиска Александрину» (Olegka
// 2026-09-23). Виден держателю/арендатору Посоха раз в неделю в его случайный
// день, пока шанс не использован. Клик → открыть раздел Ходоки (там охота).
function BasiliskHuntBanner({ data, onOpen }) {
  const { t } = useT();
  const bh = data && data.basiliskHunt;
  const wk = (bh && bh.weekKey) || '';
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!wk) { setDismissed(false); return; }
    try { setDismissed(localStorage.getItem('cv_basilisk_hunt_dismiss') === wk); } catch { setDismissed(false); }
  }, [wk]);
  if (!bh || !bh.bannerActive || dismissed) return null;
  const pct = Math.round((bh.winChance || 0.02) * 100);
  const dismiss = (e) => {
    e.stopPropagation();
    setDismissed(true);
    try { localStorage.setItem('cv_basilisk_hunt_dismiss', wk); } catch { /* ignore */ }
  };
  return (
    <button className="siege-banner siege-banner--now" onClick={onOpen} type="button">
      <span className="siege-banner__img" style={{ backgroundImage: `url(${skinAsset('/assets/basilisk-boss.png')})` }} />
      <span className="siege-banner__body">
        <span className="siege-banner__title">{t('wpx.bhBannerTitle', { name: bh.name })}</span>
        <span className="siege-banner__sub">{t('wpx.bhBannerSub', { pct })}</span>
      </span>
      <span className="siege-banner__cta">{t('siege.bannerCta')}</span>
      <span
        onClick={dismiss}
        style={{ position: 'absolute', top: 2, right: 6, fontSize: 16, lineHeight: 1, opacity: 0.7, cursor: 'pointer' }}
      >✕</span>
    </button>
  );
}

// Баннер «Золото дорожает весной» на Титульной (задача Олега 2026-08-24): мы
// обещали, что весной цена апгрейдов в золоте начнёт расти. Сегодня — последний
// день по базовой цене, с завтра курс прибавляет +10 000 gold каждый день.
// Стимул купить сейчас, пока дёшево. Данные из state.goldPerTon (springDaysElapsed
// = сколько суток МСК прошло от якоря: 0 сегодня, 1 завтра, …). Закрывается на
// текущие сутки, но снова показывается каждый новый день (сообщение тоже меняется).
function GoldRiseBanner({ goldPerTon }) {
  const { t } = useT();
  const gp = goldPerTon;
  const [, setTick] = useState(0);
  const dayIdx = gp?.springDaysElapsed ?? 0;
  // Закрывается как остальные плавающие элементы титульной: ДОЛГИЙ тап по баннеру
  // показывает крестик ✕ в углу, тап по нему прячет (localStorage floathidden,
  // сбрасывается кнопкой 🔄). Прежний угловой ✕ не срабатывал (Olegka 2026-08-25).
  const dragRef = useFloatDrag('goldrise-banner');
  useEffect(() => {
    if (!gp?.growthPerDay) return undefined;
    const iv = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(iv);
  }, [gp?.growthPerDay]);
  if (!gp || !gp.growthPerDay) return null;
  const perDay = Number(gp.growthPerDay).toLocaleString('ru-RU');
  const rate = Number(gp.rate || gp.base || 0).toLocaleString('ru-RU');
  const today = dayIdx === 0;
  // Обратный отсчёт до ближайшей полуночи по МСК (UTC+3), когда цена подрастёт.
  const mskSec = Math.floor(Date.now() / 1000) + 3 * 3600;
  const remain = 86400 - (mskSec % 86400);
  const hh = Math.floor(remain / 3600);
  const mm = Math.floor((remain % 3600) / 60);
  const body = today
    ? t('goldRise.today', { perDay, defaultValue: 'Сегодня — последний день по текущей цене. С завтра цена апгрейдов в золоте прибавляет +{perDay} gold каждый день. Бери сейчас, пока дёшево!' })
    : t('goldRise.rising', { perDay, defaultValue: 'Цена апгрейдов в золоте растёт: +{perDay} gold каждый день. Чем позже — тем дороже за золото.' });
  return (
    <div className="goldrise-banner" ref={dragRef}>
      <span className="goldrise-banner__icon">📈</span>
      <div className="goldrise-banner__text">
        <div className="goldrise-banner__title">{t('goldRise.title', { defaultValue: 'Золото дорожает весной' })}</div>
        <div className="goldrise-banner__body">{body}</div>
        <div className="goldrise-banner__sub">
          {t('goldRise.now', { rate, defaultValue: 'Сейчас 1 💎GRAM = {rate} gold' })}
          {today ? ` · ${t('goldRise.until', { hh, mm, defaultValue: 'до подорожания {hh}ч {mm}м' })}` : ''}
        </div>
      </div>
    </div>
  );
}

function LaunchBanner() {
  return null;
}

// ── Баннер казны Амулета Дракариса (Olegka 2026-08-31) ───────────────────────
// «Выкладывай на титульную, что держатель казны Амулета сделал сегодня с ней.»
// Весь город видит распоряжение общей казной: сегодняшние действия (банк/кредит)
// либо текущее размещение средств. Данные — публичный /api/walkers/treasury/banner.
// Убирается НАЖАТИЕМ И УДЕРЖАНИЕМ (~0.55с) по баннеру — задача Олега 2026-09-01
// («баннер сделай снимающимся через нажатие и удержание»). Скрытие запоминается по
// «сигнатуре» (держатель + сегодняшний текст) в localStorage: тот же баннер не
// вылезает снова после перезагрузки, но НОВОЕ действие держателя показывает его
// заново. Крестик ✕ дублирует то же скрытие для наглядности.
const TREASURY_DISMISS_KEY = 'cv_treasury_banner_dismiss';
function TreasuryBanner() {
  const [b, setB] = useState(null);
  const [dismissedSig, setDismissedSig] = useState(() => {
    try { return localStorage.getItem(TREASURY_DISMISS_KEY) || ''; } catch { return ''; }
  });
  const lp = useRef({ timer: null, sx: 0, sy: 0, moved: false });
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchTreasuryBanner()
        .then((r) => { if (alive && r && r.active) setB(r); })
        .catch(() => {});
    };
    load();
    const iv = setInterval(load, 120000); // раз в 2 минуты
    return () => { alive = false; clearInterval(iv); };
  }, []);
  if (!b || !b.active) return null;
  const fmt = (n) => {
    const v = Math.floor(Number(n) || 0);
    if (v >= 1e9) return (v / 1e9).toFixed(2).replace(/\.00$/, '') + (" " + trx("млрд"));
    if (v >= 1e6) return (v / 1e6).toFixed(2).replace(/\.00$/, '') + (" " + trx("млн"));
    if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + trx("к");
    return String(v);
  };
  const acts = Array.isArray(b.actions) ? b.actions : [];
  const label = (a) => {
    if (a.action === 'bank_deposit') return trx("внёс {0} в банк", [fmt(a.amount)]);
    if (a.action === 'bank_withdraw') return trx("забрал {0} из банка", [fmt(a.amount)]);
    if (a.action === 'loan') return trx("выдал кредит {0}{1}", [fmt(a.amount), a.targetName ? ' → ' + a.targetName : '']);
    return `${a.action} ${fmt(a.amount)}`;
  };
  // Показываем только ПОСЛЕДНИЕ действия держателя (лог приходит новыми вперёд),
  // чтобы баннер не разрастался за весь день. Олег 03.09.
  const RECENT_ACTS = 2;
  const recent = acts.slice(0, RECENT_ACTS);
  const todayText = recent.length
    ? recent.map(label).join('; ') + (acts.length > recent.length ? ' …' : '')
    : trx("сегодня без движений · 🪙 {0} · 🏦 {1} · 💳 {2}", [fmt(b.balance), fmt(b.bank), fmt(b.onLoan)]);
  const sig = `${b.holderName}|${todayText}`;
  if (dismissedSig === sig) return null;

  const dismiss = () => {
    try { localStorage.setItem(TREASURY_DISMISS_KEY, sig); } catch {}
    setDismissedSig(sig);
    try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('medium'); } catch {}
  };
  const onDown = (e) => {
    const s = lp.current;
    s.moved = false; s.sx = e.clientX; s.sy = e.clientY;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => { if (!s.moved) dismiss(); }, 550);
  };
  const onMove = (e) => {
    const s = lp.current;
    if (!s.timer) return;
    if (Math.hypot(e.clientX - s.sx, e.clientY - s.sy) > 12) { s.moved = true; clearTimeout(s.timer); s.timer = null; }
  };
  const clearTimer = () => { const s = lp.current; if (s.timer) { clearTimeout(s.timer); s.timer = null; } };
  return (
    <div
      className="treasury-banner"
      title={trx("Нажми и удержи, чтобы убрать")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
    >
      <span className="treasury-banner__icon">🐉</span>
      <div className="treasury-banner__text">
        <div className="treasury-banner__title">{trx("Казна Амулета · держатель {0}", [b.holderName])}</div>
        <div className="treasury-banner__body">{todayText}</div>
      </div>
      <button className="treasury-banner__close" onClick={(e) => { e.stopPropagation(); dismiss(); }}>✕</button>
    </div>
  );
}

// ── Баннер «Казна Короны» (Olegka 2026-10-13) ────────────────────────────────
// Счётчик голда, оставшегося у казны на откуп ресурсов/яиц у игроков: тикает
// вниз, когда Корона выкупает лоты. Когда казна опустеет — откуп ляжет на тех,
// кто покупает землю в Новых Землях; кнопка ведёт в бота по реф-ссылке владельца.
// Крестик прячет баннер до следующих суток (МСК).
const CROWN_LANDS_URL = 'https://t.me/NewCrownLandsBot?start=ref_393596785';
const CROWN_TREASURY_DISMISS_KEY = 'cv_crown_treasury_banner_dismiss';
// Ниже этого остатка казна считается вычерпанной — меняем текст (Olegka 2026-10-15).
const CROWN_TREASURY_EMPTY_BELOW = 1_000_000; // Olegka 2026-10-15: казна у пола 1 млрд, выкуп яиц встал → «вычерпана» уже с остатка <1М
function CrownTreasuryBanner() {
  const { t } = useT();
  const mskDay = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  const [b, setB] = useState(null);
  const [shown, setShown] = useState(null);
  const shownRef = useRef(null);
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(CROWN_TREASURY_DISMISS_KEY) === mskDay(); } catch { return false; }
  });
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchTreasuryBuyout()
        .then((r) => { if (alive && r && typeof r.gold === 'number') setB(r); })
        .catch(() => {});
    };
    load();
    const iv = setInterval(load, 20000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  // Плавная «отмотка» числа к новому значению казны.
  const target = b ? b.gold : null;
  useEffect(() => {
    if (target == null) return undefined;
    const from = shownRef.current;
    if (from == null || from === target) { shownRef.current = target; setShown(target); return undefined; }
    const start = performance.now();
    const DUR = 2500;
    let raf = 0;
    const step = (now) => {
      const k = Math.min(1, (now - start) / DUR);
      const v = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
      shownRef.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  if (!b || !b.active || shown == null || dismissed) return null;
  const openLands = () => {
    const tg = window.Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(CROWN_LANDS_URL);
    else window.open(CROWN_LANDS_URL, '_blank');
  };
  const dismiss = (e) => {
    e.stopPropagation();
    setDismissed(true);
    try { localStorage.setItem(CROWN_TREASURY_DISMISS_KEY, mskDay()); } catch { /* ignore */ }
  };
  return (
    <div className="crown-treasury-banner" onClick={openLands} role="button">
      <div className="crown-treasury-banner__text">
        <div className="crown-treasury-banner__title"><SkinImg className="crown-treasury-banner__crown" src="/assets/emoji/1f451.webp" alt="" />{t('crownTreasury.title', { defaultValue: 'Казна Короны: осталось золота' })}</div>
        <div className="crown-treasury-banner__count"><SkinImg className="crown-treasury-banner__coin" src="/assets/emoji/1fa99.webp" alt="" />{Math.max(0, shown).toLocaleString('ru-RU')}</div>
        <div className="crown-treasury-banner__body">{b.gold < CROWN_TREASURY_EMPTY_BELOW
          ? t('crownTreasury.empty', { defaultValue: 'Казна вычерпана. Дальше только лорды в силах покупать и продавать всё, что нужно.' })
          : t('crownTreasury.body', { defaultValue: 'Корона откупает ресурсы и яйца у игроков, и казна тает. Как только она опустеет, откуп ляжет только на плечи тех, кто хочет купить землю в Новых Землях.' })}</div>
        <span className="crown-treasury-banner__cta">
          <SkinImg className="crown-treasury-banner__logo" src="/assets/crownlands-logo.png" alt="" />
          <span className="crown-treasury-banner__cta-label">{t('crownTreasury.cta', { defaultValue: 'Новые Земли' })} →</span>
        </span>
      </div>
      <button className="crown-treasury-banner__close" onClick={dismiss} type="button">✕</button>
    </div>
  );
}

// Титульное видео с Ярмаркой на главной странице. Показывается, только пока
// ярмарка открыта (`show`), и пропадает сам, когда сезон ярмарки закрывается
// (через 3 дня). Видео стартует без звука (autoplay-policy браузера), а после
// первого касания включает звук — если музыка включена в настройках. Тумблер
// «Музыка» в настройках (cv_music) глушит/включает звук как обычно; громкость
// берётся из cv_vol. Задача Олега (video), 2026-08-08.
function FairTitleVideo({ show, src = '/assets/fair-video.mp4', poster }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!show) return undefined;
    let interacted = false;
    const readMusicOn = () => {
      try { const v = localStorage.getItem('cv_music'); return v !== null ? JSON.parse(v) : true; }
      catch { return true; }
    };
    const readVol = () => {
      try { const v = localStorage.getItem('cv_vol'); return (v !== null ? JSON.parse(v) : 20) / 100; }
      catch { return 0.2; }
    };
    const apply = () => {
      const el = ref.current;
      if (!el) return;
      el.volume = readVol();
      // Звучит только после первого касания И если музыка включена в настройках.
      el.muted = !(interacted && readMusicOn());
      el.play().catch(() => {});
    };
    const onInteract = () => { interacted = true; apply(); };
    apply();
    const iv = setInterval(apply, 1000);
    const evs = ['pointerdown', 'touchstart', 'click', 'keydown'];
    for (const ev of evs) document.addEventListener(ev, onInteract, { capture: true, passive: true });
    return () => {
      clearInterval(iv);
      for (const ev of evs) document.removeEventListener(ev, onInteract, { capture: true });
    };
  }, [show]);
  // Видео становится видимым ТОЛЬКО когда реально пошло воспроизведение.
  // На iPhone (Safari) при заблокированном автоплее (LTE/VPN/Low Power) нативный
  // видео-слой рисует ЧЁРНЫЙ прямоугольник — ни poster-атрибут, ни CSS-фон его
  // не перекрывают. Поэтому poster держим ОТДЕЛЬНЫМ слоем-картинкой ПОД видео,
  // а само видео проявляем по событию playing. Не пошло видео — виден кадр.
  const [playing, setPlaying] = useState(false);
  if (!show) return null;
  return (
    <div className="fair-title-video-wrap" aria-hidden="true">
      {poster && (
        <div
          className="fair-title-poster"
          style={{ backgroundImage: `url(${poster})` }}
        />
      )}
      <video
        ref={ref}
        className="fair-title-video"
        src={src}
        poster={poster}
        style={{ opacity: playing ? 1 : 0 }}
        onPlaying={() => setPlaying(true)}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        controls={false}
        disablePictureInPicture
      />
    </div>
  );
}

// (Удалено 2026-08-27, задача Олега «зависание из-за фона»): одноразовая
// заставка-интро SpringIntroVideo тянула тяжёлый spring-video.mp4 (8МБ) и
// была мёртвым кодом (нигде не рендерилась). Весенний фон теперь — лёгкая
// статичная картинка spring-title.jpg (ниже по коду). Старое видео убрано.

// Универсальный таймер-шильдик, который рендерится под плавающей кнопкой.
// variant: 'ends' (золотой — до окончания события),
//          'starts' (синий — до начала/cooldown),
//          'ready' (зелёный — готово).
function FloatTimer({ targetAt, variant = 'ends', label, prefix, compact = false, ceilMinutes = false }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!targetAt) { setText(''); return; }
    const tick = () => {
      const rawDiff = targetAt * 1000 - Date.now();
      if (rawDiff <= 0) { setText(''); return; }
      // Щит/купол: свежий 3-часовой щит должен читаться как «3ч», а не
      // «2ч 59м» (Олег 2026-08-21) — округляем ВВЕРХ до целой минуты.
      const diff = ceilMinutes ? Math.ceil(rawDiff / 60000) * 60000 : rawDiff;
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      if (d > 0) setText(trx("{0}д {1}ч", [d, h]));
      else if (h > 0) setText(trx("{0}ч {1}м", [h, m]));
      else if (m > 0) setText(compact ? trx("{0}м", [m]) : trx("{0}м {1}с", [m, String(s).padStart(2, '0')]));
      else setText(trx("{0}с", [s]));
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [targetAt, compact, ceilMinutes]);
  const shown = label || text;
  if (!shown) return null;
  return (
    <span className={`float-btn-timer float-btn-timer--${variant}`}>
      {prefix && <span className="float-btn-timer__prefix">{prefix}</span>}
      <span className="float-btn-timer__text">{shown}</span>
    </span>
  );
}

function TournamentFloatBtn({ active, endAt, startsAt, pendingCount, onClick }) {
  const dragRef = useFloatDrag('tournament');
  const cls = 'tournament-float-btn' + (active ? '' : ' tournament-float-btn--inactive');
  const title = active ? trx("PvP-турнир") : (startsAt ? trx("Турнир скоро начнётся — открой и почитай") : trx("PvP-турнир (скоро)"));
  return (
    <button ref={dragRef} className={cls} onClick={onClick} title={title}>
      <span className="tournament-float-btn__icon">🏆</span>
      {active
        ? <FloatTimer targetAt={endAt} variant="ends" prefix={trx("до конца")} compact />
        : (startsAt
            ? <FloatTimer targetAt={startsAt} variant="starts" prefix={trx("старт")} compact />
            : <FloatTimer label={trx("Скоро")} variant="starts" prefix={trx("старт")} />)}
      {active && pendingCount > 0 && (
        <span className="tournament-float-btn__badge">{pendingCount}</span>
      )}
    </button>
  );
}

// Олег 20.12: новая ярмарка — кнопка с «!», пока игрок не зайдёт в первый раз (метка на устройстве).
const FAIR_SEEN_KEY = 'cv_fair_seen_20261220';
function FairFloatBtn({ closed, reopensAt, onClick, t }) {
  const dragRef = useFloatDrag('fair');
  const reopensAtSec = reopensAt ? Math.floor(reopensAt / 1000) : null;
  const stillClosed = closed && reopensAtSec && reopensAtSec * 1000 > Date.now();
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(FAIR_SEEN_KEY) === '1'; } catch { return false; } });
  const open = (e) => {
    if (!seen) { try { localStorage.setItem(FAIR_SEEN_KEY, '1'); } catch { /* */ } setSeen(true); }
    onClick?.(e);
  };
  return (
    <button ref={dragRef} className={`fair-float-btn${stillClosed ? ' fair-float-btn--closed' : ''}${seen ? '' : ' fair-float-btn--new'}`} onClick={open} title={t('fair.title')}>
      <SkinImg className="rail-ic" src="/ui-icons/ic-fair.png" alt="" />
      {!seen && <span className="fair-float-btn__new">!</span>}
      {stillClosed && (
        <FloatTimer targetAt={reopensAtSec} variant="starts" prefix={t('ftimer.opensIn')} compact />
      )}
    </button>
  );
}

// Обёртка-логика (без лишнего DOM): делает единственную дочернюю кнопку
// перетаскиваемой по титульной странице. Пробрасывает drag-ref на сам элемент,
// поэтому CSS-селекторы рейлов (`.float-rail__slot > .king-float-btn`) не рвутся.
function Drag({ id, base = '', children }) {
  const ref = useFloatDrag(id, base);
  return cloneElement(children, { ref });
}

// Конец 60-дневного сезона Василиска (тот же таймер, что в самой игре Basilisk).
const BASILISK_SEASON_END = 1788775365;

// Счётчик редких «Гидра 10» в Basilisk (задача Олега). Обновляй ВРУЧНУЮ: когда
// в Basilisk появляется ещё одна Гидра 10 — уменьшай HYDRA10_LEFT на 1 (до 0).
const HYDRA10_LEFT = 3;
const HYDRA10_TOTAL = 36;

// Портал в игру Basilisk: открывает мини-апп Василиска + показывает отсчёт события.
function BasiliskPortal({ t }) {
  const dragRef = useFloatDrag('bas-portal');
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  useEffect(() => { const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60000); return () => clearInterval(id); }, []);
  const left = Math.max(0, BASILISK_SEASON_END - now);
  const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600);
  const open = () => {
    const url = 'https://t.me/BasiliskCrownvilleBot?startapp';
    const tg = window.Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank');
  };
  return (
    <button ref={dragRef} className="bas-portal" onClick={open} type="button">
      <span className="bas-portal__badge">● {t('basilisk.event')}</span>
      <SkinImg className="bas-portal__emblem" src="/ui-icons/ic-basilisk.png" alt="Basilisk" />
      <span className="bas-portal__body">
        <span className="bas-portal__title">{t('basilisk.title')}</span>
        <span className="bas-portal__cta">{t('basilisk.play')}</span>
        {left > 0 && <span className="bas-portal__timer">{t('basilisk.timer', { d, h })}</span>}
        <span className="bas-portal__hydra10">{t('basilisk.hydra10Closed')}</span>
      </span>
    </button>
  );
}

// Баннер-портал в игру Crownville Survivors (CS) — стоит справа от портала
// Василиска на титульной. Клик ведёт в бота CS по реферальной ссылке владельца.
function CSPortal() {
  const dragRef = useFloatDrag('cs-portal');
  const open = () => {
    const url = 'https://t.me/NewCrownVilleSurvivorBot?start=ref393596785';
    const tg = window.Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank');
  };
  return (
    <button ref={dragRef} className="bas-portal cs-portal" onClick={open} type="button">
      <span className="bas-portal__badge cs-portal__badge">{trx("● НОВИНКА")}</span>
      <SkinImg className="bas-portal__emblem cs-portal__emblem" src="/cs-logo.png" alt="Crownville Survivors" />
      <span className="bas-portal__body">
        <span className="bas-portal__title">SURVIVORS</span>
        <span className="bas-portal__cta cs-portal__cta">{trx("Играть →")}</span>
      </span>
    </button>
  );
}

// Промо-баннер «Дневной выигрыш в Бинарке» под порталом Василиска на титульной
// странице. Клик ведёт в Банк → раздел «Бинарка ОТС».
function BinarkaBanner({ onOpen }) {
  const dragRef = useFloatDrag('binarka-banner', 'translateX(-50%)');
  return (
    <button ref={dragRef} className="binarka-banner" onClick={onOpen} type="button" title={trx("Бинарка ОТС")}>
      <SkinImg className="binarka-banner__img" src="/binarka-banner.png" alt={trx("Дневной выигрыш в Бинарке повышен до 10 млн gold")} />
    </button>
  );
}

// Кнопка 🔄 в правом верхнем углу титульной: возвращает все плавающие кнопки и
// баннеры на место и показывает скрытые (сброс раскладки — см. resetFloatLayout).
function ResetLayoutBtn() {
  return (
    <button
      className="float-reset-btn"
      onClick={resetFloatLayout}
      type="button"
      title={trx("Вернуть кнопки, баннеры и декор")}
    >
      🔄
    </button>
  );
}

export default function App() {
  const { t } = useT();
  const { state, loading, error, pendingStore, buy, upgrade, boost, cancelUpgrade, setWorkers, repair, repairBoost, startResearch, boostResearch, buySlot, heroUpgrade, heroBoost, train, trainBoost, buyAutoTrain, toggleAutoTrain, setAutoTrainType, fortressUpgradeSub, fortressCompleteSub, fortressGarrison, fortressCatapultGarrison, fortressBoostSub, useItem, useItemAuto, salvageDome, useOptimalBoost, activateDome, exchangePool, toggleDomePause, sendBasiliskEggs, withdrawLoot, buyPack, unlockTroopExchange, exchangeTroops, reload } = useGame();
  useUiJitter();
  useTelegramViewport();
  // ПЕРФ 2026-12-02: стабильные обёртки обработчиков для memo-компонентов
  // (TopBar / BottomNav / VillageOverlay). Многие обработчики объявлены ниже
  // ранних return (loading/error), где хуки звать нельзя, поэтому не useCallback,
  // а «latest ref»: stable(name, fn) запоминает свежую fn и отдаёт одну и ту же
  // обёртку на всё время жизни App. Поведение то же — вызывается актуальная fn.
  const stableRef = useRef(null);
  if (!stableRef.current) {
    const impl = {};
    const wrappers = {};
    stableRef.current = (name, fn) => {
      impl[name] = fn;
      if (!wrappers[name]) wrappers[name] = (...args) => impl[name]?.(...args);
      return wrappers[name];
    };
  }
  const stable = stableRef.current;
  // ПЕРФ 2026-12-02: фоновый прогрев чанков основных панелей после первого
  // рендера игры — первое открытие Стройки/Рынка/Клана/Боя/Героев/Склада/Банка
  // больше не ждёт загрузку чанка. По одному, в простое (requestIdleCallback,
  // фолбэк — setTimeout 4 с), чтобы не мешать стартовой загрузке.
  const hasGameState = !!state;
  useEffect(() => {
    if (!hasGameState) return undefined;
    const queue = [BuildPanel, MarketPanel, ClanPanel, BattleScreen, HeroHouseView, WarehousePanel, BankPanel];
    let cancelled = false;
    let handle = null;
    const ric = typeof window.requestIdleCallback === 'function';
    const later = (fn, ms) => {
      handle = ric ? window.requestIdleCallback(fn, { timeout: ms }) : setTimeout(fn, ms);
    };
    const next = () => {
      if (cancelled) return;
      const L = queue.shift();
      if (!L) return;
      Promise.resolve(L.preload?.()).finally(() => later(next, 1500));
    };
    const startTimer = setTimeout(() => later(next, 2000), 3000);
    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      if (handle != null) { if (ric) window.cancelIdleCallback?.(handle); else clearTimeout(handle); }
    };
  }, [hasGameState]);
  const [selectedNavId, setSelectedNavId] = useState(null);
  const [toast, setToast] = useState(null);
  const [lootDrops, setLootDrops] = useState(null);
  const [showLoadPhoto, setShowLoadPhoto] = useState(false);
  const loadPhotoShownRef = useRef(false);
  // Юбилейное интро «Нам 5 месяцев» — показывается при старте в период промо.
  const [showAnniv, setShowAnniv] = useState(() => shouldShowAnniversary());
  const toastTimer = useRef(null);
  const prevError = useRef(error);
  const xgameClaimedRef = useRef(false);
  // Gold-цена апгрейдов растёт локально, чтобы игрок видел, как курс ползёт
  // вверх (стимул тратить голд сейчас).
  //
  // ПЕРФ (Olegka 2026-08-26 «после каждого PvP зависает игра»): раньше этот
  // тик стоял на 1000ms и КАЖДУЮ секунду обновлял стейт в корне App → полный
  // ре-рендер всего дерева (десятки панелей/оверлеев, включая экран боя во
  // время PvP) раз в секунду. На слабых Android в Telegram-webview это
  // сжирало CPU и во время/после боя ощущалось как зависание. При этом рост
  // курса — всего ~0.12 gold/сек на базе ~10 млн, т.е. посекундное изменение
  // ГЛАЗУ НЕЗАМЕТНО. Замедляем тик до 10с: ре-рендеров дерева в 10× меньше,
  // а курс всё так же заметно ползёт вверх (обновляется каждые 10с).
  const [goldTick, setGoldTick] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const iv = setInterval(() => setGoldTick(Math.floor(Date.now() / 1000)), 10000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (error && error !== prevError.current && state) {
      const msg = error === 'demo_locked'
        ? t('demo.locked.message', { defaultValue: 'Эта функция станет доступной после активации аккаунта за 2 GRAM.' })
        : error === 'army_full'
          ? t('autoTrain.armyFull', { defaultValue: 'Армия уже заполнена — авто-тренировать нечего. Покупка не нужна, деньги не списаны.' })
          : error;
      setToast(msg);
      clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 4000);
    }
    prevError.current = error;
  }, [error, state, t]);

  // Free entry from Basilisk: if opened via a signed deep link (startapp=bsk_…),
  // claim free activation once. Server verifies the signature & grants only to a
  // still-demo player who reached Baby III in Basilisk.
  useEffect(() => {
    if (xgameClaimedRef.current) return;
    const sp = window.Telegram?.WebApp?.initDataUnsafe?.start_param
      || new URLSearchParams(window.location.search).get('startapp') || '';
    if (!/^bsk_\d+_\d+_[a-f0-9]{12}$/.test(sp)) return;
    xgameClaimedRef.current = true;
    (async () => {
      try {
        const res = await fetch('/api/xgame/claim-free', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': window.Telegram?.WebApp?.initData || '' },
          body: JSON.stringify({ token: sp }),
        });
        const d = await trResponse(await res.json().catch(() => ({})));
        if (d.activated) {
          // Hard reload so demo mode fully clears (soft refetch can race the
          // initial state load and leave the "activate for 2 TON" banner up).
          try { sessionStorage.setItem('crv_free_granted', '1'); } catch { /* ignore */ }
          window.location.reload();
        }
      } catch { /* ignore */ }
    })();
  }, [t]);

  // Fallback for players who earned Baby III in Basilisk but never claimed via
  // the (1-hour, easily-missed) deep link: once per session, ask our server to
  // verify eligibility straight with Basilisk and auto-activate. This makes free
  // entry work no matter how the player opened Crownville.
  useEffect(() => {
    if (!state || !state.isDemo) return;
    if (xgameClaimedRef.current) return;
    let checked = false;
    try { checked = sessionStorage.getItem('crv_bsk_checked') === '1'; } catch { /* ignore */ }
    if (checked) return;
    xgameClaimedRef.current = true;
    try { sessionStorage.setItem('crv_bsk_checked', '1'); } catch { /* ignore */ }
    (async () => {
      try {
        const res = await fetch('/api/xgame/check-basilisk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': window.Telegram?.WebApp?.initData || '' },
          body: '{}',
        });
        const d = await trResponse(await res.json().catch(() => ({})));
        if (d.activated) {
          try { sessionStorage.setItem('crv_free_granted', '1'); } catch { /* ignore */ }
          window.location.reload();
        }
      } catch { /* ignore */ }
    })();
  }, [state]);

  // After the free-entry hard reload, show the welcome toast once.
  useEffect(() => {
    let granted = false;
    try { granted = sessionStorage.getItem('crv_free_granted') === '1'; if (granted) sessionStorage.removeItem('crv_free_granted'); } catch { /* ignore */ }
    if (granted) setToast(t('xgame.granted', { defaultValue: 'Бесплатный вход открыт! Добро пожаловать в Crownville 🏰' }));
  }, [t]);

  useEffect(() => {
    const onDemoLocked = () => {
      const msg = t('demo.locked.message', { defaultValue: 'Эта функция станет доступной после активации аккаунта за 2 GRAM.' });
      setToast(msg);
      clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 4000);
    };
    window.addEventListener('crownville:demo-locked', onDemoLocked);
    return () => window.removeEventListener('crownville:demo-locked', onDemoLocked);
  }, [t]);

  useEffect(() => {
    if (state?.lootDrops?.length > 0) {
      setLootDrops(state.lootDrops);
    }
  }, [state?.lootDrops]);
  // Owner easter-egg: show a photo once on mini-app load for a specific player.
  useEffect(() => {
    if (state?.loadPhoto && !loadPhotoShownRef.current) {
      loadPhotoShownRef.current = true;
      setShowLoadPhoto(true);
    }
  }, [state?.loadPhoto]);
  const [resourceSubType, setResourceSubType] = useState('mill');
  const [barracksSubType, setBarracksSubType] = useState('infantry');
  const [militarySubType, setMilitarySubType] = useState('infantry');
  const [upgradesSubType, setUpgradesSubType] = useState('forge');
  const [forceBuildingTab, setForceBuildingTab] = useState(0);
  const [buildingFocusAt, setBuildingFocusAt] = useState(0);
  // ❄️ Зима (Олег 2026-08-23): из очага «нет яиц → купить на рынке» открываем
  // Рынок сразу на торговле яйцами (не на вкладке здания).
  const [marketEggSig, setMarketEggSig] = useState(0);
  // Клик по прикреплённому зданию на титульной → сразу раскрыть все данные
  // здания (карточку в развёрнутом виде). Задача Олега 2026-08-11.
  const [autoExpand, setAutoExpand] = useState({ type: null, sig: 0 });
  const [showBattle, setShowBattle] = useState(false);
  const [showValley, setShowValley] = useState(null); // 'attack' | 'defense' — «Битва за долину»
  // RUBEZH-2612: «!» на кнопке, пока сегодня не заходил
  const { lang: rubezhLang } = useT();
  const [showRubezh, setShowRubezh] = useState(false);
  const rubezhDay = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const [rubezhBadge, setRubezhBadge] = useState(() => { try { return localStorage.getItem('cv.rubezh.day') !== rubezhDay; } catch { return false; } });
  const openRubezh = () => { try { localStorage.setItem('cv.rubezh.day', rubezhDay); } catch { /* */ } setRubezhBadge(false); setShowRubezh(true); };
  // Живая оборона (17.12, Олег): раз в 5 с спрашиваем «на меня напали?» — заодно сервер знает, что я в сети.
  const [liveAlert, setLiveAlert] = useState(null);
  const liveSkipRef = useRef(new Set());
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const h = {}; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
        const r = await fetch('/api/td3live/alert', { headers: h, cache: 'no-store' });
        const j = await r.json();
        if (!stop && j && j.live && !liveSkipRef.current.has(j.live.id)) setLiveAlert((a) => (a && a.id === j.live.id ? a : j.live));
      } catch { /* сеть — в следующий раз */ }
    };
    tick(); const iv = setInterval(tick, 5000);
    return () => { stop = true; clearInterval(iv); };
  }, []);
  const [kingBattleMode, setKingBattleMode] = useState(false);
  const [siegeBattleData, setSiegeBattleData] = useState(null);
  const [showKing, setShowKing] = useState(false);
  // KINGALERT-1812 (Олег 18.12): «!» на иконке Короля гаснет после того, как игрок
  // зашёл посмотреть. Запоминаем attackAt, для которого уже смотрели — при новом
  // окне атаки (новый attackAt) «!» появляется снова.
  const [lampSeen, setLampSeen] = useState(() => { try { return localStorage.getItem('cv.lamp.seen1912') === '1'; } catch { return true; } }); // LAMPBADGE-1912
  const [kingAlertSeenAt, setKingAlertSeenAt] = useState(() => {
    try { return localStorage.getItem('cv.king.alertSeenAt') || ''; } catch { return ''; }
  });
  const [showBankBasilisk, setShowBankBasilisk] = useState(false);
  const [bankInitialSection, setBankInitialSection] = useState(null);
  const [spectatorMode, setSpectatorMode] = useState(false);
  const [spectatorData, setSpectatorData] = useState(null);
  const [showArmyExchange, setShowArmyExchange] = useState(false);
  // Ходоки / Стена / Амулет Дракариса (событие, /api/walkers). Осада (мини-игра)
  // открывается ТОЛЬКО вручную из панели Стены — авто-показа нет (реальная осада
  // наступает зимой по календарю walkers.js, не на каждом входе).
  const [showWalkers, setShowWalkers] = useState(false);
  // WALLREBUILD-2212: «!» на кнопке Ходоков, пока игрок ни разу не открыл окно обветшавшей Стены
  const [wallSeen, setWallSeen] = useState(() => { try { return localStorage.getItem('cv.wall.seen2212') === '1'; } catch { return false; } });
  const [showWalkersSiege, setShowWalkersSiege] = useState(false);
  // Осада (Баталия года) — публичное состояние Ходоков для баннера/страницы Осады
  // (задача Olegka 2026-09-16). Лёгкий фоновый опрос /api/walkers/state, чтобы
  // обратный отсчёт и появление баннера совпадали с разделом «Ходоки».
  const [showSiege, setShowSiege] = useState(false);
  const [walkersPub, setWalkersPub] = useState(null);
  const wallRebuild = !!walkersPub?.wall?.rebuild;
  useEffect(() => {
    if (!showWalkers || !wallRebuild || wallSeen) return;
    setWallSeen(true);
    try { localStorage.setItem('cv.wall.seen2212', '1'); } catch { /* приватный режим */ }
  }, [showWalkers, wallRebuild, wallSeen]);
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try { const s = await fetchWalkersState(); if (alive) setWalkersPub(s); } catch { /* ignore */ }
    };
    pull();
    const id = setInterval(pull, 60000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  useEffect(() => {
    if (state?.rebalance?.armyCap?.phase !== 'transition') return;
    try {
      if (localStorage.getItem('cv.armyTransition.seenV1') === '1') return;
      localStorage.setItem('cv.armyTransition.seenV1', '1');
    } catch {}
    setShowArmyExchange(true);
  }, [state?.rebalance?.armyCap?.phase]);

  const handleWatchKingBattle = useCallback(async () => {
    try {
      const data = await getKingBattleReplay();
      if (data.replay) {
        setSpectatorData(data.replay);
        setSpectatorMode(true);
        setShowBattle(true);
      }
    } catch {}
  }, []);

  const openKing = useCallback(() => {
    setShowKing(true);
    setLampSeen(true); try { localStorage.setItem('cv.lamp.seen1912', '1'); } catch {} // LAMPBADGE-1912
    const at = state?.kingStatus?.attackAt;
    if (at) {
      const key = String(at);
      try { localStorage.setItem('cv.king.alertSeenAt', key); } catch {}
      setKingAlertSeenAt(key);
    }
  }, [state?.kingStatus?.attackAt]);
  const [showClan, setShowClan] = useState(false);
  const [showTournament, setShowTournament] = useState(false);
  const [tournamentActive, setTournamentActive] = useState(false);
  const [tournamentPendingCount, setTournamentPendingCount] = useState(0);
  const [tournamentEndAt, setTournamentEndAt] = useState(null);
  const [tournamentStartsAt, setTournamentStartsAt] = useState(null);
  const [tournamentAnnounced, setTournamentAnnounced] = useState(false);
  const [showShop, setShowShop] = useState(false);
  const [showGarden, setShowGarden] = useState(false);
  // Скин главного экрана (движок src/skins, прод 2026-12-02): классы темы на
  // .app/html/body ставит сам движок; здесь — фон-слой и окно выбора.
  const citySkin = useSkin();
  const [showSkins, setShowSkins] = useState(false);
  const [showTapper, setShowTapper] = useState(false);
  // Режим Садоводства (задача Олега 2026-08-30 → на прод 2026-08-31): удержание
  // кнопки «Сад» прячет весь интерфейс, оставляя титульную сцену + плавающую
  // кнопку «Сад». Внутри режима: два пальца — зум сцены [1..4], один палец — пан.
  const [gardenMode, setGardenMode] = useState(false);
  // Прокладка/стирание садовых дорожек (портировано со STAGE, задача Олега
  // 2026-09-01): pathDraw — активен ли инструмент, pathDrawMode — 'draw' | 'erase'.
  const [pathDraw, setPathDraw] = useState(false);
  const [pathDrawMode, setPathDrawMode] = useState('draw');
  // Пан/зум сцены держим в ref и пишем transform напрямую (без React-стейта на
  // каждое движение пальца) — жест плавный, без ре-рендера всего App.
  const gardenViewRef = useRef({ x: 0, y: 0, zoom: 1 });
  const villageViewRef = useRef(null);
  const [showFair, setShowFair] = useState(false);
  const [showRankings, setShowRankings] = useState(false);
  const [showQuests, setShowQuests] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  // TopBar owns its own overlays (profile / wallet / army / city / workers).
  // They are full-screen popups but App can't see their local state, so the
  // body-portaled float rails + Basilisk banner used to paint on top of them
  // (Oleg photo 2026-08-08: rails/banner leaking over the "Сила игрока" panel).
  // TopBar reports open/close via onOverlayChange → we fold it into isMainView.
  const [topbarOverlayOpen, setTopbarOverlayOpen] = useState(false);
  // ResourceBar's «Золото — источники» popup is a full-screen overlay too — hide
  // the body-portaled floats (Basilisk portal / Binarka banner) while it's open
  // (Oleg photo 2026-08-20: banners leaked over the gold-sources popup).
  const [resourceOverlayOpen, setResourceOverlayOpen] = useState(false);
  const [claimableQuestCount, setClaimableQuestCount] = useState(0);

  // 2026-05-07: poll the quest list once on mount and every 5 minutes
  // so the floating FAB only appears when something is actually
  // claimable. Veterans (who have no eligible quests) and newbies
  // who already collected everything no longer see a stray 🎯 icon
  // hovering over the build/hero/market screens. Re-runs whenever the
  // quests modal closes so the count updates immediately after a claim.
  //
  // ПЕРФ 2026-12-02: раньше эффект зависел от [state] → fetchQuests уходил на
  // КАЖДЫЙ новый state (каждый опрос раз в 6 с и каждый тап-действие). Теперь
  // основной цикл зависит от наличия игрока и showQuests, а на смену state —
  // догоняющий запрос не чаще раза в 30 с (чтобы 🎯 по-прежнему появлялся
  // вскоре после выполнения квеста, а не через 5 минут).
  const questTickRef = useRef(null);
  const questLastAtRef = useRef(0);
  const questPlayerId = state?.player?.telegramId || null;
  useEffect(() => {
    let cancelled = false;
    if (!questPlayerId) return undefined;
    const tick = async () => {
      questLastAtRef.current = Date.now();
      try {
        const api = await import('./api');
        const data = await api.fetchQuests();
        if (cancelled) return;
        const list = Array.isArray(data?.quests) ? data.quests : [];
        const ready = list.filter(q => q && q.eligible && q.completed && !q.claimed).length;
        setClaimableQuestCount(ready);
      } catch { /* keep previous count */ }
    };
    questTickRef.current = tick;
    tick();
    const iv = setInterval(tick, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(iv); if (questTickRef.current === tick) questTickRef.current = null; };
  }, [questPlayerId, showQuests]);
  useEffect(() => {
    if (!state || !questTickRef.current) return;
    if (Date.now() - questLastAtRef.current < 30000) return;
    questTickRef.current();
  }, [state]);

  useEffect(() => {
    try {
      const tg = window.Telegram?.WebApp;
      if (tg) {
        tg.ready();
        tg.expand();
        const ver = parseFloat(tg.version || '0');
        // Bot API 8.0+ (iPad/tablet): expand() only fills Telegram's windowed
        // sheet — requestFullscreen() makes the mini-app truly fill the screen
        // on iPad Retina displays. Retry on transient failure.
        //
        // 2026-08-17 (Олег): НЕ форсим fullscreen на ЛАПТОПЕ и СМАРТФОНЕ —
        // на десктопе (tdesktop/macos/web) он давал уродливый узкий столбец
        // с чёрными полями и кнопками ✕/⋯ поверх, а на телефоне контент
        // «съезжал» под кнопки Telegram (криво). Fullscreen только на реальном
        // планшете/iPad: touch-платформа (ios/android) + короткая сторона
        // экрана ≥ 768px (iPad ≥768, iPhone ≤430 — отсекаются).
        const platform = String(tg.platform || '').toLowerCase();
        const isTouchPlatform = platform === 'ios' || platform === 'android';
        const minScreenSide = Math.min(window.screen?.width || 0, window.screen?.height || 0);
        const isTablet = isTouchPlatform && minScreenSide >= 768;
        // 2026-10-11 (Дрон): fullscreen для iPhone 13 mini (экран 375×812,
        // в режиме «увеличено» 320×693). Чтобы контент не уезжал под чёлку и
        // кнопки Telegram (жалоба от 08-17), useTelegramViewport поджимает body
        // на safe-area — см. html.tg-fs-phone в index.css.
        const maxScreenSide = Math.max(window.screen?.width || 0, window.screen?.height || 0);
        const isMiniPhone = platform === 'ios'
          && ((minScreenSide === 375 && maxScreenSide === 812) || (minScreenSide === 320 && maxScreenSide === 693));
        // 2026-12-10 (Дрон): fullscreen лично Дрону на любом устройстве,
        // отступы под чёлку/кнопки Telegram — тот же механизм tg-fs-phone.
        const FULLSCREEN_USER_IDS = [446223925];
        const isFsUser = FULLSCREEN_USER_IDS.includes(Number(tg.initDataUnsafe?.user?.id));
        if ((isMiniPhone || isFsUser) && !isTablet) {
          document.documentElement.dataset.fsPhone = '1';
          // уже в fullscreen на старте — пусть useTelegramViewport пересчитает отступы
          try { window.dispatchEvent(new Event('resize')); } catch {}
        }
        // 2026-12-13 (Дрон): полный фулскрин — запрещаем вертикальный свайп
        // мини-аппа (сворачивание/разворот по свайпу), чтобы экран нельзя было
        // «пускать». disableVerticalSwipes доступен в Telegram WebApp.
        if (typeof tg.disableVerticalSwipes === 'function' && (isFsUser || isMiniPhone || isTablet)) {
          try { tg.disableVerticalSwipes(); } catch {}
        }
        if (ver >= 8.0 && (isTablet || isMiniPhone || isFsUser) && typeof tg.requestFullscreen === 'function' && !tg.isFullscreen) {
          let fullTries = 0;
          const goFull = () => {
            if (tg.isFullscreen || fullTries >= 9) return;
            fullTries += 1;
            try { tg.requestFullscreen(); } catch {}
          };
          const syncFsClass = () => {
            try { document.body.classList.toggle('tg-fullscreen', isTablet && !!tg.isFullscreen); } catch {}
          };
          // iOS часто игнорирует requestFullscreen() на старте (webview ещё не готов /
          // нет жеста) — повторяем по таймеру и при первом касании, пока не войдём.
          const retryTimers = [250, 800, 1800, 3500].map(ms => setTimeout(goFull, ms));
          const onGesture = () => { goFull(); document.removeEventListener('pointerdown', onGesture, true); };
          const stopRetry = () => { retryTimers.forEach(clearTimeout); document.removeEventListener('pointerdown', onGesture, true); };
          document.addEventListener('pointerdown', onGesture, true);
          goFull();
          try {
            tg.onEvent?.('fullscreenChanged', () => { syncFsClass(); if (tg.isFullscreen) stopRetry(); });
            tg.onEvent?.('fullscreenFailed', () => setTimeout(goFull, 400));
          } catch {}
        }
        const supportsHex = ver >= 6.9;
        if (supportsHex) {
          tg.setHeaderColor('#0f1a0a');
          tg.setBackgroundColor('#0a1a0a');
        } else {
          tg.setHeaderColor('secondary_bg_color');
        }
      }
    } catch {}
  }, []);

  // Primary source: game /state already loads on every session — piggyback
  // tournamentUi so the 🏆 button appears even if /tournament/state times out.
  useEffect(() => {
    const ui = state?.tournamentUi;
    if (!ui) return;
    setTournamentActive(!!ui.active);
    setTournamentEndAt(ui.active ? (ui.endAt || null) : null);
    setTournamentStartsAt(!ui.active && ui.startsAt ? ui.startsAt : null);
    setTournamentAnnounced(!ui.active && !!ui.announced);
  }, [state?.tournamentUi]);

  // Secondary poll: pending challenge badge + live endAt refresh.
  useEffect(() => {
    if (!state?.player?.telegramId) return;
    let cancelled = false;
    async function poll() {
      try {
        const api = await import('./api');
        const s = await api.getTournamentState();
        if (cancelled) return;
        setTournamentActive(!!s?.active);
        setTournamentPendingCount(s?.incoming?.length || 0);
        setTournamentEndAt(s?.active ? (s.endAt || null) : null);
        const annStartsAt = (!s?.active && s?.announcement?.startsAt) ? s.announcement.startsAt : null;
        setTournamentStartsAt(annStartsAt);
        setTournamentAnnounced(!s?.active && !!s?.announcement);
      } catch { /* /state fallback above keeps the button visible */ }
    }
    poll();
    const iv = setInterval(poll, 90000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [state?.player?.telegramId]);

  const [clanInviteCode, setClanInviteCode] = useState(null);
  const [rollsRoomId, setRollsRoomId] = useState(null);
  const startParamHandled = useRef(null);

  useEffect(() => {
    if (!state) return;
    try {
      const sp = window.Telegram?.WebApp?.initDataUnsafe?.start_param || new URLSearchParams(window.location.search).get('startapp') || '';
      if (!sp || sp === startParamHandled.current) return;
      startParamHandled.current = sp;
      if (sp.startsWith('clan_')) {
        const code = sp.slice(5);
        if (code) { setClanInviteCode(code); setShowClan(true); }
      } else if (sp.startsWith('tap_')) {
        // Royal Tap (08.12): пришёл по ссылке друга — закрепить пригласившего и открыть тапалку
        try {
          const h = { 'Content-Type': 'application/json' }; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
          fetch('/api/tapper/claim-ref', { method: 'POST', headers: h, body: JSON.stringify({ ref: sp }) }).catch(() => {});
        } catch {}
        setShowTapper(true);
      } else if (sp === 'tapplay') {
        setShowTapper(true);   // ссылка из отбивок в чат: сразу тапалка, без реферального кода
      } else if (sp === 'fair') {
        setShowFair(true);
      } else if (sp.startsWith('rolls_')) {
        const roomId = sp.slice(6);
        if (roomId) { setRollsRoomId(roomId); setShowFair(true); }
      }
    } catch {}
  }, [state]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible' || !state) return;
      try {
        const sp = window.Telegram?.WebApp?.initDataUnsafe?.start_param || new URLSearchParams(window.location.search).get('startapp') || '';
        if (sp.startsWith('rolls_') && sp !== startParamHandled.current) {
          startParamHandled.current = sp;
          const roomId = sp.slice(6);
          if (roomId) { setRollsRoomId(roomId); setShowFair(true); }
        }
      } catch {}
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [state]);

  // Вход/выход из режима Садоводства (задача Олега 2026-08-30 → на прод 2026-08-31).
  const enterGardenMode = useCallback(() => {
    setSelectedNavId(null);
    setShowGarden(false);
    gardenViewRef.current = { x: 0, y: 0, zoom: 1 };
    setGardenMode(true);
    try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('medium'); } catch {}
  }, []);
  const exitGardenMode = useCallback(() => {
    setGardenMode(false);
    setPathDraw(false);
    gardenViewRef.current = { x: 0, y: 0, zoom: 1 };
  }, []);

  // Управление сценой в режиме садоводства (по видео Олега 2026-08-31, 2-е видео):
  //  • ОДИН палец ПО ПРЕДМЕТУ = двигаем сам предмет (его useFloatDrag) — не перехватываем;
  //  • ОДИН палец ПО ПУСТОЙ ЗЕМЛЕ/НЕБУ = ПАН приближённой сцены;
  //  • ДВА пальца = ЗУМ ВСЕЙ КАРТИНКИ ЦЕЛИКОМ [1..4] (перетаскивание предмета прерываем).
  // Transform пишем в КОРЕНЬ сцены .app: и фон bg-village (небо/горы/полянка), и
  // предметы поверх него зумятся/панятся ВМЕСТЕ — «на небе щипок → приближается вся
  // картинка целиком, а не только домики» (video Олега 2026-08-31). Слушатели тоже на
  // .app, чтобы щипок по небу (над .village-view) ловился.
  useEffect(() => {
    // Пока рисуем/стираем дорожку — пан/зум/двиг предметов сцены отключены
    // (инструмент дорожки владеет пальцем целиком, координаты 1:1 с village-view).
    if (!gardenMode || pathDraw) return undefined;
    const vv = villageViewRef.current;
    if (!vv) return undefined;
    const el = vv.closest('.app') || vv;
    const S = gardenViewRef.current;
    S.x = 0; S.y = 0; S.zoom = 1;
    let raf = 0;
    const paint = () => {
      raf = 0;
      el.style.transformOrigin = 'center center';
      el.style.transform = `translate(${S.x}px, ${S.y}px) scale(${S.zoom})`;
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(paint); };
    paint();

    const clampPan = () => {
      const maxX = Math.max(0, (S.zoom - 1) * el.clientWidth / 2);
      const maxY = Math.max(0, (S.zoom - 1) * el.clientHeight / 2);
      S.x = Math.max(-maxX, Math.min(maxX, S.x));
      S.y = Math.max(-maxY, Math.min(maxY, S.y));
    };

    const pts = new Map();
    let mode = null; // 'item' | 'pan' | 'pinch'
    let itemNode = null, itemPid = null;
    let startDist = 1, startZoom = 1;
    let startMid = { x: 0, y: 0 }, startPan = { x: 0, y: 0 };

    const beginPan = () => {
      mode = 'pan';
      const p = [...pts.values()][0];
      startMid = { x: p.x, y: p.y };
      startPan = { x: S.x, y: S.y };
    };
    const beginPinch = () => {
      mode = 'pinch';
      const [a, b] = [...pts.values()];
      startDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      startZoom = S.zoom;
      startMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      startPan = { x: S.x, y: S.y };
    };
    // Второй палец = зум сцены → прерываем перетаскивание отдельного предмета
    // синтетическим НЕ всплывающим pointercancel (bubbles:false).
    const cancelItemDrag = () => {
      if (itemNode && itemPid != null) {
        try { itemNode.dispatchEvent(new PointerEvent('pointercancel', { pointerId: itemPid, bubbles: false })); } catch {}
      }
      itemNode = null; itemPid = null;
    };

    const onDown = (e) => {
      if (e.target && e.target.closest && e.target.closest('.garden-modal')) return; // магазин сада поверх сцены: его кнопки — не жест сцены
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size >= 2) {
        // Если ПЕРВЫЙ палец лёг на предмет — второй палец щипком масштабирует/крутит
        // САМ предмет (его useFloatDrag pinch), а НЕ зумит сцену (задача Олега
        // 2026-08-31: «объекты можно тоже уменьшать и приближать»). Отдаём жест
        // предмету — не прерываем его и не забираем событие на сцену.
        if (mode === 'item' && itemNode) return;
        e.stopPropagation();
        cancelItemDrag();
        try { el.setPointerCapture(e.pointerId); } catch {}
        beginPinch();
        return;
      }
      const item = e.target && e.target.closest && e.target.closest('.village-overlay__img--pinned');
      if (item) {
        mode = 'item'; itemNode = item; itemPid = e.pointerId;
        return; // отдаём жест самому предмету
      }
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch {}
      beginPan();
    };
    const onMove = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (mode === 'item') return; // предмет двигает свой useFloatDrag
      e.stopPropagation();
      if (mode === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        S.zoom = Math.min(4, Math.max(1, startZoom * (d / startDist)));
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        S.x = startPan.x + (mid.x - startMid.x);
        S.y = startPan.y + (mid.y - startMid.y);
        clampPan();
        schedule();
      } else if (mode === 'pan' && pts.size === 1) {
        const p = [...pts.values()][0];
        S.x = startPan.x + (p.x - startMid.x);
        S.y = startPan.y + (p.y - startMid.y);
        clampPan();
        schedule();
      }
    };
    const onUp = (e) => {
      if (!pts.has(e.pointerId)) return;
      if (mode !== 'item') e.stopPropagation();
      pts.delete(e.pointerId);
      if (e.pointerId === itemPid) { itemNode = null; itemPid = null; }
      try { el.releasePointerCapture(e.pointerId); } catch {}
      // Пока жест начат на предмете (перетаскивание/щипок по объекту) — сцену не
      // трогаем: предмет обрабатывает свои пальцы сам. После отпускания всех —
      // выходим из режима.
      if (mode === 'item') { if (pts.size === 0) mode = null; return; }
      if (pts.size === 1) beginPan();
      else if (pts.size === 0) { mode = null; clampPan(); schedule(); }
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      pts.clear(); mode = null; itemNode = null; itemPid = null;
      S.x = 0; S.y = 0; S.zoom = 1;
      schedule();
    };

    const opt = { capture: true };
    el.addEventListener('pointerdown', onDown, opt);
    el.addEventListener('pointermove', onMove, opt);
    el.addEventListener('pointerup', onUp, opt);
    el.addEventListener('pointercancel', onUp, opt);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', onDown, opt);
      el.removeEventListener('pointermove', onMove, opt);
      el.removeEventListener('pointerup', onUp, opt);
      el.removeEventListener('pointercancel', onUp, opt);
      document.removeEventListener('visibilitychange', onVisible);
      el.style.transform = '';
      el.style.transformOrigin = '';
    };
  }, [gardenMode, pathDraw]);

  if (loading) {
    return (
      <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
        <div className="loading-screen">
          <LoadingBody>
            <div className="loading-crown">👑</div>
            <h1 className="loading-title">{t('app.title')}</h1>
            <p className="loading-sub">{t('app.loadingSub')}</p>
            <GameLinks variant="splash" />
            <a href={t('tos.link')} target="_blank" rel="noopener noreferrer" className="loading-tos-link">
              {t('tos.title')}
            </a>
          </LoadingBody>
        </div>
      </TonConnectUIProvider>
    );
  }

  if (error && !state) {
    const isTelegram = !!window.Telegram?.WebApp?.initData;
    if (error === 'beta_access_denied') {
      return (
        <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
          <div className="loading-screen beta-denied">
            <div className="loading-crown">🔒</div>
            <h1 className="loading-title">{t('app.closedBeta')}</h1>
            <p className="beta-denied__text">{t('app.betaDesc').split(/<b>|<\/b>/).map((part, i) => i % 2 === 1 ? <b key={i}>{part}</b> : part)}</p>
            <a href="https://crownville.online" className="beta-denied__link" target="_blank" rel="noopener noreferrer">
              crownville.online
            </a>
            <a href={t('tos.link')} target="_blank" rel="noopener noreferrer" className="loading-tos-link">
              {t('tos.title')}
            </a>
          </div>
        </TonConnectUIProvider>
      );
    }
    return (
      <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
        <div className="loading-screen">
          <div className="loading-crown">{isTelegram ? '⚠️' : '👑'}</div>
          <h1 className="loading-title">{t('app.title')}</h1>
          {isTelegram ? (
            <>
              <p className="error-text" style={{ marginBottom: 16, maxWidth: 300, textAlign: 'center' }}>{error}</p>
              <button className="loading-retry-btn" onClick={reload}>🔄 {t('app.retry')}</button>
            </>
          ) : (
            <>
              <p className="error-text" style={{ marginBottom: 16, maxWidth: 320, textAlign: 'center', color: '#fff', fontSize: 17, fontWeight: 600, textShadow: '0 1px 8px rgba(0,0,0,.75)' }}>
                {trx("Игра открывается в Telegram")}
              </p>
              <a href={BOT_LINK} style={{ display:'inline-block', marginTop:8, padding:'12px 32px', borderRadius:12, background:'var(--gold, #d4a017)', color:'#111', fontWeight:700, fontSize:16, textDecoration:'none' }}>
                🏰 {trx("Открыть")} {BOT_HANDLE}
              </a>
              <GameLinks variant="splash" />
            </>
          )}
        </div>
      </TonConnectUIProvider>
    );
  }

  if (!state) {
    return (
      <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
        <div className="loading-screen">
          <div className="loading-crown">👑</div>
          <h1 className="loading-title">{t('app.title')}</h1>
          <p className="loading-sub">{t('app.loadingSub')}</p>
          <GameLinks variant="splash" />
        </div>
      </TonConnectUIProvider>
    );
  }

  const flatPacks = Array.isArray(state.packs)
    ? state.packs
    : state.packs
      ? [...(state.packs.earlyPacks || [])]
      : [];

  if (state.isStageBot && state.packs && !IS_STAGE) {
    return (
      <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
        <PacksScreen
          packs={flatPacks}
          tons={state.player.tons}
          onReload={reload}
          referralInfo={state.referralInfo}
          telegramId={state.player.telegramId}
          botUsername={state.botUsername}
          productionBoost={state.productionBoost}
        />
      </TonConnectUIProvider>
    );
  }

  if (!state.hasTownHall) {
    return (
      <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
        <CrownPayHost />
        <UiIconsProvider>
          <LitePanel
            state={state}
            onReload={reload}
            onBuyPack={() => buyPack('starter')}
            initialTab={(rollsRoomId || showFair) ? 'fair' : undefined}
            initialRoomId={rollsRoomId}
          />
        </UiIconsProvider>
      </TonConnectUIProvider>
    );
  }

  const handleNavSelect = (id) => {
    // Tap the currently-active nav item to collapse the panel. Before this
    // fix the click was a no-op, which trapped testers in panels they
    // opened by accident (e.g. the Hero House) with no obvious way to
    // close them on mobile — Lulu 2026-04-23 "разворачивается и свернуть
    // его потом не получается".
    if (id === selectedNavId) {
      setSelectedNavId(null);
      return;
    }
    setSelectedNavId(id);
    if (id === 'resources') {
      setResourceSubType('mill');
    }
    if (id === 'barracks') {
      setBarracksSubType('infantry');
    }
    if (id === 'military') {
      setMilitarySubType('infantry');
    }
    if (id === 'upgrades') {
      setUpgradesSubType('forge');
    }
  };

  const navigateTo = (buildingType) => {
    setForceBuildingTab((c) => c + 1);
    setBuildingFocusAt(Date.now()); // Кузница/Лаборатория: открыть само здание, а не исследования (Олег 13.12.2026)
    if (RESOURCE_GROUP_CHILDREN.includes(buildingType)) {
      setSelectedNavId('resources');
      setResourceSubType(buildingType);
    } else if (MILITARY_GROUP_CHILDREN.includes(buildingType)) {
      setSelectedNavId('military');
      setMilitarySubType(buildingType);
    } else if (BARRACKS_GROUP_CHILDREN.includes(buildingType)) {
      setSelectedNavId('military');
      setMilitarySubType(buildingType);
    } else if (UPGRADES_GROUP_CHILDREN.includes(buildingType)) {
      setSelectedNavId('upgrades');
      setUpgradesSubType(buildingType);
    } else {
      setSelectedNavId(buildingType);
    }
  };

  // ❄️ Открыть Рынок на торговле яйцами (переход из очага, когда яиц нет).
  const openEggMarket = () => {
    setSelectedNavId('market');
    setMarketEggSig((c) => c + 1);
  };

  // Открыть здание сразу в развёрнутом виде (клик на титульной странице).
  const openBuildingExpanded = (buildingType) => {
    navigateTo(buildingType);
    setAutoExpand((c) => ({ type: buildingType, sig: c.sig + 1 }));
  };

  const isResourceGroup = selectedNavId === 'resources';
  const isBarracksGroup = selectedNavId === 'barracks';
  const isMilitaryGroup = selectedNavId === 'military';
  const isUpgradesGroup = selectedNavId === 'upgrades';
  const isGroup = isResourceGroup || isBarracksGroup || isMilitaryGroup || isUpgradesGroup;
  const actualType = isResourceGroup ? resourceSubType : isBarracksGroup ? barracksSubType : isMilitaryGroup ? militarySubType : isUpgradesGroup ? upgradesSubType : selectedNavId;
  const selectedConfig = actualType ? state.buildingTypes[actualType] : null;
  const selectedBuildings = actualType ? (state.buildingsByType[actualType] || []) : [];

  // 2026-05-07 hotfix — single source of truth for "player is looking
  // at the village view, not at a modal/panel". Any floating UI element
  // (quest FAB, ambassador hint, future helpers) MUST gate on this so
  // we never get the 🎯 icon hovering over Item Shop / Research / Hero
  // screens again. Reporters: Lulu, plus several others post-quest-fab
  // rollout on 2026-05-07.
  const isMainView = !selectedNavId
    && !showBattle && !showRubezh && !showShop && !showGarden && !showFair && !showRankings
    && !showQuests && !showTasks && !showClan && !showTournament && !showKing && !showBankBasilisk
    && !showArmyExchange && !showWalkers && !showWalkersSiege && !showSiege
    && !siegeBattleData && !spectatorMode
    && !clanInviteCode && !rollsRoomId
    && !topbarOverlayOpen && !resourceOverlayOpen
    && !(lootDrops && lootDrops.length > 0);
  // Олег 2026-12-02: «По воскресеньям не ставь заставку ярмарки, но сама ярмарка
  // пусть открывается». Титульная больше не подменяется кадром ярмарки
  // (fair-title.jpg) и здания/сад не прячутся; ярмарка открывается кнопкой.
  // Вернуть заставку: fairTitleScene = !!state?.fairEnabled.
  const fairTitleScene = false;

  // 2026-08-14 (Oleg): онбординг новичка — только для demo/пустого аккаунта.
  // Шаг 1: качаем Ратушу до 2 ур. (в нижней панели только Ратуша, стрелка на неё).
  // Шаг 2: строим/качаем первую Хижину (открыт раздел Хижина, стрелка на неё).
  // Как только Ратуша ≥2 и Хижина ≥2 — обучение исчезает (полный UI).
  const _thLevel = state.buildingsByType?.townhall?.[0]?.level || 0;
  const _hutLevel = state.buildingsByType?.hut?.[0]?.level || 0;
  let onboardStep = null; // 'townhall' | 'hut'
  if (state.isDemo) {
    if (_thLevel < 2) onboardStep = 'townhall';
    else if (_hutLevel < 2) onboardStep = 'hut';
  }
  const onboardNavIds = onboardStep === 'townhall' ? ONBOARD_IDS_TOWNHALL
    : onboardStep === 'hut' ? ONBOARD_IDS_HUT : null;

  // Живой курс голда: пересчитываем rate каждую секунду из base+anchorMs, чтобы
  // цена апгрейдов в золоте тикала вверх на глазах. Сервер считает так же.
  const liveGoldPerTon = (() => {
    const gp = state.goldPerTon;
    if (!gp || !gp.anchorMs || !gp.growthPerSec) return gp;
    const base = gp.base ?? gp.rate ?? 10_000_000;
    const elapsed = Math.max(0, goldTick - Math.floor(gp.anchorMs / 1000));
    let rate = base + elapsed * gp.growthPerSec;
    if (gp.cap && rate > gp.cap) rate = gp.cap;
    return { ...gp, rate };
  })();

  return (
    <TonConnectUIProvider manifestUrl={MANIFEST_URL} {...TC_UI_PREFS}>
      <CrownPayHost />
    <UiIconsProvider icons={state.uiIcons}>
    <div className={`app ${state.isDemo ? 'app--demo' : ''} ${gardenMode ? 'app--garden-mode' : ''} ${citySkin.classes}`}>
      <GameOverScreen gameOver={state.gameOver} telegramId={state.player.telegramId} />
      <BirthdayScreen birthday={state.birthday} telegramId={state.player.telegramId} />
      <SurvivalPromo />
      {/* 2026-08-17 (Олег, повтор задача вечером): наоборот — ПОСТАВИТЬ зимнее
          видео на титульную на всё время зимы и СКРЫТЬ все здания (замок и даже
          закреплённые игроками). Пока зима активна, показываем зимнее видео на
          весь экран; VillageOverlay ниже не рендерится (буквально «убрать все
          здания»). Ярмарочное видео при открытой ярмарке имеет приоритет. */}
      {/* Ярмарочное видео (fair-video.mp4) отключено по задаче Олега 2026-08-30
          («плохо работает приложение из-за него, поставь картинку которая есть
          сейчас»). Вместо тяжёлого видео-слоя показываем статичный кадр ярмарки
          fair-title.jpg — как со spring/зимой, без автоплея, быстрее на LTE. */}
      {isMainView && fairTitleScene && (
        <div className="fair-title-video-wrap" aria-hidden="true">
          <div className="fair-title-poster" style={{ backgroundImage: 'url(/assets/fair-title.jpg)' }} />
        </div>
      )}
      {/* Зима (Олег 2026-09-14 «с приходом зимы вставь эту картинку на титульную»):
          статичное фото заснеженной долины фоном на всё время зимы, тем же лёгким
          слоем, что весна/осень. Заменяет тяжёлый winter-video.mp4 (2.4МБ, автоплей)
          лёгкой картинкой winter-title.jpg (~230КБ) — быстрее на LTE. Активируется
          сама по зимнему окну (state.winter.active). Здания НЕ скрываем. */}
      {isMainView && !fairTitleScene && !citySkin.bg && state.winter?.active && (
        <div className="fair-title-video-wrap" aria-hidden="true">
          <div className="fair-title-poster" style={{ backgroundImage: 'url(/assets/winter-title.jpg?v=42f2f156)' }} />
        </div>
      )}
      {/* Весна: СТАТИЧНОЕ фото весенней долины фоном на титульной вместо видео
          (задача Олега 2026-08-26 «вставь это фото вместо видео, убери видео,
          чтобы всё работало быстрее»). Тяжёлый spring-video.mp4 (8МБ, автоплей)
          заменён лёгкой картинкой spring-title.jpg (~260КБ) — нет видео-слоя,
          нет автоплея, быстрее грузится на LTE/VPN. Здания НЕ скрываем. */}
      {isMainView && !fairTitleScene && !citySkin.bg && !state.winter?.active && state.season?.season === 'spring' && (
        <div className="fair-title-video-wrap" aria-hidden="true">
          <div className="fair-title-poster" style={{ backgroundImage: 'url(/assets/spring-title.jpg)' }} />
        </div>
      )}
      {/* Осень (Олег 2026-09-07 «сегодня наступает осень, поставь эту картинку на
          титульную после её начала»): статичное фото осенней долины фоном на всё
          время осени, тем же лёгким слоем, что и весна. Активируется само по
          календарю (season==='autumn', 07.09 12:00 МСК → 14.09). Здания НЕ скрываем. */}
      {isMainView && !fairTitleScene && !citySkin.bg && !state.winter?.active && state.season?.season === 'autumn' && (
        <div className="fair-title-video-wrap" aria-hidden="true">
          <div className="fair-title-poster" style={{ backgroundImage: 'url(/assets/autumn-title.jpg?v=7775709a)' }} />
        </div>
      )}
      {/* Фон скина (движок src/skins, прод 2026-12-02): заменяет сезонные постеры
          (зима/весна/осень — они выше не рендерятся при активном скине), уступает
          заставке ярмарки (fairTitleScene) и бою/панелям (isMainView) — так же, как
          зимний постер. Сам .app тоже берёт фон скина из переменной
          --img-bg-village, поэтому и под панелями фон скина. */}
      {isMainView && !fairTitleScene && citySkin.bg && <SkinBackdrop />}
      {/* «Королевский тап» на главном экране ЛЮБОГО скина, у каждого свой предмет (Олег 08.12):
          первый тап выдвигает панель тапалки вместо нижней панели. */}
      {isMainView && !gardenMode && !fairTitleScene && !onboardStep && <TapperModal dock onOpenClan={() => setShowClan(true)} />}
      {/* Стартовая заставка весны убрана по задаче Олега 2026-08-24. */}
      {/* Кнопка «Ходоки» (Стена + Амулет Дракариса). Перетаскивается пальцем по
          титульной как остальные плавающие кнопки — обёрнута в <Drag> (задача Олега 2026-08-24). */}
      {isMainView && (
        <Drag id="walkers-fab">
          <button className="walkers-fab" onClick={() => setShowWalkers(true)} type="button" title={fabT('walkers')}>
            {walkersPub?.wall?.rebuild && !walkersPub.walkersPaused && !wallSeen && <b className="walkers-fab__alert" aria-hidden="true">!</b>}
            <SkinImg src="/assets/city-wall.png" alt={fabT('walkers')} />
            <span>{fabT('walkers')}</span>
          </button>
        </Drag>
      )}
      {/* Кнопка «Осада» (Баталия года) перенесена в ЛЕВЫЙ рейл к остальным
          круглым кнопкам (задача Olegka 2026-09-16). См. float-rail--left ниже. */}
      {/* Баннер приближения Ходоков — виден зимой/во время осады, любой игрок
          может зайти на ивент и посмотреть битву (п.2). */}
      {isMainView && (
        <SiegeBanner data={walkersPub} onOpen={() => setShowSiege(true)} />
      )}
      {isMainView && (
        <BasiliskHuntBanner data={walkersPub} onOpen={() => setShowWalkers(true)} />
      )}
      {state.isDemo && (
        <DemoBanner
          telegramId={state.player.telegramId}
          onActivated={async () => {
            const r = await reload();
            return r;
          }}
        />
      )}
      <TopBar
        tons={state.player.tons}
        username={state.player.username}
        displayName={state.player.displayName}
        avatarUrl={state.player.avatarUrl}
        eliteFrame={state.eliteFrame}
        shieldFrame={state.shieldFrame}
        nameChanges={state.player.nameChanges}
        totalPopulation={state.totalPopulation}
        maxPopulation={state.maxPopulation}
        cityCurrentHp={state.cityCurrentHp || 0}
        cityMaxHp={state.cityMaxHp || 0}
        cityDefense={state.cityDefense || 0}
        damageReduction={state.damageReduction || 0}
        damagePenalty={state.damagePenalty || 0}
        repairCost={state.repairCost}
        repairing={state.repairing}
        onRepair={state.cityCurrentHp < state.cityMaxHp && !state.repairing ? stable('repair', () => repair()) : null}
        onRepairBoost={state.repairing ? stable('repairBoost', () => repairBoost()) : null}
        telegramId={state.player.telegramId}
        referralInfo={state.referralInfo}
        troops={state.troops}
        troopConfig={state.troopConfig}
        armyPower={state.armyPower || 0}
        armyPowerBreakdown={state.armyPowerBreakdown || null}
        buildings={state.buildings}
        workerDetails={state.workerDetails}
        availableWorkers={state.availableWorkers || 0}
        usedWorkers={state.usedWorkers || 0}
        resources={state.player.resources}
        playerPower={state.playerPower}
        productionBoost={state.productionBoost}
        permanentProductionBoost={state.permanentProductionBoost}
        productionPerMinute={state.productionPerMinute}
        productionBonusPct={state.productionBonusPct}
        productionBonusBreakdown={state.productionBonusBreakdown}
        onReload={reload}
        inventory={state.inventory}
        itemConfig={state.itemConfig}
        onUseOptimalBoost={useOptimalBoost}
        speedupTimeSec={state.speedupTimeSec}
        onOpenRankings={stable('openRankings', () => setShowRankings(true))}
        onOverlayChange={setTopbarOverlayOpen}
        rebalance={state.rebalance}
        compensationTons={state.compensationTons || 0}
      />

      {isMainView && (
        <WinterHearth
          winter={state.winter}
          eggs={state.basiliskEggs || 0}
          t={t}
          onEat={async (amount) => { await feedWinterEggs(amount); await reload(); }}
          onEatUnemployed={async (amount) => { await feedUnemployedWinterEggs(amount); await reload(); }}
          onStickSpear={async () => { await stickSpearInHearth(); await reload(); }}
          onBuyEggs={openEggMarket}
        />
      )}

      <ResourceBar
        resources={state.player.resources}
        pendingStore={pendingStore}
        productionPerMinute={state.productionPerMinute}
        productionBreakdown={state.productionBreakdown}
        productionBoost={state.productionBoost}
        permanentProductionBoost={state.permanentProductionBoost}
        damagePenalty={state.damagePenalty}
        skinBonusPct={state.skinBonusPct}
        productionBonusPct={state.productionBonusPct}
        productionBonusBreakdown={state.productionBonusBreakdown}
        rebalance={state.rebalance}
        emissionPool={state.emissionPool}
        season={state.season}
        onOverlayChange={setResourceOverlayOpen}
      />

      {state.rebalance?.graceMultiplier < 1 && state.rebalance?.graceEndsAt && (
        <GraceBanner graceEndsAt={state.rebalance.graceEndsAt} graceMultiplier={state.rebalance.graceMultiplier} />
      )}

      {/* Баннер «Золото/цены дорожают» убран по задаче Олега 2026-08-31 (убрать
          баннеры с повышением цен на героев, Василиска и CS). */}

      <ArmyCapBanner
        armyCap={state.rebalance?.armyCap}
        onOpenExchange={() => setShowArmyExchange(true)}
      />

      <ArmyTransitionPanel
        open={showArmyExchange}
        onClose={() => setShowArmyExchange(false)}
        onExchanged={() => { reload?.(); }}
        troops={state.troops}
      />

      <LaunchBanner />

      <div className="village-view" ref={villageViewRef}>
        {/* Баннер казны Амулета — АБСОЛЮТНЫЙ оверлей поверх верха сцены (position:absolute
            в CSS), а НЕ элемент flex-потока. Раньше он стоял в колонке .app перед
            .village-view (flex:1) и при появлении/исчезновении/смене высоты «поджимал»
            сцену → закреплённые здания «съезжали со своих мест» (жалоба Олега 2026-09-01).
            Теперь высота .village-view от баннера не зависит — постройки стоят на месте. */}
        {isMainView && (
          <div className="title-banners">
            <GameLinks variant="bar" />
            <CrownTreasuryBanner />
            <TreasuryBanner />
          </div>
        )}
        {/* Зимой (Олег 2026-09-14 «в зимний период все здания, дорожки и садовая
            утварь показываются на титульной как и во все времена года») здания,
            дорожки, садовый декор и ходок НЕ скрываем — winter-фон рисуется отдельным
            слоем ПОЗАДИ, а постройки/дорожки/утварь поверх него, как весной/осенью.
            Раньше стоял гейт !state.winter?.active → зимой сцена пустела до пустых
            плиток. */}
        {/* Новогодний декор скина (Олег 2026-12-04) — под зданиями, двигается/масштабируется. */}
        {/* Общая стопка: кто поставлен/передвинут последним — тот сверху (Олег 12.12) */}
        <div className="village-overlay title-stack">
          {isMainView && !showBattle && !fairTitleScene && citySkin.decor.length > 0 && <XmasDecorOverlay />}
          {!showBattle && !fairTitleScene && <VillageOverlay buildings={state.buildings} buildingsByType={state.buildingsByType} buildingTypes={state.buildingTypes} onOpenBuilding={gardenMode ? null : stable('openBuildingExpanded', openBuildingExpanded)} season={state.season?.season} />}
          {castlesEnabled() && (isMainView || gardenMode) && !showBattle && <CastleOverlay lvl={castleLevelFrom(state.buildings)} />}
          {(isMainView || gardenMode) && !showBattle && !fairTitleScene && <GardenOverlay />}
        </div>
        {(isMainView || gardenMode) && !showBattle && !fairTitleScene && <GardenPathLayer />}
        {gardenMode && pathDraw && !showBattle && (
          <GardenPathDraw initialMode={pathDrawMode} onDone={() => setPathDraw(false)} onReload={reload} />
        )}
        {/* Замок игрока — независимо от ярмарки (на стейдже FAIR_FORCE_OPEN держит
            fairEnabled=true, и замок «не появлялся», 03.12); прячут бой и панели. */}
        {/* Ходок по титульной (задача Олега 2026-09-02): ambient-человечек время от
            времени проходит по дорожкам (если проложены) или по полянке. */}
        {isMainView && !gardenMode && !showBattle && !fairTitleScene && <GardenWalker />}
        {isMainView && !gardenMode && !showBattle && !fairTitleScene && !state.isDemo && <KingdomSync />}

        {isResourceGroup && (
          <ResourceGroupPanel
            subType={resourceSubType}
            goldPerTon={liveGoldPerTon}
            onSubTypeChange={setResourceSubType}
            buildingTypes={state.buildingTypes}
            buildings={selectedBuildings}
            slotInfo={state.slotInfo}
            tons={state.player.tons}
            resources={state.player.resources}
            allBuildings={state.buildings}
            availableWorkers={state.availableWorkers}
            onBuy={buy}
            onUpgrade={upgrade}
            onBoost={boost}
            onCancelUpgrade={cancelUpgrade}
            onSetWorkers={setWorkers}
            onClose={() => setSelectedNavId(null)}
            groupChildren={RESOURCE_GROUP_CHILDREN}
            onNavigateTo={navigateTo}
            autoExpandType={autoExpand.type}
            autoExpandSig={autoExpand.sig}
            onReload={reload}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
          />
        )}

        {isBarracksGroup && (
          <ResourceGroupPanel
            subType={barracksSubType}
            goldPerTon={liveGoldPerTon}
            onSubTypeChange={setBarracksSubType}
            buildingTypes={state.buildingTypes}
            buildings={selectedBuildings}
            slotInfo={state.slotInfo}
            tons={state.player.tons}
            resources={state.player.resources}
            allBuildings={state.buildings}
            onBuy={buy}
            onUpgrade={upgrade}
            onBoost={boost}
            onCancelUpgrade={cancelUpgrade}
            onClose={() => setSelectedNavId(null)}
            groupChildren={BARRACKS_GROUP_CHILDREN}
            onNavigateTo={navigateTo}
            autoExpandType={autoExpand.type}
            autoExpandSig={autoExpand.sig}
            troops={state.troops}
            training={state.training}
            troopConfig={state.troopConfig}
            onTrain={train}
            onTrainBoost={trainBoost}
            rebalance={state.rebalance}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
            autoTrain={state.autoTrain}
            onBuyAutoTrain={buyAutoTrain}
            onToggleAutoTrain={toggleAutoTrain}
            onSetAutoTrainType={setAutoTrainType}
          />
        )}

        {isMilitaryGroup && (
          <div className="resource-group">
            {/* Oleg 2026-08-10: troop types switch as tabs — tap swords → infantry,
               tap horse → cavalry, tap fortress → крепость. Replaces the old
               Войска/Крепость split + single stacked list. */}
            <div className="resource-group__tabs ui-jitter-build">
              {MILITARY_GROUP_CHILDREN.map((type) => {
                const bt = state.buildingTypes[type];
                if (!bt) return null;
                const iconKey = type === 'fortress' ? 'nav_fortress' : `nav_${type}`;
                const active = militarySubType === type;
                const label = type === 'fortress'
                  ? tBuildingName('fortress', bt, t)
                  : tTroopName(type, t);
                return (
                  <button
                    key={type}
                    className={`resource-group__tab ${active ? 'resource-group__tab--active' : ''}`}
                    onClick={() => setMilitarySubType(type)}
                  >
                    <GameIcon icon={state.uiIcons?.[iconKey] || bt.icon} size={20} />
                    <span>{label}</span>
                  </button>
                );
              })}
              {/* Раздел «Обмен войск» (Olegka 2026-08-20) — отдельная вкладка. */}
              <button
                className={`resource-group__tab ${militarySubType === 'exchange' ? 'resource-group__tab--active' : ''}`}
                onClick={() => setMilitarySubType('exchange')}
              >
                <span style={{ fontSize: 18, lineHeight: '20px' }}>🔁</span>
                <span>{trx("Обмен")}</span>
              </button>
            </div>

            {militarySubType === 'exchange' ? (
              <TroopExchangePanel
                troopExchange={state.troopExchange}
                troops={state.troops}
                troopConfig={state.troopConfig}
                onUnlock={unlockTroopExchange}
                onExchange={exchangeTroops}
              />
            ) : militarySubType === 'fortress' ? (
              <div className="build-panel fortress-panel">
                <FortressPanel
                  buildings={(state.buildingsByType?.fortress || [])}
                  config={state.buildingTypes.fortress}
                  slotInfo={state.slotInfo}
                  tons={state.player.tons}
                  resources={state.player.resources}
                  allBuildings={state.buildings}
                  troops={state.troops}
                  fortressData={state.fortressData}
                  fortressSubConfig={state.fortressSubConfig}
                  onBuy={buy}
                  onUpgrade={upgrade}
                  onBoost={boost}
                  onCancelUpgrade={cancelUpgrade}
                  onUpgradeSub={fortressUpgradeSub}
                  onCompleteSub={fortressCompleteSub}
                  onGarrison={fortressGarrison}
                  onGarrisonCatapults={fortressCatapultGarrison}
                  onBoostSub={fortressBoostSub}
                  onClose={() => setSelectedNavId(null)}
                  onNavigateTo={navigateTo}
                  embedded
                  inventory={state.inventory}
                  itemConfig={state.itemConfig}
                  onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
                />
              </div>
            ) : (
              <ResourceGroupPanel
                subType={militarySubType}
                goldPerTon={liveGoldPerTon}
                onSubTypeChange={setMilitarySubType}
                buildingTypes={state.buildingTypes}
                buildings={(state.buildingsByType?.[militarySubType] || [])}
                slotInfo={state.slotInfo}
                tons={state.player.tons}
                resources={state.player.resources}
                allBuildings={state.buildings}
                onBuy={buy}
                onUpgrade={upgrade}
                onBoost={boost}
                onCancelUpgrade={cancelUpgrade}
                onClose={() => setSelectedNavId(null)}
                groupChildren={BARRACKS_GROUP_CHILDREN}
                onNavigateTo={navigateTo}
                autoExpandType={autoExpand.type}
                autoExpandSig={autoExpand.sig}
                troops={state.troops}
                training={state.training}
                troopConfig={state.troopConfig}
                onTrain={train}
                onTrainBoost={trainBoost}
                hideTabs
                rebalance={state.rebalance}
                inventory={state.inventory}
                itemConfig={state.itemConfig}
                onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
                autoTrain={state.autoTrain}
                onBuyAutoTrain={buyAutoTrain}
                onToggleAutoTrain={toggleAutoTrain}
                onSetAutoTrainType={setAutoTrainType}
              />
            )}
          </div>
        )}

        {isUpgradesGroup && (
          <UpgradesGroupView
            upgradesSubType={upgradesSubType}
            setUpgradesSubType={setUpgradesSubType}
            state={state}
            selectedBuildings={selectedBuildings}
            buy={buy}
            upgrade={upgrade}
            boost={boost}
            cancelUpgrade={cancelUpgrade}
            startResearch={startResearch}
            boostResearch={boostResearch}
            buySlot={buySlot}
            navigateTo={navigateTo}
            buildingFocusAt={buildingFocusAt}
            onClose={() => setSelectedNavId(null)}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
            onReload={reload}
            autoExpandType={autoExpand.type}
            autoExpandSig={autoExpand.sig}
          />
        )}

        {!isGroup && selectedNavId === 'market' && selectedConfig && (
          <MarketPanel
            type="market"
            config={selectedConfig}
            buildings={selectedBuildings}
            slotInfo={state.slotInfo}
            tons={state.player.tons}
            resources={state.player.resources}
            allBuildings={state.buildings}
            telegramId={state.player.telegramId}
            forceBuildingTab={forceBuildingTab}
            eggMarketSig={marketEggSig}
            availableWorkers={state.availableWorkers}
            onSetWorkers={setWorkers}
            onBuy={buy}
            onUpgrade={upgrade}
            onBoost={boost}
            onCancelUpgrade={cancelUpgrade}
            onClose={() => setSelectedNavId(null)}
            onReload={reload}
            onNavigateTo={navigateTo}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
            itemMarketEnabled={state.featureFlags?.itemMarket}
            artifactsEnabled={state.featureFlags?.artifacts}
            basiliskEggs={state.basiliskEggs || 0}
          />
        )}

        {!isGroup && selectedNavId === 'warehouse' && selectedConfig && (
          <WarehousePanel
            type="warehouse"
            config={selectedConfig}
            buildings={selectedBuildings}
            slotInfo={state.slotInfo}
            tons={state.player.tons}
            resources={state.player.resources}
            allBuildings={state.buildings}
            warehouseCapacity={state.warehouseCapacity}
            forceBuildingTab={forceBuildingTab}
            onBuy={buy}
            onUpgrade={upgrade}
            onBoost={boost}
            onCancelUpgrade={cancelUpgrade}
            onClose={() => setSelectedNavId(null)}
            onNavigateTo={navigateTo}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            productionBoost={state.productionBoost}
            dome={state.dome}
            onUseItem={useItem}
            onUseItemAuto={useItemAuto}
            onSalvageDome={salvageDome}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
            domeTimeSec={state.domeTimeSec}
            domePoolPaused={state.domePoolPaused}
            compensationTons={state.compensationTons || 0}
            nftReliktUrl={state.nftReliktUrl}
            nftReliktSlots={state.nftReliktSlots || []}
            skinboxUrl={state.skinboxUrl}
            onSkinboxChanged={reload}
            hydraNftCount={state.hydraNftCount || 0}
            hydraNfts={state.hydraNfts || []}
            basiliskEggs={state.basiliskEggs || 0}
            basiliskUnits={state.basiliskUnits || []}
            drakarisAmulet={state.drakarisAmulet || null}
            walkerSpearItem={state.walkerSpearItem || null}
            leaderStaffItem={state.leaderStaffItem || null}
            orderTorchItem={state.orderTorchItem || null}
            onSendBasiliskEggs={sendBasiliskEggs}
            onBasiliskUnitChanged={reload}
            lootVault={state.lootVault || null}
            lootVaultNextTransferAt={state.lootVaultNextTransferAt || 0}
            onWithdrawLoot={withdrawLoot}
            leagueChests={state.leagueChests || []}
            leagueChestsCanOpen={state.leagueChestsCanOpen !== false}
            onOpenChest={async (chestId) => {
              const r = await openLeagueChest(chestId);
              await reload();
              return r?.opened || null;
            }}
            onActivateDome={activateDome}
            onExchangePool={exchangePool}
            onToggleDomePause={toggleDomePause}
          />
        )}

        {!isGroup && selectedNavId === 'herohouse' && selectedConfig && (
          <HeroHouseView
            state={state}
            selectedBuildings={selectedBuildings}
            selectedConfig={selectedConfig}
            buy={buy}
            upgrade={upgrade}
            boost={boost}
            cancelUpgrade={cancelUpgrade}
            heroUpgrade={heroUpgrade}
            heroBoost={heroBoost}
            navigateTo={navigateTo}
            onClose={() => setSelectedNavId(null)}
            useOptimalBoost={useOptimalBoost}
            onReload={reload}
          />
        )}

        {!isGroup && selectedNavId && selectedNavId !== 'market' && selectedNavId !== 'warehouse' && selectedNavId !== 'herohouse' && selectedConfig && (
          <BuildPanel
            type={selectedNavId}
            config={selectedConfig}
            buildings={selectedBuildings}
            slotInfo={state.slotInfo}
            tons={state.player.tons}
            resources={state.player.resources}
            allBuildings={state.buildings}
            availableWorkers={state.availableWorkers}
            onBuy={buy}
            onUpgrade={upgrade}
            onBoost={boost}
            onCancelUpgrade={cancelUpgrade}
            onSetWorkers={setWorkers}
            onClose={() => setSelectedNavId(null)}
            onNavigateTo={navigateTo}
            inventory={state.inventory}
            itemConfig={state.itemConfig}
            onUseOptimalBoost={useOptimalBoost}
            speedupTimeSec={state.speedupTimeSec}
            rebalance={state.rebalance}
            emissionPool={state.emissionPool}
            autoExpandType={autoExpand.type}
            autoExpandSig={autoExpand.sig}
            goldPerTon={liveGoldPerTon}
          />
        )}
        {!isGroup && selectedNavId === 'bank' && (
          <BankPanel
            player={state.player}
            initialSection={bankInitialSection}
            bankOpen={state.bankOpen}
            bankStaff={state.bankStaff}
            bankStaffPerDept={state.bankStaffPerDept}
            availableWorkers={state.availableWorkers}
            totalPopulation={state.totalPopulation}
            onClose={() => { setSelectedNavId(null); setBankInitialSection(null); }}
            onReload={reload}
          />
        )}
      </div>

      <BottomNav
        selectedType={isResourceGroup ? resourceSubType : isBarracksGroup ? barracksSubType : isUpgradesGroup ? upgradesSubType : selectedNavId}
        onSelect={stable('navSelect', handleNavSelect)}
        slotInfo={state.slotInfo}
        buildingTypes={state.buildingTypes}
        navItems={state.navItems || EMPTY_NAV_ITEMS}
        visibleIds={onboardNavIds}
        arrowId={onboardStep}
      />
      {showRubezh && createPortal(<RubezhScreen onClose={() => { setShowRubezh(false); try { reload(); } catch { /* */ } }} />, document.body)}
      {showValley && createPortal(<ValleyScreen mode={typeof showValley === 'object' ? 'defense' : showValley} liveId={typeof showValley === 'object' ? showValley.live : undefined} onClose={() => setShowValley(null)} onAttack={() => { setShowValley(null); setShowBattle('valley'); }} />, document.body)}
      {liveAlert && !showValley && !showRubezh && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 7000, background: 'rgba(0,0,0,.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'linear-gradient(#2b2218,#1b150e)', border: '2px solid #b9924a', borderRadius: 16, padding: 20, maxWidth: 360, width: '100%', textAlign: 'center', color: '#f3ead6' }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#ffd98a', marginBottom: 8 }}>{trx("⚔️ На твой замок напали!")}</div>
            <div style={{ marginBottom: 16, lineHeight: 1.4 }}>{trx("Лорд")}{' '}<b>{liveAlert.attackerName}</b>{' '}{trx("штурмует твою крепость прямо сейчас. Встань на стены — брёвна, смола и гарнизон в твоих руках.")}</div>
            <button onClick={() => { liveSkipRef.current.add(liveAlert.id); setShowValley({ live: liveAlert.id }); setLiveAlert(null); }} style={{ width: '100%', padding: '13px 10px', marginBottom: 8, border: 0, borderRadius: 12, fontWeight: 800, fontSize: 18, color: '#fff', background: 'linear-gradient(#3f7fe9,#1d4aa5)' }}>{trx("🛡 Защищаться")}</button>
            <button onClick={() => { liveSkipRef.current.add(liveAlert.id); setLiveAlert(null); }} style={{ width: '100%', padding: '11px 10px', border: 0, borderRadius: 12, fontWeight: 700, fontSize: 15, color: '#f3ead6', background: 'linear-gradient(#6b5a3a,#463a24)' }}>{trx("Пусть гарнизон бьётся сам")}</button>
          </div>
        </div>, document.body)}
      {showBattle && (
        <BattleScreen
          valleyMode /* все PvP-бои — в долине (Олег 17.12); король/зритель — по-старому внутри BattleScreen */
          troops={state.troops}
          troopConfig={state.troopConfig}
          counterMatrix={state.counterMatrix}
          dome={state.dome}
          attackInfo={state.attackInfo}
          resources={state.player.resources}
          tons={state.player.tons}
          kingMode={kingBattleMode}
          siegeBattleData={siegeBattleData}
          spectatorMode={spectatorMode}
          spectatorData={spectatorData}
          battleDeployCap={state.rebalance?.battleDeployCap ?? 0}
          winterActive={!!state.winter?.active}
          winter={state.winter}
          eggs={state.basiliskEggs || 0}
          onFeedTroops={async (amount) => { await feedWinterTroops(amount); await reload(); }}
          onClose={() => { setShowBattle(false); setKingBattleMode(false); setSiegeBattleData(null); setSpectatorMode(false); setSpectatorData(null); }}
          onReload={reload}
          onRepair={repair}
          onGoToMarket={() => {
            setShowBattle(false);
            setKingBattleMode(false);
            setSiegeBattleData(null);
            setSpectatorMode(false);
            setSpectatorData(null);
            setSelectedNavId('market');
          }}
        />
      )}
      {showKing && state.kingStatus && (
        <KingPanel
          kingStatus={state.kingStatus}
          serverTime={state.serverTime}
          onClose={() => setShowKing(false)}
          onAttack={(siegeData) => {
            setShowKing(false);
            setKingBattleMode(true);
            if (siegeData && siegeData.battleId) { setSiegeBattleData(siegeData); }
            setShowBattle(true);
          }}
          onWatchReplay={handleWatchKingBattle}
          playerTroops={state.troops}
          telegramId={state.player.telegramId}
          clanInfo={state.clanInfo}
          onReload={reload}
        />
      )}
      {showBankBasilisk && (
        <BankBasiliskPanel
          onClose={() => setShowBankBasilisk(false)}
          onReload={reload}
          inventory={state.inventory}
          eliteFrame={state.eliteFrame}
          telegramId={state.player.telegramId}
        />
      )}
      {showWalkers && (
        <WalkersPanel
          onClose={() => setShowWalkers(false)}
          onReload={reload}
          myGold={state.player?.resources?.gold || 0}
          myRes={state.player?.resources || {}}
          onWatchSiege={() => { setShowWalkers(false); setShowWalkersSiege(true); }}
        />
      )}
      {showWalkersSiege && (
        // ОДНА баталия для ВСЕХ (Olegka 2026-09-17): сид привязан к текущей зиме (одинаков у всех
        // зрителей), исход берётся с сервера (Стена держит vs пробита) ⇒ у всех идентичный бой и финал.
        <WalkersSiegeGame
          onClose={() => setShowWalkersSiege(false)}
          isAmuletOwner={!!state.drakarisAmulet}
          seed={walkersPub?.prepareLockAt || walkersPub?.seasonEndsAt || 1}
          forcedOutcome={walkersPub?.wall ? (walkersPub.wall.holds ? 'held' : 'breached') : null}
          battleStartAt={Number(walkersPub?.arriveAt) || 0}
          reinforce={walkersPub?.reinforce || null}
          onReinforced={() => { fetchWalkersState().then(setWalkersPub).catch(() => {}); try { reload(); } catch { /* ignore */ } }}
        />
      )}
      {showSiege && (
        <SiegePanel
          data={walkersPub}
          onClose={() => setShowSiege(false)}
          onWatchSiege={() => { setShowSiege(false); setShowWalkersSiege(true); }}
        />
      )}
      {showTournament && (
        <TournamentPanel
          onClose={() => setShowTournament(false)}
          telegramId={state.player.telegramId}
        />
      )}
      {showClan && (
        <ClanPanel
          clanInfo={state.clanInfo}
          playerPower={state.playerPower}
          playerTons={state.player?.tons || 0}
          playerResources={state.player?.resources || {}}
          playerTroops={state.troops}
          kingStatus={state.kingStatus}
          telegramId={state.player.telegramId}
          botUsername={state.botUsername}
          inviteCode={clanInviteCode}
          onClose={() => { setShowClan(false); setClanInviteCode(null); }}
          onReload={reload}
        />
      )}
      {showFair && (
        <FairPanel
          onClose={() => { setShowFair(false); setRollsRoomId(null); }}
          onReload={reload}
          initialRoomId={rollsRoomId}
          gamesEnabled={state.gamesEnabled}
        />
      )}
      {showShop && (
        <ShopPanel
          onClose={() => setShowShop(false)}
          onReload={reload}
          tons={state.player.tons}
          resources={state.player.resources}
          goldPerTon={liveGoldPerTon}
        />
      )}
      {showGarden && (
        <GardenPanel onClose={() => setShowGarden(false)} onReload={reload} />
      )}
      {showRankings && (
        <RankingsPanel onClose={() => setShowRankings(false)} onChanged={reload}
          classicBg={state.winter?.active ? '/assets/winter-title.jpg?v=42f2f156' : ['spring', 'autumn'].includes(state.season?.season) ? `/assets/${state.season.season}-title.jpg?v=7775709a` : null} />
      )}
      {showQuests && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            background: 'rgba(0,0,0,0.7)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          onClick={() => setShowQuests(false)}
        >
          <div
            style={{
              background: '#0d0d1a',
              borderRadius: 14,
              border: '1px solid #333355',
              width: '92%',
              maxWidth: 540,
              maxHeight: '85vh',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
            }}
            onClick={e => e.stopPropagation()}
          >
            <QuestsPanel onClose={() => setShowQuests(false)} onReload={reload} />
          </div>
        </div>
      )}
      {showTasks && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            background: 'rgba(0,0,0,0.7)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          onClick={() => setShowTasks(false)}
        >
          <div
            style={{
              background: '#0d0d1a',
              borderRadius: 14,
              border: '1px solid #333355',
              width: '92%',
              maxWidth: 580,
              maxHeight: '85vh',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
            }}
            onClick={e => e.stopPropagation()}
          >
            <TasksPanel onClose={() => setShowTasks(false)} onReload={reload} />
          </div>
        </div>
      )}
      {isMainView && !showAnniv && !gardenMode && createPortal(
        <>
          <ResetLayoutBtn />
          {/* Порталы Василиска и Crownville Survivors (CS) убраны с титульной по
              задаче Олега 2026-08-31 (убрать эти баннеры). */}
          {/* LEFT rail: король / бой / клан (3 иконки) */}
          <div className="float-rail float-rail--left">
            <div className="float-rail__main">
              <div className="float-rail__slot">
                {state.kingStatus?.kingEnabled && (
                  <Drag id="king">
                  <button className="king-float-btn" onClick={openKing} title={t('king.treasury')}>
                    <SkinImg className="rail-ic" src="/ui-icons/ic-king.png" alt="" />
                    {((state.kingStatus && state.kingStatus.canAttack && String(state.kingStatus.attackAt ?? '') !== kingAlertSeenAt) || !lampSeen) && <span className="king-float-btn__alert">!</span>}{/* LAMPBADGE-1912 */}
                    {state.kingStatus?.activeBattle && <span className="king-float-btn__replay">▶</span>}
                    {state.kingStatus?.canAttack
                      ? <FloatTimer label={t('ftimer.ready')} variant="ready" />
                      : state.kingStatus?.attackAt
                        ? <FloatTimer targetAt={state.kingStatus.attackAt} variant="starts" prefix={t('ftimer.toBattle')} compact />
                        : null}
                  </button>
                  </Drag>
                )}
              </div>
              {!onboardStep && (
              <div className="float-rail__slot">
                <Drag id="battle">
                <button className="battle-float-btn" onClick={() => setShowBattle(true)} title={t('battle.title')}>
                  <SkinImg className="rail-ic" src="/ui-icons/ic-battle.png" alt="" />
                  {state.dome?.active && (
                    <span className="battle-float-btn__dome" style={{ cursor: 'pointer' }} title={trx("Снять купол")} onClick={async (ev) => {
                      // dome-remove-1712 (Олег 17.12): купол снимается по желанию.
                      ev.stopPropagation(); ev.preventDefault();
                      const ask = (msg) => new Promise((ok) => { const W = window.Telegram?.WebApp; if (W?.showConfirm) { try { W.showConfirm(msg, (y) => ok(!!y)); return; } catch { /* */ } } ok(window.confirm(msg)); });
                      if (!(await ask(trx("🛡️ Снять купол? Тебя снова смогут атаковать.")))) return;
                      try {
                        const h = { 'Content-Type': 'application/json' }; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
                        await fetch('/api/battle/dome/remove', { method: 'POST', headers: h, body: '{}' });
                      } catch { /* сеть */ }
                      try { await reload(); } catch { /* */ }
                    }}>🛡️</span>
                  )}
                  {state.dome?.active && state.dome?.expiresAt && (
                    <FloatTimer targetAt={state.dome.expiresAt} variant="ends" prefix={t('ftimer.shield')} compact ceilMinutes />
                  )}
                </button>
                </Drag>
              </div>
              )}
              {!onboardStep && (
              <div className="float-rail__slot">
                <Drag id="valley-defense">
                <button className="battle-float-btn" onClick={() => setShowValley('defense')} title={trx("Тренировка обороны")}>
                  <span className="rail-ic" style={{ fontSize: 26, lineHeight: 1 }}>🏰</span>
                </button>
                </Drag>
              </div>
              )}
              {!onboardStep && (
              <div className="float-rail__slot">
                <Drag id="clan">
                <button className="clan-float-btn" onClick={() => setShowClan(true)} title={t('clan.title')}>
                  <SkinImg className="rail-ic" src="/ui-icons/ic-clan.png" alt="" />
                  {state.clanInfo?.clan && <span className="clan-float-btn__badge">✓</span>}
                </button>
                </Drag>
              </div>
              )}
              {/* Осада (Баталия года) — круглая кнопка в общем стиле рейла; тап
                  открывает страницу-напоминание с отсчётом до прихода Ходоков
                  (задача Olegka 2026-09-16: перенос из плавающей кнопки на карте). */}
              {!onboardStep && (
              <div className="float-rail__slot">
                <Drag id="siege">
                <button className="siege-float-btn" onClick={() => setShowSiege(true)} title={fabT('siege')}>
                  <SkinImg className="rail-ic" src="/assets/drakaris-amulet-prize.jpg" alt="" />
                </button>
                </Drag>
              </div>
              )}
            </div>
            {/* Турнир / квесты / задания — динамические, показываются при наличии */}
            {!onboardStep && (tournamentActive || tournamentStartsAt || tournamentAnnounced || claimableQuestCount > 0 || state?.featureFlags?.tasks) && (
              <div className="float-rail__extras">
                {(tournamentActive || tournamentStartsAt || tournamentAnnounced) && (
                  <TournamentFloatBtn
                    active={tournamentActive}
                    endAt={tournamentEndAt}
                    startsAt={tournamentStartsAt}
                    pendingCount={tournamentPendingCount}
                    onClick={() => setShowTournament(true)}
                  />
                )}
                {claimableQuestCount > 0 && (
                  <Drag id="quests">
                  <button className="quests-float-btn" onClick={() => setShowQuests(true)} title={t('quests.title')}>
                    <SkinImg className="rail-ic" src="/ui-icons/ic-quests.png" alt="" />
                    {claimableQuestCount > 1 && (
                      <span className="quests-float-btn__badge">{claimableQuestCount}</span>
                    )}
                  </button>
                  </Drag>
                )}
                {state?.featureFlags?.tasks && (
                  <Drag id="tasks">
                  <button className="tasks-float-btn" onClick={() => setShowTasks(true)} title={t('tasks.title') || 'Partner tasks'}>
                    🎁
                  </button>
                  </Drag>
                )}
              </div>
            )}
          </div>
          {/* RIGHT rail: магазин / ярмарка / Хранитель Банка (3 иконки) */}
          <div className="float-rail float-rail--right">
            <div className="float-rail__main">
              <div className="float-rail__slot">
                <Drag id="shop">
                <button className="shop-float-btn" onClick={() => setShowShop(true)} title={t('shop.title')}>
                  <SkinImg className="rail-ic" src="/ui-icons/ic-shop.png" alt="" />
                </button>
                </Drag>
              </div>
              {!onboardStep && (
              <div className="float-rail__slot">
                {(state.fairEnabled || state.fairReopensAt) && (
                  <FairFloatBtn closed={!state.fairEnabled} reopensAt={state.fairReopensAt} onClick={() => setShowFair(true)} t={t} />
                )}
              </div>
              )}
              {/* Таверна / Квест «Спящий Василиск» убраны к релизу К1.0 (Олег 09.12: квест закрыт ~2 месяца,
                  никто ничего не вкладывал). Код панели BankBasiliskPanel оставлен, кнопки больше нет.
                  На её месте — переход в Crown Cards (Турнир Короны), та же ссылка, что в «Наших проектах». */}
              {!onboardStep && (
              <div className="float-rail__slot">
                <Drag id="cards">
                <button className="bbk-float-btn bbk-float-btn--tavern" title="Crown Cards" onClick={() => {
                  const url = 'https://t.me/CrownCards_game?startapp=r393596785';
                  const tg = window.Telegram?.WebApp;
                  if (tg && tg.initData && typeof tg.openTelegramLink === 'function') tg.openTelegramLink(url);
                  else window.open(url, '_blank', 'noopener,noreferrer');
                }}>
                  <SkinImg src="/assets/gamelinks/gl-cards.jpg" alt="" className={cardsTourneyOn() ? 'cv-tourney-pulse' : undefined} />
                  <span className="bbk-float-btn__tag">{cardsTourneyOn() ? cardsTourneyLabel() : fabT('cards')}</span>
                </button>
                </Drag>
              </div>
              )}
              {/* Садоводство — тап открывает магазин декораций; удержание включает
                  режим Садоводства (задача Олега 2026-08-30 → на прод 2026-08-31). */}
              {!onboardStep && (
              <div className="float-rail__slot">
                <GardenFloatButton
                  onOpenShop={() => setShowGarden(true)}
                  onEnterGarden={enterGardenMode}
                />
              </div>
              )}
            </div>
          </div>
          {/* RUBEZH-2612: квест «Рубеж». Место рядом со «Скинами», кнопку можно перетащить. */}
          {state.featureFlags?.rubezh && !onboardStep && (
          <div style={{ position: 'fixed', right: 90, bottom: 225, width: 52, height: 52, zIndex: 55 }}>
            <Drag id="rubezh">
              <button className="skins-float-btn" onClick={openRubezh} aria-label={(RUBEZH_NAME[rubezhLang] || RUBEZH_NAME.ru) + ' · ' + (RUBEZH_DEMO[rubezhLang] || RUBEZH_DEMO.ru)} title={(RUBEZH_NAME[rubezhLang] || RUBEZH_NAME.ru) + ' · ' + (RUBEZH_DEMO[rubezhLang] || RUBEZH_DEMO.ru)}>
                <img src="/rubezh/img/tree.webp" alt="" draggable={false} style={{ position: 'absolute', left: 7, top: 5, width: 34, height: 38, objectFit: 'contain' }} />
                <span style={{ position: 'absolute', left: '50%', top: -15, zIndex: 3, transform: 'translateX(-50%)', padding: '1px 5px', borderRadius: 6, border: '1px solid #ffd9a0', background: '#a3152a', color: '#fff6e0', fontSize: 9, lineHeight: '12px', fontWeight: 700, whiteSpace: 'nowrap', pointerEvents: 'none' }}>{RUBEZH_DEMO[rubezhLang] || RUBEZH_DEMO.ru}</span>
                {rubezhBadge && <span className="king-float-btn__alert">!</span>}
              </button>
            </Drag>
          </div>
          )}
          {/* Скины (прод 2026-12-02): своя fixed-кнопка рядом с «Ходоками», вне
              рейлов — сетка рейлов (4×52) и остальные кнопки не сдвигаются. */}
          {!onboardStep && (
          <div className="skins-fab-slot">
            <Drag id="skins">
              <SkinRailButton onClick={() => setShowSkins(true)} />
            </Drag>
          </div>
          )}
          {/* «Королевский тап» (задача Олега 07.12.2026, СТЕЙДЖ) */}
          {!onboardStep && fairTitleScene && state.fairEnabled && (
          <div className="tapper-fab-slot">
            <Drag id="tapper">
              <TapperFab onClick={() => setShowTapper(true)} />
            </Drag>
          </div>
          )}
        </>,
        document.body
      )}
      {showTapper && <TapperModal onClose={() => setShowTapper(false)} onOpenClan={() => { setShowTapper(false); setShowClan(true); }} />}
      {showSkins && <SkinPickerModal onClose={() => setShowSkins(false)} castleLevel={castleLevelFrom(state.buildings)} />}
      {gardenMode && (
        <GardenModeFab
          quiet={showGarden}
          onOpen={() => setShowGarden(true)}
          onExit={exitGardenMode}
          onPathDraw={pathDraw ? undefined : () => { setPathDrawMode('draw'); setPathDraw(true); }}
          onPathErase={pathDraw ? undefined : () => { setPathDrawMode('erase'); setPathDraw(true); }}
        />
      )}
      {toast && (
        <div className="app-toast" onClick={() => setToast(null)}>
          <span className="app-toast__icon">⚠️</span>
          <span className="app-toast__text">{toast}</span>
        </div>
      )}
      {lootDrops && lootDrops.length > 0 && (
        <LootNotification drops={lootDrops} onDone={() => setLootDrops(null)} />
      )}
      {showAnniv && state && (
        <AnniversaryIntro
          players={7769}
          tonTurnover={26935}
          onClose={() => setShowAnniv(false)}
        />
      )}
      {showLoadPhoto && state?.loadPhoto && (
        <div
          onClick={() => setShowLoadPhoto(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: 'rgba(0,0,0,0.85)', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', padding: 20, cursor: 'pointer',
          }}
        >
          <img
            src={state.loadPhoto}
            alt=""
            style={{ maxWidth: '92%', maxHeight: '78%', borderRadius: 16, boxShadow: '0 12px 40px rgba(0,0,0,0.6)' }}
          />
          <div style={{ marginTop: 16, color: '#fff', fontSize: 14, opacity: 0.8 }}>{trx("нажми, чтобы закрыть")}</div>
        </div>
      )}
    </div>
    </UiIconsProvider>
    </TonConnectUIProvider>
  );
}
