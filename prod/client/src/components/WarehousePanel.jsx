import { trx } from '../i18n/tx.js';
import { useState, useEffect, useRef } from 'react';
import { formatNumber } from '../utils';
import { useT } from '../i18n/index.jsx';
import { tBuildingName } from '../i18n/translate.js';
import GameIcon from './GameIcon';
import BuildPanel from './BuildPanel';
import { ResIcon, useUiIcons } from '../contexts/UiIconsContext';
import InventoryContent from './InventoryPanel';
import ArtifactRental from './ArtifactRental';
import SkinShop from './SkinShop';
import HydraMarket from './HydraMarket';
import ImageLightbox from './ImageLightbox';
import { getPresaleChests, openPresaleChest as apiOpenPresaleChest, basiliskVaultUnitToForge, basiliskVaultUnitReturn, getFeedInfo, sendFeed } from '../api';

const RES_KEYS = ['gold', 'food', 'wood', 'ore'];
const ART_RARITY_COLOR = { common: '#b0b6bd', uncommon: '#5ad663', rare: '#5aa8ff', epic: '#c07cff', legendary: '#ffa83a' };
const PC_CHEST_IMG = { wooden: '/assets/league-chest-wooden.png', bronze: '/assets/league-chest-bronze.png', silver: '/assets/league-chest-silver.png', gold: '/assets/league-chest-gold.png', platinum: '/assets/league-chest-platinum.png', phoenix: '/assets/league-chest-phoenix.png' };
const pcChestImg = (skin) => PC_CHEST_IMG[skin] || '/assets/league-chest.png';
const PC_HYDRA_IC = '/assets/hydra/crown_aura.png';
const PC_CONFETTI_C = ['#ffd36b', '#7b4dff', '#5ad663', '#5aa8ff', '#ff6b9d', '#ffa83a'];
// Неснижаемый порог «склада грабежа»: 50000 на ресурс остаётся в накоплениях.
const LOOT_FLOOR = 50000;

// Сундуки за переход в лигу теперь падают в «Драгоценности» (gems), отдельной
// вкладки «Сокровища» больше нет (Oleg 2026-08-20).
const TAB_IDS = ['resources', 'loot', 'gems', 'artifacts', 'boosts', 'building'];
const TAB_I18N = {
  resources: 'warehouse.tabResources',
  loot: 'warehouse.tabLoot',
  gems: 'warehouse.tabGems',
  artifacts: 'warehouse.tabArtifacts',
  boosts: 'warehouse.tabBoosts',
  building: 'warehouse.tabBuilding',
};

const RES_ICON = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };

// Скин закрытого сундука лиги → картинка (деревянный/бронзовый/серебряный/золотой/платиновый).
const CHEST_SKIN_IMG = {
  wooden: '/assets/league-chest-wooden.png',
  bronze: '/assets/league-chest-bronze.png',
  silver: '/assets/league-chest-silver.png',
  gold: '/assets/league-chest-gold.png',
  platinum: '/assets/league-chest-platinum.png',
  phoenix: '/assets/league-chest-phoenix.png',
};
const chestImg = (skin) => CHEST_SKIN_IMG[skin] || '/assets/league-chest.png';

const FEED_KINDS = ['food', 'wood', 'ore'];

// Oleg 2026-08-14: удвоили число пустых слотов в «Драгоценностях» (8 → 16).
// Oleg 2026-08-25: слотов стало больше (16 → 50) — под приём юнитов Basilisk
// Lega1, которые падают сюда, когда слот Кузни занят.
const STUB_SLOTS = 50;

// Посох Генерала Ходоков — интерактивный 3D-осмотр (Olegka 2026-09-18).
// Живой GLB Meshy публично не скачивается (файл .meshy зашифрован и требует
// логина), поэтому «настоящий 3D» делаем из 16 РЕАЛЬНЫХ ракурсов модели,
// склеенных в спрайт-полосу froststaff-turn.png. В окне-деталях предмет можно
// КРУТИТЬ ПАЛЬЦЕМ: тянешь влево/вправо — модель поворачивается вокруг оси
// (реальные кадры, а не переворот плоской картинки). Пока не трогаешь — сам
// вращается turntable-ом через CSS.
const STAFF_FRAMES = 16;
function StaffTurntable({ variant }) {
  const size = variant === 'amulet' ? 210 : 48;
  const [frame, setFrame] = useState(null); // null → авто-спин (CSS), число → ручной поворот
  const drag = useRef({ active: false, startX: 0, startFrame: 0 });

  const onDown = (e) => {
    drag.current = { active: true, startX: e.clientX, startFrame: frame == null ? 0 : frame };
    setFrame((f) => (f == null ? 0 : f));
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
  };
  const onMove = (e) => {
    if (!drag.current.active) return;
    const perFrame = (size * 2) / STAFF_FRAMES; // полный оборот ≈ два размера протяжки
    let f = Math.round(drag.current.startFrame + (e.clientX - drag.current.startX) / perFrame);
    f = ((f % STAFF_FRAMES) + STAFF_FRAMES) % STAFF_FRAMES;
    setFrame(f);
  };
  const onUp = (e) => {
    drag.current.active = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
  };

  const manual = frame != null;
  const style = manual
    ? { backgroundPosition: `${-frame * size}px 0`, animation: 'none', touchAction: 'none' }
    : { touchAction: 'none' };

  return (
    <div
      className={`wh-turn3d wh-turn3d--${variant}${manual ? ' is-dragging' : ''}`}
      role="img"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      style={style}
    />
  );
}

// Настоящая 3D-модель Посоха (Olegka 2026-09-18): GLB Meshy зашифрован и за
// логином, поэтому смоделировали свой froststaff.glb (металло-ледяное древко +
// светящаяся аврора-корона) и показываем его через WebGL <model-viewer> —
// реальная 3D-модель: крути пальцем, живой свет и отражения. Библиотека
// грузится лениво (только при открытии окна-деталей), чтобы не утяжелять вход.
function Froststaff3D() {
  const [ready, setReady] = useState(
    typeof window !== 'undefined' && !!window.customElements?.get('model-viewer'),
  );
  useEffect(() => {
    let alive = true;
    if (!ready) import('@google/model-viewer').then(() => { if (alive) setReady(true); }).catch(() => {});
    return () => { alive = false; };
  }, [ready]);
  if (!ready) return <StaffTurntable variant="amulet" />; // спрайт-фолбэк, пока грузится/если WebGL нет
  return (
    <model-viewer
      class="wh-staff-3d"
      src="/assets/froststaff.glb"
      alt="Froststaff 3D"
      camera-controls=""
      touch-action="pan-y"
      auto-rotate=""
      auto-rotate-delay="0"
      rotation-per-second="24deg"
      interaction-prompt="none"
      shadow-intensity="0.9"
      exposure="1.15"
      environment-image="neutral"
      camera-orbit="0deg 78deg 3.6m"
      field-of-view="26deg"
    />
  );
}


export default function WarehousePanel({
  type, config, buildings, slotInfo, tons, resources,
  allBuildings, warehouseCapacity, forceBuildingTab,
  onBuy, onUpgrade, onBoost, onCancelUpgrade, onClose, onNavigateTo,
  inventory, itemConfig, productionBoost, dome, onUseItem, onUseItemAuto, onSalvageDome, onUseOptimalBoost,
  speedupTimeSec = 0, domeTimeSec = 0, domePoolPaused = false, onActivateDome, onExchangePool, onToggleDomePause, compensationTons = 0,
  nftReliktUrl = null, nftReliktSlots = [], skinboxUrl = null, onSkinboxChanged, basiliskEggs = 0, basiliskUnits = [], onSendBasiliskEggs, onBasiliskUnitChanged, hydraNftCount = 0, hydraNfts = [],
  lootVault = null, lootVaultNextTransferAt = 0, onWithdrawLoot,
  leagueChests = [], onOpenChest, leagueChestsCanOpen = true,
  drakarisAmulet = null,
  walkerSpearItem = null, leaderStaffItem = null, orderTorchItem = null,
}) {
  const [tab, setTab] = useState('resources');
  // Под-вкладка раздела «Артефакты» (Olegka 2026-08-28): две кнопки сверху —
  // 🛡️ NFT Relikt (стартовая), 🐉 HydraNFT и 🎭 Скины — вместо длинного скролла.
  // По умолчанию NFT Relikt (Дрон 2026-09-22).
  const [artSub, setArtSub] = useState('relikt');
  const [lootBusy, setLootBusy] = useState(false);
  const [chestBusy, setChestBusy] = useState(null); // id открываемого сундука
  const [chestReveal, setChestReveal] = useState(null); // содержимое открытого сундука для реавила
  const [eggSending, setEggSending] = useState(false);
  const [eggModalOpen, setEggModalOpen] = useState(false);
  const [eggAmount, setEggAmount] = useState('');
  // Тап по юниту Basilisk Lega1 в «Драгоценностях» → выбор действия (Olegka 2026-08-30).
  const [buModal, setBuModal] = useState(null); // { index, unit } выбранного юнита
  const [buBusy, setBuBusy] = useState(false);
  const [buError, setBuError] = useState('');
  const [amuletOpen, setAmuletOpen] = useState(false); // Амулет Дракариса: детальное окно (Olegka 2026-09-16)
  const [gemItem, setGemItem] = useState(null); // Копьё/Посох/Факел: детальное окно (Olegka 2026-09-18)
  const [founderTiers, setFounderTiers] = useState([]);
  const [presaleChests, setPresaleChests] = useState([]);
  const [presaleCanOpen, setPresaleCanOpen] = useState(true); // СУНДУКИ-1312
  const [presaleBusy, setPresaleBusy] = useState(null);
  const [presaleReveal, setPresaleReveal] = useState(null); // Survivors presale founder passes (cross-game)
  const [hydraDetail, setHydraDetail] = useState(null); // раскрытая карточка HydraNFT (тап по плитке)
  const [zoomImg, setZoomImg] = useState(null); // { src, alt, caption } — крупный просмотр картинки предмета/скина/NFT
  const { t } = useT();
  const uiIcons = useUiIcons();
  // Локализованное название редкости артефактов для чипов сундуков.
  const artRarityLabel = (r) => t('whx.rarity_' + (r || 'common'));

  const eggs = Math.floor(basiliskEggs || 0);
  // Корм для Василисков: перенос еды/дерева/руды в Basilisk (Олег 06.10.2026).
  const [feedCfg, setFeedCfg] = useState(null);
  const [feedOpen, setFeedOpen] = useState(false);
  const [feedAmt, setFeedAmt] = useState({ food: '', wood: '', ore: '' });
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedMsg, setFeedMsg] = useState(null); // { ok, text }
  useEffect(() => { getFeedInfo().then(setFeedCfg).catch(() => {}); }, []);
  const feedHave = (k) => Math.floor(resources?.[k] || 0);
  const feedN = (k) => Math.min(feedHave(k), feedCfg?.maxPerKind || 0, Math.max(0, Math.floor(Number(feedAmt[k]) || 0)));
  const feedTotal = FEED_KINDS.reduce((s, k) => s + feedN(k), 0);
  const confirmSendFeed = async () => {
    if (feedBusy || feedTotal <= 0) return;
    setFeedBusy(true);
    setFeedMsg(null);
    try {
      const r = await sendFeed({ food: feedN('food'), wood: feedN('wood'), ore: feedN('ore') });
      setFeedAmt({ food: '', wood: '', ore: '' });
      setFeedMsg({ ok: true, text: t(r.status === 'completed' ? 'warehouse.feedDone' : 'warehouse.feedPending') });
    } catch (err) {
      setFeedMsg({ ok: false, text: (err && err.message) || 'Error' });
    } finally {
      setFeedBusy(false);
      if (onBasiliskUnitChanged) await onBasiliskUnitChanged();
    }
  };
  // Именные награды оброка, доступные игроку как предметы «Драгоценностей» (Olegka
  // 2026-09-18). Каждый рендерится отдельным слотом с картинкой и окном-деталями.
  const walkerRewards = [
    walkerSpearItem && { ...walkerSpearItem, title: t('warehouse.spearName'), desc: t('warehouse.spearDesc') },
    leaderStaffItem && { ...leaderStaffItem, title: t('warehouse.staffName'), desc: t('warehouse.staffDesc') },
    orderTorchItem && { ...orderTorchItem, title: t('warehouse.torchName'), desc: t('warehouse.torchDesc') },
  ].filter(Boolean);
  // Число яиц для перевода: игрок сам назначает, но не больше баланса.
  const eggSendN = Math.min(eggs, Math.max(0, Math.floor(Number(eggAmount) || 0)));
  const openEggModal = () => {
    if (eggs <= 0 || !onSendBasiliskEggs) return;
    setEggAmount(String(eggs));
    setEggModalOpen(true);
  };
  const confirmSendEggs = async () => {
    if (eggSending || eggSendN <= 0 || !onSendBasiliskEggs) return;
    setEggSending(true);
    try {
      await onSendBasiliskEggs(eggSendN);
      setEggModalOpen(false);
    } catch (_) { /* keep modal open on error */ }
    finally { setEggSending(false); }
  };

  // Действия с юнитом Basilisk Lega1 из склада «Драгоценности».
  // Перенос В КУЗНЮ стоит 10000 ЗОЛОТА (Olegka 2026-08-30), возврат в Basilisk — 10000 яиц.
  const BASILISK_UNIT_EGG_FEE = 10000;
  const BASILISK_UNIT_GOLD_FEE = 10000;
  const buGold = Math.floor((resources && resources.gold) || 0);
  const openBuModal = (index, unit) => { setBuError(''); setBuModal({ index, unit }); };
  const runBuAction = async (fn) => {
    if (!buModal || buBusy) return;
    setBuBusy(true); setBuError('');
    try {
      await fn(buModal.index);
      if (onBasiliskUnitChanged) await onBasiliskUnitChanged();
      setBuModal(null);
    } catch (e) {
      setBuError((e && (e.message || e.error)) || t('warehouse.buError'));
    } finally { setBuBusy(false); }
  };

  const chests = Array.isArray(leagueChests) ? leagueChests.filter((c) => c && !c.opened) : [];
  const openChest = async (chest) => {
    if (!onOpenChest || chestBusy) return;
    if (leagueChestsCanOpen === false) return; // СУНДУКИ-1312: открытие закрыто, сундук лежит
    // Заперт (Орден Феникса) — лежит с замком, не открывается: нужен золотой ключик.
    if (chest.locked) {
      setChestReveal({ locked: true, skin: chest.skin, leagueName: chest.leagueName, leagueIcon: chest.leagueIcon });
      return;
    }
    setChestBusy(chest.id);
    try {
      const opened = await onOpenChest(chest.id);
      if (opened && opened.locked) setChestReveal({ locked: true, skin: chest.skin, leagueName: chest.leagueName, leagueIcon: chest.leagueIcon });
      else if (opened) setChestReveal(opened);
    } catch (_) { /* сундук остаётся закрытым при ошибке */ }
    finally { setChestBusy(null); }
  };

  useEffect(() => {
    if (forceBuildingTab) setTab('building');
  }, [forceBuildingTab]);

  // Cross-game link: pull this player's Crownville Survivors founder passes and show the medals
  // in the Gems tab, so what they bought in the new game is visible here too.
  useEffect(() => {
    let tgid = '';
    try { tgid = String(window?.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); } catch (_) { /* ignore */ }
    if (!tgid) return;
    fetch(`https://memberrewards.pro/api/survivors/presale/me?tgid=${encodeURIComponent(tgid)}`)
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.badges)) setFounderTiers(d.badges.filter(Boolean)); })
      .catch(() => { /* founder medals are optional decoration */ });
  }, []);
  const reloadChests = () => {
    getPresaleChests().then((d) => { if (Array.isArray(d?.chests)) setPresaleChests(d.chests); if (d && d.canOpen === false) setPresaleCanOpen(false); else if (d && d.canOpen === true) setPresaleCanOpen(true); }).catch(() => {});
  };
  const pcOpen = async (chest) => {
    if (presaleBusy || !presaleCanOpen) return;
    setPresaleBusy(chest.id);
    try {
      const d = await apiOpenPresaleChest(chest.id);
      if (d?.ok && d.opened) { setPresaleReveal(d.opened); reloadChests(); }
    } catch (e) { if (e && e.data && e.data.code === 'chest_locked') setPresaleCanOpen(false); }
    finally { setPresaleBusy(null); }
  };
  useEffect(() => { reloadChests(); }, []);
  const hasWarehouse = buildings.length > 0;

  if (!hasWarehouse) {
    return (
      <BuildPanel
        type={type} config={config} buildings={buildings} slotInfo={slotInfo}
        tons={tons} resources={resources} allBuildings={allBuildings}
        onBuy={onBuy} onUpgrade={onUpgrade} onBoost={onBoost} onCancelUpgrade={onCancelUpgrade} onClose={onClose}
        onNavigateTo={onNavigateTo}
        inventory={inventory} itemConfig={itemConfig} onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
      />
    );
  }

  const building = buildings[0];
  const whIcon = uiIcons.nav_warehouse || building.icon || config.icon;
  const capacity = building.warehouseCapacity || warehouseCapacity || { gold: 0, food: 0, ore: 0, wood: 0 };
  const protectionDays = building.protectionDays || (building.level || 1);

  return (
    <div className="wh-panel" style={{ position: 'relative' }}>
      {/* Header */}
      <div className="wh-header">
        <span className="wh-header__icon"><GameIcon icon={whIcon} size={36} /></span>
        <div className="wh-header__info">
          <h3 className="wh-header__title">{tBuildingName('warehouse', config, t)} {t('common.level')}{building.level}</h3>
          <span className="wh-header__sub">{t('warehouse.protectionLine', { n: `${protectionDays} ${protectionDays === 1 ? t('warehouse.day1') : (protectionDays >= 2 && protectionDays <= 4) ? t('warehouse.day2') : t('warehouse.day5')}` })}</span>
        </div>
        <button className="wh-header__close" onClick={onClose}>✕</button>
      </div>

      {/* Tabs */}
      <div className="wh-tabs">
        {TAB_IDS.map((tabId) => (
          <button
            key={tabId}
            className={`wh-tab ${tab === tabId ? 'wh-tab--active' : ''}`}
            onClick={() => setTab(tabId)}
          >
            {t(TAB_I18N[tabId])}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'resources' && (
        <div className="wh-resources">
          {feedCfg?.enabled && (
            <div className="wh-egg-send">
              <div className="wh-egg-send__label">{t('warehouse.feedTitle')}</div>
              <div className="wh-egg-send__hint">{t('warehouse.feedHint')}</div>
              <button className="wh-egg-send__btn" onClick={() => { setFeedMsg(null); setFeedOpen(true); }}>
                {t('warehouse.feedOpen')}
              </button>
            </div>
          )}
          {RES_KEYS.map((resKey) => {
            const balance = resources?.[resKey] || 0;
            const cap = capacity[resKey] || 0;
            const protectedAmt = Math.min(balance, cap);
            const vulnerable = Math.max(0, balance - cap);
            const pct = balance > 0 ? Math.min(1, cap / balance) : 1;

            return (
              <div key={resKey} className="wh-res-row">
                <div className="wh-res-row__header">
                  <span className="wh-res-row__icon"><ResIcon res={resKey} size={18} /></span>
                  <span className="wh-res-row__name">{t('res.' + resKey)}</span>
                  <span className="wh-res-row__cap">{t('warehouse.maxLabel')} {formatNumber(cap)}</span>
                </div>
                <div className="wh-res-row__bar">
                  <div className="wh-res-row__bar-protected" style={{ width: `${pct * 100}%` }} />
                  {vulnerable > 0 && (
                    <div className="wh-res-row__bar-vulnerable" style={{ width: `${(1 - pct) * 100}%` }} />
                  )}
                </div>
                <div className="wh-res-row__numbers">
                  <span className="wh-res-row__safe">🛡️ {formatNumber(protectedAmt)}</span>
                  {vulnerable > 0 && (
                    <span className="wh-res-row__danger">⚠️ {formatNumber(vulnerable)}</span>
                  )}
                  <span className="wh-res-row__total">{t('warehouse.totalLabel')} {formatNumber(balance)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Окно переноса корма (еда/дерево/руда) Crownville → Basilisk */}
      {feedOpen && (
        <div className="wh-egg-modal__overlay" onClick={() => !feedBusy && setFeedOpen(false)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('warehouse.feedModalTitle')}</div>
              <button className="wh-egg-modal__close" onClick={() => setFeedOpen(false)} disabled={feedBusy}>✕</button>
            </div>
            {FEED_KINDS.map((k) => (
              <div key={k}>
                <div className="wh-egg-modal__balance"><ResIcon res={k} size={16} /> {t('res.' + k)} · {t('warehouse.feedHave', { n: formatNumber(feedHave(k)) })}</div>
                <div className="wh-egg-modal__field">
                  <input
                    type="number"
                    className="wh-egg-modal__input"
                    min="0"
                    max={feedHave(k)}
                    value={feedAmt[k]}
                    onChange={(e) => setFeedAmt((a) => ({ ...a, [k]: e.target.value }))}
                    placeholder="0"
                  />
                  <button className="wh-egg-modal__max" onClick={() => setFeedAmt((a) => ({ ...a, [k]: String(Math.min(feedHave(k), feedCfg?.maxPerKind || 0)) }))}>MAX</button>
                </div>
              </div>
            ))}
            <div className="wh-egg-modal__hint">{t('warehouse.feedHint')}</div>
            {feedMsg && <div className="wh-egg-modal__balance" style={{ color: feedMsg.ok ? '#8fe38f' : '#ff7a7a' }}>{feedMsg.text}</div>}
            <button className="wh-egg-modal__send" disabled={feedTotal <= 0 || feedBusy} onClick={confirmSendFeed}>
              {feedBusy ? t('warehouse.feedSending') : t('warehouse.feedSendBtn')}
            </button>
          </div>
        </div>
      )}

      {tab === 'loot' && (
        <div className="wh-resources">
          <div className="wh-stub__title">{t('warehouse.loot')}</div>
          <div className="wh-stub__desc">{t('warehouse.lootDesc')}</div>
          {/* Еженедельная перекидка на основной баланс (Olegka 2026-08-23): раз в неделю
              склад переливается на баланс, остаётся 10%. Срок у каждого игрока свой. */}
          <div className="wh-stub__desc" style={{ opacity: 0.85, marginTop: 6, fontSize: 13, lineHeight: 1.35 }}>
            {t('whx.weeklyTransfer')}
            {lootVaultNextTransferAt > 0 && (() => {
              const ms = lootVaultNextTransferAt - Date.now();
              if (ms <= 0) return ' ' + t('whx.transferSoon');
              const days = Math.floor(ms / 86400000);
              const hours = Math.floor((ms % 86400000) / 3600000);
              const left = `${days > 0 ? days + ' ' + t('whx.dayShort') + ' ' : ''}${hours} ${t('whx.hourShort')}`;
              return ' ' + t('whx.untilTransfer', { left });
            })()}
          </div>
          {(lootVault?.tons || 0) > 0 && (
            <div className="wh-res-row" style={{ marginTop: 8 }}>
              <div className="wh-res-row__header">
                <span className="wh-res-row__icon">💎</span>
                <span className="wh-res-row__name">{t('whx.tonForDefense')}</span>
                <span className="wh-res-row__danger" style={{ color: '#46d16a' }}>{(lootVault.tons).toFixed(3)}</span>
              </div>
            </div>
          )}
          {RES_KEYS.every((r) => (lootVault?.[r] || 0) <= 0) && (lootVault?.tons || 0) <= 0 ? (
            <div className="wh-stub__desc" style={{ opacity: 0.7, marginTop: 8 }}>{t('warehouse.lootEmpty')}</div>
          ) : (
            RES_KEYS.map((resKey) => {
              const amt = Math.floor(lootVault?.[resKey] || 0);
              if (amt <= 0) return null;
              // Olegka 2026-08-15: снятие убрано — ресурсы просто копятся под расходы PvP.
              return (
                <div key={resKey} className="wh-res-row">
                  <div className="wh-res-row__header">
                    <span className="wh-res-row__icon"><ResIcon res={resKey} size={18} /></span>
                    <span className="wh-res-row__name">{t('res.' + resKey)}</span>
                    <span className="wh-res-row__danger">⚠️ {formatNumber(amt)}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'gems' && (
        <div className="wh-stub">
          <div className="wh-stub__title">{t('warehouse.gems')}</div>
          <div className="wh-stub__desc">{t('warehouse.gemsDesc')}</div>
          <style>{`
            @keyframes pcFloat { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-4px)} }
            @keyframes pcOvIn { from{opacity:0} to{opacity:1} }
            @keyframes pcPop { 0%{transform:scale(.6);opacity:0} 60%{transform:scale(1.05)} 100%{transform:scale(1);opacity:1} }
            @keyframes pcBurst { 0%{transform:scale(.3) rotate(0);opacity:.9} 100%{transform:scale(1.7) rotate(140deg);opacity:0} }
            @keyframes pcChestPop { 0%{transform:scale(.4) rotate(-8deg)} 55%{transform:scale(1.15) rotate(4deg)} 100%{transform:scale(1) rotate(0)} }
            @keyframes pcItemIn { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:translateY(0)} }
            @keyframes pcConf { 0%{transform:translateY(-14px) rotate(0);opacity:1} 100%{transform:translateY(340px) translateX(var(--dx)) rotate(var(--rz));opacity:0} }
            @keyframes pcFlash { 0%{opacity:.85} 100%{opacity:0} }
            .pc-card{background:linear-gradient(160deg,rgba(40,32,66,.85),rgba(20,26,42,.85));border:1px solid #4a3b7a;border-radius:14px;padding:12px 10px;text-align:center;transition:transform .15s,box-shadow .15s}
            .pc-card:hover{transform:translateY(-3px);box-shadow:0 8px 22px rgba(123,77,255,.35)}
            .pc-card__img{width:84px;height:84px;object-fit:contain;filter:drop-shadow(0 4px 10px rgba(0,0,0,.5));animation:pcFloat 3s ease-in-out infinite}
            .pc-card__name{font-weight:800;font-size:12.5px;color:#f0ecff;margin:6px 0 4px}
            .pc-chip{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:#cdbcff;margin:1px 3px}
            .pc-gem{display:inline-block;width:12px;height:12px;transform:rotate(45deg);border-radius:3px;box-shadow:0 0 6px currentColor}
            .pc-ic-hydra{width:16px;height:16px;border-radius:4px;object-fit:cover;vertical-align:middle}
            .pc-open{margin-top:9px;width:100%;padding:8px 0;border-radius:9px;border:none;font-weight:800;cursor:pointer;background:linear-gradient(90deg,#7b4dff,#a06bff);color:#fff;box-shadow:0 3px 10px rgba(123,77,255,.4)}
            .pc-open:disabled{opacity:.6}
            .pc-later{margin-top:7px;font-size:11px;line-height:1.35;color:#cbbfe8;text-align:center;white-space:normal;overflow-wrap:anywhere}
            .pc-ov{position:fixed;inset:0;background:rgba(4,2,12,.72);display:flex;align-items:center;justify-content:center;z-index:60;animation:pcOvIn .2s ease}
            .pc-reveal{position:relative;overflow:hidden;background:linear-gradient(165deg,#1d1730,#120e1f);border:1px solid #6b4bc0;border-radius:20px;padding:22px;max-width:330px;width:88%;text-align:center;animation:pcPop .45s cubic-bezier(.2,1.4,.4,1);box-shadow:0 0 40px rgba(123,77,255,.5)}
            .pc-burst{position:absolute;top:6px;left:50%;width:180px;height:180px;margin-left:-90px;border-radius:50%;background:radial-gradient(circle,rgba(160,110,255,.6),transparent 65%);animation:pcBurst .85s ease-out forwards;pointer-events:none}
            .pc-flash{position:absolute;inset:0;background:radial-gradient(circle at 50% 32%,rgba(255,255,255,.9),transparent 60%);animation:pcFlash .5s ease-out forwards;pointer-events:none;border-radius:20px}
            .pc-confetti{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:20px}
            .pc-confetti i{position:absolute;top:0;width:8px;height:13px;border-radius:2px;animation:pcConf linear forwards}
            .pc-reveal__chest{width:112px;height:112px;object-fit:contain;position:relative;animation:pcChestPop .55s cubic-bezier(.2,1.5,.4,1);filter:drop-shadow(0 6px 16px rgba(123,77,255,.6))}
            .pc-reveal__title{font-weight:800;color:#fff;font-size:16px;margin:6px 0 12px;position:relative}
            .pc-item{display:flex;align-items:center;justify-content:center;gap:7px;font-size:14px;color:#e7ddff;padding:5px 0;opacity:0;animation:pcItemIn .4s ease forwards;position:relative}
            .pc-item--hydra{color:#ffd36b;font-weight:700}
            .pc-reveal__btn{margin-top:16px;padding:10px 26px;border-radius:10px;border:none;background:linear-gradient(90deg,#7b4dff,#a06bff);color:#fff;font-weight:800;font-size:15px;cursor:pointer;box-shadow:0 4px 14px rgba(123,77,255,.5);position:relative}
          `}</style>
          {presaleChests.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10, margin: '12px 0' }}>
              {presaleChests.map((c) => (
                <div key={c.id} className="pc-card">
                  <img className="pc-card__img" src={pcChestImg(c.skin)} alt="" draggable="false" onError={(e) => { e.currentTarget.src = '/assets/league-chest.png'; }} />
                  <div className="pc-card__name">{c.name}</div>
                  <div>
                    <span className="pc-chip"><ResIcon res="gold" size={13} /> {formatNumber(c.gold)}</span>
                    <span className="pc-chip"><ResIcon res="food" size={13} /> {formatNumber(Math.floor((c.gold || 0) / 10))}</span>
                    <span className="pc-chip"><span className="pc-gem" style={{ background: ART_RARITY_COLOR[c.artRarity], color: ART_RARITY_COLOR[c.artRarity] }} /> {c.artCount} {artRarityLabel(c.artRarity)}</span>
                    {c.hydra > 0 && <span className="pc-chip"><img className="pc-ic-hydra" src={PC_HYDRA_IC} alt="" /> {c.hydra} HydraNFT</span>}
                  </div>
                  <button className="pc-open" disabled={presaleBusy === c.id || !presaleCanOpen} onClick={() => pcOpen(c)}>{presaleBusy === c.id ? t('whx.opening') : t('whx.openBtn')}</button>
                  {!presaleCanOpen && <div className="pc-later">{t('whx.chestsLaterNote')}</div>}
                </div>
              ))}
            </div>
          )}
          {presaleReveal && (
            <div className="pc-ov" onClick={() => setPresaleReveal(null)}>
              <div className="pc-reveal" onClick={(e) => e.stopPropagation()}>
                <div className="pc-flash" />
                <div className="pc-confetti">
                  {Array.from({ length: 40 }).map((_, i) => (
                    <i key={i} style={{ left: (Math.random() * 100) + '%', background: PC_CONFETTI_C[i % PC_CONFETTI_C.length], animationDelay: (Math.random() * 0.35) + 's', animationDuration: (0.9 + Math.random() * 0.9) + 's', '--dx': ((Math.random() - 0.5) * 150) + 'px', '--rz': (Math.random() * 540) + 'deg' }} />
                  ))}
                </div>
                <div className="pc-burst" />
                <img className="pc-reveal__chest" src={pcChestImg(presaleReveal.skin)} alt="" draggable="false" onError={(e) => { e.currentTarget.src = '/assets/league-chest.png'; }} />
                <div className="pc-reveal__title">🎉 {presaleReveal.name}</div>
                <div className="pc-item" style={{ animationDelay: '.15s' }}><ResIcon res="gold" size={20} /> +{formatNumber(presaleReveal.gold)} {t('whx.goldGen')}</div>
                <div className="pc-item" style={{ animationDelay: '.28s' }}><ResIcon res="food" size={18} /><ResIcon res="wood" size={18} /><ResIcon res="ore" size={18} /> +{formatNumber(Math.floor((presaleReveal.gold || 0) / 10))} {t('whx.each')}</div>
                <div className="pc-item" style={{ animationDelay: '.41s' }}><span className="pc-gem" style={{ background: ART_RARITY_COLOR[presaleReveal.artRarity], color: ART_RARITY_COLOR[presaleReveal.artRarity], width: 16, height: 16 }} /> +{presaleReveal.artCount} {artRarityLabel(presaleReveal.artRarity)} {t('whx.artifactsGen')}</div>
                {presaleReveal.hydra > 0 && <div className="pc-item pc-item--hydra" style={{ animationDelay: '.54s' }}><img className="pc-ic-hydra" src={PC_HYDRA_IC} alt="" style={{ width: 22, height: 22 }} /> +{presaleReveal.hydra} HydraNFT — {presaleReveal.needWallet ? t('whx.connectWallet') : t('whx.toWallet')}</div>}
                <button className="pc-reveal__btn" onClick={() => setPresaleReveal(null)}>{t('whx.gotIt')}</button>
              </div>
            </div>
          )}

          {/* Сундуки за переход из лиги в лигу (Oleg 2026-08-20). Клик по сундуку
              зачисляет золото/яйца/артефакты и показывает окно «🎉 Сундук открыт». */}
          {chests.length > 0 && (
            <div className="wh-treasures wh-treasures--gems">
              {chests.map((chest) => {
                const busy = chestBusy === chest.id;
                const arts = Math.floor(chest.artCount || 0);
                const rarityRu = artRarityLabel(chest.artRarity);
                const locked = !!chest.locked;
                return (
                  <button
                    key={chest.id}
                    type="button"
                    className={locked ? 'wh-chest-card wh-chest-card--locked' : 'wh-chest-card'}
                    disabled={busy || leagueChestsCanOpen === false}
                    onClick={() => openChest(chest)}
                    title={locked
                      ? t('whx.chestLockedTitle')
                      : t('whx.leagueChestTitle', { league: chest.leagueName || t('whx.leagueFallback') })}
                  >
                    <div className="wh-chest-card__imgwrap">
                      <img className="wh-chest-card__img" src={chestImg(chest.skin)} alt="" draggable="false"
                        onError={(e) => { e.currentTarget.src = '/assets/league-chest.png'; }} />
                      {locked && <span className="wh-chest-card__lock">🔒</span>}
                    </div>
                    <div className="wh-chest-card__league">{chest.leagueIcon} {chest.leagueName}</div>
                    {!locked && (
                      <div className="wh-treasure-card__chips">
                        {chest.gold > 0 && <span className="wh-treasure-card__chip">🪙 {formatNumber(chest.gold)}</span>}
                        {chest.eggs > 0 && <span className="wh-treasure-card__chip">🥚 {formatNumber(chest.eggs)}</span>}
                        {arts > 0 && <span className="wh-treasure-card__chip">🏺 {arts} {rarityRu}</span>}
                      </div>
                    )}
                    <div className="wh-chest-card__cta" style={leagueChestsCanOpen === false ? { opacity: 0.5, filter: 'grayscale(0.6)' } : undefined}>
                      {locked ? t('whx.chestLockedCta') : busy ? t('whx.opening') : t('whx.openBtn')}
                    </div>
                    {leagueChestsCanOpen === false && !locked && (
                      <div className="pc-later" style={{ marginTop: 6, fontSize: 11, lineHeight: 1.35, color: '#cbbfe8', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{t('whx.chestsLaterNote')}</div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="wh-stub__grid">
            {/* Амулет Дракариса (Olegka 2026-09-16, порт со стейджа): по окончании сбора
                достаётся топ-1 донору. В осаду светится ⚡ — использовать (призвать
                Василиска) может только его держатель. Слот кликабелен → детали. */}
            {drakarisAmulet && (
              <div
                className={`wh-stub__slot wh-stub__slot--filled wh-stub__slot--amulet${drakarisAmulet.usable ? ' is-usable' : ''}`}
                title={t('warehouse.amuletName')}
                onClick={() => setAmuletOpen(true)}
                style={{ cursor: 'pointer' }}
              >
                <img className="wh-stub__slot-egg" src={drakarisAmulet.img} alt={t('warehouse.amuletName')} draggable="false" />
                {drakarisAmulet.usable && <span className="wh-stub__slot-count">⚡</span>}
              </div>
            )}
            {/* Именные награды оброка (Olegka 2026-09-18): Копьё Ходока — всем, кто
                выполнил квоту; Посох — 2-е место; Факел — 3-е. Клик → детали. */}
            {walkerRewards.map((it) => (
              <div
                key={`wr-${it.key}`}
                className={`wh-stub__slot wh-stub__slot--filled${it.key === 'staff' ? ' wh-stub__slot--spin' : ''}`}
                title={it.title}
                onClick={() => setGemItem(it)}
                style={{ cursor: 'pointer' }}
              >
                {it.key === 'staff'
                  ? <div className="wh-turn3d wh-turn3d--slot" role="img" aria-label={it.title} />
                  : <img className="wh-stub__slot-egg" src={it.img} alt={it.title} draggable="false" />}
              </div>
            ))}
            {/* Basilisk eggs — accumulate here from the fair wheel and from
                Basilisk transfers. First slot shows the balance. */}
            <div className={`wh-stub__slot${eggs > 0 ? ' wh-stub__slot--filled' : ''}`}>
              <img className="wh-stub__slot-egg" src="/assets/basilisk-egg.png" alt="Basilisk egg" draggable="false" />
              <span className="wh-stub__slot-count">{formatNumber(eggs)}</span>
            </div>
            {/* Basilisk Lega1 units transferred in from Basilisk. Когда слот Кузни
                занят — юниты падают сюда, на склад «Драгоценности» (Oleg 2026-08-25). */}
            {(Array.isArray(basiliskUnits) ? basiliskUnits : []).map((u, i) => (
              <div key={`bu-${i}`} className="wh-stub__slot wh-stub__slot--filled" style={{ cursor: 'pointer' }} title={(u && u.name) || 'Basilisk Lega1'} onClick={() => openBuModal(i, u)}>
                <img className="wh-stub__slot-egg" src="/assets/basilisk-lega1.png" alt="Basilisk Lega1" draggable="false" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              </div>
            ))}
            {/* Founder medals from the Survivors presale — cross-game proof of what you bought. */}
            {founderTiers.map((tier) => (
              <div key={`fm-${tier}`} className="wh-stub__slot wh-stub__slot--filled" title={`Founder ${tier} GRAM`}>
                <img className="wh-stub__slot-egg" src={`/assets/founder-medals/tier-${tier}.png`} alt={`Founder ${tier} GRAM`} draggable="false" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              </div>
            ))}
            {Array.from({ length: Math.max(0, STUB_SLOTS - 1 - founderTiers.length - (Array.isArray(basiliskUnits) ? basiliskUnits.length : 0) - (drakarisAmulet ? 1 : 0) - walkerRewards.length) }).map((_, i) => (
              <div key={i} className="wh-stub__slot">
                <span className="wh-stub__slot-empty">?</span>
              </div>
            ))}
          </div>
          {/* Детали Амулета Дракариса (Olegka 2026-09-16) */}
          {amuletOpen && drakarisAmulet && (
            <div className="wh-amulet-ov" onClick={() => setAmuletOpen(false)}>
              <div className="wh-amulet" onClick={(e) => e.stopPropagation()}>
                <button className="wh-amulet__close" onClick={() => setAmuletOpen(false)}>✕</button>
                <img className="wh-amulet__img" src={drakarisAmulet.img} alt={t('warehouse.amuletName')} draggable="false" />
                <div className="wh-amulet__name">{t('warehouse.amuletName')}</div>
                <div className="wh-amulet__desc">{t('warehouse.amuletDesc')}</div>
                {drakarisAmulet.usable
                  ? <div className="wh-amulet__status wh-amulet__status--ok">{t('warehouse.amuletUsable')}</div>
                  : <div className="wh-amulet__status">{t('warehouse.amuletHold')}</div>}
              </div>
            </div>
          )}
          {/* Детали именной награды оброка — Копьё/Посох/Факел (Olegka 2026-09-18) */}
          {gemItem && (
            <div className="wh-amulet-ov" onClick={() => setGemItem(null)}>
              <div className={`wh-amulet${gemItem.key === 'staff' ? ' wh-amulet--spin' : ''}`} onClick={(e) => e.stopPropagation()}>
                <button className="wh-amulet__close" onClick={() => setGemItem(null)}>✕</button>
                {gemItem.key === 'staff'
                  ? <Froststaff3D />
                  : <img className="wh-amulet__img" src={gemItem.img} alt={gemItem.title} draggable="false" />}
                {gemItem.key === 'staff' && <div className="wh-turn3d-hint">{trx("👆 3D · крути пальцем")}</div>}
                <div className="wh-amulet__name">{gemItem.title}</div>
                <div className="wh-amulet__desc">{gemItem.desc}</div>
              </div>
            </div>
          )}
          {/* Send eggs back to Basilisk — игрок сам назначает число в окне. */}
          <div className="wh-egg-send">
            <div className="wh-egg-send__label">{t('warehouse.eggsTitle')}</div>
            <div className="wh-egg-send__hint">{t('warehouse.eggsSendHint')}</div>
            <button
              className="wh-egg-send__btn"
              disabled={eggs <= 0 || eggSending}
              onClick={openEggModal}
            >
              {t('warehouse.eggsSendOpen')}
            </button>
          </div>
        </div>
      )}

      {/* Окно выбора действия для юнита Basilisk Lega1 из «Драгоценностей» */}
      {buModal && (
        <div className="wh-egg-modal__overlay" onClick={() => !buBusy && setBuModal(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <img className="wh-egg-modal__egg" src="/assets/basilisk-lega1.png" alt="" draggable="false" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              <div className="wh-egg-modal__title">{(buModal.unit && buModal.unit.name) || 'Basilisk Lega1'}</div>
              <button className="wh-egg-modal__close" onClick={() => setBuModal(null)} disabled={buBusy}>✕</button>
            </div>
            <div className="wh-egg-modal__balance">{t('warehouse.buChoose')}</div>
            <div className="wh-egg-modal__balance" style={{ opacity: .85 }}>🪙 {formatNumber(buGold)} · 🥚 {formatNumber(eggs)}</div>
            {buError && <div className="wh-egg-modal__balance" style={{ color: '#ff7a7a' }}>{buError}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              <button className="wh-egg-send__btn" disabled={buBusy || buGold < BASILISK_UNIT_GOLD_FEE} onClick={() => runBuAction(basiliskVaultUnitToForge)}>
                {buBusy ? t('warehouse.buSending') : `${t('warehouse.buToForge')} · ${formatNumber(BASILISK_UNIT_GOLD_FEE)} 🪙`}
              </button>
              <button className="wh-egg-send__btn" disabled={buBusy || eggs < BASILISK_UNIT_EGG_FEE} onClick={() => runBuAction(basiliskVaultUnitReturn)}>
                {buBusy ? t('warehouse.buSending') : `${t('warehouse.buToBasilisk')} · ${formatNumber(BASILISK_UNIT_EGG_FEE)} 🥚`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Окно назначения числа яиц для перевода Crownville → Basilisk */}
      {eggModalOpen && (
        <div className="wh-egg-modal__overlay" onClick={() => !eggSending && setEggModalOpen(false)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <img className="wh-egg-modal__egg" src="/assets/basilisk-egg.png" alt="" draggable="false" />
              <div className="wh-egg-modal__title">{t('warehouse.eggsModalTitle')}</div>
              <button className="wh-egg-modal__close" onClick={() => setEggModalOpen(false)} disabled={eggSending}>✕</button>
            </div>
            <div className="wh-egg-modal__balance">{t('warehouse.eggsBalance', { n: formatNumber(eggs) })}</div>
            <div className="wh-egg-modal__field">
              <input
                type="number"
                className="wh-egg-modal__input"
                min="1"
                max={eggs}
                value={eggAmount}
                onChange={(e) => setEggAmount(e.target.value)}
                placeholder="0"
              />
              <button className="wh-egg-modal__max" onClick={() => setEggAmount(String(eggs))}>MAX</button>
            </div>
            <div className="wh-egg-modal__hint">{t('warehouse.eggsSendHint')}</div>
            <button
              className="wh-egg-modal__send"
              disabled={eggSendN <= 0 || eggSending}
              onClick={confirmSendEggs}
            >
              {eggSending
                ? t('warehouse.eggsSending')
                : t('warehouse.eggsSendBtn', { n: formatNumber(eggSendN) })}
            </button>
          </div>
        </div>
      )}

      {tab === 'artifacts' && (
        <div className="wh-stub">
          {/* Две кнопки сверху (Olegka 2026-08-28): не листать вниз до скинов —
              🐉 HydraNFT и 🎭 Скины разнесены по под-вкладкам, каждая своим тапом. */}
          <div className="wh-artsub">
            <button
              className={`wh-artsub__btn${artSub === 'relikt' ? ' wh-artsub__btn--active' : ''}`}
              onClick={() => setArtSub('relikt')}
            >🛡️ NFT Relikt</button>
            <button
              className={`wh-artsub__btn${artSub === 'hydra' ? ' wh-artsub__btn--active' : ''}`}
              onClick={() => setArtSub('hydra')}
            >🐉 HydraNFT</button>
            <button
              className={`wh-artsub__btn${artSub === 'skin' ? ' wh-artsub__btn--active' : ''}`}
              onClick={() => setArtSub('skin')}
            >🎭 {t('skinx.title')}</button>
          </div>

          {artSub === 'relikt' && (
            <>
              {/* Слоты NFT Relikt: несколько ячеек ХРАНЕНИЯ (Олег 2026-09-14) —
                  все реликты игрока (меч+щит и купленные), каждый в своей ячейке.
                  Надеть на героя всё равно можно только один меч ЛИБО щит.
                  Вынесено в отдельную под-вкладку (Дрон 2026-09-22). */}
              {(() => {
                const storage = (nftReliktSlots && nftReliktSlots.length)
                  ? nftReliktSlots
                  : (nftReliktUrl ? [{ url: nftReliktUrl, kind: 'relikt' }] : []);
                const slotCount = Math.max(4, storage.length);
                return (
                  <div className="wh-artifact__top-row">
                    <div className="wh-artifact__left" style={{ width: '100%' }}>
                      <div className="wh-artifact__label">NFT Relikt · {storage.length}</div>
                      <div className="wh-stub__grid">
                        {Array.from({ length: slotCount }).map((_, i) => {
                          const it = storage[i];
                          return it && it.url ? (
                            <div
                              key={i}
                              className="wh-stub__slot wh-stub__slot--filled"
                              style={{ cursor: 'zoom-in' }}
                              onClick={() => setZoomImg({ src: it.url, alt: 'NFT Relikt', caption: 'NFT Relikt' })}
                            >
                              <img className="wh-artifact__nft-img" src={it.url} alt="NFT Relikt" draggable="false" />
                            </div>
                          ) : (
                            <div key={i} className="wh-stub__slot">
                              <span className="wh-stub__slot-empty">?</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}
              {/* Аренда / продажа NFT-артефактов (Olegka 2026-08-14) — во всю ширину.
                  only="relikt": HydraNFT-аренда перенесена в под-вкладку HydraNFT (Дрон 2026-09-22). */}
              <ArtifactRental only="relikt" />
            </>
          )}

          {artSub === 'hydra' && (
            <>

              {/* ═══ Раздел HydraNFT: слоты минтящихся и уже имеющихся у игрока
                  HydraNFT-артефактов. Заполненные слоты показывают рендер. ═══ */}
              <HydraMarket />
              <div className="wh-artifact__section">🐉 HydraNFT · {Math.min(hydraNftCount, 100)}/100</div>
              <div className="wh-stub__grid wh-artifact__hydra-grid">
                {Array.from({ length: 100 }).map((_, i) => {
                  const _hn = hydraNfts[i];
                  return _hn ? (
                    <div key={i} className="wh-stub__slot wh-stub__slot--hydra" style={{ cursor: 'pointer' }} onClick={() => setHydraDetail(_hn)}>
                      <img className="wh-artifact__hydra-slot-img" src={_hn.gradation ? `/assets/hydra/${_hn.gradation}.png` : '/assets/hydranft.jpg'} onError={(e) => { e.currentTarget.src = '/assets/hydranft.jpg'; }} alt={_hn.gradation || 'HydraNFT'} draggable="false" />
                    </div>
                  ) : (
                    <div key={i} className="wh-stub__slot">
                      <span className="wh-stub__slot-empty">?</span>
                    </div>
                  );
                })}
              </div>
              {hydraDetail && (
                <div onClick={() => setHydraDetail(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                  <div onClick={(e) => e.stopPropagation()} style={{ background: '#141a24', border: '1px solid #3a4658', borderRadius: 14, padding: 18, maxWidth: 300, textAlign: 'center', color: '#eaf2ff' }}>
                    <img src={hydraDetail.gradation ? `/assets/hydra/${hydraDetail.gradation}.png` : '/assets/hydranft.jpg'} onError={(e) => { e.currentTarget.src = '/assets/hydranft.jpg'; }} alt="" draggable="false" onClick={() => setZoomImg({ src: hydraDetail.gradation ? `/assets/hydra/${hydraDetail.gradation}.png` : '/assets/hydranft.jpg', alt: 'HydraNFT', caption: (() => { const k = `artifactNames.${hydraDetail.gradation}`; const tr = t(k); return tr && tr !== k ? tr : (hydraDetail.gradation || 'HydraNFT'); })() })} style={{ width: 120, height: 120, objectFit: 'contain', borderRadius: 10, cursor: 'zoom-in' }} />
                    <div style={{ fontWeight: 800, fontSize: 17, marginTop: 10 }}>{(() => { const k = `artifactNames.${hydraDetail.gradation}`; const tr = t(k); return tr && tr !== k ? tr : (hydraDetail.gradation || 'HydraNFT'); })()}</div>
                    {hydraDetail.index != null && <div style={{ opacity: 0.7, fontSize: 13, marginTop: 3 }}>HydraNFT #{hydraDetail.index}</div>}
                    <div style={{ marginTop: 10, fontSize: 14, color: '#5ad663' }}>{trx("🐉 Легендарка этого типа работает на 100%")}</div>
                    <button onClick={() => setHydraDetail(null)} style={{ marginTop: 14, padding: '9px 26px', borderRadius: 999, border: 'none', background: 'linear-gradient(90deg,#34e2ff,#7ad9ff)', color: '#05070f', fontWeight: 800, cursor: 'pointer' }}>{trx("Закрыть")}</button>
                  </div>
                </div>
              )}
            </>
          )}

          {artSub === 'skin' && (
            <>
              {/* Слот надетого скина (Скинбокс) + магазин: купить можно много
                  (по одному каждого), тап по слоту → «Установить в Скинбокс». */}
              <div className="wh-artifact__top-row">
                <div className="wh-artifact__left">
                  <div className="wh-artifact__label">{t('whx.skinbox')}</div>
                  <div
                    className={`wh-artifact__big-slot${skinboxUrl ? ' wh-artifact__big-slot--filled wh-artifact__big-slot--zoomable' : ''}`}
                    onClick={skinboxUrl ? () => setZoomImg({ src: skinboxUrl, alt: t('whx.skinAlt'), caption: t('whx.skinbox') }) : undefined}
                  >
                    {skinboxUrl ? (
                      <img className="wh-artifact__nft-img" src={skinboxUrl} alt={t('whx.skinAlt')} draggable="false" />
                    ) : (
                      <span className="wh-stub__slot-empty">?</span>
                    )}
                  </div>
                </div>
              </div>
              <SkinShop onChanged={onSkinboxChanged} />
            </>
          )}
        </div>
      )}

      {/* Окно «🎉 Сундук открыт» — содержимое зачислено на счета */}
      {chestReveal && chestReveal.locked && (
        <div className="wh-egg-modal__overlay" onClick={() => setChestReveal(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <span className="wh-egg-modal__egg" style={{ fontSize: 40 }}>🔒</span>
              <div className="wh-egg-modal__title">{t('whx.chestLockedTitle')}</div>
              <button className="wh-egg-modal__close" onClick={() => setChestReveal(null)}>✕</button>
            </div>
            <div className="wh-egg-modal__balance">
              {chestReveal.leagueIcon} {chestReveal.leagueName}
            </div>
            <div className="wh-egg-modal__balance" style={{ marginTop: 8, textAlign: 'center' }}>
              {t('whx.chestLockedMsg')}
            </div>
            <button className="wh-egg-modal__send" onClick={() => setChestReveal(null)}>
              {t('whx.gotIt')}
            </button>
          </div>
        </div>
      )}
      {chestReveal && !chestReveal.locked && (
        <div className="wh-egg-modal__overlay" onClick={() => setChestReveal(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <span className="wh-egg-modal__egg" style={{ fontSize: 40 }}>🎉</span>
              <div className="wh-egg-modal__title">{t('whx.chestOpened')}</div>
              <button className="wh-egg-modal__close" onClick={() => setChestReveal(null)}>✕</button>
            </div>
            <div className="wh-egg-modal__balance">
              {chestReveal.leagueIcon} {chestReveal.leagueName} — {t('whx.rewardCredited')}
            </div>
            <div className="wh-treasure-card__chips" style={{ justifyContent: 'center', marginTop: 8 }}>
              {chestReveal.gold > 0 && (
                <span className="wh-treasure-card__chip">🪙 {formatNumber(chestReveal.gold)}</span>
              )}
              {chestReveal.eggs > 0 && (
                <span className="wh-treasure-card__chip">🥚 {formatNumber(chestReveal.eggs)}</span>
              )}
              {chestReveal.artCount > 0 && (
                <span className="wh-treasure-card__chip">
                  🏺 {chestReveal.artCount} {artRarityLabel(chestReveal.artRarity)} {t('whx.artShort')}
                </span>
              )}
            </div>
            <button className="wh-egg-modal__send" onClick={() => setChestReveal(null)}>
              {t('whx.claim')}
            </button>
          </div>
        </div>
      )}

      {tab === 'boosts' && (
        <InventoryContent
          inventory={inventory}
          itemConfig={itemConfig}
          productionBoost={productionBoost}
          dome={dome}
          onUseItem={onUseItem}
          onUseItemAuto={onUseItemAuto}
          onSalvageDome={onSalvageDome}
          speedupTimeSec={speedupTimeSec}
          domeTimeSec={domeTimeSec}
          domePoolPaused={domePoolPaused}
          compensationTons={compensationTons}
          onActivateDome={onActivateDome}
          onExchangePool={onExchangePool}
          onToggleDomePause={onToggleDomePause}
        />
      )}

      {tab === 'building' && (
        <BuildPanel
          type={type} config={config} buildings={buildings} slotInfo={slotInfo}
          tons={tons} resources={resources} allBuildings={allBuildings}
          onBuy={onBuy} onUpgrade={onUpgrade} onBoost={onBoost} onCancelUpgrade={onCancelUpgrade} onClose={onClose}
          onNavigateTo={onNavigateTo}
          inventory={inventory} itemConfig={itemConfig} onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
        />
      )}

      {/* Крупный просмотр картинки предмета/скина/NFT по тапу (Olegka 2026-08-30). */}
      {zoomImg && (
        <ImageLightbox src={zoomImg.src} alt={zoomImg.alt} caption={zoomImg.caption} onClose={() => setZoomImg(null)} />
      )}
    </div>
  );
}
