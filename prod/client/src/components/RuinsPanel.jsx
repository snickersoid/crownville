import { useState, useEffect, useCallback } from 'react';
import { fetchRuins, raidRuin } from '../api';
import { useT } from '../i18n/index.jsx';

// 💀 Ивент «Полная Анигиляция» (бывш. «Руины после зимы», Олег 2026-08-24/25).
// Инлайн на титульной странице PvP — теперь виден ВСЕМ лигам с армией ≥100
// (Олег 2026-08-25: «Ивент для новичков превращается в Ивент для всех»). Крушим
// брошенные зимой города: СО 2-ГО удара город теряет грейд ВСЕХ зданий сразу, 100%
// вложенных в грейд ресурсов со всех зданий достаётся тому, кто обрушил (счётчик у
// города общий — гонка). Докрушенный до 1-го грейда замок «забывается» навсегда.
// У вымерших замков нет куполов. Города-донатеры (жгли огонь) в список не попадают.

const RES = [
  { key: 'gold', icon: '🪙' },
  { key: 'food', icon: '🍖' },
  { key: 'wood', icon: '🪵' },
  { key: 'ore', icon: '⛏️' },
];

function fmt(n) {
  n = Math.round(Number(n) || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

export default function RuinsPanel({ onLooted }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    try {
      const r = await fetchRuins();
      setData(r);
    } catch {
      setData({ eligible: false });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const doRaid = async (targetId) => {
    if (busyId) return;
    setBusyId(targetId);
    setMsg(null);
    try {
      const r = await raidRuin(targetId);
      if (r.error) {
        if (r.error === 'cooldown') setMsg({ ok: false, text: t('ruinx.cooldown', { n: r.cooldownLeft }) });
        else if (r.error === 'already_razed' || r.error === 'not_a_ruin') { setMsg({ ok: false, text: t('ruinx.alreadyRazed') }); load(); }
        else if (r.error === 'not_enough_troops') setMsg({ ok: false, text: t('ruinx.needTroops') });
        else setMsg({ ok: false, text: t('ruinx.tryAnother') });
      } else if (r.gradeDropped) {
        const l = r.loot || {};
        const loot = RES.filter(x => (l[x.key] || 0) > 0).map(x => `${x.icon}${fmt(l[x.key])}`).join(' ');
        setMsg({ ok: true, text: t('ruinx.gradeDropped', { th: r.thLevel, loot: loot || '—' }) + (r.razed ? t('ruinx.razedSuffix') : '') });
        onLooted && onLooted();
        load();
      } else {
        setMsg({ ok: true, text: t('ruinx.cracking', { hits: r.hitsToNext, unit: r.hitsToNext === 1 ? t('ruinx.hitOne') : t('ruinx.hitMany') }) });
        load();
      }
    } catch {
      setMsg({ ok: false, text: t('ruinx.noServer') });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return null;
  if (!data || !data.eligible) return null; // ивент для всех лиг с армией ≥100

  const ruins = data.ruins || [];

  return (
    <div className="battle-leagues-inline" style={{ marginBottom: 10 }}>
      <button
        type="button"
        className={`battle-troops-toggle${open ? ' battle-troops-toggle--open' : ''}`}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        style={{ background: 'linear-gradient(90deg,#6b4b2a,#8a5a2b)', boxShadow: '0 0 12px rgba(180,120,60,0.5)' }}
      >
        <span className="battle-troops-toggle__label">💀 {t('ruinx.title')} {ruins.length > 0 ? `· ${ruins.length}` : ''}</span>
        <span className="battle-troops-toggle__chevron">{open ? '▾' : '▸'}</span>
      </button>

      {open && (
        <div style={{ padding: '8px 4px' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
            <img src="/assets/village-ruined.png" alt="" width={72} height={72}
              style={{ flex: '0 0 auto', objectFit: 'contain', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.5))' }} />
            <div style={{ fontSize: 12, lineHeight: 1.4, color: '#e8d9c4' }}>
              {t('ruinx.intro')}
            </div>
          </div>

          {msg && (
            <div style={{
              fontSize: 12, padding: '6px 10px', borderRadius: 8, marginBottom: 8,
              background: msg.ok ? 'rgba(70,160,90,0.18)' : 'rgba(200,80,80,0.18)',
              border: `1px solid ${msg.ok ? 'rgba(70,160,90,0.5)' : 'rgba(200,80,80,0.5)'}`,
              color: msg.ok ? '#a7e6b8' : '#f0b3b3',
            }}>{msg.text}</div>
          )}

          {ruins.length === 0 && (
            <div style={{ fontSize: 12, color: '#b9a98f', textAlign: 'center', padding: '10px 0', lineHeight: 1.5 }}>
              🏳️ <b>{t('ruinx.emptyTitle')}</b><br/>
              {t('ruinx.emptyText')}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {ruins.map((c) => (
              <div key={c.targetId} style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px',
                background: 'rgba(70,45,25,0.35)', border: '1px solid rgba(150,100,55,0.35)', borderRadius: 8,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#f0e4d2', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    🏛️ {c.username} <span style={{ color: '#d9b98a', fontWeight: 700 }}>{t('ruinx.lvl', { n: c.thLevel })}</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#c9b596', marginTop: 2 }}>
                    {t('ruinx.perGrade')} {RES.filter(x => (c.nextGradeLoot?.[x.key] || 0) > 0).map(x => `${x.icon}${fmt(c.nextGradeLoot[x.key])}`).join(' ') || '—'}
                    {c.hits > 0 && <span style={{ color: '#e0a76a' }}> {t('ruinx.hitTimes', { n: c.hits })}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => doRaid(c.targetId)}
                  disabled={!!busyId}
                  style={{
                    flex: '0 0 auto', padding: '7px 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
                    fontSize: 12, fontWeight: 700, color: '#fff',
                    background: busyId === c.targetId ? '#5a3d22' : 'linear-gradient(90deg,#b5502a,#d9772f)',
                    opacity: busyId && busyId !== c.targetId ? 0.5 : 1,
                    boxShadow: '0 2px 6px rgba(0,0,0,0.4)',
                  }}
                >
                  {busyId === c.targetId ? '…' : t('ruinx.smash')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
