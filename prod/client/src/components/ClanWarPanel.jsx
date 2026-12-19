import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { getClanWarStatus, getClanWarLeaderboard } from '../api';

/**
 * Clan War modal. Shows the current season state, a leaderboard, and
 * (when the player is in a clan) their own clan's contribution.
 *
 * We call two endpoints:
 *   /api/clan-war/status       — per-player summary
 *   /api/clan-war/leaderboard  — top N clans
 *
 * Both endpoints return `enabled: false` when CLAN_WAR_ENABLED is off,
 * in which case we show a lightweight "coming soon" stub instead.
 */
function fmtTimeLeft(endAt, t) {
  const now = Math.floor(Date.now() / 1000);
  const s = Math.max(0, endAt - now);
  if (s <= 0) return t('clanWar.endingNow') || 'Closing...';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function ClanWarPanel({ open, onClose }) {
  const { t } = useT();
  const [status, setStatus] = useState(null);
  const [board, setBoard] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (!open) { setStatus(null); setBoard(null); setErr(null); return; }
    let alive = true;
    Promise.all([getClanWarStatus(), getClanWarLeaderboard()])
      .then(([s, b]) => {
        if (!alive) return;
        setStatus(s);
        setBoard(b);
      })
      .catch((e) => { if (alive) setErr(e?.message || 'Failed to load clan war'); });
    return () => { alive = false; };
  }, [open]);

  if (!open) return null;

  const enabled = status?.enabled ?? board?.enabled ?? false;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal clan-war-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal__header">
          <div className="modal__title">{t('clanWar.title') || 'Clan War'}</div>
          <button className="modal__close" onClick={onClose}>✕</button>
        </div>

        {!enabled ? (
          <div className="clan-war-panel__empty">
            {t('clanWar.disabled') || 'Clan War is launching on beta soon. Stay tuned.'}
          </div>
        ) : (
          <>
            <div className="clan-war-panel__season">
              <div className="clan-war-panel__season-title">
                {t('clanWar.season') || 'Season'} #{status?.season ?? '?'}
              </div>
              <div className="clan-war-panel__season-meta">
                {status?.status === 'running'
                  ? `${t('clanWar.endsIn') || 'Ends in'} ${fmtTimeLeft(status?.endAt || 0, t)}`
                  : (status?.status || 'idle')}
              </div>
              {board?.pendingKingBonus > 0 && (
                <div className="clan-war-panel__pool">
                  💎 {t('clanWar.pool') || 'Winner pool'}: {Number(board.pendingKingBonus).toFixed(2)} GRAM
                </div>
              )}
            </div>

            {status?.clanId ? (
              <div className="clan-war-panel__mine">
                <div className="clan-war-panel__mine-label">
                  {t('clanWar.yourClan') || 'Your clan this season'}
                </div>
                <div className="clan-war-panel__mine-points">
                  {(status.entry?.points || 0).toLocaleString()} {t('clanWar.points') || 'pts'}
                </div>
              </div>
            ) : (
              <div className="clan-war-panel__mine clan-war-panel__mine--none">
                {t('clanWar.joinAClan') || 'Join a clan to participate in Clan War'}
              </div>
            )}

            <div className="clan-war-panel__board">
              <div className="clan-war-panel__board-title">
                {t('clanWar.leaderboard') || 'Leaderboard'}
              </div>
              {(board?.leaderboard || []).length === 0 ? (
                <div className="clan-war-panel__empty">
                  {t('clanWar.noScores') || 'No scores yet — win a king battle to get on the board.'}
                </div>
              ) : (
                <ol className="clan-war-panel__list">
                  {(board.leaderboard || []).map((row, idx) => (
                    <li key={row.clanId} className={`clan-war-row clan-war-row--rank-${Math.min(idx + 1, 4)}`}>
                      <span className="clan-war-row__rank">#{idx + 1}</span>
                      <span className="clan-war-row__name">
                        {row.tag ? `[${row.tag}] ` : ''}{row.name}
                      </span>
                      <span className="clan-war-row__pts">
                        {row.points.toLocaleString()} {t('clanWar.points') || 'pts'}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {(board?.winners || []).length > 0 && (
              <div className="clan-war-panel__history">
                <div className="clan-war-panel__board-title">
                  {t('clanWar.lastWinners') || 'Last season winners'}
                </div>
                <ol className="clan-war-panel__list">
                  {board.winners.map((w) => (
                    <li key={w.clanId} className="clan-war-row">
                      <span className="clan-war-row__rank">#{w.rank}</span>
                      <span className="clan-war-row__name">{w.clanId}</span>
                      <span className="clan-war-row__pts">
                        {w.points.toLocaleString()} {t('clanWar.points') || 'pts'} · {Math.round((w.rewardBps || 0) / 100)}%
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}

        {err && <div className="clan-war-panel__error">{err}</div>}
      </div>
    </div>
  );
}
