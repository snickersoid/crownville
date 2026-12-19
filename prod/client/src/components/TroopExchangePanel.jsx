import { useState, useMemo } from 'react';
import GameIcon from './GameIcon';
import { useT } from '../i18n/index.jsx';
import { tTroopName } from '../i18n/translate.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

// Раздел «Обмен войск» в здании «Военные» (Olegka 2026-08-20).
// Вход разовый — 0.1 GRAM или голдой по курсу. Дальше меняем один тип войск на
// другой «по курсу» стоимости обучения с амортизацией (наценкой дома).
export default function TroopExchangePanel({ troopExchange, troops, troopConfig, onUnlock, onExchange }) {
  const { t } = useT();
  const info = troopExchange || {};
  const unlocked = !!info.unlocked;

  const [fromType, setFromType] = useState('catapults');
  const [toType, setToType] = useState('cavalry');
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { kind:'ok'|'err', text }

  const name = (type) => {
    try { return tTroopName(type, t); } catch { return troopConfig?.[type]?.namePlural || type; }
  };
  const icon = (type) => troopConfig?.[type]?.icon || '';
  const owned = (type) => Math.floor(troops?.[type] || 0);

  const rate = info.rates?.[fromType]?.[toType] || 0;
  const nNum = Math.max(0, Math.floor(Number(count) || 0));
  const received = fromType !== toType ? Math.floor(nNum * rate) : 0;

  const rateFull = useMemo(() => {
    // «новое-на-новое», без амортизации — чтобы показать наглядно наценку.
    const fv = info.unitValues?.[fromType] || 0;
    const tv = info.unitValues?.[toType] || 0;
    if (!fv || !tv) return 0;
    return fv / tv;
  }, [info.unitValues, fromType, toType]);

  const handleUnlock = async (payWith) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      await onUnlock(payWith);
      setMsg({ kind: 'ok', text: t('trx.unlocked') });
    } catch (e) {
      setMsg({ kind: 'err', text: unlockErr(e?.message, t) });
    } finally { setBusy(false); }
  };

  const handleExchange = async () => {
    if (busy) return;
    if (fromType === toType) { setMsg({ kind: 'err', text: t('trx.errSameType') }); return; }
    if (nNum < 1) { setMsg({ kind: 'err', text: t('trx.errNoCount') }); return; }
    if (nNum > owned(fromType)) { setMsg({ kind: 'err', text: t('trx.errNotEnoughType') }); return; }
    if (received < 1) { setMsg({ kind: 'err', text: t('trx.errTooSmall') }); return; }
    setBusy(true); setMsg(null);
    try {
      const data = await onExchange(fromType, toType, nNum);
      const got = data?.exchanged?.received ?? received;
      setMsg({ kind: 'ok', text: t('trx.exchangeDone', { from: nNum, fromName: name(fromType), got, toName: name(toType) }) });
    } catch (e) {
      setMsg({ kind: 'err', text: exchangeErr(e?.message, t) });
    } finally { setBusy(false); }
  };

  return (
    <div className="build-panel troop-exchange">
      <div className="troop-exchange__head">
        <span className="troop-exchange__title">🔁 {t('trx.title')}</span>
      </div>

      {!unlocked ? (
        <div className="troop-exchange__lock">
          <p className="troop-exchange__desc">
            {t('trx.lockDesc')}
          </p>
          <div className="troop-exchange__unlock-btns">
            <button className="troop-exchange__btn troop-exchange__btn--ton" disabled={busy} onClick={() => handleUnlock('ton')}>
              {t('trx.openForTon', { ton: info.entryTon ?? 0.1 })}
            </button>
            <button className="troop-exchange__btn troop-exchange__btn--gold" disabled={busy} onClick={() => handleUnlock('gold')}>
              {t('trx.openForGold', { gold: formatNum(info.entryGold || 0) })}
            </button>
          </div>
        </div>
      ) : (
        <div className="troop-exchange__body">
          <div className="troop-exchange__label">{t('trx.giveLabel')}</div>
          <div className="troop-exchange__row">
            {TROOP_TYPES.map((type) => (
              <button
                key={type}
                className={`troop-exchange__pick ${fromType === type ? 'is-active' : ''}`}
                onClick={() => { setFromType(type); if (toType === type) setToType(TROOP_TYPES.find((x) => x !== type)); }}
              >
                <GameIcon icon={icon(type)} size={26} />
                <span className="troop-exchange__pick-name">{name(type)}</span>
                <span className="troop-exchange__pick-own">{formatNum(owned(type))}</span>
              </button>
            ))}
          </div>

          <div className="troop-exchange__count">
            <span>{t('trx.countLabel')}</span>
            <input
              type="number" min="1" step="1" value={count}
              onChange={(e) => setCount(e.target.value)}
            />
            <button className="troop-exchange__max" onClick={() => setCount(owned(fromType))}>MAX</button>
          </div>

          <div className="troop-exchange__label">{t('trx.getLabel')}</div>
          <div className="troop-exchange__row">
            {TROOP_TYPES.filter((x) => x !== fromType).map((type) => (
              <button
                key={type}
                className={`troop-exchange__pick ${toType === type ? 'is-active' : ''}`}
                onClick={() => setToType(type)}
              >
                <GameIcon icon={icon(type)} size={26} />
                <span className="troop-exchange__pick-name">{name(type)}</span>
              </button>
            ))}
          </div>

          <div className="troop-exchange__preview">
            <div className="troop-exchange__preview-main">
              −{formatNum(nNum)} {name(fromType)} → <b>+{formatNum(received)} {name(toType)}</b>
            </div>
            <div className="troop-exchange__preview-sub">
              {t('trx.rateLine', { fromName: name(fromType), rate: rate.toFixed(2), toName: name(toType) })}
              {rateFull > 0 && (
                <> {t('trx.rateNoAmort', { full: rateFull.toFixed(2), pct: Math.round((1 - (info.amort ?? 0.75)) * 100) })}</>
              )}
            </div>
          </div>

          <button
            className="troop-exchange__btn troop-exchange__btn--do"
            disabled={busy || received < 1 || nNum < 1 || nNum > owned(fromType) || fromType === toType}
            onClick={handleExchange}
          >
            {t('trx.doExchange')}
          </button>
        </div>
      )}

      {msg && (
        <div className={`troop-exchange__msg troop-exchange__msg--${msg.kind}`}>{msg.text}</div>
      )}
    </div>
  );
}

function formatNum(n) {
  const v = Math.floor(Number(n) || 0);
  return v.toLocaleString('ru-RU');
}

function unlockErr(m, t) {
  if (!m) return t('trx.errUnlockFail');
  if (/not enough ton/i.test(m)) return t('trx.errNotEnoughTon');
  if (/not enough gold/i.test(m)) return t('trx.errNotEnoughGold');
  return m;
}

function exchangeErr(m, t) {
  if (!m) return t('trx.errExchangeFail');
  if (/not enough troops/i.test(m)) return t('trx.errNotEnoughTroops');
  if (/EXCHANGE_TOO_SMALL|слишком мало/i.test(m)) return t('trx.errTooSmall');
  if (/NO_TARGET_BUILDING|Постройте/i.test(m)) return t('trx.errNoTargetBuilding');
  if (/TARGET_CAP|Кэп/i.test(m)) return t('trx.errTargetCap');
  if (/EXCHANGE_LOCKED|не открыт/i.test(m)) return t('trx.errLocked');
  return m;
}
