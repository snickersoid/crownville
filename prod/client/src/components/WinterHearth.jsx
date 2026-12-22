import { trx, dloc } from '../i18n/tx.js';
import { useState } from 'react';
import { createPortal } from 'react-dom';

// ❄️ Зима: ОЧАГ на Титульной странице. Тап → окно статуса зимы +
// «Подкинуть яйца в очаг» (Склад → тепло). Модель «предоплаченного тепла»:
// платишь по числу РАБОТАЮЩИХ жителей, покупаешь часы тепла (winter.hoursWarmLeft).
export default function WinterHearth({ winter, eggs = 0, onEat, onEatUnemployed, onBuyEggs, onStickSpear, t }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [uAmount, setUAmount] = useState('');
  const [uBusy, setUBusy] = useState(false);
  const [spearBusy, setSpearBusy] = useState(false);

  if (!winter || !winter.active || winter.heatOff) return null;

  const warehouse = Math.max(0, Math.floor(eggs || 0));
  const dailyCost = Math.max(0, Math.floor(winter.dailyEggCost || 0));
  const workers = Math.max(0, Math.floor(winter.workingPopulation || 0));
  const hoursLeft = Math.max(0, Number(winter.hoursWarmLeft || 0));
  const frozen = !!winter.frozen;
  // 🔱 Копьё в очаге (Olegka 2026-09-18)
  const spearStuck = !!winter.spearStuck;
  const spearEligible = !!winter.spearEligible;
  const hasSpear = !!winter.hasSpear; // Копьё Ходока греет и без «вткнутия» (эта зима)

  // ❄️ Безработные (Олег 2026-08-21): отдельный очаг, иначе уйдут в конце зимы.
  const unemployed = Math.max(0, Math.floor(winter.unemployedPopulation || 0));
  const uDailyCost = Math.max(0, Math.floor(winter.unemployedDailyEggCost || 0));
  const uHoursLeft = Math.max(0, Number(winter.hoursUnemployedWarmLeft || 0));
  const uAtRisk = !!winter.unemployedAtRisk;

  const badge = spearStuck ? '∞'
    : hasSpear ? '∞'
    : dailyCost <= 0 ? '∞'
    : frozen ? '🧊'
    : hoursLeft >= 24 ? `${(hoursLeft / 24).toFixed(1)}${t('winter.dayShort')}`
    : `${Math.floor(hoursLeft)}${t('winter.hourShort')}`;

  const uWarmStr = uHoursLeft >= 24 ? `${(uHoursLeft / 24).toFixed(1)}${t('winter.dayShort')}`
    : `${Math.floor(uHoursLeft)}${t('winter.hourShort')}`;

  const doEat = async () => {
    const amt = Math.floor(Number(amount) || 0);
    if (!(amt > 0) || amt > warehouse || busy) return;
    setBusy(true);
    try {
      await onEat(amt);
      setAmount('');
    } catch (_) { /* тост покажет вызывающий слой */ }
    finally { setBusy(false); }
  };

  const doEatUnemployed = async () => {
    const amt = Math.floor(Number(uAmount) || 0);
    if (!(amt > 0) || amt > warehouse || uBusy || !onEatUnemployed) return;
    setUBusy(true);
    try {
      await onEatUnemployed(amt);
      setUAmount('');
    } catch (_) { /* тост покажет вызывающий слой */ }
    finally { setUBusy(false); }
  };

  // ❄️ Нет яиц → в рынок покупать (Олег 2026-08-23). Закрываем окно очага и
  // открываем Рынок сразу на торговле яйцами.
  const goBuyEggs = () => {
    setOpen(false);
    if (onBuyEggs) onBuyEggs();
  };

  // 🔱 Воткнуть Копьё Ходока в очаг → синее пламя, яйца не нужны до конца этой
  // зимы и всю следующую (Olegka 2026-09-18).
  const doStickSpear = async () => {
    if (spearBusy || !onStickSpear) return;
    setSpearBusy(true);
    try { await onStickSpear(); }
    catch (_) { /* тост покажет вызывающий слой */ }
    finally { setSpearBusy(false); }
  };

  const endStr = (() => {
    try { return new Date(winter.endsAt).toLocaleString(dloc(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  })();

  return (
    <>
      <button
        type="button"
        className={`winter-hearth-btn${spearStuck ? ' winter-hearth-btn--spear' : frozen ? ' winter-hearth-btn--frozen' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={t('winter.hearth')}
      >
        <span className="winter-hearth-btn__flame">{spearStuck ? '🔱' : frozen ? '🧊' : '🔥'}</span>
        <span className="winter-hearth-btn__badge">{badge}</span>
      </button>

      {open && createPortal(
        <div className="winter-modal__overlay" onClick={() => setOpen(false)}>
          <div className="winter-modal" onClick={(e) => e.stopPropagation()}>
            <div className="winter-modal__head">
              <span className="winter-modal__title">❄️ {t('winter.title')}</span>
              <button className="winter-modal__close" onClick={() => setOpen(false)}>✕</button>
            </div>

            <p className="winter-modal__lead">{t('winter.lead')}</p>

            <div className="winter-modal__grid">
              <div className="winter-modal__row"><span>{t('winter.workers')}</span><b>{workers}</b></div>
              <div className="winter-modal__row"><span>{t('winter.dailyCost')}</span><b>{dailyCost} 🥚/{t('winter.dayShort')}</b></div>
              <div className="winter-modal__row"><span>{t('winter.warmLeft')}</span><b>{badge}</b></div>
            </div>

            {frozen && !spearStuck && <div className="winter-modal__frozen">{t('winter.frozenWarn')}</div>}

            {spearStuck && (
              <div className="winter-modal__spear winter-modal__spear--stuck">
                <div className="winter-modal__spear-title">🔱 {t('winter.spearStuckTitle')}</div>
                <div className="winter-modal__spear-desc">{t('winter.spearStuckDesc')}</div>
              </div>
            )}

            {spearEligible && (
              <div className="winter-modal__spear">
                <div className="winter-modal__spear-desc">{t('winter.spearHint')}</div>
                <button
                  className="winter-modal__spearbtn"
                  disabled={spearBusy}
                  onClick={doStickSpear}
                >
                  {spearBusy ? '…' : `🔱 ${t('winter.spearStick')}`}
                </button>
              </div>
            )}

            {!spearStuck && (
            <div className="winter-modal__eat">
              <div className="winter-modal__balance">{t('winter.inWarehouse')}: <b>{warehouse} 🥚</b></div>
              {warehouse <= 0 ? (
                <>
                  <div className="winter-modal__frozen">{t('winter.noEggsBuy')}</div>
                  <button className="winter-modal__buy" onClick={goBuyEggs}>
                    🛒 {t('winter.buyEggs')}
                  </button>
                </>
              ) : (
                <>
                  <div className="winter-modal__inputrow">
                    <input
                      type="number"
                      min="0"
                      max={warehouse}
                      value={amount}
                      placeholder="0"
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                  <button
                    className="winter-modal__feed"
                    disabled={busy || !(Math.floor(Number(amount) || 0) > 0) || Math.floor(Number(amount) || 0) > warehouse}
                    onClick={doEat}
                  >
                    {busy ? '…' : `🔥 ${t('winter.feed')}`}
                  </button>
                  <button className="winter-modal__buy winter-modal__buy--link" onClick={goBuyEggs}>
                    🛒 {t('winter.buyEggs')}
                  </button>
                </>
              )}
            </div>
            )}

            {/* ❄️ Безработные: отдельный очаг (Олег 2026-08-21).
                🔱 Копьё в очаге греет и безработных → блок не нужен (Olegka 2026-09-18) */}
            {!spearStuck && (
            <div className="winter-modal__unemployed">
              <div className="winter-modal__uhead">🧑‍🌾 {t('winter.unemployedTitle')}</div>
              {unemployed <= 0 ? (
                <div className="winter-modal__usafe">{t('winter.noUnemployed')}</div>
              ) : (
                <>
                  <div className="winter-modal__grid">
                    <div className="winter-modal__row"><span>{t('winter.unemployed')}</span><b>{unemployed}</b></div>
                    <div className="winter-modal__row"><span>{t('winter.unemployedCost')}</span><b>{uDailyCost} 🥚/{t('winter.dayShort')}</b></div>
                    <div className="winter-modal__row"><span>{t('winter.unemployedWarmLeft')}</span><b>{uWarmStr}</b></div>
                  </div>
                  {uAtRisk
                    ? <div className="winter-modal__frozen">{t('winter.unemployedRiskWarn')}</div>
                    : <div className="winter-modal__usafe">{t('winter.unemployedSafe')}</div>}
                  <div className="winter-modal__inputrow">
                    <input
                      type="number"
                      min="0"
                      max={warehouse}
                      value={uAmount}
                      placeholder="0"
                      onChange={(e) => setUAmount(e.target.value)}
                    />
                  </div>
                  <button
                    className="winter-modal__feed"
                    disabled={uBusy || !(Math.floor(Number(uAmount) || 0) > 0) || Math.floor(Number(uAmount) || 0) > warehouse}
                    onClick={doEatUnemployed}
                  >
                    {uBusy ? '…' : `🔥 ${t('winter.feedUnemployed')}`}
                  </button>
                </>
              )}
            </div>
            )}

            {endStr && <div className="winter-modal__foot">{t('winter.endsOn')} {endStr}</div>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
