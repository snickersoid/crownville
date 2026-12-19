import { useState, useEffect } from 'react';
import { formatNumber, formatTime } from '../utils';
import { getServerNow } from '../hooks/useGame';
import { ResIcon, UiIcon } from '../contexts/UiIconsContext';
import SpeedupDialog, { SpeedupButton } from './SpeedupDialog';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n/index.jsx';
import { tTechName, tTechDesc } from '../i18n/translate.js';
import GameIcon from './GameIcon';

const BRANCH_ICONS = {
  general: '/uploads/research_efficient_extraction.png',
  food: '/uploads/research_farming_basics.png',
  wood: '/uploads/research_logging_basics.png',
  ore: '/uploads/research_mining_basics.png',
  trade: '/uploads/research_trade_routes.png',
  construction: '/uploads/research_construction.png',
  science: '/uploads/research_scientific_method.png',
  population: '/uploads/research_population_growth.png',
  infantry: '/uploads/research_swords_shields.png',
  archers: '/uploads/research_composite_bows.png',
  cavalry: '/uploads/research_war_horses.png',
  catapults: '/uploads/research_siege_engineering.png',
  fortifications: '/uploads/research_stone_walls.png',
  tactics: '/uploads/research_scouting.png',
  fortress: '/uploads/research_fortress_armor.png',
};

const EFFECT_LABEL_KEYS = {
  food_production_pct: 'hero.effects.food_production_pct',
  wood_production_pct: 'hero.effects.wood_production_pct',
  ore_production_pct: 'hero.effects.ore_production_pct',
  all_production_pct: 'hero.effects.all_production_pct',
  food_per_worker_pct: 'hero.effects.food_per_worker_pct',
  food_speed_pct: 'hero.effects.food_production_pct',
  mill_max_workers: 'research.effect.mill_max_workers',
  wood_per_worker_pct: 'hero.effects.wood_per_worker_pct',
  wood_speed_pct: 'hero.effects.wood_production_pct',
  sawmill_max_workers: 'research.effect.sawmill_max_workers',
  ore_per_worker_pct: 'hero.effects.ore_per_worker_pct',
  ore_speed_pct: 'hero.effects.ore_production_pct',
  mine_max_workers: 'research.effect.mine_max_workers',
  market_commission_reduce: 'hero.effects.market_commission_reduce',
  trade_volume_pct: 'research.effect.trade_volume_pct',
  construction_speed_pct: 'hero.effects.construction_speed_pct',
  upgrade_cost_reduce_pct: 'research.effect.upgrade_cost_reduce_pct',
  research_speed_pct: 'research.effect.research_speed_pct',
  pop_growth_pct: 'research.effect.pop_growth_pct',
  pop_max_pct: 'research.effect.pop_max_pct',
  all_troops_atk_pct: 'hero.effects.all_troops_atk_pct',
  all_troops_def_pct: 'hero.effects.all_troops_def_pct',
  all_troops_hp_pct: 'research.effect.all_troops_hp_pct',
  infantry_atk_pct: 'hero.effects.infantry_atk_pct',
  infantry_def_pct: 'hero.effects.infantry_def_pct',
  infantry_hp_pct: 'research.effect.infantry_hp_pct',
  archers_atk_pct: 'hero.effects.archers_atk_pct',
  archers_def_pct: 'hero.effects.archers_def_pct',
  archers_hp_pct: 'research.effect.archers_hp_pct',
  cavalry_atk_pct: 'hero.effects.cavalry_atk_pct',
  cavalry_def_pct: 'hero.effects.cavalry_def_pct',
  cavalry_hp_pct: 'research.effect.cavalry_hp_pct',
  catapults_atk_pct: 'hero.effects.catapults_atk_pct',
  catapults_def_pct: 'hero.effects.catapults_def_pct',
  catapults_hp_pct: 'research.effect.catapults_hp_pct',
  building_hp_pct: 'hero.effects.building_hp_pct',
  building_def_pct: 'hero.effects.building_def_pct',
  fortress_moat_slow_pct: 'research.effect.fortress_moat_slow_pct',
  fortress_spike_dps_pct: 'research.effect.fortress_spike_dps_pct',
  fortress_tower_dmg_pct: 'research.effect.fortress_tower_dmg_pct',
  fortress_log_dmg_pct: 'research.effect.fortress_log_dmg_pct',
  fortress_armor_pct: 'research.effect.fortress_armor_pct',
  march_speed_pct: 'research.effect.march_speed_pct',
  scouting_level: 'research.effect.scouting_level',
  hero_boost_harvest_mastery: 'research.effect.hero_boost',
  hero_boost_lumber_mastery: 'research.effect.hero_boost',
  hero_boost_mining_mastery: 'research.effect.hero_boost',
  hero_boost_gold_mastery: 'research.effect.hero_boost',
  hero_boost_stewards_legacy: 'research.effect.hero_boost',
  hero_boost_infantry_doctrine: 'research.effect.hero_boost',
  hero_boost_cavalry_doctrine: 'research.effect.hero_boost',
  hero_boost_grand_strategy: 'research.effect.hero_boost',
  hero_boost_artifact_lore: 'research.effect.hero_boost_slots',
  hero_boost_runesmithing: 'research.effect.hero_boost',
};

function effectUnit(type) {
  if (type.endsWith('_pct') || type.includes('_reduce')) return '%';
  if (type === 'scouting_level') return '';
  if (type === 'hero_boost_artifact_lore') return '';
  // Heroic-research boosts are multiplicative percentages (+X% to all
  // effects of the linked hero / artifact set).
  if (type.startsWith('hero_boost_')) return '%';
  return '';
}

// Визуальное согласование с добычей зданий: серверный ответ /state делит
// показываемую добычу зданий на VISUAL_PROD_DISPLAY_DIV (server/routes/game.js).
// Задача Олега 2026-08-26 «подтяни к этим цифрам исследования и героев» — числа
// эффектов ДОБЫЧИ в панели исследований показываем в том же уменьшенном масштабе.
// Только визуально: реальный игровой эффект (research.js) НЕ меняется.
const VISUAL_PROD_EFFECT_DIV = 10;
const PROD_EFFECT_TYPES = new Set([
  'food_production_pct', 'wood_production_pct', 'ore_production_pct', 'gold_production_pct', 'all_production_pct',
  'food_per_worker_pct', 'wood_per_worker_pct', 'ore_per_worker_pct', 'gold_per_worker_pct',
  'food_speed_pct', 'wood_speed_pct', 'ore_speed_pct', 'gold_speed_pct',
]);
function visualEffectVal(type, val) {
  if (val == null) return val;
  if (VISUAL_PROD_EFFECT_DIV !== 1 && PROD_EFFECT_TYPES.has(type)) {
    return Math.round((Number(val) / VISUAL_PROD_EFFECT_DIV) * 100) / 100;
  }
  return val;
}

function formatEffectValue(type, val, t) {
  if (type === 'hero_boost_artifact_lore') {
    const shift = Math.min(5, Math.floor(Number(val) / 10));
    return t('research.effect.artifact_lore_reduction', { n: shift });
  }
  const unit = effectUnit(type);
  const dv = visualEffectVal(type, val);
  const prefix = isFlat(type) ? '+' : (type.startsWith('hero_boost_') ? '+' : '');
  return `${prefix}${dv}${unit}`;
}

function isFlat(type) {
  return type.includes('max_workers') || type === 'scouting_level';
}

function TechIcon({ tech, size = 32 }) {
  if (tech.icon && (tech.icon.startsWith('/uploads/') || tech.icon.startsWith('http'))) {
    return <img src={tech.icon} alt={tech.id} style={{ width: size, height: size, objectFit: 'contain', borderRadius: 4 }} />;
  }
  const brIcon = BRANCH_ICONS[tech.branch];
  if (brIcon) return <GameIcon icon={brIcon} size={size} />;
  return <span style={{ fontSize: size * 0.7 }}>📋</span>;
}


export default function ResearchPanel({
  buildingType, researchTree, research, researchSlots, activeResearch,
  slotCosts, tons, resources, allBuildings, onStartResearch, onBoostResearch, onBuySlot, onClose, onOpenBuilding,
  inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, goldPerTon,
}) {
  const { t } = useT();
  const [selectedBranch, setSelectedBranch] = useState(null);
  const [selectedTech, setSelectedTech] = useState(null);
  const [now, setNow] = useState(getServerNow());
  const [tonConfirm, setTonConfirm] = useState(null);
  const [slotPayWith, setSlotPayWith] = useState('ton'); // слот можно оплатить GRAM или золотом по курсу

  useEffect(() => {
    const iv = setInterval(() => setNow(getServerNow()), 1000);
    return () => clearInterval(iv);
  }, []);

  if (!researchTree) return null;

  const techs = Object.values(researchTree).filter((item) => item.building === buildingType);
  const branches = [...new Set(techs.map((item) => item.branch))];

  const currentSlots = researchSlots?.[buildingType] || 1;
  const activeCount = activeResearch?.[buildingType] || 0;

  const activeTechs = techs.filter((tech) => research[tech.id]?.researching);

  if (selectedTech) {
    const tech = researchTree[selectedTech];
    if (!tech) { setSelectedTech(null); return null; }
    return (
      <TechDetail
        tech={tech}
        research={research}
        now={now}
        tons={tons}
        resources={resources}
        allBuildings={allBuildings}
        researchSlots={researchSlots}
        activeCount={activeCount}
        researchTree={researchTree}
        onStart={(pw) => onStartResearch(tech.id, pw)}
        onBoost={() => onBoostResearch(tech.id)}
        onBack={() => setSelectedTech(null)}
        onSelectTech={(id) => setSelectedTech(id)}
        onOpenBuilding={onOpenBuilding}
        inventory={inventory}
        itemConfig={itemConfig}
        onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
        goldPerTon={goldPerTon}
      />
    );
  }

  return (
    <div className="research-panel">
      <div className="research-panel__header">
        <h3>
          <GameIcon icon={buildingType === 'laboratory' ? '/uploads/icon_nav_lab.png' : '/uploads/icon_nav_forge.png'} size={24} />
          {' '}{buildingType === 'laboratory' ? t('bld.lab') : t('bld.forge')}
        </h3>
        <button className="build-panel__close" onClick={onClose}>✕</button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 12px', margin: '2px 0 8px', borderRadius: 8, background: 'rgba(120,150,220,0.12)', border: '1px solid rgba(120,150,220,0.3)', fontSize: 13 }}>
        <span style={{ opacity: 0.85 }}>{t('resx.speedupAvailable')}</span>
        <b style={{ fontVariantNumeric: 'tabular-nums' }}>{speedupTimeSec > 0 ? formatTime(speedupTimeSec, t) : '—'}</b>
      </div>

      {/* Active researches */}
      {activeTechs.length > 0 && (
        <div className="research-panel__active">
          {activeTechs.map((tech) => {
            const st = research[tech.id];
            const remaining = Math.max(0, (st.finishAt || 0) - now);
            const total = (st.finishAt || 0) - (st.startedAt || 0);
            const pct = total > 0 ? Math.min(100, Math.round((1 - remaining / total) * 100)) : 100;
            return (
              <div key={tech.id} className="research-panel__active-item" onClick={() => setSelectedTech(tech.id)}>
                <div className="research-panel__active-name">{tTechName(tech, t)} {t('common.level')}{(st.level || 0) + 1}</div>
                <div className="uni-progress__bar" style={{ marginBottom: 4 }}>
                  <div className="uni-progress__fill" style={{ width: pct + '%' }} />
                </div>
                <div className="research-panel__active-time">⏱ {formatTime(remaining, t)}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Slots info */}
      <div className="research-panel__slots-info">
        {t('research.slots')} {activeCount}/{currentSlots}
        {currentSlots < 3 && (() => {
          const nextCost = slotCosts?.[currentSlots + 1];
          const tonCost = nextCost?.ton || 0;
          const goldCost = nextCost?.gold || 0;
          const foodCost = nextCost?.food || 0;
          const goldRate = goldPerTon?.rate || 10_000_000;
          // Золотой эквивалент GRAM-цены + прочие ресурсные части слота
          const goldTonCost = tonCost > 0 ? Math.ceil(tonCost * goldRate) : 0;
          const goldPayTotal = goldCost + goldTonCost;
          const payGold = tonCost > 0 && slotPayWith === 'gold';
          const hasFood = (resources?.food || 0) >= foodCost;
          const hasTon = (tons || 0) >= tonCost;
          const hasGoldTon = (resources?.gold || 0) >= goldPayTotal;
          const hasGoldBase = (resources?.gold || 0) >= goldCost;
          const canAfford = hasFood && (payGold ? hasGoldTon : (hasTon && hasGoldBase));
          return (
            <div className="research-panel__slot-buy">
              {tonCost > 0 && (
                <div className="hero-pay-choice__opts research-panel__slot-pay">
                  <button
                    className={`hero-pay-opt ${slotPayWith === 'ton' ? 'is-active' : ''} ${!hasTon ? 'not-enough' : ''}`}
                    onClick={() => setSlotPayWith('ton')}
                  >
                    <span className="hero-pay-opt__icon"><UiIcon id="currency_ton" size={14} /></span>
                    <span className="hero-pay-opt__val">{tonCost} GRAM</span>
                  </button>
                  <button
                    className={`hero-pay-opt ${slotPayWith === 'gold' ? 'is-active' : ''} ${!hasGoldTon ? 'not-enough' : ''}`}
                    onClick={() => setSlotPayWith('gold')}
                  >
                    <span className="hero-pay-opt__icon">🪙</span>
                    <span className="hero-pay-opt__val">{formatNumber(goldTonCost)}</span>
                  </button>
                </div>
              )}
              <button
                className={`research-panel__buy-slot ${canAfford ? '' : 'research-panel__buy-slot--disabled'}`}
                onClick={() => {
                  if (!canAfford) return;
                  if (payGold) {
                    onBuySlot(buildingType, 'gold');
                    return;
                  }
                  const resCostParts = [];
                  if (goldCost > 0) resCostParts.push(`Gold ${goldCost.toLocaleString()}`);
                  if (foodCost > 0) resCostParts.push(`Food ${foodCost.toLocaleString()}`);
                  setTonConfirm({
                    title: t('tonConfirm.buyTitle'),
                    desc: t('research.addSlot') + (resCostParts.length ? `\n+ ${resCostParts.join(' + ')}` : ''),
                    cost: tonCost,
                    action: () => onBuySlot(buildingType, 'ton'),
                  });
                }}
              >
                {t('research.addSlot')} {payGold
                  ? <>(<ResIcon res="gold" size={14} />{formatNumber(goldPayTotal)}{foodCost > 0 ? <>{' + '}<ResIcon res="food" size={14} />{(foodCost/1000).toFixed(0)}k</> : ''})</>
                  : <>({tonCost || '?'} GRAM{goldCost > 0 ? <>{' + '}<ResIcon res="gold" size={14} />{(goldCost/1000).toFixed(0)}k</> : ''}{foodCost > 0 ? <>{' + '}<ResIcon res="food" size={14} />{(foodCost/1000).toFixed(0)}k</> : ''})</>}
              </button>
            </div>
          );
        })()}
      </div>

      {/* Branch tabs */}
      <div className="research-panel__branches">
        {branches.map((br) => (
          <button
            key={br}
            className={`research-panel__branch-btn ${selectedBranch === br ? 'research-panel__branch-btn--active' : ''}`}
            onClick={() => setSelectedBranch(selectedBranch === br ? null : br)}
          >
            <GameIcon icon={BRANCH_ICONS[br] || '📋'} size={18} />
            <span>{t('research.branches.' + br)}</span>
          </button>
        ))}
      </div>

      {/* Tech list */}
      <div className="research-panel__list">
        {techs
          .filter((tech) => !selectedBranch || tech.branch === selectedBranch)
          .map((tech) => {
            const st = research[tech.id] || {};
            const level = st.level || 0;
            const maxed = level >= tech.maxLevel;
            const researching = st.researching;

            let statusClass = 'research-panel__tech--locked';
            if (maxed) statusClass = 'research-panel__tech--maxed';
            else if (researching) statusClass = 'research-panel__tech--active';
            else if (level > 0) statusClass = 'research-panel__tech--partial';
            else {
              const prereqOk = tech.requires.every((r) => (research[r.id]?.level || 0) >= r.minLevel);
              const bldg = allBuildings.find((b) => b.type === tech.building);
              const bldgOk = bldg && (bldg.level || 1) >= tech.requiredBuildingLevel;
              if (prereqOk && bldgOk) statusClass = 'research-panel__tech--available';
            }

            return (
              <div
                key={tech.id}
                className={`research-panel__tech ${statusClass}`}
                onClick={() => setSelectedTech(tech.id)}
              >
                <div className="research-panel__tech-icon"><TechIcon tech={tech} size={32} /></div>
                <div className="research-panel__tech-info">
                  <div className="research-panel__tech-name">{tTechName(tech, t)}</div>
                  <div className="research-panel__tech-level">
                    {maxed ? t('research.maxLevel') : researching ? t('research.researching') : `${t('common.level')} ${level}/${tech.maxLevel}`}
                  </div>
                </div>
                <div className="research-panel__tech-bar-wrap">
                  <div className="research-panel__tech-bar">
                    <div className="research-panel__tech-bar-fill" style={{ width: `${(level / tech.maxLevel) * 100}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
    </div>
  );
}

function TechDetail({ tech, research, now, tons, resources, allBuildings, researchSlots, activeCount, researchTree, onStart, onBoost, onBack, onSelectTech, onOpenBuilding, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, goldPerTon }) {
  const { t } = useT();
  const [showSpeedup, setShowSpeedup] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const [payWith, setPayWith] = useState('ton'); // GRAM-priced research payable in gold (dynamic market rate)
  const st = research[tech.id] || {};
  const level = st.level || 0;
  const maxed = level >= tech.maxLevel;
  const researching = st.researching;
  const remaining = researching ? Math.max(0, (st.finishAt || 0) - now) : 0;
  const total = researching ? ((st.finishAt || 0) - (st.startedAt || 0)) : 0;
  const pct = total > 0 ? Math.min(100, Math.round((1 - remaining / total) * 100)) : 0;

  const nextLevel = level + 1;
  const cost = !maxed && tech.costs[level] ? tech.costs[level] : null;
  const techTonCost = cost?.ton || 0;
  const goldRate = goldPerTon?.rate || 10_000_000;
  const techGoldTonCost = techTonCost > 0 ? Math.ceil(techTonCost * goldRate) : 0;
  const currentVal = level > 0 ? tech.effect.values[level - 1] : 0;
  const nextVal = !maxed ? tech.effect.values[level] : null;
  const fmtCurrent = formatEffectValue(tech.effect.type, currentVal, t);
  const fmtNext = nextVal != null ? formatEffectValue(tech.effect.type, nextVal, t) : null;

  const prereqsMet = tech.requires.every((r) => (research[r.id]?.level || 0) >= r.minLevel);
  const bldg = allBuildings.find((b) => b.type === tech.building);
  const bldgOk = bldg && (bldg.level || 1) >= tech.requiredBuildingLevel;
  const maxSlots = researchSlots?.[tech.building] || 1;
  const slotsOk = activeCount < maxSlots;

  let canStart = !maxed && !researching && prereqsMet && bldgOk && slotsOk;
  let cantReason = '';
  if (maxed) cantReason = t('research.maxLevel');
  else if (researching) cantReason = '';
  else if (!bldgOk) cantReason = `${t('research.reqLab')}${tech.requiredBuildingLevel}`;
  else if (!prereqsMet) {
    const unmet = tech.requires.find((r) => (research[r.id]?.level || 0) < r.minLevel);
    cantReason = `${t('research.reqOther')} ${researchTree[unmet.id] ? tTechName(researchTree[unmet.id], t) : unmet.id} ${t('common.level')}${unmet.minLevel}`;
  } else if (!slotsOk) cantReason = t('research.allSlotsBusy');

  if (canStart && cost) {
    for (const [r, amount] of Object.entries(cost)) {
      if (r === 'time' || r === 'ton') continue;
      if (amount > 0 && (resources?.[r] || 0) < amount) { canStart = false; cantReason = t('research.insuffRes'); break; }
    }
    if (canStart && techTonCost > 0) {
      if (payWith === 'gold') {
        if ((resources?.gold || 0) < (cost.gold || 0) + techGoldTonCost) { canStart = false; cantReason = t('research.insuffRes'); }
      } else if (tons < techTonCost) { canStart = false; cantReason = t('research.insuffTon'); }
    }
  }

  return (
    <div className="research-detail">
      <div className="research-detail__top">
        <button className="research-detail__back" onClick={onBack}>{t('common.back')}</button>
      </div>

      <div className="research-detail__header">
        <span className="research-detail__icon"><TechIcon tech={tech} size={40} /></span>
        <div>
          <h3 className="research-detail__name">{tTechName(tech, t)}</h3>
          <p className="research-detail__desc">{tTechDesc(tech, t)}</p>
        </div>
      </div>

      <div className="research-detail__level">
        {t('research.levelLabel')} {level} / {tech.maxLevel}
        <div className="research-detail__level-bar">
          <div className="research-detail__level-fill" style={{ width: `${(level / tech.maxLevel) * 100}%` }} />
        </div>
      </div>

      {/* Current effect (primary + any merged extra effects) */}
      {[tech.effect, ...(Array.isArray(tech.extraEffects) ? tech.extraEffects : [])].map((eff, i) => {
        const curV = level > 0 ? eff.values[level - 1] : 0;
        const nextV = !maxed ? eff.values[level] : null;
        const fCur = formatEffectValue(eff.type, curV, t);
        const fNext = nextV != null ? formatEffectValue(eff.type, nextV, t) : null;
        return (
          <div className="research-detail__effect" key={eff.type + i}>
            <span className="research-detail__effect-label">{EFFECT_LABEL_KEYS[eff.type] ? t(EFFECT_LABEL_KEYS[eff.type]) : eff.type}:</span>
            {level > 0 ? (
              <span className="research-detail__effect-val">
                {fCur}
                {fNext != null && <> → <span className="research-detail__effect-next">{fNext}</span></>}
              </span>
            ) : (
              fNext != null && <span className="research-detail__effect-val">{fNext}</span>
            )}
          </div>
        );
      })}

      {/* Researching progress */}
      {researching && (
        <div className="uni-progress">
          <div className="uni-progress__bar">
            <div className="uni-progress__fill" style={{ width: pct + '%' }} />
          </div>
          <div className="uni-progress__timer">⏱ {formatTime(remaining, t)}</div>
          <button className="uni-boost-btn" onClick={() => {
            const boostCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2);
            setTonConfirm({
              title: t('tonConfirm.boostTitle'),
              desc: tTechName(tech, t),
              cost: boostCost,
              action: () => onBoost?.(),
            });
          }}>{t('common.speedUpTon', { cost: +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2) })}</button>
          <button
            className="uni-speedup-btn"
            disabled={speedupTimeSec <= 0}
            title={speedupTimeSec > 0 ? '' : t('resx.noSpeedupTime')}
            onClick={() => onUseOptimalBoost?.('research', tech.id, [])}
          >
            {t('resx.speedUpWithTime')} {speedupTimeSec > 0 ? `(${formatTime(speedupTimeSec, t)})` : t('resx.none')}
          </button>
        </div>
      )}

      {/* Cost for next level */}
      {!maxed && !researching && cost && (
        <div className="research-detail__cost">
          <div className="research-detail__cost-title">{t('research.costLabel')}{nextLevel}:</div>
          <div className="research-detail__cost-items">
            {cost.food > 0 && <span className={(resources?.food || 0) < cost.food ? 'research-detail__cost--lacking' : ''}><ResIcon res="food" size={16} /> {formatNumber(cost.food)}</span>}
            {cost.wood > 0 && <span className={(resources?.wood || 0) < cost.wood ? 'research-detail__cost--lacking' : ''}><ResIcon res="wood" size={16} /> {formatNumber(cost.wood)}</span>}
            {cost.ore > 0 && <span className={(resources?.ore || 0) < cost.ore ? 'research-detail__cost--lacking' : ''}><ResIcon res="ore" size={16} /> {formatNumber(cost.ore)}</span>}
            {cost.gold > 0 && <span className={(resources?.gold || 0) < cost.gold ? 'research-detail__cost--lacking' : ''}><ResIcon res="gold" size={16} /> {formatNumber(cost.gold)}</span>}
            {techTonCost > 0 && payWith === 'ton' && <span className={tons < techTonCost ? 'research-detail__cost--lacking' : ''}><UiIcon id="currency_ton" size={16} /> {techTonCost}</span>}
            {techTonCost > 0 && payWith === 'gold' && <span className={(resources?.gold || 0) < (cost.gold || 0) + techGoldTonCost ? 'research-detail__cost--lacking' : ''}><ResIcon res="gold" size={16} /> +{formatNumber(techGoldTonCost)}</span>}
          </div>
          <div className="research-detail__cost-time">⏱ {formatTime(cost.time, t)}</div>

          {/* Pay GRAM-priced research with GRAM or GOLD (gold price tracks market) */}
          {techTonCost > 0 && (
            <div className="hero-pay-choice">
              <div className="hero-pay-choice__opts">
                <button
                  className={`hero-pay-opt ${payWith === 'ton' ? 'is-active' : ''} ${tons < techTonCost ? 'not-enough' : ''}`}
                  onClick={() => setPayWith('ton')}
                >
                  <span className="hero-pay-opt__icon"><UiIcon id="currency_ton" size={14} /></span>
                  <span className="hero-pay-opt__val">{techTonCost} GRAM</span>
                </button>
                <button
                  className={`hero-pay-opt ${payWith === 'gold' ? 'is-active' : ''} ${(resources?.gold || 0) < (cost.gold || 0) + techGoldTonCost ? 'not-enough' : ''}`}
                  onClick={() => setPayWith('gold')}
                >
                  <span className="hero-pay-opt__icon">🪙</span>
                  <span className="hero-pay-opt__val">{formatNumber(techGoldTonCost)}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Prerequisites */}
      {(tech.requires.length > 0 || tech.requiredBuildingLevel >= 1) && (
        <div className="research-detail__reqs">
          <div className="research-detail__reqs-title">{t('research.requiresLabel')}</div>
          {tech.requires.map((req) => {
            const met = (research[req.id]?.level || 0) >= req.minLevel;
            return (
              <div
                key={req.id}
                className={`research-detail__req ${met ? 'research-detail__req--met' : 'research-detail__req--link'}`}
                onClick={!met && onSelectTech ? () => onSelectTech(req.id) : undefined}
              >
                {met ? '✅' : '❌'} {researchTree[req.id] ? tTechName(researchTree[req.id], t) : req.id} {t('common.level')}{req.minLevel}
              </div>
            );
          })}
          <div
            className={`research-detail__req ${bldgOk ? 'research-detail__req--met' : 'research-detail__req--link'}`}
            onClick={!bldgOk && onOpenBuilding ? () => onOpenBuilding() : undefined}
          >
            {bldgOk ? '✅' : '❌'} {tech.building === 'laboratory' ? t('bld.lab') : t('bld.forge')} {t('common.level')}{tech.requiredBuildingLevel}
          </div>
        </div>
      )}

      {/* Action button */}
      {!maxed && !researching && (
        <button
          className={`uni-upgrade-btn ${canStart ? '' : 'uni-upgrade-btn--disabled'}`}
          onClick={
            !canStart
              ? undefined
              : techTonCost > 0 && payWith === 'gold'
                ? () => onStart?.('gold')
                : techTonCost > 0
                  ? () => setTonConfirm({
                      title: t('tonConfirm.upgradeTitle'),
                      desc: tTechName(tech, t),
                      cost: techTonCost,
                      action: () => onStart?.('ton'),
                    })
                  : () => onStart?.()
          }
          disabled={!canStart}
        >
          {canStart ? t('research.researchBtn') : cantReason || t('research.unavailable')}
        </button>
      )}
      {maxed && <div className="research-detail__maxed">✅ {t('research.maxLevel')}</div>}
      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
    </div>
  );
}
