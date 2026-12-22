import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import { fetchRankings } from '../api';
import GameIcon from './GameIcon';
import { useT } from '../i18n/index.jsx';
import KingdomShowcase from './KingdomShowcase'; // витрина королевств (13.12.2026)
import { kingdomText } from './kingdomText';

function formatNumber(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

const TAB_IDS = ['season', 'power', 'likes', 'battles', 'economy', 'referrals', 'clans']; // season — Сезон 1 (12.12)

// Custom drawn PNGs (owner: "у нас всё отрисовано") — GameIcon falls back to an
// emoji automatically if a path ever fails to load.
const TAB_ICONS = {
  season: '/uploads/icon_trophy.png', // Сезон 1 (12.12)
  power: '/uploads/icon_power.png',
  likes: '❤️', // лайки королевств (13.12.2026)
  battles: '/uploads/icon_attack.png',
  economy: '/uploads/icon_res_gold.png',
  referrals: '/uploads/icon_stat_population.png',
  clans: '/uploads/icon_nav_townhall.png',
};
const MEDAL = ['🥇', '🥈', '🥉'];


export default function RankingsPanel({ onClose, classicBg, onChanged }) {
  const { t, lang } = useT();
  const K = kingdomText(lang);
  const [kingdom, setKingdom] = useState(null); // чьё королевство открыто
  const [tab, setTab] = useState('power');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [brOpen, setBrOpen] = useState(null);   // id записи, у которой открыта всплывающая расшифровка силы

  const load = useCallback(async (tabId) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchRankings(tabId);
      setData(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(tab); }, [tab, load]);

  const switchTab = (tabId) => {
    if (tabId === tab) return;
    setTab(tabId);
    setData(null);
  };

  return (
    <div className="rankings-overlay" onClick={onClose}>
      <div className="rankings-panel" onClick={(e) => e.stopPropagation()}>
        <button className="rankings-panel__close" onClick={onClose}>✕</button>

        <div className="rankings-panel__header">
          <div className="rankings-panel__title"><GameIcon icon="/uploads/icon_trophy.png" size={18} /> {t('rankings.title') || 'Rankings'}</div>
          {data && <div className="rankings-panel__subtitle">{data.total} {t('rankings.participants') || 'participants'}</div>}
        </div>

        <div className="rankings-panel__tabs">
          {TAB_IDS.map((id) => (
            <button
              key={id}
              className={`rankings-panel__tab${tab === id ? ' rankings-panel__tab--active' : ''}`}
              onClick={() => switchTab(id)}
            >
              <span className="rankings-panel__tab-icon"><GameIcon icon={TAB_ICONS[id]} size={18} /></span>
              <span className="rankings-panel__tab-label">{id === 'likes' ? K('tabLikes') : t('rankings.tab_' + id) || id}</span>
            </button>
          ))}
        </div>

        {data?.myRank && !data.entries.find(e => e.isMe) && (
          <div className="rankings-panel__my-rank">
            {t('rankings.yourRank') || 'Your rank'}: <b>#{data.myRank}</b>
          </div>
        )}

        {tab !== 'clans' && (
          <div className="rankings-panel__kv">
            <span>{K('hint')}</span>
            <button type="button" onClick={() => setKingdom({ id: 'me' })}>{K('mine')}</button>
          </div>
        )}

        <div className="rankings-panel__list">
          {loading && (
            <div className="rankings-panel__loading">{t('common.loading')}</div>
          )}
          {error && (
            <div className="rankings-panel__error">{error}</div>
          )}
          {!loading && !error && data?.entries?.length === 0 && (
            <div className="rankings-panel__empty">{tab === 'likes' ? K('likesEmpty') : tab === 'season' ? (t('rankings.seasonEmpty') || t('common.noData')) : t('common.noData')}</div>
          )}
          {!loading && data?.entries?.map((entry) => (
            <div
              key={entry.id}
              className={`rankings-panel__row${entry.isMe ? ' rankings-panel__row--me' : ''}${tab !== 'clans' ? ' rankings-panel__row--open' : ''}`}
              {...(tab !== 'clans' ? {
                role: 'button', tabIndex: 0,
                onClick: () => setKingdom(entry),
                onKeyDown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setKingdom(entry); },
              } : null)}
            >
              <div className="rankings-panel__rank">
                {entry.rank <= 3 ? MEDAL[entry.rank - 1] : `#${entry.rank}`}
              </div>

              <div className="rankings-panel__avatar-cell">
                {(() => {
                  const avatarInner = entry.avatarUrl ? (
                    <img src={entry.avatarUrl} className="rankings-panel__avatar" alt=""
                      loading="lazy" decoding="async" width={32} height={32} />
                  ) : (
                    <div className="rankings-panel__avatar rankings-panel__avatar--placeholder">
                      {tab === 'clans' ? '🏰' : '👤'}
                    </div>
                  );
                  // Elite frame wraps the avatar OR the placeholder — the 12 sword
                  // winners (e.g. Дрон 446223925) wear it even without a photo.
                  return (entry.eliteFrame || entry.shieldFrame) ? (
                    <span className={`elite-frame${entry.shieldFrame && !entry.eliteFrame ? ' elite-frame--silver' : ''}`}>{avatarInner}</span>
                  ) : avatarInner;
                })()}
              </div>

              <div className="rankings-panel__info">
                <div className="rankings-panel__name">
                  {entry.name}
                  {entry.isAmbassador && <span className="rankings-panel__badge">⭐</span>}
                  {entry.isFounder && <span className="rankings-panel__badge rankings-panel__badge--founder" title={t('rankings.founder') || trx("Основатель Кроунвиля")}>🛡</span>}
                  {entry.isMe && <span className="rankings-panel__badge rankings-panel__badge--me">{t('rankings.you') || 'YOU'}</span>}
                </div>
                {entry.clanName && tab !== 'clans' && (
                  <div className="rankings-panel__clan">{entry.clanName}</div>
                )}
                {tab === 'clans' && (
                  <div className="rankings-panel__clan">{t('common.level')}{entry.level} · {entry.memberCount} {t('clan.members')}</div>
                )}
              </div>

              <div className="rankings-panel__value">
                {tab === 'power' && (
                  <>
                    <span className="rankings-panel__main-val" style={{ position: 'relative', cursor: 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); setBrOpen(brOpen === entry.id ? null : entry.id); }}>
                      <GameIcon icon="/uploads/icon_power.png" size={13} /> {formatNumber(entry.value)}
                      {brOpen === entry.id && entry.armyBreakdown && (
                        <span style={{ position: 'absolute', right: 0, top: '110%', zIndex: 20, minWidth: 150, padding: '7px 10px', borderRadius: 10, background: 'rgba(12,16,32,.97)', border: '1px solid rgba(255,209,92,.35)', boxShadow: '0 6px 18px rgba(0,0,0,.5)', fontSize: 11, lineHeight: 1.5, textAlign: 'left', whiteSpace: 'nowrap', color: '#e6ebf5', fontWeight: 600 }}>
                          <div>{t('rankings.brBase') || 'base'}: <b>{formatNumber(entry.armyBreakdown.base || 0)}</b></div>
                          <div>{t('rankings.brResearch') || 'research'}: <b>{formatNumber(entry.armyBreakdown.research || 0)}</b></div>
                          <div>{t('rankings.brHeroes') || 'heroes'}: <b>{formatNumber(entry.armyBreakdown.heroes || 0)}</b></div>
                          <div>{t('rankings.brClan') || 'clan'}: <b>{formatNumber(entry.armyBreakdown.clan || 0)}</b></div>
                        </span>
                      )}
                    </span>
                  </>
                )}
                {tab === 'season' && (
                  <div className="rankings-panel__sub">{t('rankings.seasonWins', { n: entry.value }) || `${entry.value}`}</div>
                )}
                {tab === 'likes' && (
                  <span className="rankings-panel__main-val"><GameIcon icon="❤️" size={13} /> {formatNumber(entry.value)}</span>
                )}
                {tab === 'battles' && (
                  <>
                    <span className="rankings-panel__main-val">{entry.battlesWon} {t('rankings.wins') || 'W'}</span>
                    <span className="rankings-panel__sub-val">{entry.winRate}% · {entry.battlesTotal} {t('common.total')}</span>
                  </>
                )}
                {tab === 'economy' && (
                  <>
                    <span className="rankings-panel__main-val">{entry.tier}</span>
                    <span className="rankings-panel__sub-val">🏦 {formatNumber(entry.capital != null ? entry.capital : (entry.depositValue || 0))} · 🎰 {formatNumber(entry.binaryVolume || 0)}</span>
                  </>
                )}
                {tab === 'referrals' && (
                  <span className="rankings-panel__main-val">{entry.referralCount} {t('rankings.refs') || 'refs'}</span>
                )}
                {tab === 'clans' && (
                  <>
                    <span className="rankings-panel__main-val"><GameIcon icon="/uploads/icon_power.png" size={13} /> {formatNumber(entry.totalPower)}</span>
                    <span className="rankings-panel__sub-val">{entry.totalWins}{t('rankings.winsShort') || 'W'} / {entry.totalBattles}{t('rankings.battlesShort') || 'B'}</span>
                  </>
                )}
              </div>
              {tab !== 'clans' && <span className="rankings-panel__go" aria-hidden="true" />}
            </div>
          ))}
        </div>
      </div>
      {kingdom && <span onClick={(e) => e.stopPropagation()}><KingdomShowcase id={kingdom.id} name={kingdom.name} avatarUrl={kingdom.avatarUrl} classicBg={classicBg} onChanged={onChanged} onClose={() => { setKingdom(null); if (tab === 'likes') load(tab); }} /></span>}
    </div>
  );
}
