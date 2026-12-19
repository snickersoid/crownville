import { useState, useEffect } from 'react';
import { formatNumber, formatTime } from '../utils';
import { getServerNow } from '../hooks/useGame';
import SpeedupDialog, { SpeedupButton } from './SpeedupDialog';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n/index.jsx';
import { tHeroName, tHeroDesc } from '../i18n/translate.js';
import GameIcon from './GameIcon';
import HeroArtifacts from './HeroArtifacts';
import { equipRelikt as equipRelikt_api, setReliktActiveKind as setReliktActiveKind_api } from '../api';

const ARTIFACTS_ENABLED = import.meta.env.VITE_ARTIFACTS_ENABLED === 'true';
// localStorage key for which hero currently wears the player's NFT Relikt (фолбэк).
const RELIKT_EQUIP_KEY = 'cv_relikt_equipped_hero_v1';
const HERO_TYPE_ICONS = { resource: '🌾', combat: '⚔️' };

function HeroIcon({ hero, size = 48 }) {
  if (hero.icon && (hero.icon.startsWith('/uploads/') || hero.icon.startsWith('http'))) {
    return <img src={hero.icon} alt={hero.id} className="hero-card__img" style={{ width: size, height: size }} />;
  }
  return <span className="hero-card__emoji" style={{ fontSize: size * 0.65 }}>{HERO_TYPE_ICONS[hero.type] || '🦸'}</span>;
}

// Визуальное согласование с добычей зданий: серверный ответ /state делит
// показываемую добычу зданий на VISUAL_PROD_DISPLAY_DIV (server/routes/game.js).
// Задача Олега 2026-08-26 «подтяни к этим цифрам исследования и героев» — числа
// эффектов ДОБЫЧИ в панели героев показываем в том же уменьшенном масштабе.
// Только визуально: реальный игровой эффект (heroes.js) НЕ меняется.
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

function EffectRow({ effect, level, maxLevel }) {
  const { t } = useT();
  const curVal = level > 0 ? visualEffectVal(effect.type, effect.values[level - 1] || 0) : 0;
  const nextVal = level < maxLevel ? visualEffectVal(effect.type, effect.values[level] || 0) : null;
  const unit = effect.type.endsWith('_pct') || effect.type.includes('_reduce') ? '%' : '';
  return (
    <div className="hero-effect-row">
      <span className="hero-effect-row__label">{t('hero.effects.' + effect.type)}</span>
      <span className="hero-effect-row__value">
        {level > 0 ? `+${curVal}${unit}` : '—'}
        {nextVal !== null && <span className="hero-effect-row__next"> → +{nextVal}{unit}</span>}
      </span>
    </div>
  );
}

// Slot unlock progression — keep in sync with server/artifacts.js SLOT_DEFS.
// Each entry: { level, label key, count of slots that level adds }.
const SLOT_UNLOCK_TABLE = [
  { level: 1,  unlocks: ['weapon', 'shield'] },
  { level: 2,  unlocks: ['helmet'] },
  { level: 3,  unlocks: ['chest'] },
  { level: 4,  unlocks: ['cloak'] },
  { level: 5,  unlocks: ['boots'] },
  { level: 6,  unlocks: ['amulet'] },
  { level: 7,  unlocks: ['ring_left'] },
  { level: 8,  unlocks: ['ring_right'] },
  { level: 9,  unlocks: ['misc'] },
  { level: 10, unlocks: ['tome', 'aura'] },
];
const TOTAL_SLOTS = SLOT_UNLOCK_TABLE.reduce((s, r) => s + r.unlocks.length, 0);

function SlotProgressHint({ heroLevel, maxLevel }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const unlockedCount = SLOT_UNLOCK_TABLE
    .filter((r) => r.level <= heroLevel)
    .reduce((s, r) => s + r.unlocks.length, 0);
  const next = SLOT_UNLOCK_TABLE.find((r) => r.level > heroLevel);
  const nextLabel = next
    ? t('hero.artifacts.slotsHint.nextSlot', {
        level: next.level,
        slots: next.unlocks.map((id) => t(`hero.artifacts.slotName.${id}`, { defaultValue: id })).join(', '),
        defaultValue: 'Next slot at level {level}: {slots}',
      })
    : t('hero.artifacts.slotsHint.allUnlocked', { defaultValue: 'All slots unlocked' });
  return (
    <div className="hero-slot-hint">
      <button
        type="button"
        className="hero-slot-hint__bar"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="hero-slot-hint__icon">{open ? '▾' : '▸'}</span>
        <span className="hero-slot-hint__counts">
          {t('hero.artifacts.slotsHint.unlocked', {
            cur: unlockedCount,
            total: TOTAL_SLOTS,
            defaultValue: 'Slots: {cur}/{total}',
          })}
        </span>
        <span className="hero-slot-hint__next">{nextLabel}</span>
      </button>
      {open && (
        <div className="hero-slot-hint__table">
          <div className="hero-slot-hint__intro">
            {t('hero.artifacts.slotsHint.intro', {
              defaultValue: 'Each hero level unlocks a new artifact slot. Max hero level is {maxLevel}.',
              maxLevel,
            })}
          </div>
          {SLOT_UNLOCK_TABLE.map((row) => {
            const reached = heroLevel >= row.level;
            return (
              <div
                key={row.level}
                className={`hero-slot-hint__row ${reached ? 'is-unlocked' : 'is-locked'}`}
              >
                <span className="hero-slot-hint__lvl">
                  {reached ? '✓' : '🔒'} {t('common.level', { defaultValue: 'Lvl' })} {row.level}
                </span>
                <span className="hero-slot-hint__slots">
                  {row.unlocks.map((id) => t(`hero.artifacts.slotName.${id}`, { defaultValue: id })).join(', ')}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const HERO_GOLD_PER_TON_FALLBACK = 10_000_000; // used if server hasn't sent a dynamic rate yet

function HeroDetail({ hero, state, now, resources, tons, herohouseLevel, onUpgrade, onBoost, onBack, onPrev, onNext, hasPrev, hasNext, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, goldPerTon, nftReliktUrl, reliktEquippedHero, reliktKinds, onReload }) {
  const { t } = useT();
  const [showSpeedup, setShowSpeedup] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const [payWith, setPayWith] = useState('ton');
  const [reliktDialog, setReliktDialog] = useState(false);
  // Источник правды — сервер (player.reliktEquippedHero). localStorage — фолбэк
  // для мгновенного отклика до следующего /game sync.
  const [equippedHero, setEquippedHero] = useState(() => {
    if (reliktEquippedHero != null) return reliktEquippedHero || '';
    try { return localStorage.getItem(RELIKT_EQUIP_KEY) || ''; } catch { return ''; }
  });
  useEffect(() => {
    if (reliktEquippedHero !== undefined && reliktEquippedHero !== null) {
      setEquippedHero(reliktEquippedHero || '');
    } else if (reliktEquippedHero === null) {
      setEquippedHero('');
    }
  }, [reliktEquippedHero]);
  const reliktEquipped = !!nftReliktUrl && equippedHero === hero.id;
  const equipRelikt = () => {
    try { localStorage.setItem(RELIKT_EQUIP_KEY, hero.id); } catch { /* ignore */ }
    setEquippedHero(hero.id);
    setReliktDialog(false);
    equipRelikt_api(hero.id).catch(() => { /* ignore */ });
  };
  // Какой тип показан в окне выбора (Дрон 2026-09-22): под «Меч» — меч, под «Щит» — щит.
  // Локальный стейт для мгновенного отклика до следующего /game sync.
  const [viewKind, setViewKind] = useState(reliktKinds?.active || 'sword');
  useEffect(() => {
    if (reliktKinds?.active === 'sword' || reliktKinds?.active === 'shield') {
      setViewKind(reliktKinds.active);
    }
  }, [reliktKinds?.active]);
  const switchReliktKind = (k) => {
    setViewKind(k);
    setReliktActiveKind_api(k).then(() => { if (typeof onReload === 'function') onReload(); }).catch(() => { /* ignore */ });
  };
  // Картинка для окна: у владельца обоих типов — арт выбранной вкладки; иначе общий слот.
  const modalReliktUrl = (reliktKinds && reliktKinds.both)
    ? ((viewKind === 'shield' ? reliktKinds.shieldUrl : reliktKinds.swordUrl) || nftReliktUrl)
    : nftReliktUrl;
  const unequipRelikt = () => {
    try { localStorage.removeItem(RELIKT_EQUIP_KEY); } catch { /* ignore */ }
    setEquippedHero('');
    setReliktDialog(false);
    equipRelikt_api('').catch(() => { /* ignore */ });
  };
  const level = state?.level || 0;
  const upgrading = state?.upgrading || false;
  const finishAt = state?.finishAt || 0;
  const startedAt = state?.startedAt || 0;
  const locked = herohouseLevel < hero.requiredBuildingLevel;
  const maxed = level >= hero.maxLevel;

  const cost = !maxed && !locked ? hero.costs?.[level] : null;
  const timeLeft = upgrading ? Math.max(0, finishAt - now) : 0;
  const totalTime = upgrading && startedAt ? finishAt - startedAt : 0;
  const progress = totalTime > 0 ? Math.min(1, 1 - timeLeft / totalTime) : 0;

  const tonCost = cost?.ton || 0;
  const goldRate = goldPerTon?.rate || HERO_GOLD_PER_TON_FALLBACK;
  const goldTonCost = tonCost > 0 ? Math.ceil(tonCost * goldRate) : 0;
  // Gold surcharge already includes the resource-gold in cost.gold, so add on top.
  const totalGoldNeeded = (cost?.gold || 0) + (payWith === 'gold' ? goldTonCost : 0);
  const tonPaymentOk = tonCost <= 0 ||
    (payWith === 'gold'
      ? (resources.gold || 0) >= goldTonCost
      : (tons || 0) >= tonCost);

  const canAfford = cost && !upgrading && !locked && !maxed &&
    (resources.food || 0) >= (cost.food || 0) &&
    (resources.wood || 0) >= (cost.wood || 0) &&
    (resources.ore || 0) >= (cost.ore || 0) &&
    (resources.gold || 0) >= totalGoldNeeded &&
    tonPaymentOk;

  return (
    <div className="hero-detail">
      <div className="hero-detail__header">
        <button className="hero-detail__back" onClick={onBack}>{t('common.back')}</button>
        <div className="hero-detail__nav">
          <button
            className="hero-detail__nav-btn"
            onClick={onPrev}
            disabled={!hasPrev}
            title={t('hero.prevHero', { defaultValue: 'Предыдущий герой' })}
          >◀</button>
          <button
            className="hero-detail__nav-btn"
            onClick={onNext}
            disabled={!hasNext}
            title={t('hero.nextHero', { defaultValue: 'Следующий герой' })}
          >▶</button>
        </div>
      </div>

      <div className="hero-detail__top">
        <div className="hero-detail__avatar-col">
          <HeroIcon hero={hero} size={64} />
          {/* NFT Relikt slot under the hero avatar — tap to equip your relikt */}
          <button
            type="button"
            className={`hero-relikt-slot${reliktEquipped ? ' hero-relikt-slot--filled' : ''}`}
            onClick={() => setReliktDialog(true)}
            title={t('hero.relikt.slotTitle', { defaultValue: 'NFT Relikt' })}
          >
            {reliktEquipped
              ? <img className="hero-relikt-slot__img" src={nftReliktUrl} alt="NFT Relikt" draggable="false" />
              : <span className="hero-relikt-slot__plus">＋</span>}
          </button>
        </div>
        <div className="hero-detail__info">
          <h3 className="hero-detail__name">{tHeroName(hero, t)}</h3>
          <span className="hero-detail__type">{t('hero.' + hero.type)} {t('hero.heroSuffix')}</span>
          <span className="hero-detail__level">{t('hero.levelLabel')} {level} / {hero.maxLevel}</span>
        </div>
      </div>

      <p className="hero-detail__desc">{tHeroDesc(hero, t)}</p>

      {locked && (
        <div className="hero-detail__locked">
          {t('hero.locked')}{hero.requiredBuildingLevel}
        </div>
      )}

      <div className="hero-detail__effects">
        <h4>{t('hero.bonuses')}</h4>
        {hero.effects.map((eff) => (
          <EffectRow key={eff.type} effect={eff} level={level} maxLevel={hero.maxLevel} />
        ))}
      </div>

      {upgrading && (
        <div className="uni-progress">
          <div className="uni-progress__bar">
            <div className="uni-progress__fill" style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="uni-progress__timer">⏱ {formatTime(timeLeft, t)}</div>
          <button className="uni-boost-btn" onClick={() => {
            const boostCost = +(Math.max(1, Math.ceil(timeLeft / 3600)) / 10).toFixed(2);
            setTonConfirm({
              title: t('tonConfirm.boostTitle'),
              desc: tHeroName(hero, t),
              cost: boostCost,
              action: onBoost,
            });
          }}>{t('common.speedUpTon', { cost: +(Math.max(1, Math.ceil(timeLeft / 3600)) / 10).toFixed(2) })}</button>
          {/* Olegka 2026-08-15: универсальный пул ускорения теперь ускоряет и героя
              (как постройки/исследования). targetType 'hero' сервер уже поддерживает. */}
          <button
            className="uni-speedup-btn"
            disabled={speedupTimeSec <= 0}
            title={speedupTimeSec > 0 ? '' : t('herox.noSpeedupTime')}
            onClick={() => onUseOptimalBoost?.('hero', hero.id, [])}
          >
            {t('herox.speedUpWithTime')} {speedupTimeSec > 0 ? `(${formatTime(speedupTimeSec, t)})` : t('herox.speedUpNone')}
          </button>
          <SpeedupButton targetType="hero" remainingSec={timeLeft} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onClick={() => setShowSpeedup(true)} />
          {showSpeedup && (
            <SpeedupDialog targetType="hero" targetId={hero.id} remainingSec={timeLeft} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onApply={onUseOptimalBoost} onClose={() => setShowSpeedup(false)} />
          )}
        </div>
      )}

      {!locked && !maxed && !upgrading && cost && (
        <div className="hero-detail__cost">
          <h4>{t('hero.costLabel')}{level + 1}</h4>
          <div className="hero-detail__cost-grid">
            {Object.entries(cost).filter(([k]) => k !== 'time' && k !== 'ton').map(([k, v]) => v > 0 && (
              <div key={k} className="hero-detail__cost-item">
                <span className="hero-detail__cost-label">{t('res.' + k)}</span>
                <span className={`hero-detail__cost-val ${(resources[k] || 0) < v ? 'not-enough' : ''}`}>
                  {formatNumber(v)}
                </span>
              </div>
            ))}
            <div className="hero-detail__cost-item">
              <span className="hero-detail__cost-label">{t('hero.time')}</span>
              <span className="hero-detail__cost-val">{formatTime(cost.time || 0, t)}</span>
            </div>
          </div>

          {tonCost > 0 && (
            <div className="hero-pay-choice">
              <div className="hero-pay-choice__title">{t('hero.payChoice', { defaultValue: 'Чем оплатить' })}</div>
              <div className="hero-pay-choice__opts">
                <button
                  className={`hero-pay-opt ${payWith === 'ton' ? 'is-active' : ''} ${(tons || 0) < tonCost ? 'not-enough' : ''}`}
                  onClick={() => setPayWith('ton')}
                >
                  <span className="hero-pay-opt__icon">💎</span>
                  <span className="hero-pay-opt__val">{formatNumber(tonCost)} GRAM</span>
                </button>
                <button
                  className={`hero-pay-opt ${payWith === 'gold' ? 'is-active' : ''} ${(resources.gold || 0) < goldTonCost ? 'not-enough' : ''}`}
                  onClick={() => setPayWith('gold')}
                >
                  <span className="hero-pay-opt__icon">🪙</span>
                  <span className="hero-pay-opt__val">{formatNumber(goldTonCost)}</span>
                </button>
              </div>
              <div className="hero-pay-choice__hint">
                {formatNumber(Math.round(goldRate))} 🪙 = 1 GRAM{goldPerTon?.stable ? ' · курс стабилен → дешевле' : ''}
              </div>
            </div>
          )}

          <button
            className="uni-upgrade-btn"
            disabled={!canAfford}
            onClick={
              !canAfford
                ? undefined
                : tonCost > 0 && payWith === 'gold'
                  ? () => onUpgrade('gold')
                  : tonCost > 0
                    ? () => setTonConfirm({
                      title: t('tonConfirm.upgradeTitle'),
                      desc: `${tHeroName(hero, t)} → ${t('common.level')}${level + 1}`,
                      cost: tonCost,
                      action: () => onUpgrade('ton'),
                    })
                    : () => onUpgrade()
            }
          >
            {t('hero.upgradeBtn')}{level + 1}
          </button>
        </div>
      )}

      {maxed && (
        <div className="hero-detail__maxed">{t('hero.maxLevel')}</div>
      )}

      {ARTIFACTS_ENABLED && (
        <div className="hero-detail__equip">
          <h4>{t('hero.equip')}</h4>
          {level > 0 ? (
            <>
              {/* eduard_ixaru asked (#6689 / msg_177329) why their hero
                  had no artifact slots — the slot grid in HeroArtifacts
                  shows locks but never explains the rule. This compact
                  onboarding line surfaces the unlock progression so
                  testers don't have to dig into docs. */}
              <SlotProgressHint heroLevel={level} maxLevel={hero.maxLevel} />
              <HeroArtifacts heroId={hero.id} heroConfig={hero} onStateChange={onReload} />
            </>
          ) : (
            <div className="hero-detail__equip-hint">{t('hero.artifacts.recruitFirst', { defaultValue: 'Recruit the hero first to unlock artifact slots.' })}</div>
          )}
        </div>
      )}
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

      {reliktDialog && (
        <div className="hero-relikt-modal__overlay" onClick={() => setReliktDialog(false)}>
          <div className="hero-relikt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hero-relikt-modal__title">{t('hero.relikt.title', { defaultValue: 'NFT Relikt' })}</div>
            {reliktKinds && reliktKinds.both && (
              <div className="hero-relikt-modal__switch">
                <div className="hero-relikt-modal__switch-hint">{t('hero.relikt.switchHint', { defaultValue: 'У тебя есть меч и щит — в бою активен один. Выбери:' })}</div>
                <div className="hero-relikt-modal__switch-btns">
                  <button
                    className={'hero-relikt-modal__btn ' + (viewKind === 'sword' ? 'hero-relikt-modal__btn--on' : '')}
                    onClick={() => switchReliktKind('sword')}
                  >{viewKind === 'sword' ? '✅ ' : ''}⚔️ {t('hero.relikt.sword', { defaultValue: 'Меч' })}</button>
                  <button
                    className={'hero-relikt-modal__btn ' + (viewKind === 'shield' ? 'hero-relikt-modal__btn--on' : '')}
                    onClick={() => switchReliktKind('shield')}
                  >{viewKind === 'shield' ? '✅ ' : ''}🛡️ {t('hero.relikt.shield', { defaultValue: 'Щит' })}</button>
                </div>
              </div>
            )}
            {nftReliktUrl ? (
              <>
                <img className="hero-relikt-modal__img" src={modalReliktUrl} alt="NFT Relikt" draggable="false" />
                <div className="hero-relikt-modal__desc">
                  {reliktEquipped
                    ? t('hero.relikt.equippedOn', { defaultValue: 'Реликт надет на этого героя.' })
                    : t('hero.relikt.equipHint', { defaultValue: 'Надеть реликт на этого героя?' })}
                </div>
                <div className="hero-relikt-modal__actions">
                  {reliktEquipped ? (
                    <button className="hero-relikt-modal__btn hero-relikt-modal__btn--off" onClick={unequipRelikt}>
                      {t('hero.relikt.unequip', { defaultValue: 'Снять' })}
                    </button>
                  ) : (
                    <button className="hero-relikt-modal__btn hero-relikt-modal__btn--on" onClick={equipRelikt}>
                      {t('hero.relikt.equip', { defaultValue: 'Надеть' })}
                    </button>
                  )}
                  <button className="hero-relikt-modal__btn" onClick={() => setReliktDialog(false)}>
                    {t('common.close', { defaultValue: 'Закрыть' })}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="hero-relikt-modal__desc">
                  {t('hero.relikt.none', { defaultValue: 'У вас нет NFT Relikt. Он появляется в Складе → Артефакты.' })}
                </div>
                <div className="hero-relikt-modal__actions">
                  <button className="hero-relikt-modal__btn" onClick={() => setReliktDialog(false)}>
                    {t('common.close', { defaultValue: 'Закрыть' })}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


export default function HeroPanel({ heroConfig, heroes, herohouseLevel, resources, tons, onUpgrade, onBoost, onClose, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, goldPerTon, nftReliktUrl, reliktEquippedHero, reliktKinds }) {
  const { t } = useT();
  const [selectedHero, setSelectedHero] = useState(null);
  const [now, setNow] = useState(getServerNow());

  useEffect(() => {
    const iv = setInterval(() => setNow(getServerNow()), 1000);
    return () => clearInterval(iv);
  }, []);

  if (!heroConfig) return null;

  const heroList = Object.values(heroConfig).sort((a, b) => a.requiredBuildingLevel - b.requiredBuildingLevel);
  // CHATBUG-1212: после «Нового мира» дом героев ниже прежнего, а вещи остались на закрытых героях.
  // Такого героя можно открыть, чтобы увидеть и снять вещи (надеть и качать нельзя).
  const wornCount = (id) => Object.values(heroes?.[id]?.artifacts || {}).filter(Boolean).length;
  const canOpen = (h) => herohouseLevel >= h.requiredBuildingLevel || wornCount(h.id) > 0;

  if (selectedHero) {
    const hero = heroConfig[selectedHero];
    if (!hero) { setSelectedHero(null); return null; }
    // Lulu 2026-05-07: arrow nav between heroes so testers don't have to
    // bounce back to the list every time. Skip locked heroes — there's
    // nothing to inspect there and the previous step would be confusing.
    const visibleHeroes = heroList.filter(canOpen);
    const visibleIdx = visibleHeroes.findIndex((h) => h.id === selectedHero);
    const prevHero = visibleIdx > 0 ? visibleHeroes[visibleIdx - 1] : null;
    const nextHero = visibleIdx >= 0 && visibleIdx < visibleHeroes.length - 1 ? visibleHeroes[visibleIdx + 1] : null;
    return (
      <HeroDetail
        key={selectedHero}
        hero={hero}
        state={heroes?.[selectedHero]}
        now={now}
        resources={resources}
        tons={tons}
        herohouseLevel={herohouseLevel}
        onUpgrade={(payWith) => onUpgrade(selectedHero, payWith)}
        onBoost={() => onBoost(selectedHero)}
        onBack={() => setSelectedHero(null)}
        onPrev={prevHero ? () => setSelectedHero(prevHero.id) : undefined}
        onNext={nextHero ? () => setSelectedHero(nextHero.id) : undefined}
        hasPrev={!!prevHero}
        hasNext={!!nextHero}
        inventory={inventory}
        itemConfig={itemConfig}
        onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
        goldPerTon={goldPerTon}
        nftReliktUrl={nftReliktUrl}
        reliktEquippedHero={reliktEquippedHero}
        reliktKinds={reliktKinds}
      />
    );
  }

  return (
    <div className="hero-panel">
      <div className="hero-panel__header">
        <h3><GameIcon icon="/uploads/icon_panel_heroes.png" size={24} /> {t('hero.title')}</h3>
        <button className="build-panel__close" onClick={onClose}>✕</button>
      </div>

      <div className="hero-panel__list">
        {heroList.map((hero) => {
          const state = heroes?.[hero.id] || {};
          const level = state.level || 0;
          const locked = herohouseLevel < hero.requiredBuildingLevel;
          const upgrading = state.upgrading || false;
          const timeLeft = upgrading ? Math.max(0, (state.finishAt || 0) - now) : 0;

          return (
            <div
              key={hero.id}
              className={`hero-card ${locked ? 'hero-card--locked' : ''} ${upgrading ? 'hero-card--upgrading' : ''}`}
              onClick={() => canOpen(hero) && setSelectedHero(hero.id)}
            >
              <div className="hero-card__icon-wrap">
                <HeroIcon hero={hero} size={44} />
                {locked && <span className="hero-card__lock">🔒</span>}
              </div>
              <div className="hero-card__body">
                <div className="hero-card__name">{tHeroName(hero, t)}</div>
                <div className="hero-card__meta">
                  <span className="hero-card__type-badge">{t('hero.' + hero.type)}</span>
                  {!locked && <span className="hero-card__lvl">{t('common.level')} {level}/{hero.maxLevel}</span>}
                  {locked && <span className="hero-card__req">{t('hero.heroHouseReq')}{hero.requiredBuildingLevel}</span>}
                  {locked && wornCount(hero.id) > 0 && <span className="hero-card__lvl">🎒 {wornCount(hero.id)} ›</span>}
                </div>
                {upgrading && (
                  <div className="hero-card__timer">⏳ {formatTime(timeLeft, t)}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
