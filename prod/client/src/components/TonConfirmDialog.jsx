import { createPortal } from 'react-dom';
import { useT } from '../i18n/index.jsx';
import { UiIcon } from '../contexts/UiIconsContext';

export default function TonConfirmDialog({ title, description, tonCost, currentTons, onConfirm, onCancel }) {
  const { t } = useT();
  const canAfford = currentTons >= tonCost;
  const deficit = +(tonCost - currentTons).toFixed(2);

  return createPortal(
    <div className="ton-confirm-overlay" onClick={onCancel}>
      <div className="ton-confirm" onClick={e => e.stopPropagation()}>
        <div className="ton-confirm__title">{title}</div>
        {description && <div className="ton-confirm__desc">{description}</div>}

        <div className="ton-confirm__cost">
          <UiIcon id="currency_ton" size={22} />
          <span className="ton-confirm__cost-value">{tonCost} GRAM</span>
        </div>

        <div className="ton-confirm__balance">
          {t('tonConfirm.balance')}: <span className={canAfford ? 'ton-confirm__ok' : 'ton-confirm__lack'}>{currentTons.toFixed(2)} GRAM</span>
        </div>

        {!canAfford && (
          <div className="ton-confirm__deficit">
            {t('tonConfirm.needMore', { amount: deficit })}
          </div>
        )}

        <div className="ton-confirm__buttons">
          <button className="ton-confirm__btn ton-confirm__btn--cancel" onClick={onCancel}>
            {t('tonConfirm.cancel')}
          </button>
          {canAfford ? (
            <button className="ton-confirm__btn ton-confirm__btn--ok" onClick={onConfirm}>
              {t('tonConfirm.confirm')}
            </button>
          ) : (
            // 2026-08-14 (Oleg): недостаточно GRAM → предложить пополнить (откроет кошелёк-пополнение)
            <button
              className="ton-confirm__btn ton-confirm__btn--ok"
              onClick={() => { onCancel?.(); window.dispatchEvent(new CustomEvent('crownville:open-wallet')); }}
            >
              {t('tonConfirm.topup')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
