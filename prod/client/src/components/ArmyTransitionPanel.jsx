import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { getArmyCapStatus, exchangeArmyUnits } from '../api';

/**
 * Modal panel for the army-cap transition window. Gives the player a way
 * to burn standing troops in exchange for rusty/common/rare parts that
 * the crafting system will later consume.
 *
 * Server semantics (see server/army-cap.js):
 *   - Weights: infantry×1, archers×2, cavalry×3, catapults×4
 *   - Exchange rates (army points per 1 item):
 *       rusty_sword: 50, rusty_bow: 60, rusty_shield: 80,
 *       rusty_armor: 100, rusty_catapult: 120,
 *       common_part: 300, rare_part: 900
 *   - Input to /exchange is unitType + unitCount + itemKey; the server
 *     rounds down to the nearest exact multiple and returns the delta.
 *
 * UX:
 *   - Pick the unit type → show how many you own + how many points they
 *     carry in total.
 *   - Pick the item → we display the conversion so the player sees
 *     "X units ≈ Y items, Z pts burned".
 *   - Confirm → POST /exchange, refresh local status, show result toast.
 */

const UNIT_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const UNIT_ICONS = {
  infantry: '🛡️', archers: '🏹', cavalry: '🐎', catapults: '⚙️',
};

export default function ArmyTransitionPanel({ open, onClose, onExchanged, troops = {} }) {
  const { t } = useT();
  const [status, setStatus] = useState(null);
  const [unitType, setUnitType] = useState('infantry');
  const [itemKey, setItemKey] = useState('rusty_sword');
  const [unitCount, setUnitCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

  const rates = status?.exchangeRates || {
    rusty_sword: 50, rusty_bow: 60, rusty_shield: 80,
    rusty_armor: 100, rusty_catapult: 120,
    common_part: 300, rare_part: 900,
  };
  const weights = status?.weights || { infantry: 1, archers: 2, cavalry: 3, catapults: 4 };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    getArmyCapStatus()
      .then((s) => { if (alive) setStatus(s); })
      .catch(() => { /* banner handles the failure state */ });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open) setToast(null);
  }, [open]);

  const owned = Math.max(0, Number(troops[unitType] || status?.breakdown?.standing?.[unitType] || 0));
  const weight = weights[unitType] || 1;
  const rate = rates[itemKey] || 1;

  // Precompute the exact swap for the current (unit, count, item) triple.
  const preview = useMemo(() => {
    const units = Math.max(0, Math.min(owned, Math.floor(unitCount || 0)));
    const grossPoints = units * weight;
    const items = Math.floor(grossPoints / rate);
    const exactPoints = items * rate;
    const exactUnits = Math.floor(exactPoints / weight);
    return { units: exactUnits, items, pointsBurned: exactPoints, gross: units };
  }, [owned, unitCount, weight, rate]);

  if (!open) return null;

  async function doExchange() {
    if (busy) return;
    if (preview.items < 1) {
      setToast({ kind: 'err', text: t('armyCap.notEnoughForItem') || 'Not enough points for one item' });
      return;
    }
    setBusy(true);
    try {
      const res = await exchangeArmyUnits(unitType, preview.units, itemKey);
      setToast({
        kind: 'ok',
        text: (t('armyCap.exchangeOk') || 'Burned {units} {unit} → {items} {item}')
          .replace('{units}', res.unitsBurned)
          .replace('{unit}', t(`troops.${unitType}`) || unitType)
          .replace('{items}', res.itemCount)
          .replace('{item}', itemKey),
      });
      setUnitCount(0);
      const fresh = await getArmyCapStatus().catch(() => null);
      if (fresh) setStatus(fresh);
      onExchanged?.(res);
    } catch (e) {
      setToast({ kind: 'err', text: e?.data?.error || e?.message || 'Exchange failed' });
    } finally {
      setBusy(false);
    }
  }

  const points = status?.points ?? 0;
  const cap = status?.cap ?? 10000;
  const excess = Math.max(0, points - cap);
  const overcap = points > cap;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal army-transition" onClick={(e) => e.stopPropagation()}>
        <div className="modal__header">
          <div className="modal__title">{t('armyCap.panelTitle') || 'Army Exchange'}</div>
          <button className="modal__close" onClick={onClose}>✕</button>
        </div>

        <div className="army-transition__summary">
          <div className={`army-transition__points${overcap ? ' army-transition__points--over' : ''}`}>
            <span className="army-transition__points-label">
              {t('armyCap.yourPoints') || 'Your army points'}
            </span>
            <span className="army-transition__points-value">
              {points.toLocaleString()} / {cap.toLocaleString()}
            </span>
            {overcap && (
              <span className="army-transition__excess">+{excess.toLocaleString()}</span>
            )}
          </div>
          <div className="army-transition__hint">
            {t('armyCap.weightsHint') || 'Weights: infantry×1, archers×2, cavalry×3, catapults×4'}
          </div>
        </div>

        <div className="army-transition__row">
          <div className="army-transition__col">
            <label className="army-transition__label">{t('armyCap.pickUnit') || 'Unit type'}</label>
            <div className="army-transition__pills">
              {UNIT_TYPES.map((ut) => (
                <button
                  key={ut}
                  className={`army-transition__pill${unitType === ut ? ' is-active' : ''}`}
                  onClick={() => { setUnitType(ut); setUnitCount(0); }}
                >
                  <span className="army-transition__pill-icon">{UNIT_ICONS[ut]}</span>
                  <span>{t(`troops.${ut}`) || ut}</span>
                  <span className="army-transition__pill-num">
                    {Math.max(0, Number(troops[ut] || status?.breakdown?.standing?.[ut] || 0)).toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="army-transition__col">
            <label className="army-transition__label">{t('armyCap.pickItem') || 'Item'}</label>
            <div className="army-transition__items">
              {Object.entries(rates).map(([key, cost]) => (
                <button
                  key={key}
                  className={`army-transition__item${itemKey === key ? ' is-active' : ''}`}
                  onClick={() => setItemKey(key)}
                >
                  <span className="army-transition__item-name">{t(`items.${key}`) || key}</span>
                  <span className="army-transition__item-cost">{cost} {t('armyCap.points') || 'pts'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="army-transition__amount">
          <label className="army-transition__label">
            {t('armyCap.unitsToBurn') || 'Units to burn'}
            <span className="army-transition__owned"> ({t('armyCap.owned') || 'owned'}: {owned.toLocaleString()})</span>
          </label>
          <div className="army-transition__amount-row">
            <button className="army-transition__amt-btn" onClick={() => setUnitCount(0)}>0</button>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={owned}
              value={unitCount}
              onChange={(e) => setUnitCount(Math.max(0, Math.min(owned, Number(e.target.value) || 0)))}
            />
            <button className="army-transition__amt-btn" onClick={() => setUnitCount(Math.max(0, unitCount - 10))}>-10</button>
            <button className="army-transition__amt-btn" onClick={() => setUnitCount(Math.min(owned, unitCount + 10))}>+10</button>
            <button className="army-transition__amt-btn" onClick={() => setUnitCount(owned)}>{t('common.max') || 'Max'}</button>
          </div>
        </div>

        <div className="army-transition__preview">
          {preview.items > 0 ? (
            <>
              <span className="army-transition__preview-line">
                {preview.units.toLocaleString()} {t(`troops.${unitType}`) || unitType}
                {' '}→{' '}
                {preview.items.toLocaleString()} {t(`items.${itemKey}`) || itemKey}
              </span>
              <span className="army-transition__preview-pts">
                −{preview.pointsBurned.toLocaleString()} {t('armyCap.points') || 'pts'}
              </span>
            </>
          ) : (
            <span className="army-transition__preview-empty">
              {t('armyCap.needMore') || 'Pick more units to produce at least 1 item'}
            </span>
          )}
        </div>

        <div className="army-transition__actions">
          <button className="army-transition__cancel" onClick={onClose}>
            {t('common.cancel') || 'Cancel'}
          </button>
          <button
            className="army-transition__confirm"
            disabled={busy || preview.items < 1}
            onClick={doExchange}
          >
            {busy ? (t('common.busy') || 'Working...') : (t('armyCap.confirm') || 'Burn & receive')}
          </button>
        </div>

        {toast && (
          <div className={`army-transition__toast army-transition__toast--${toast.kind}`}>
            {toast.text}
          </div>
        )}
      </div>
    </div>
  );
}
