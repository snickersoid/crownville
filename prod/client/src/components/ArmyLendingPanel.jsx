import { useState, useEffect, useCallback } from 'react';
import { useT } from '../i18n/index.jsx';
import GameIcon from './GameIcon';
import * as api from '../api';

const TROOP_ICONS = { infantry: '/uploads/icon_troop_infantry.png', archers: '/uploads/icon_troop_archers.png', cavalry: '/uploads/icon_troop_cavalry.png', catapults: '/uploads/icon_troop_catapults.png' };
const TROOP_KEYS = ['infantry', 'archers', 'cavalry', 'catapults'];
const DURATIONS = [4, 8, 12, 24];

function formatTime(sec, t) {
  if (sec <= 0) return '—';
  const hu = t?.('common.hour') ?? 'h';
  const mu = t?.('common.min') ?? 'm';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}${hu} ${m}${mu}` : `${m}${mu}`;
}

export default function ArmyLendingPanel({ player, clanInfo, onClose, onReload }) {
  const { t } = useT();

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [targetId, setTargetId] = useState('');
  const [troopType, setTroopType] = useState('infantry');
  const [count, setCount] = useState('');
  const [duration, setDuration] = useState(4);

  const loadStatus = useCallback(async () => {
    try {
      const data = await api.getArmyLending();
      setStatus(data);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const handleLend = async () => {
    setError(null); setSuccess(null); setLoading(true);
    try {
      const result = await api.lendArmy(targetId, troopType, +count, duration);
      setSuccess(`${t('lending.sentMsg')} ${result.tonCost > 0 ? `${t('lending.cost')} ${result.tonCost} GRAM` : t('lending.freeClan')}`);
      setCount(''); setTargetId('');
      setTimeout(() => setSuccess(null), 3000);
      await loadStatus();
      onReload?.();
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const handleRecall = async (lendId) => {
    setError(null); setLoading(true);
    try {
      const result = await api.recallArmy(lendId);
      setSuccess(`${t('lending.recalled')} ${result.returned}x ${t('troops.' + result.type) || result.type}`);
      setTimeout(() => setSuccess(null), 2000);
      await loadStatus();
      onReload?.();
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const now = Math.floor(Date.now() / 1000);
  const members = clanInfo?.members || [];

  return (
    <div className="army-overlay" onClick={onClose}>
      <div className="army-panel" onClick={e => e.stopPropagation()}>
        <button className="army-panel__close" onClick={onClose}>✕</button>
        <div className="army-panel__title">⚔️ {t('lending.title')}</div>

        {error && <div className="army-panel__error">{error}</div>}
        {success && <div className="army-panel__success">{success}</div>}

        {status && (
          <div className="army-panel__troops">
            {Object.entries(status.troops).filter(([,v]) => v > 0).map(([tp, v]) => (
              <div key={tp} className="army-panel__troop"><GameIcon icon={TROOP_ICONS[tp]} size={18} /> {v} {t('troops.' + tp)}</div>
            ))}
            <div className="army-panel__troop" style={{ color: '#fbbf24' }}>
              📤 {status.alreadyLent}/{status.maxLendable}
            </div>
          </div>
        )}

        <div className="army-panel__section-title">{t('lending.sendTroops')}</div>
        <div className="army-panel__form">
          {members.length > 0 ? (
            <select value={targetId} onChange={e => setTargetId(e.target.value)}>
              <option value="">{t('lending.selectPlayer')}</option>
              {members.filter(m => m.id !== player?.telegramId && m.id !== player?.id).map(m => (
                <option key={m.id} value={m.id}>🏰 {m.displayName || m.username || m.id}</option>
              ))}
              <option value="__custom">📝 {t('lending.enterManual')}</option>
            </select>
          ) : (
            <input value={targetId} onChange={e => setTargetId(e.target.value)} placeholder={t('lending.playerId')} />
          )}
          {targetId === '__custom' && (
            <input value="" onChange={e => setTargetId(e.target.value)} placeholder={t('lending.playerTgId')} />
          )}
          <select value={troopType} onChange={e => setTroopType(e.target.value)}>
            {TROOP_KEYS.map(k => (
              <option key={k} value={k}>{t('troops.' + k)} ({status?.troops?.[k] || 0})</option>
            ))}
          </select>
          <input type="number" inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} placeholder={t('lending.amount')} min={1} />
          <select value={duration} onChange={e => setDuration(+e.target.value)}>
            {DURATIONS.map(d => <option key={d} value={d}>{d} {t('lending.hours')}</option>)}
          </select>
          <button onClick={handleLend} disabled={loading || !targetId || targetId === '__custom' || !count || +count <= 0}>
            {t('lending.send')}
          </button>
        </div>

        {status?.lentOut?.length > 0 && (
          <>
            <div className="army-panel__section-title">📤 {t('lending.sent')} ({status.lentOut.length})</div>
            {status.lentOut.map(l => (
              <div key={l.id} className="army-lend">
                <div className="army-lend__header">
                  <span className="army-lend__type"><GameIcon icon={TROOP_ICONS[l.type]} size={18} /> {l.count}x {t('troops.' + l.type)}</span>
                  <span className="army-lend__time">⏳ {formatTime(l.returnAt - now, t)}</span>
                </div>
                <div className="army-lend__details">
                  → {l.username || l.to} {l.isClan ? '🏰' : `💎`}
                </div>
                <button className="army-lend__btn" onClick={() => handleRecall(l.id)} disabled={loading}>
                  {t('lending.recall')}
                </button>
              </div>
            ))}
          </>
        )}

        {status?.lentIn?.length > 0 && (
          <>
            <div className="army-panel__section-title">📥 {t('lending.received')} ({status.lentIn.length})</div>
            {status.lentIn.map(l => (
              <div key={l.id} className="army-lend">
                <div className="army-lend__header">
                  <span className="army-lend__type"><GameIcon icon={TROOP_ICONS[l.type]} size={18} /> {l.count}x {t('troops.' + l.type)}</span>
                  <span className="army-lend__time">⏳ {formatTime(l.returnAt - now, t)}</span>
                </div>
                <div className="army-lend__details">
                  ← {l.username || l.from} {l.isClan ? '🏰' : '💎'}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
