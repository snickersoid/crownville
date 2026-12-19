import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { getHeroArtifacts, equipArtifact, unequipArtifact, buyArtifact, forgeArtifacts, forgeAllArtifacts, burnLegendaryArtifacts, meltLegendaryArtifacts, transferToHydra, transferBatchToHydra } from '../api';
import { useT } from '../i18n/index.jsx';
import GameIcon, { isImageUrl } from './GameIcon';
import { formatNumber } from '../utils';

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

// Inventory sub-groups, ordered left→right / top→bottom from the most valuable
// (Oleg 2026-08-30 «подразделения для разных артефактов, слева направо от самых
// ценных HydraNFT, lega и т.д.»). HydraNFT is its own tier above legendary.
const INV_GROUP_ORDER = ['hydra', 'legendary', 'epic', 'rare', 'uncommon', 'common'];

function rarityColor(r, fallback = '#b0b6bd') {
  return ({
    common: '#b0b6bd',
    uncommon: '#5ad663',
    rare: '#5aa8ff',
    epic: '#c07cff',
    legendary: '#ffa83a',
  })[r] || fallback;
}

function slotAccepts(slotId, artKind, catalog) {
  const art = catalog[artKind];
  if (!art) return false;
  if (Array.isArray(art.slot)) return art.slot.includes(slotId);
  return art.slot === slotId;
}

function heroAccepts(heroType, artKind, catalog) {
  const art = catalog[artKind];
  if (!art) return false;
  if (art.heroTypes?.includes('any')) return true;
  return art.heroTypes?.includes(heroType);
}

// Maps a single artifact bonus.type to the bucket key whose additive sum
// drives the per-multiplier formula on the server. Mirrors the server's
// PRODUCTION_BUCKETS / COMBAT_BUCKETS / MISC_BUCKETS in artifacts.js —
// keep them in sync. Some bonuses (market_commission_reduce,
// drop_chance_bonus) are NOT part of an additive multiplier so we
// intentionally return null and the client skips the effective-gain hint.
//
// `all_production_pct` and `all_troops_atk_pct` participate in MULTIPLE
// buckets (gold/food/wood/ore for production, every troop type for atk).
// We pick the bucket with the SMALLEST current stack — that's where the
// player will feel the new artifact most. Showing the strongest case
// avoids a misleading "≈ 0%" hint just because one resource is already
// very saturated.
const BONUS_TO_BUCKETS = {
  // Production
  gold_production_pct:  ['gold_production'],
  gold_per_worker_pct:  ['gold_production'],
  gold_speed_pct:       ['gold_production'],
  food_production_pct:  ['food_production'],
  food_per_worker_pct:  ['food_production'],
  food_speed_pct:       ['food_production'],
  wood_production_pct:  ['wood_production'],
  wood_per_worker_pct:  ['wood_production'],
  wood_speed_pct:       ['wood_production'],
  ore_production_pct:   ['ore_production'],
  ore_per_worker_pct:   ['ore_production'],
  ore_speed_pct:        ['ore_production'],
  all_production_pct:   ['gold_production', 'food_production', 'wood_production', 'ore_production'],
  // Attack
  infantry_atk_pct:     ['infantry_atk'],
  archers_atk_pct:      ['archers_atk'],
  cavalry_atk_pct:      ['cavalry_atk'],
  catapults_atk_pct:    ['catapults_atk'],
  all_troops_atk_pct:   ['infantry_atk', 'archers_atk', 'cavalry_atk', 'catapults_atk'],
  // Defense
  infantry_def_pct:     ['infantry_def'],
  archers_def_pct:      ['archers_def'],
  cavalry_def_pct:      ['cavalry_def'],
  catapults_def_pct:    ['catapults_def'],
  all_troops_def_pct:   ['infantry_def', 'archers_def', 'cavalry_def', 'catapults_def'],
  building_def_pct:     ['building_def'],
  building_hp_pct:      ['building_hp'],
  // Misc multipliers
  construction_speed_pct: ['construction_speed'],
  train_speed_pct:        ['train_speed'],
};

// Compute "effective % gain on top of your current rate" for a raw
// artifact bonus value. Formula matches server-side production maths:
//   newMult/oldMult = (1 + (stack + value)/100) / (1 + stack/100)
//   relGain         = (newMult - oldMult) / oldMult
//                   = value / (100 + stack)
// `bonusStack` comes from the server (route/hero.js → buildBonusStackBuckets).
// Returns null when the bonus has no additive multiplier (commission,
// drop chance) or when stack data isn't available yet.
//
// For umbrella bonuses (`all_production_pct`, `all_troops_atk_pct`, …)
// we average the buckets — the bonus actually applies to each resource
// or unit type with potentially different stacks, and the average tells
// the player roughly what to expect across the board. Min/max would be
// either too rosy or too pessimistic.
function effectiveGainPct(bonus, bonusStack) {
  if (!bonusStack || !bonus || typeof bonus.value !== 'number') return null;
  const buckets = BONUS_TO_BUCKETS[bonus.type];
  if (!buckets || !buckets.length) return null;
  let sum = 0;
  let n = 0;
  for (const b of buckets) {
    const s = Number(bonusStack[b]);
    if (Number.isFinite(s)) { sum += s; n++; }
  }
  if (!n) return null;
  const avgStack = sum / n;
  const gain = bonus.value / (100 + avgStack) * 100;
  if (!Number.isFinite(gain) || gain <= 0) return null;
  return gain;
}

function BonusLine({ bonus, bonusStack, t }) {
  const unit = '%';
  const label = t('hero.effects.' + bonus.type, { defaultValue: bonus.type });
  const sign = bonus.type === 'market_commission_reduce' ? '−' : '+';
  const eff = effectiveGainPct(bonus, bonusStack);
  // Decide formatting: tiny gains shown with one decimal, larger with
  // none. Hidden completely when within ~10% of raw value (no bonus
  // pile yet — the artifact card already shows the full effect).
  let effLabel = null;
  if (eff != null) {
    const raw = bonus.value;
    if (eff < raw * 0.9) {
      const display = eff < 1 ? eff.toFixed(1) : Math.round(eff).toString();
      effLabel = t('hero.artifacts.effectiveGain', {
        pct: display,
        defaultValue: '≈ +{pct}% for you',
      });
    }
  }
  return (
    <div className="art-bonus-line">
      <span className="art-bonus-line__label">{label}</span>
      <span className="art-bonus-line__val">
        {sign}{bonus.value}{unit}
        {effLabel && <span className="art-bonus-line__effective"> · {effLabel}</span>}
      </span>
    </div>
  );
}

// Per-type HydraNFT aura for card display (mirrors server HYDRA_TYPE_META x10,
// full strength on a lvl-10 hero). Keeps card text consistent with the real effect.
const HYDRA_AURA_BY_TYPE = {
  crown_scepter:     [{ type: 'all_troops_atk_pct', value: 250 }, { type: 'building_def_pct', value: 150 }],
  stewards_staff:    [{ type: 'all_production_pct', value: 150 }, { type: 'construction_speed_pct', value: 100 }],
  tome_of_kings:     [{ type: 'construction_speed_pct', value: 180 }, { type: 'train_speed_pct', value: 180 }, { type: 'all_production_pct', value: 80 }],
  crown_boots:       [{ type: 'train_speed_pct', value: 180 }, { type: 'construction_speed_pct', value: 150 }],
  crown_cloak:       [{ type: 'all_troops_atk_pct', value: 120 }, { type: 'all_production_pct', value: 120 }],
  royal_breastplate: [{ type: 'all_troops_def_pct', value: 200 }, { type: 'building_hp_pct', value: 150 }, { type: 'all_troops_atk_pct', value: 80 }],
  crown_shield:      [{ type: 'all_troops_def_pct', value: 260 }, { type: 'building_hp_pct', value: 180 }],
  crown_of_valor:    [{ type: 'all_troops_atk_pct', value: 180 }, { type: 'all_troops_def_pct', value: 160 }, { type: 'all_production_pct', value: 50 }],
  amulet_of_kings:   [{ type: 'all_production_pct', value: 180 }, { type: 'all_troops_atk_pct', value: 100 }],
  crown_seal:        [{ type: 'all_production_pct', value: 120 }, { type: 'all_troops_atk_pct', value: 80 }],
  ring_of_kings:     [{ type: 'all_production_pct', value: 150 }],
  crown_aura:        [{ type: 'all_production_pct', value: 120 }, { type: 'all_troops_def_pct', value: 120 }, { type: 'building_hp_pct', value: 100 }],
};

function ArtifactCard({ art, catalog, onAction, actionLabel, actionDisabled, actionTitle, t, small, selected, onClick, bonusStack, checkbox, disabled }) {
  const def = catalog[art.kind];
  if (!def) return null;
  // HydraNFT (Oleg 2026-08-09): выкованный NFT-артефакт. В инвентаре — настоящий,
  // работает как легендарный на 100% номинала (бонусы градации def.bonuses),
  // но показывается своей картинкой и именем «HydraNFT».
  const isHydra = !!art.hydraNft;
  const color = isHydra ? rarityColor('legendary') : rarityColor(def.rarity);
  // Prefer localized name from the i18n bundle, fall back to the catalog's
  // English name. Before this testers saw raw English like "Rusty Sword"
  // in the Russian UI (Філіппос 2026-04-23 screenshot).
  const name = isHydra ? t(`artifactNames.${art.gradation || art.kind}`, { defaultValue: 'HydraNFT' }) : t(`artifactNames.${art.kind}`, { defaultValue: def.name });
  const rarityLabel = t(`hero.artifacts.rarity.${isHydra ? 'legendary' : def.rarity}`, { defaultValue: ((isHydra ? 'legendary' : def.rarity) || '').toUpperCase() });
  return (
    <div
      className={`art-card ${small ? 'art-card--small' : ''} ${selected ? 'art-card--selected' : ''} ${disabled ? 'art-card--disabled' : ''}`}
      style={{ borderColor: color, boxShadow: `0 0 0 1px ${color}44`, opacity: disabled ? 0.45 : undefined }}
      onClick={onClick}
    >
      {checkbox && (
        <span className={`art-card__check ${selected ? 'art-card__check--on' : ''}`} aria-hidden="true">
          {selected ? '✓' : ''}
        </span>
      )}
      <div className="art-card__top">
        <span className="art-card__icon" style={{ color: (isHydra || isImageUrl(def.icon)) ? undefined : color }}>
          {isHydra
            ? <img className="art-card__hydra-img" src={(art.gradation || art.kind) ? `/assets/hydra/${art.gradation || art.kind}.png` : '/assets/hydranft.jpg'} onError={(e) => { e.currentTarget.src = '/assets/hydranft.jpg'; }} alt="HydraNFT" draggable="false" />
            : (isImageUrl(def.icon) ? <GameIcon icon={def.icon} size={28} /> : (def.icon || '❖'))}
        </span>
        <span className="art-card__name">{name}</span>
      </div>
      <div className="art-card__rarity" style={{ color }}>{rarityLabel}</div>
      {!small && def.giftPrize && (
        <div className="art-card__gift-note">🎁 {t('fair.telegramGiftWinDesc', { defaultValue: 'Real Telegram Gift prize' })}</div>
      )}
      {!small && (
        <div className="art-card__bonuses">
          {(def.bonuses || []).map((b, i) => <BonusLine key={i} bonus={b} bonusStack={bonusStack} t={t} />)}
          {isHydra && (
            <>
              <div className="art-bonus-line" style={{ color: '#ffa83a', fontWeight: 700 }}>
                <span className="art-bonus-line__label">🐉 {t('hero.hydraAura', { defaultValue: 'Аура HydraNFT (макс. на 10 ур. героя)' })}</span>
              </div>
              {(HYDRA_AURA_BY_TYPE[art.gradation || art.kind] || []).map((b, i) => (
                <BonusLine key={'aura' + i} bonus={b} bonusStack={bonusStack} t={t} />
              ))}
            </>
          )}
        </div>
      )}
      {!small && def.setId && (
        <div className="art-card__set">⚜ {t(`artifactSets.${def.setId}`, { defaultValue: def.setId })}</div>
      )}
      {onAction && (
        <button
          className="art-card__btn"
          disabled={!!actionDisabled}
          title={actionTitle || ''}
          onClick={(e) => { e.stopPropagation(); onAction(); }}
        >{actionLabel}</button>
      )}
    </div>
  );
}

function SlotCell({ slot, equippedInst, catalog, locked, active, onClick, onUnequip, t, selectMode, selectable, checked, onToggleSelect }) {
  const def = equippedInst ? catalog[equippedInst.kind] : null;
  const isHydra = !!(equippedInst && equippedInst.hydraNft);
  const color = def ? (isHydra ? rarityColor('legendary') : rarityColor(def.rarity)) : '#5b4a2e';
  const inSelect = selectMode && !locked;
  return (
    <div
      className={`hero-slot ${locked ? 'hero-slot--locked' : ''} ${active ? 'hero-slot--active' : ''} ${checked ? 'hero-slot--checked' : ''}`}
      style={{ borderColor: checked ? '#ffa83a' : color, boxShadow: def ? `inset 0 0 8px ${(checked ? '#ffa83a' : color)}66` : 'none', opacity: (inSelect && !selectable) ? 0.5 : undefined }}
      onClick={locked ? undefined : (inSelect ? (selectable ? onToggleSelect : undefined) : onClick)}
      title={def ? `${isHydra ? 'HydraNFT' : def.name} — ${slot.name}` : (locked ? `${slot.name} (lv ${slot.minHeroLevel})` : slot.name)}
    >
      {inSelect && selectable && (
        <span className={`hero-slot__check ${checked ? 'hero-slot__check--on' : ''}`} aria-hidden="true">{checked ? '✓' : ''}</span>
      )}
      <div className="hero-slot__icon">
        {locked ? '🔒' : (def
          ? (isHydra
              ? <img className="hero-slot__hydra-img" src={(equippedInst.gradation || equippedInst.kind) ? `/assets/hydra/${equippedInst.gradation || equippedInst.kind}.png` : '/assets/hydranft.jpg'} onError={(e) => { e.currentTarget.src = '/assets/hydranft.jpg'; }} alt="HydraNFT" draggable="false" />
              : (isImageUrl(def.icon) ? <GameIcon icon={def.icon} size={50} /> : (def.icon || '❖')))
          : (isImageUrl(slot.icon) ? <GameIcon icon={slot.icon} size={42} className="hero-slot__emblem" /> : slot.icon))}
      </div>
      <div className="hero-slot__label">{slot.name}</div>
      {!locked && !def && <div className="hero-slot__hint">lv {slot.minHeroLevel}</div>}
      {def && !inSelect && (
        <button
          className="hero-slot__unequip"
          onClick={(e) => { e.stopPropagation(); onUnequip(); }}
          title={t('hero.artifacts.unequip')}
        >✕</button>
      )}
    </div>
  );
}

function StatBlock({ icon, label, value }) {
  return (
    <div className="hero-stat">
      <div className="hero-stat__icon">{isImageUrl(icon) ? <GameIcon icon={icon} size={26} /> : icon}</div>
      <div className="hero-stat__label">{label}</div>
      <div className="hero-stat__value">{value > 0 ? `+${value}%` : '—'}</div>
    </div>
  );
}

export default function HeroArtifacts({ heroId, heroConfig, onStateChange }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('slots');   // slots | inventory | shop | forge
  const [activeSlotId, setActiveSlotId] = useState(null);
  const [forgeSelection, setForgeSelection] = useState([]);
  const [burnSelection, setBurnSelection] = useState([]);
  const [busyAction, setBusyAction] = useState(false);
  // Tap an inventory artifact → action sheet: equip on hero, or (legendary
  // only) transfer to the HydraNFT forge (Мастерская). Holds the tapped
  // instance object or null.
  const [artAction, setArtAction] = useState(null);
  const [shopFilter, setShopFilter] = useState('all');
  // Forge result is shown as an inline banner at the top of the forge tab
  // instead of window.alert() (which Telegram WebView swallows after a
  // re-render — Філіппос 2026-05-09) and instead of a centred modal with
  // a backdrop (which stole focus from the "Combine" button and made
  // Telegram WebView auto-scroll to the top of the tab when the modal
  // closed — Lulu 2026-05-13 "очень неудобный крафт стал, скролить на
  // верх каждый раз").
  // Shapes:
  //   { kind: 'success', name, rarity }
  //   { kind: 'fail',    ratePct }
  //   { kind: 'error',   message, possiblyBurned: bool }
  //   { kind: 'unknown' }
  const [forgeResult, setForgeResult] = useState(null);
  // HydraNFT multi-select (Oleg 2026-08-27): tick up to 10 legendaries —
  // equipped ones on the portrait and free ones in the inventory — then a
  // confirm popup «передать на чеканку HydraNFT» transfers them all into the
  // Кузня (HydraNFT forge) at once.
  const [hydraMode, setHydraMode] = useState(false);
  const [hydraSel, setHydraSel] = useState([]);
  // Which legendary kind to pin to the top while picking for the mint
  // (Dron 2026-12-12: «выбирать, какие вещи будут сверху, а не листать»).
  const [hydraTop, setHydraTopState] = useState(() => {
    try { return localStorage.getItem('cv_hydra_top') || null; } catch { return null; }
  });
  // hydraConfirm: null | 'confirm' | { done: <count> }
  const [hydraConfirm, setHydraConfirm] = useState(null);
  const HYDRA_MAX_SELECT = 10;

  const refresh = async ({ silent = false } = {}) => {
    // Silent refresh keeps the current render mounted so the scroll
    // position is preserved — before this every equip/unequip/buy
    // triggered a Loading… rerender that snapped the page back to the
    // top (Lulu 2026-04-23 "одевая шмот, окно сролится само в самый вверх").
    if (!silent) setLoading(true);
    try {
      const resp = await getHeroArtifacts();
      setData(resp);
      setError(null);
    } catch (e) {
      setError(e.message || 'Failed to load artifacts');
    } finally {
      if (!silent) setLoading(false);
    }
  };
  useEffect(() => { refresh(); }, [heroId]);

  // React to server-side inventory changes that didn't go through this
  // component (forge crafts fire this). Silent so the page doesn't flash.
  useEffect(() => {
    const onChange = () => { refresh({ silent: true }); };
    window.addEventListener('hero-inventory-changed', onChange);
    return () => window.removeEventListener('hero-inventory-changed', onChange);
  }, []);

  if (loading) return <div className="hero-artifacts hero-artifacts--loading">{t('common.loading', { defaultValue: 'Loading...' })}</div>;
  if (error) return <div className="hero-artifacts hero-artifacts--error">{error}</div>;
  if (!data) return null;

  const heroInfo = data.heroes[heroId] || { level: 0, type: heroConfig.type, unlockedSlots: [], artifacts: {}, portrait: { attack: 0, defense: 0, power: 0, knowledge: 0 } };
  const catalog = data.catalog;
  const inventory = data.inventory || [];
  const invByInst = new Map(inventory.map((i) => [i.instanceId, i]));

  // Per-hero slot layout (some heroes swap shield/chest for HydraNFT slots).
  const slots = heroInfo.slots || data.slots;
  // Whether a given inventory instance may go into a given slot on THIS hero.
  // HydraNFT are apex artifacts: a dedicated HydraNFT slot takes any HydraNFT,
  // and in a regular slot a HydraNFT only needs to match its natural slot
  // (hero-type is bypassed at heroAccepts below), so all 12 fit any hero.
  const slotAcceptsInst = (slotId, inst) => {
    if (!inst) return false;
    const s = slots.find((x) => x.id === slotId);
    if (s?.hydra) return !!inst.hydraNft;           // HydraNFT slot: any HydraNFT
    return slotAccepts(slotId, inst.kind, catalog);
  };

  // Inventory items not currently equipped anywhere
  const equippedInstanceIds = new Set();
  for (const h of Object.values(data.heroes || {})) {
    for (const inst of Object.values(h.artifacts || {})) {
      if (inst) equippedInstanceIds.add(inst);
    }
  }
  const freeInventory = inventory.filter((i) => !equippedInstanceIds.has(i.instanceId));

  const leftSlots = slots.filter((s) => s.side === 'left');
  const rightSlots = slots.filter((s) => s.side === 'right');

  const doEquip = async (instanceId) => {
    if (!activeSlotId || busyAction) return;
    setBusyAction(true);
    try {
      await equipArtifact(heroId, activeSlotId, instanceId);
      await refresh({ silent: true });
      setActiveSlotId(null);
      onStateChange && onStateChange();
    } catch (e) {
      alert(e.message);
    } finally {
      setBusyAction(false);
    }
  };

  const doUnequip = async (slotId) => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await unequipArtifact(heroId, slotId);
      await refresh({ silent: true });
      onStateChange && onStateChange();
    } catch (e) {
      alert(e.message);
    } finally {
      setBusyAction(false);
    }
  };

  // Equip a tapped inventory artifact straight onto the current hero, into
  // the first compatible unlocked slot (preferring an empty one). Used by the
  // "Одеть на Героя" action-sheet button so the player doesn't have to hunt
  // for the right slot.
  const doEquipToHero = async (instanceId) => {
    if (busyAction) return;
    const inst = invByInst.get(instanceId);
    if (!inst) return;
    const compat = slots.filter((s) =>
      heroInfo.unlockedSlots.includes(s.id) &&
      slotAcceptsInst(s.id, inst) &&
      (inst.hydraNft || heroAccepts(heroInfo.type, inst.kind, catalog))
    );
    if (compat.length === 0) {
      alert(t('hero.artifacts.noSlotForHero', { defaultValue: 'Нет подходящего слота у этого героя' }));
      return;
    }
    const target = compat.find((s) => !heroInfo.artifacts[s.id]) || compat[0];
    setBusyAction(true);
    try {
      await equipArtifact(heroId, target.id, instanceId);
      setArtAction(null);
      await refresh({ silent: true });
      onStateChange && onStateChange();
    } catch (e) {
      alert(e?.data?.error || e.message);
    } finally {
      setBusyAction(false);
    }
  };

  // Transfer a legendary artifact from the hero warehouse into the HydraNFT
  // forge (Мастерская). Fires hero-inventory-changed so an open forge panel
  // refreshes its slots on the spot.
  const doTransferToForge = async (instanceId) => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await transferToHydra(instanceId);
      setArtAction(null);
      await refresh({ silent: true });
      try { window.dispatchEvent(new CustomEvent('hero-inventory-changed', { detail: { reason: 'hydra-transfer' } })); } catch { /* ignore */ }
      onStateChange && onStateChange();
    } catch (e) {
      alert(e?.data?.error || e.message);
    } finally {
      setBusyAction(false);
    }
  };

  // ── HydraNFT multi-select helpers ─────────────────────────────────────
  // A tile is tickable only if it's a plain (non-minted, non-prize) legendary —
  // only those can enter the HydraNFT forge (server enforces the same rule).
  const isHydraSelectable = (inst) => {
    if (!inst) return false;
    const def = catalog[inst.kind];
    if (!def || inst.hydraNft) return false;
    if (def.giftPrize || def.nonEquipable) return false;
    return def.rarity === 'legendary';
  };
  const toggleHydra = (instanceId) => {
    setHydraSel((prev) => {
      if (prev.includes(instanceId)) return prev.filter((x) => x !== instanceId);
      if (prev.length >= HYDRA_MAX_SELECT) return prev;
      return [...prev, instanceId];
    });
  };
  const exitHydraMode = () => { setHydraMode(false); setHydraSel([]); setHydraConfirm(null); };
  const setHydraTop = (kind) => {
    setHydraTopState(kind);
    try { kind ? localStorage.setItem('cv_hydra_top', kind) : localStorage.removeItem('cv_hydra_top'); } catch { /* ignore */ }
  };
  const doHydraBatch = async () => {
    if (hydraSel.length === 0 || busyAction) return;
    setBusyAction(true);
    try {
      const resp = await transferBatchToHydra(hydraSel);
      const count = (resp && resp.transferred) || hydraSel.length;
      setHydraSel([]);
      setHydraMode(false);
      setHydraConfirm({ done: count });
      await refresh({ silent: true });
      // Refresh any open forge panel so the new slots appear immediately.
      try { window.dispatchEvent(new CustomEvent('hero-inventory-changed', { detail: { reason: 'hydra-batch' } })); } catch { /* ignore */ }
      onStateChange && onStateChange();
    } catch (e) {
      alert(e?.data?.error || e.message);
      setHydraConfirm(null);
    } finally {
      setBusyAction(false);
    }
  };

  const doBuy = async (kind) => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await buyArtifact(kind);
      await refresh({ silent: true });
      onStateChange && onStateChange();
    } catch (e) {
      alert(e.message);
    } finally {
      setBusyAction(false);
    }
  };

  const doForge = async () => {
    if (forgeSelection.length !== 3 || busyAction) return;
    setBusyAction(true);
    try {
      const resp = await forgeArtifacts(forgeSelection);
      // Clear the selection immediately so the player can keep forging
      // without waiting for the result banner to be dismissed (Lulu
      // 2026-05-13). The result is shown as an inline banner above the
      // forge grid; success auto-dismisses, fail/error stay until the
      // player closes them manually.
      setForgeSelection([]);
      if (resp && resp.success === false) {
        const ratePct = resp.successRate != null ? Math.round(resp.successRate * 100) : null;
        setForgeResult({ kind: 'fail', ratePct });
      } else if (!resp || !resp.instance) {
        setForgeResult({ kind: 'unknown' });
      } else {
        const def = catalog[resp.instance.kind];
        const name = t(`artifactNames.${resp.instance.kind}`, { defaultValue: def?.name || resp.instance.kind });
        const rarity = t(`hero.artifacts.rarity.${resp.rarity}`, { defaultValue: resp.rarity });
        setForgeResult({ kind: 'success', name, rarity, rarityKey: resp.rarity });
      }
      await refresh({ silent: true });
      onStateChange && onStateChange();
    } catch (e) {
      // The server emits English errors like "Exactly 3 instances required
      // for common" — map the common case to the localized string so
      // testers don't see raw English (Філіппос 2026-04-23 screenshot).
      const raw = (e && e.message) || '';
      const m = raw.match(/Exactly\s+\d+\s+instances required for\s+(\w+)/i);
      if (m) {
        const rarity = t(`hero.artifacts.rarity.${m[1]}`, { defaultValue: m[1] });
        setForgeResult({
          kind: 'error',
          message: t('hero.artifacts.forgeErrExact', { rarity }),
          possiblyBurned: false,
        });
      } else {
        // AbortError / "Failed to fetch" / network drops — server may have
        // already burned the inputs and minted the output. Tell the player
        // to check inventory before assuming a loss.
        const isNetwork = /abort|fetch|network|timeout/i.test(raw);
        setForgeResult({
          kind: 'error',
          message: raw || t('hero.artifacts.forgeUnknown'),
          possiblyBurned: isNetwork,
        });
        // Refresh anyway in case the server actually completed.
        try { await refresh({ silent: true }); } catch (_) { /* ignore */ }
      }
    } finally {
      setBusyAction(false);
    }
  };

  // Batch-forge every eligible artifact of a single rarity (Сплавить всё).
  // Confirms first because failures burn inputs and the action is irreversible.
  const doForgeAll = async (rarity, batches) => {
    if (busyAction || !batches) return;
    const rLabel = t(`hero.artifacts.rarity.${rarity}`, { defaultValue: rarity });
    const ok = window.confirm(
      t('hero.artifacts.forgeAllConfirm', {
        defaultValue: `Сплавить все «${rLabel}» (${batches} попыток)? Материалы тратятся даже при неудаче.`,
        rarity: rLabel,
        count: batches,
      })
    );
    if (!ok) return;
    setForgeSelection([]);
    setBusyAction(true);
    try {
      const resp = await forgeAllArtifacts(rarity);
      const got = resp?.successes || 0;
      const fail = resp?.fails || 0;
      const consumed = resp?.consumed || 0;
      const nextLabel = t(`hero.artifacts.rarity.${resp?.nextRarity}`, { defaultValue: resp?.nextRarity });
      const message = t('hero.artifacts.forgeAllResult', {
        defaultValue: `Сплавлено ${consumed} «${rLabel}» → получено ${got} «${nextLabel}». Неудач: ${fail}.`,
        consumed,
        from: rLabel,
        got,
        to: nextLabel,
        fail,
      });
      setForgeResult({ kind: 'batch', message, accent: got > 0 ? '#5ad663' : '#d6a85a' });
      await refresh({ silent: true });
      onStateChange && onStateChange();
    } catch (e) {
      const raw = (e && e.message) || '';
      setForgeResult({ kind: 'error', message: raw || t('hero.artifacts.forgeUnknown'), possiblyBurned: /abort|fetch|network|timeout/i.test(raw) });
      try { await refresh({ silent: true }); } catch (_) { /* ignore */ }
    } finally {
      setBusyAction(false);
    }
  };

  const closeForgeResult = () => {
    setForgeResult(null);
  };

  const toggleForge = (instId) => {
    setForgeSelection((prev) => {
      if (prev.includes(instId)) return prev.filter((x) => x !== instId);
      if (prev.length >= 5) return prev;
      // must match rarity of first selected
      if (prev.length > 0) {
        const firstInst = invByInst.get(prev[0]);
        const thisInst = invByInst.get(instId);
        const firstRar = catalog[firstInst?.kind]?.rarity;
        const thisRar = catalog[thisInst?.kind]?.rarity;
        if (firstRar !== thisRar) return prev;
      }
      return [...prev, instId];
    });
    setBurnSelection([]);
  };

  const toggleBurn = (instId) => {
    setBurnSelection((prev) => {
      if (prev.includes(instId)) return prev.filter((x) => x !== instId);
      // Cap raised to 50 so the "melt to resources" sink can process a batch;
      // the 3→1 reroll simply stays disabled unless exactly 3 are selected.
      if (prev.length >= 50) return prev;
      return [...prev, instId];
    });
    setForgeSelection([]);
  };

  const doBurnLegendary = async () => {
    if (burnSelection.length !== 3 || busyAction) return;
    setBusyAction(true);
    try {
      const resp = await burnLegendaryArtifacts(burnSelection);
      setBurnSelection([]);
      const name = catalog[resp.instance?.kind]?.name || resp.instance?.kind || '?';
      setForgeResult({ kind: 'success', name, rarity: 'legendary', rarityKey: 'legendary' });
      await refresh({ silent: true });
      onStateChange?.();
    } catch (err) {
      const raw = err?.data?.error || err?.message;
      setForgeResult({ kind: 'error', message: raw || t('hero.artifacts.burnError') });
    } finally {
      setBusyAction(false);
    }
  };

  const doMeltLegendary = async () => {
    if (burnSelection.length < 1 || busyAction) return;
    setBusyAction(true);
    try {
      const resp = await meltLegendaryArtifacts(burnSelection);
      const r = resp.reward || {};
      setBurnSelection([]);
      const parts = [];
      if (r.gold) parts.push(`+${r.gold} 🪙`);
      if (r.food) parts.push(`+${r.food} 🍖`);
      if (r.wood) parts.push(`+${r.wood} 🪵`);
      if (r.ore) parts.push(`+${r.ore} ⛏️`);
      setForgeResult({ kind: 'success', name: parts.join('  '), rarity: 'legendary', rarityKey: 'legendary' });
      await refresh({ silent: true });
      onStateChange?.();
    } catch (err) {
      const raw = err?.data?.error || err?.message;
      setForgeResult({ kind: 'error', message: raw || t('hero.artifacts.burnError') });
    } finally {
      setBusyAction(false);
    }
  };

  const compatibleForActiveSlot = freeInventory.filter((i) =>
    !catalog[i.kind]?.nonEquipable &&
    slotAcceptsInst(activeSlotId, i) &&
    (i.hydraNft || heroAccepts(heroInfo.type, i.kind, catalog))
  );

  // Sets summary
  const sets = data.sets || {};
  const activeSets = Object.entries(sets).filter(([, s]) => s.pieces > 0);
  // Full Kit — reward for fully equipping ONE hero.
  const fullKit = data.fullKit || null;

  return (
    <div className="hero-artifacts">
      {/* ── Portrait + slots ────────────────────────────────────── */}
      <div className="hero-portrait">
        <div className="hero-portrait__slots hero-portrait__slots--left">
          {leftSlots.map((slot) => {
            const instId = heroInfo.artifacts[slot.id];
            const inst = instId ? invByInst.get(instId) : null;
            const locked = !heroInfo.unlockedSlots.includes(slot.id);
            return (
              <SlotCell
                key={slot.id}
                slot={slot}
                equippedInst={inst}
                catalog={catalog}
                locked={locked}
                active={activeSlotId === slot.id}
                onClick={() => setActiveSlotId(activeSlotId === slot.id ? null : slot.id)}
                onUnequip={() => doUnequip(slot.id)}
                t={t}
                selectMode={hydraMode}
                selectable={isHydraSelectable(inst)}
                checked={inst ? hydraSel.includes(inst.instanceId) : false}
                onToggleSelect={inst ? () => toggleHydra(inst.instanceId) : undefined}
              />
            );
          })}
        </div>

        <div className="hero-portrait__center">
          <div className="hero-portrait__frame">
            <div className="hero-portrait__figure">
              {heroConfig.icon && (heroConfig.icon.startsWith('/uploads/') || heroConfig.icon.startsWith('http'))
                ? <img src={heroConfig.icon} alt={heroConfig.id} />
                : <span className="hero-portrait__emoji">{heroConfig.type === 'combat' ? '⚔️' : '🌾'}</span>
              }
            </div>
          </div>
          <div className="hero-portrait__stats">
            <StatBlock icon="/uploads/stat_attack.png" label={t('hero.stat.attack', { defaultValue: 'Attack' })} value={heroInfo.portrait.attack} />
            <StatBlock icon="/uploads/stat_defense.png" label={t('hero.stat.defense', { defaultValue: 'Defense' })} value={heroInfo.portrait.defense} />
            <StatBlock icon="/uploads/stat_power.png" label={t('hero.stat.power', { defaultValue: 'Power' })} value={heroInfo.portrait.power} />
            <StatBlock icon="/uploads/stat_knowledge.png" label={t('hero.stat.knowledge', { defaultValue: 'Knowledge' })} value={heroInfo.portrait.knowledge} />
          </div>
        </div>

        <div className="hero-portrait__slots hero-portrait__slots--right">
          {rightSlots.map((slot) => {
            const instId = heroInfo.artifacts[slot.id];
            const inst = instId ? invByInst.get(instId) : null;
            const locked = !heroInfo.unlockedSlots.includes(slot.id);
            return (
              <SlotCell
                key={slot.id}
                slot={slot}
                equippedInst={inst}
                catalog={catalog}
                locked={locked}
                active={activeSlotId === slot.id}
                onClick={() => setActiveSlotId(activeSlotId === slot.id ? null : slot.id)}
                onUnequip={() => doUnequip(slot.id)}
                t={t}
                selectMode={hydraMode}
                selectable={isHydraSelectable(inst)}
                checked={inst ? hydraSel.includes(inst.instanceId) : false}
                onToggleSelect={inst ? () => toggleHydra(inst.instanceId) : undefined}
              />
            );
          })}
        </div>
      </div>

      {/* ── Slot selection popover ─────────────────────────────── */}
      {activeSlotId && (
        <div className="art-slot-popover">
          <div className="art-slot-popover__header">
            <strong>{t('hero.artifacts.chooseFor', { defaultValue: 'Choose artifact for' })} {slots.find((s) => s.id === activeSlotId)?.name}</strong>
            <button className="art-slot-popover__close" onClick={() => setActiveSlotId(null)}>✕</button>
          </div>
          {compatibleForActiveSlot.length === 0 ? (
            <div className="art-slot-popover__empty">
              {t('hero.artifacts.nothingCompatible', { defaultValue: 'Nothing compatible in your inventory.' })}
            </div>
          ) : (
            <div className="art-grid">
              {compatibleForActiveSlot.map((inst) => (
                <ArtifactCard
                  key={inst.instanceId}
                  art={inst}
                  catalog={catalog}
                  onAction={() => doEquip(inst.instanceId)}
                  actionLabel={t('hero.artifacts.equip', { defaultValue: 'Equip' })}
                  actionDisabled={busyAction}
                  bonusStack={data.bonusStack}
                  t={t}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tabs ────────────────────────────────────────────────── */}
      <div className="art-tabs">
        {['inventory', 'shop', 'forge', 'sets']
          .filter((tabId) => tabId !== 'shop' || data?.shopEnabled)
          .map((tabId) => (
            <button
              key={tabId}
              className={`art-tab ${activeTab === tabId ? 'art-tab--active' : ''}`}
              onClick={() => setActiveTab(tabId)}
            >
              {t(`hero.artifacts.tab.${tabId}`, { defaultValue: tabId.charAt(0).toUpperCase() + tabId.slice(1) })}
              {tabId === 'inventory' && freeInventory.length > 0 && <span className="art-tab__badge">{freeInventory.length}</span>}
            </button>
          ))}
      </div>

      {/* ── Tab: Inventory ────────────────────────────────────── */}
      {activeTab === 'inventory' && (() => {
        const equippedLeg = Object.values(heroInfo.artifacts || {})
          .map((id) => invByInst.get(id))
          .filter(isHydraSelectable);
        const invLeg = freeInventory.filter(isHydraSelectable);
        const hydraAvailable = equippedLeg.length + invLeg.length;
        // Bucket each free artifact into its value tier so the inventory shows
        // labelled sub-groups (HydraNFT → legendary → epic → …) instead of one
        // flat mixed grid. Original order is preserved inside each group.
        const groupOf = (inst) => inst.hydraNft ? 'hydra' : (catalog[inst.kind]?.rarity || 'common');
        // Mint picking: legendaries (the tickable ones) go before minted HydraNFT,
        // and the chosen kind is pinned in its own group on top.
        const groupOrder = hydraMode
          ? ['legendary', ...INV_GROUP_ORDER.filter((g) => g !== 'legendary')]
          : INV_GROUP_ORDER;
        const kindName = (kind) => t(`artifactNames.${kind}`, { defaultValue: catalog[kind]?.name || kind });
        const kindCount = {};
        for (const it of invLeg) kindCount[it.kind] = (kindCount[it.kind] || 0) + 1;
        const topKinds = Object.entries(kindCount).sort((a, b) => b[1] - a[1]);
        const activeTop = hydraMode && hydraTop && kindCount[hydraTop] ? hydraTop : null;
        const topItems = activeTop ? invLeg.filter((it) => it.kind === activeTop) : [];
        const topSet = new Set(topItems.map((it) => it.instanceId));
        return (
        <>
          {/* HydraNFT multi-select toolbar */}
          {hydraAvailable > 0 && (
            <div className="hydra-select-bar">
              {!hydraMode ? (
                <button
                  type="button"
                  className="hydra-select-bar__start"
                  onClick={() => { setHydraMode(true); setHydraSel([]); }}
                >
                  {t('hero.artifacts.hydraPick', { defaultValue: '🐉 Выбрать легендарки для HydraNFT (до 10)' })}
                </button>
              ) : (
                <>
                  <div className="hydra-select-bar__count">
                    {t('hero.artifacts.hydraSelected', { count: hydraSel.length, max: HYDRA_MAX_SELECT, defaultValue: `Выбрано ${hydraSel.length} / ${HYDRA_MAX_SELECT}` })}
                  </div>
                  <div className="hydra-select-bar__actions">
                    <button type="button" className="hydra-select-bar__cancel" onClick={exitHydraMode} disabled={busyAction}>
                      {t('common.cancel', { defaultValue: 'Отмена' })}
                    </button>
                    <button
                      type="button"
                      className="hydra-select-bar__go"
                      disabled={hydraSel.length === 0 || busyAction}
                      onClick={() => setHydraConfirm('confirm')}
                    >
                      {t('hero.artifacts.hydraMint', { defaultValue: '🐉 На чеканку HydraNFT' })}
                    </button>
                  </div>
                </>
              )}
              {hydraMode && (
                <div className="hydra-select-bar__hint">
                  {t('hero.artifacts.hydraHint', { defaultValue: 'Отметь галочкой одетые и лежащие в инвентаре легендарки — они уйдут в Кузню на чеканку HydraNFT.' })}
                </div>
              )}
              {hydraMode && topKinds.length > 0 && (
                <div className="hydra-top-picker">
                  <span className="hydra-top-picker__label">{t('hero.artifacts.hydraTopLabel', { defaultValue: 'Сверху:' })}</span>
                  <button
                    type="button"
                    className={`hydra-top-picker__chip ${!activeTop ? 'hydra-top-picker__chip--on' : ''}`}
                    onClick={() => setHydraTop(null)}
                  >
                    {t('hero.artifacts.hydraTopAll', { defaultValue: 'Все' })}
                  </button>
                  {topKinds.map(([kind, n]) => (
                    <button
                      type="button"
                      key={kind}
                      className={`hydra-top-picker__chip ${activeTop === kind ? 'hydra-top-picker__chip--on' : ''}`}
                      onClick={() => setHydraTop(activeTop === kind ? null : kind)}
                    >
                      {kindName(kind)} <span className="hydra-top-picker__n">{n}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {freeInventory.length === 0 && (
            <div className="art-empty">{t('hero.artifacts.emptyInventory', { defaultValue: 'No artifacts in your inventory yet. Fight, shop or forge them.' })}</div>
          )}
          {topItems.length > 0 && (
            <div className="art-inv-group" key="__top">
              <div className="art-inv-group__title" style={{ color: rarityColor('legendary') }}>
                <span className="art-inv-group__dot" style={{ background: rarityColor('legendary') }} />
                ⬆ {kindName(activeTop)}
                <span className="art-inv-group__count">{topItems.length}</span>
              </div>
              <div className="art-grid">
                {topItems.map((inst) => (
                  <ArtifactCard
                    key={inst.instanceId}
                    art={inst}
                    catalog={catalog}
                    bonusStack={data.bonusStack}
                    t={t}
                    checkbox
                    selected={hydraSel.includes(inst.instanceId)}
                    onClick={() => toggleHydra(inst.instanceId)}
                  />
                ))}
              </div>
            </div>
          )}
          {groupOrder.map((g) => {
            const items = freeInventory.filter((inst) => groupOf(inst) === g && !topSet.has(inst.instanceId));
            if (items.length === 0) return null;
            // Within a rarity group, cluster identical artifacts together and
            // put the kind you own the MOST of first (Oleg 2026-09-04: «много
            // корон идут сначала в листе, потом скипетры и т.д.»). Sort key:
            // count of that kind desc → kind name (stable cluster).
            const keyOf = (inst) => inst.hydraNft ? (inst.gradation || inst.kind) : inst.kind;
            const countByKey = {};
            for (const it of items) { const k = keyOf(it); countByKey[k] = (countByKey[k] || 0) + 1; }
            items.sort((a, b) => {
              const ka = keyOf(a), kb = keyOf(b);
              const d = (countByKey[kb] || 0) - (countByKey[ka] || 0);
              if (d) return d;
              return ka < kb ? -1 : ka > kb ? 1 : 0;
            });
            const isHydraGroup = g === 'hydra';
            const groupColor = isHydraGroup ? rarityColor('legendary') : rarityColor(g);
            const groupLabel = isHydraGroup
              ? t('hero.artifacts.invGroupHydra', { defaultValue: '🐉 HydraNFT' })
              : t(`hero.artifacts.rarity.${g}`, { defaultValue: g });
            return (
              <div className="art-inv-group" key={g}>
                <div className="art-inv-group__title" style={{ color: groupColor }}>
                  <span className="art-inv-group__dot" style={{ background: groupColor }} />
                  {groupLabel}
                  <span className="art-inv-group__count">{items.length}</span>
                </div>
                <div className="art-grid">
                  {items.map((inst) => {
                    const selectable = isHydraSelectable(inst);
                    const checked = hydraSel.includes(inst.instanceId);
                    return (
                      <ArtifactCard
                        key={inst.instanceId}
                        art={inst}
                        catalog={catalog}
                        bonusStack={data.bonusStack}
                        t={t}
                        checkbox={hydraMode && selectable}
                        selected={hydraMode && checked}
                        disabled={hydraMode && !selectable}
                        onClick={hydraMode
                          ? (selectable ? () => toggleHydra(inst.instanceId) : undefined)
                          : () => setArtAction(inst)}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </>
        );
      })()}

      {/* ── Inventory artifact action sheet ─────────────────────── */}
      {artAction && (() => {
        const def = catalog[artAction.kind];
        const isHydra = !!artAction.hydraNft;
        // HydraNFT — уже выкованный NFT: одеть можно, но обратно в Кузню нельзя.
        const isLegendary = def?.rarity === 'legendary' && !isHydra;
        const equipable = def && !def.nonEquipable;
        const name = isHydra ? 'HydraNFT' : t(`artifactNames.${artAction.kind}`, { defaultValue: def?.name || artAction.kind });
        return (
          <div className="art-slot-popover" onClick={() => !busyAction && setArtAction(null)}>
            <div className="art-action-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="art-slot-popover__header">
                <strong>{name}</strong>
                <button className="art-slot-popover__close" onClick={() => setArtAction(null)}>✕</button>
              </div>
              {equipable && (
                <button
                  type="button"
                  className="art-action-sheet__btn"
                  disabled={busyAction}
                  onClick={() => doEquipToHero(artAction.instanceId)}
                >
                  {t('hero.artifacts.equipOnHero', { defaultValue: '🦸 Одеть на Героя' })}
                </button>
              )}
              {isLegendary && (
                <button
                  type="button"
                  className="art-action-sheet__btn art-action-sheet__btn--forge"
                  disabled={busyAction}
                  onClick={() => doTransferToForge(artAction.instanceId)}
                >
                  {t('hero.artifacts.toForge', { defaultValue: '⚒ Передать в Кузню (10000 голд)' })}
                </button>
              )}
              {!isLegendary && !isHydra && (
                <div className="art-action-sheet__note">
                  {t('hero.artifacts.onlyLegendaryForge', { defaultValue: 'В Кузню (HydraNFT) можно передать только легендарные артефакты.' })}
                </div>
              )}
              {isHydra && (
                <div className="art-action-sheet__note">
                  {t('hero.artifacts.hydraNftNote', { defaultValue: '🐉 HydraNFT — легендарный NFT-артефакт на 100% номинала. Одевается на героя как обычный артефакт.' })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── HydraNFT batch-transfer confirm / result popup ──────── */}
      {hydraConfirm && createPortal((
        <div className="hydra-modal-overlay" onClick={() => { if (!busyAction) setHydraConfirm(null); }}>
          <div className="hydra-confirm" onClick={(e) => e.stopPropagation()}>
            {hydraConfirm === 'confirm' ? (
              <>
                <div className="art-slot-popover__header">
                  <strong>{t('hero.artifacts.hydraConfirmTitle', { defaultValue: '🐉 Чеканка HydraNFT' })}</strong>
                  <button className="art-slot-popover__close" onClick={() => setHydraConfirm(null)}>✕</button>
                </div>
                <div className="hydra-confirm__body">
                  {t('hero.artifacts.hydraConfirmBody', {
                    count: hydraSel.length,
                    gold: hydraSel.length * 10000,
                    defaultValue: `Передать выбранные легендарки (${hydraSel.length} шт.) на чеканку HydraNFT? Одетые будут сняты и уйдут в Кузню. Стоимость переноса: ${hydraSel.length * 10000} золота.`,
                  })}
                </div>
                <div className="hydra-confirm__actions">
                  <button type="button" className="hydra-select-bar__cancel" disabled={busyAction} onClick={() => setHydraConfirm(null)}>
                    {t('common.cancel', { defaultValue: 'Отмена' })}
                  </button>
                  <button type="button" className="hydra-select-bar__go" disabled={busyAction || hydraSel.length === 0} onClick={doHydraBatch}>
                    {t('hero.artifacts.hydraConfirmYes', { defaultValue: '✅ Согласен, чеканить' })}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="art-slot-popover__header">
                  <strong>{t('hero.artifacts.hydraDoneTitle', { defaultValue: '🐉 Передано в Кузню' })}</strong>
                  <button className="art-slot-popover__close" onClick={() => setHydraConfirm(null)}>✕</button>
                </div>
                <div className="hydra-confirm__body">
                  {t('hero.artifacts.hydraDoneBody', {
                    count: hydraConfirm.done,
                    defaultValue: `Легендарок передано в Кузню: ${hydraConfirm.done}. Открой вкладку «Кузня» → HydraNFT, чтобы завершить чеканку.`,
                  })}
                </div>
                <div className="hydra-confirm__actions">
                  <button type="button" className="hydra-select-bar__go" onClick={() => setHydraConfirm(null)}>
                    {t('hero.artifacts.forgeModalOk', { defaultValue: 'OK' })}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ), document.body)}

      {/* ── Tab: Shop ─────────────────────────────────────────── */}
      {activeTab === 'shop' && (
        <div className="art-shop">
          <div className="art-shop__filters">
            {['all', 'common', 'uncommon', 'rare', 'epic'].map((r) => (
              <button
                key={r}
                className={`art-shop__filter ${shopFilter === r ? 'art-shop__filter--active' : ''}`}
                style={{ borderColor: r === 'all' ? '#666' : rarityColor(r) }}
                onClick={() => setShopFilter(r)}
              >{r === 'all' ? t('hero.artifacts.filterAll') : t(`hero.artifacts.rarity.${r}`, { defaultValue: r })}</button>
            ))}
          </div>
          <div className="art-grid">
            {data.shop
              .filter((it) => shopFilter === 'all' || catalog[it.kind]?.rarity === shopFilter)
              .map((it) => {
                const price = it.price || {};
                const resLines = Object.entries(price.resources || {})
                  .filter(([, v]) => v > 0)
                  .map(([k, v]) => `${formatNumber(v)} ${k}`)
                  .join(' · ');
                return (
                  <ArtifactCard
                    key={it.kind}
                    art={{ instanceId: it.kind, kind: it.kind }}
                    catalog={catalog}
                    onAction={() => doBuy(it.kind)}
                    actionLabel={t('hero.artifacts.buyBtn', { price: (price.ton || 0) > 0 ? `${price.ton} GRAM${resLines ? ' + ' + resLines : ''}` : resLines })}
                    actionDisabled={busyAction}
                    bonusStack={data.bonusStack}
                    t={t}
                  />
                );
              })}
          </div>
        </div>
      )}

      {/* ── Tab: Forge ────────────────────────────────────────── */}
      {activeTab === 'forge' && (() => {
        const selRarities = forgeSelection
          .map((id) => catalog[invByInst.get(id)?.kind]?.rarity)
          .filter(Boolean);
        const uniqRarities = [...new Set(selRarities)];
        const mixed = uniqRarities.length > 1;
        const activeRarity = uniqRarities[0] || null;
        const rarityLabel = activeRarity
          ? t(`hero.artifacts.rarity.${activeRarity}`, { defaultValue: activeRarity })
          : null;
        // Show the fusion success chance up front so no one is surprised
        // when inputs burn on a failure (tester feedback 2026-05-04
        // "шанс слома — у меня все 100%, ни разу не увидел слом").
        const rates = data.forgeRates || { enabled: false };
        const rateFor = activeRarity && rates.enabled && typeof rates[activeRarity] === 'number'
          ? rates[activeRarity]
          : null;
        const ratePct = rateFor != null ? Math.round(rateFor * 100) : null;
        return (
        <div className="art-forge">
          {forgeResult && (
            <ForgeResultBanner result={forgeResult} onClose={closeForgeResult} t={t} />
          )}
          <div className="art-forge__hint">
            {t('hero.artifacts.forgeHint')}
          </div>
          {rates.enabled && (
            <div className="art-forge__rates" style={{
              background: 'rgba(0,0,0,0.25)',
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: 8,
              padding: '8px 10px',
              margin: '8px 0',
              fontSize: 12,
              lineHeight: 1.5,
            }}>
              <div style={{ opacity: 0.85, marginBottom: 4 }}>
                {t('hero.artifacts.forgeRatesTitle', {
                  defaultValue: 'Шанс успешного объединения:',
                })}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <span><span style={{ color: rarityColor('common') }}>●</span> → {Math.round((rates.common ?? 1) * 100)}%</span>
                <span><span style={{ color: rarityColor('uncommon') }}>●</span> → {Math.round((rates.uncommon ?? 1) * 100)}%</span>
                <span><span style={{ color: rarityColor('rare') }}>●</span> → {Math.round((rates.rare ?? 1) * 100)}%</span>
                <span><span style={{ color: rarityColor('epic') }}>●</span> → {Math.round((rates.epic ?? 1) * 100)}%</span>
              </div>
              <div style={{ opacity: 0.7, marginTop: 4, fontSize: 11 }}>
                {t('hero.artifacts.forgeRatesNote', {
                  defaultValue: 'При неудаче все материалы сгорают без результата.',
                })}
              </div>
            </div>
          )}
          {(() => {
            // ── Сплавить всё ── one button per forgeable rarity. Counts only
            // free (unequipped), non-prize artifacts so the number matches what
            // the batch endpoint will actually consume.
            const forgeable = ['common', 'uncommon', 'rare', 'epic'];
            const byRarity = {};
            for (const i of freeInventory) {
              const cfg = catalog[i.kind];
              if (!cfg || cfg.nonEquipable || cfg.giftPrize) continue;
              const r = cfg.rarity;
              if (!forgeable.includes(r)) continue;
              byRarity[r] = (byRarity[r] || 0) + 1;
            }
            const rows = forgeable
              .map((r) => ({ r, batches: Math.floor((byRarity[r] || 0) / 3), have: byRarity[r] || 0 }))
              .filter((x) => x.batches > 0);
            if (rows.length === 0) return null;
            return (
              <div className="art-forge__all" style={{
                margin: '8px 0',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid rgba(90,168,255,0.30)',
                background: 'rgba(90,168,255,0.08)',
              }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>
                  {t('hero.artifacts.forgeAllTitle', { defaultValue: 'Сплавить всё' })}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {rows.map(({ r, batches, have }) => {
                    const rLabel = t(`hero.artifacts.rarity.${r}`, { defaultValue: r });
                    return (
                      <button
                        key={r}
                        type="button"
                        className={`art-forge__btn${busyAction ? ' art-forge__btn--inactive' : ''}`}
                        disabled={busyAction}
                        onClick={() => doForgeAll(r, batches)}
                        style={{ borderColor: rarityColor(r) }}
                      >
                        <span style={{ color: rarityColor(r) }}>●</span>{' '}
                        {rLabel} ×{have}
                        <span style={{ opacity: 0.75, marginLeft: 6 }}>→ {batches}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="art-forge__hint-line" style={{ marginTop: 6 }}>
                  {t('hero.artifacts.forgeAllNote', { defaultValue: 'Сплавит сразу по 3 одинаковой редкости. Остаток (меньше 3) останется в инвентаре.' })}
                </div>
              </div>
            );
          })()}
          {(() => {
            const legendaries = freeInventory.filter((i) => catalog[i.kind]?.rarity === 'legendary');
            if (legendaries.length < 1) return null;
            const selCount = burnSelection.length;
            const burnReady = selCount === 3;
            // MELT-SWITCH 12.12: ставки и режим переплавки приходят с сервера.
            const meltOff = data?.melt?.mode === 'off';
            const meltReady = !meltOff && selCount >= 1;
            const MELT = data?.melt?.per || { gold: 25000, food: 20000, wood: 12000, ore: 8000 };
            const total = { gold: MELT.gold * selCount, food: MELT.food * selCount, wood: MELT.wood * selCount, ore: MELT.ore * selCount };
            return (
              <div className="art-forge__burn" style={{
                margin: '12px 0',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid rgba(255,168,58,0.35)',
                background: 'rgba(255,168,58,0.08)',
              }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('hero.artifacts.burnTitle', { defaultValue: 'Легендарные артефакты' })}</div>
                <div style={{ fontSize: 12, opacity: 0.85, marginBottom: 8 }}>
                  {meltOff ? t('hero.artifacts.meltOffHint') : t('hero.artifacts.legendaryActionsHint', { defaultValue: 'Выбери легендарки. 3 → реролл в новую легендарку, либо переплавь любое число в ресурсы.' })}
                </div>
                {meltReady && (
                  <div style={{ fontSize: 12, marginBottom: 8, color: '#ffd27a' }}>
                    {t('hero.artifacts.meltPreview', { defaultValue: 'Переплавка даст' })}: +{total.gold} 🪙  +{total.food} 🍖  +{total.wood} 🪵  +{total.ore} ⛏️
                  </div>
                )}
                <div className="art-forge__selected" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <strong>{t('hero.artifacts.burnSelected', { count: selCount })}</strong>
                  {!meltOff && <button
                    type="button"
                    className={`art-forge__btn${meltReady && !busyAction ? '' : ' art-forge__btn--inactive'}`}
                    disabled={!meltReady || busyAction}
                    onClick={doMeltLegendary}
                  >
                    {t('hero.artifacts.meltBtn', { defaultValue: '🔥 Переплавить в ресурсы' })}
                  </button>}
                  <button
                    type="button"
                    className={`art-forge__btn${burnReady && !busyAction ? '' : ' art-forge__btn--inactive'}`}
                    disabled={!burnReady || busyAction}
                    onClick={doBurnLegendary}
                  >
                    {t('hero.artifacts.burnBtn', { defaultValue: 'Реролл 3 → 1' })}
                  </button>
                </div>
                <div className="art-grid" style={{ marginTop: 8 }}>
                  {legendaries.map((inst) => (
                    <ArtifactCard
                      key={inst.instanceId}
                      art={inst}
                      catalog={catalog}
                      small
                      selected={burnSelection.includes(inst.instanceId)}
                      t={t}
                      onClick={() => toggleBurn(inst.instanceId)}
                    />
                  ))}
                </div>
              </div>
            );
          })()}
          {(() => {
            // Disabled-button UX: until 14.05 the button just dimmed to 0.4
            // opacity when length<3 and silently swallowed taps on mobile,
            // which players read as "selection vanished, UI is frozen"
            // (Den 14.05 screenshot). Now: button gets a clearly distinct
            // gray look in the disabled state, and an inline hint line
            // tells the player exactly what's missing.
            const ready = forgeSelection.length === 3 && !mixed;
            const remaining = Math.max(0, 3 - forgeSelection.length);
            let hintText = '';
            if (mixed) hintText = t('hero.artifacts.forgeNeed5Same');
            else if (forgeSelection.length === 0) hintText = t('hero.artifacts.forgeHintPick3', { defaultValue: 'Выбери 3 артефакта одной редкости' });
            else if (remaining > 0) hintText = t('hero.artifacts.forgeHintRemaining', { count: remaining, defaultValue: `Нужно ещё ${remaining}` });
            return (
              <>
                <div className="art-forge__selected">
                  <strong>
                    {t('hero.artifacts.forgeSelected', { count: forgeSelection.length })}
                    {rarityLabel && (
                      <span
                        className="art-forge__rarity"
                        style={{ color: rarityColor(activeRarity) }}
                      > · {rarityLabel}</span>
                    )}
                    {ratePct != null && (
                      <span
                        className="art-forge__chance"
                        style={{
                          marginLeft: 8,
                          color: ratePct >= 85 ? '#5ad663' : ratePct >= 60 ? '#ffa83a' : '#ff6a6a',
                          fontWeight: 600,
                        }}
                      >· {ratePct}%</span>
                    )}
                  </strong>
                  <button
                    type="button"
                    className={`art-forge__btn${ready && !busyAction ? '' : ' art-forge__btn--inactive'}`}
                    disabled={!ready || busyAction}
                    onClick={doForge}
                  >
                    {t('hero.artifacts.forgeBtn')}
                  </button>
                </div>
                {!ready && hintText && (
                  <div className="art-forge__hint-line">
                    {hintText}
                  </div>
                )}
              </>
            );
          })()}
          <div className="art-grid">
            {freeInventory
              .filter((i) => {
                const cfg = catalog[i.kind];
                if (cfg?.nonEquipable || cfg?.giftPrize) return false;
                const r = cfg?.rarity;
                return r && RARITY_ORDER.indexOf(r) < RARITY_ORDER.length - 1;
              })
              .map((inst) => {
                const selected = forgeSelection.includes(inst.instanceId);
                const r = catalog[inst.kind]?.rarity;
                const dimmed = !!activeRarity && r !== activeRarity && !selected;
                return (
                  <div key={inst.instanceId} style={{ opacity: dimmed ? 0.4 : 1 }}>
                    <ArtifactCard
                      art={inst}
                      catalog={catalog}
                      small
                      selected={selected}
                      t={t}
                      onClick={() => toggleForge(inst.instanceId)}
                    />
                  </div>
                );
              })}
          </div>
        </div>
        );
      })()}

      {/* ── Tab: Sets ─────────────────────────────────────────── */}
      {activeTab === 'sets' && (
        <div className="art-sets">
          {/* Full Kit — big reward for fully equipping ONE hero */}
          {fullKit && (
            <div className={`art-set art-set--fullkit ${fullKit.activeTier ? 'art-set--active' : ''}`}>
              <div className="art-set__header">
                <strong>⚜ {t('hero.artifacts.fullKitTitle', { defaultValue: 'Full Kit' })}</strong>
                <span className="art-set__pieces">{fullKit.filled}/12</span>
              </div>
              <div className="art-set__desc">
                {t('hero.artifacts.fullKitDesc', { defaultValue: 'Fully equip ONE hero — the more slots filled on a single hero, the bigger the standalone bonus. Only your best-equipped hero counts.' })}
              </div>
              {(fullKit.tiers || []).map((tier, i) => (
                <div key={i} className={`art-set__stage ${fullKit.filled >= tier.pieces ? 'art-set__stage--on' : ''}`}>
                  <span className="art-set__stage-req">{tier.pieces}/12 ·</span>
                  {tier.bonuses.map((b, j) => (
                    <span key={j} className="art-set__stage-bonus">
                      +{b.value}% {t('hero.effects.' + b.type, { defaultValue: b.type })}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}
          {activeSets.length === 0 && (
            <div className="art-empty">{t('hero.artifacts.noSets', { defaultValue: 'No set progress yet.' })}</div>
          )}
          {Object.entries(sets).map(([setId, s]) => (
            <div key={setId} className={`art-set ${s.activeStage ? 'art-set--active' : ''}`}>
              <div className="art-set__header">
                <strong>{s.name}</strong>
                <span className="art-set__pieces">{s.pieces} pcs</span>
              </div>
              <div className="art-set__desc">{s.description}</div>
              {s.stages.map((stage, i) => (
                <div key={i} className={`art-set__stage ${s.pieces >= stage.pieces ? 'art-set__stage--on' : ''}`}>
                  <span className="art-set__stage-req">{stage.pieces} pcs ·</span>
                  {stage.bonuses.map((b, j) => (
                    <span key={j} className="art-set__stage-bonus">
                      +{b.value}% {t('hero.effects.' + b.type, { defaultValue: b.type })}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

    </div>
  );
}

// Inline result banner shown at the top of the forge tab. Replaces the
// previous centred modal which stole focus from the "Combine" button and
// caused Telegram WebView to auto-scroll to the top of the tab whenever
// it closed (Lulu 2026-05-13). Successful forges auto-dismiss after a
// short delay so a streak of 100% common→uncommon merges feels seamless;
// failures and errors stay until the player explicitly closes them.
function ForgeResultBanner({ result, onClose, t }) {
  // Auto-dismiss successful forges. Failures, network errors and
  // "unknown response" need the player's attention so they stay open.
  useEffect(() => {
    if (result.kind !== 'success' && result.kind !== 'batch') return;
    const timer = setTimeout(onClose, result.kind === 'batch' ? 4000 : 2500);
    return () => clearTimeout(timer);
  }, [result, onClose]);

  const titleKey = result.kind === 'success' ? 'hero.artifacts.forgeModalSuccessTitle'
    : result.kind === 'batch'                ? 'hero.artifacts.forgeAllTitle'
    : result.kind === 'fail'                 ? 'hero.artifacts.forgeModalFailTitle'
    : result.kind === 'unknown'              ? 'hero.artifacts.forgeModalUnknownTitle'
    : 'hero.artifacts.forgeModalErrorTitle';
  const accent = result.kind === 'success' ? '#5ad663'
    : result.kind === 'batch'              ? (result.accent || '#5ad663')
    : result.kind === 'fail'               ? '#d65a5a'
    : '#d6a85a';

  let body;
  if (result.kind === 'batch') {
    body = result.message;
  } else if (result.kind === 'success') {
    body = t('hero.artifacts.forgeModalSuccessBody', {
      defaultValue: 'You received {name} ({rarity}).',
      name: result.name,
      rarity: result.rarity,
    });
  } else if (result.kind === 'fail') {
    body = t('hero.artifacts.forgeModalFailBody', {
      defaultValue: 'Materials were consumed{rate}. Better luck next time.',
      rate: result.ratePct != null ? ` (${result.ratePct}%)` : '',
    });
  } else if (result.kind === 'unknown') {
    body = t('hero.artifacts.forgeModalUnknownBody', {
      defaultValue: 'Server returned an unexpected response. Please reopen the forge to verify.',
    });
  } else {
    body = result.possiblyBurned
      ? t('hero.artifacts.forgeModalNetworkBody', {
          defaultValue: 'Connection dropped. Materials may have been consumed and the result is in your inventory — reopen the forge to check. If something looks wrong, contact support.',
        })
      : (result.message || t('hero.artifacts.forgeModalErrorBody', { defaultValue: 'Forge failed.' }));
  }

  return (
    <div className="art-forge-banner" style={{ borderColor: accent }}>
      <div className="art-forge-banner__content">
        <div className="art-forge-banner__title" style={{ color: accent }}>
          {t(titleKey, {
            defaultValue:
              result.kind === 'success' ? 'Forge succeeded'
              : result.kind === 'batch' ? 'Сплавить всё'
              : result.kind === 'fail' ? 'Forge failed'
              : result.kind === 'unknown' ? 'Unexpected response'
              : 'Forge error',
          })}
        </div>
        <div className="art-forge-banner__body">{body}</div>
      </div>
      <button
        type="button"
        className="art-forge-banner__close"
        onClick={onClose}
        aria-label={t('hero.artifacts.forgeModalOk', { defaultValue: 'OK' })}
      >
        ✕
      </button>
    </div>
  );
}
