import { trx } from '../i18n/tx.js';
import { useState, useEffect } from 'react';
import { fetchLeagues, ackLeagueChest } from '../api';
import GameIcon from './GameIcon';
import { useT } from '../i18n/index.jsx';

// PvP-лиги на титульной странице боя (2026-08-19, Oleg): «сильные встречаются
// с сильными, слабые со слабыми». 5 лиг по силе королевства, в каждой — топ-50.
// Границы: 1k–10k, 10k–100k, 100k–1M, 1M–5M, 5M+ (высшая). Рендерится ИНЛАЙНОМ
// прямо на титульной странице PvP (без отдельной кнопки / модалки). Переиспользует
// стили .rankings-panel__*.
//
// 2026-08-19 (Oleg, 2-й заход): лиги подняты вверх титульной странички; топ-3
// лидера показываются горизонтальным подиумом (1-е место крупно в центре и «парит»,
// 2-е правее и мельче, 3-е ещё мельче), подсветка мест цветом; весь блок можно
// свернуть шевроном — как выставление войск.

function formatNumber(n) {
  // Убираем хвостовой «.0» (15.0M → 15M) — короче и аккуратнее в узких табах лиг.
  const trim = (v) => v.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e6) return trim(n / 1e6) + 'M';
  if (n >= 1e3) return trim(n / 1e3) + 'K';
  return String(Math.round(n));
}

function formatBand(min, max) {
  return max ? `${formatNumber(min)}–${formatNumber(max)}` : `${formatNumber(min)}+`;
}

const MEDAL = ['🥇', '🥈', '🥉'];

const RES_ICON = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };

// «Сундук за переход в лигу» (2026-08-20, Oleg): ежедневного дропа больше нет —
// ресы/яйца/артефакты капают только за PvP-бои. Единственная «просто получи»
// награда — сундук за ПОДЪЁМ в новую лигу: сервер начисляет его сам при заходе на
// страницу Лиг (когда игрок впервые попал в лигу выше прежней), а здесь мы лишь
// показываем красивое поздравление с содержимым сундука.
const CHEST_ART_RARITY_KEY = { common: 'rarityCommon', uncommon: 'rarityUncommon', rare: 'rarityRare', epic: 'rarityEpic', legendary: 'rarityLegendary' };
function LeagueChestBanner({ chest, onClaim }) {
  const { t } = useT();
  if (!chest) return null;
  const artCount = Math.floor(chest.artCount || 0);
  return (
    <div className="league-drop">
      <div className="league-drop__head">
        <span className="league-drop__title">{t('lgx.chestTitle')}</span>
        <span className="league-drop__league">{chest.leagueIcon} {chest.leagueName}</span>
      </div>
      <div className="league-drop__sub">
        {t('lgx.chestSubPre')} <b>{chest.leagueName}</b>{t('lgx.chestSubMid')} <b>{t('lgx.chestSubStore')}</b>{t('lgx.chestSubPost')}
      </div>
      <div className="league-drop__chips">
        {chest.gold > 0 && (
          <span className="league-drop__chip">🪙 {formatNumber(chest.gold)}</span>
        )}
        {chest.eggs > 0 && (
          <span className="league-drop__chip league-drop__chip--egg">🥚 {formatNumber(chest.eggs)}</span>
        )}
        {artCount > 0 && (
          <span className="league-drop__chip league-drop__chip--egg">🏺 {t('lgx.chestArt', { count: artCount, rarity: CHEST_ART_RARITY_KEY[chest.artRarity] ? t('lgx.' + CHEST_ART_RARITY_KEY[chest.artRarity]) : '' })}</span>
        )}
      </div>
      <button type="button" className="league-drop__claim" onClick={onClaim}>
        {t('lgx.chestClaim')}
      </button>
    </div>
  );
}

// Параметры пьедестала по месту: размер аватарки, цвет подсветки, медаль.
const PLACE_STYLE = {
  1: { size: 88, color: '#ffd700', medal: '🥇' },
  2: { size: 66, color: '#cdd6e6', medal: '🥈' },
  3: { size: 54, color: '#cd7f32', medal: '🥉' },
};

function LeagueAvatar({ entry, size }) {
  const silver = entry.shieldFrame && !entry.eliteFrame;
  const inner = entry.avatarUrl ? (
    <img src={entry.avatarUrl} className="league-podium__img" alt=""
      loading="lazy" decoding="async" style={{ width: size, height: size }} />
  ) : (
    <div className="league-podium__img league-podium__img--placeholder"
      style={{ width: size, height: size, fontSize: size * 0.5 }}>👤</div>
  );
  return (entry.eliteFrame || entry.shieldFrame)
    ? <span className={`elite-frame${silver ? ' elite-frame--silver' : ''}`}>{inner}</span>
    : inner;
}

// Горизонтальный подиум топ-3: 1-е крупно по центру, 2-е и 3-е мельче по бокам.
function Podium({ entries }) {
  const byRank = {};
  entries.slice(0, 3).forEach((e) => { byRank[e.rank] = e; });
  if (!byRank[1] && !byRank[2] && !byRank[3]) return null;

  const item = (place) => {
    const entry = byRank[place];
    if (!entry) return <div className="league-podium__slot league-podium__slot--empty" />;
    const st = PLACE_STYLE[place];
    return (
      <div className={`league-podium__slot league-podium__slot--p${place}${entry.isMe ? ' league-podium__slot--me' : ''}`}>
        <div className="league-podium__medal">{st.medal}</div>
        <div className="league-podium__float" style={{ animationDelay: `${place * 0.35}s` }}>
          <LeagueAvatar entry={entry} size={st.size} />
        </div>
        <div className="league-podium__name">{entry.name}</div>
        <div className="league-podium__val">
          <GameIcon icon="/uploads/icon_power.png" size={12} /> {formatNumber(entry.value)}
        </div>
        <div className="league-podium__base" style={{ background: st.color, boxShadow: `0 0 12px ${st.color}` }}>
          {place}
        </div>
      </div>
    );
  };

  // Порядок: 2-е слева, 1-е по центру (крупнее), 3-е справа.
  return (
    <div className="league-podium">
      {item(2)}
      {item(1)}
      {item(3)}
    </div>
  );
}

export default function LeaguesInline({ onClaimed }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [active, setActive] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // По умолчанию свёрнуто (2026-08-20, Oleg): чтобы Лиги не выскакивали при
  // каждом входе в PvP — открывается по желанию шевроном.
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchLeagues();
        if (!alive) return;
        setData(result);
        // По умолчанию открываем лигу игрока, иначе высшую непустую.
        const def = result.myLeague
          || (result.leagues.slice().reverse().find(l => l.count > 0)?.id)
          || result.leagues[0]?.id;
        setActive(def);
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const leagues = data?.leagues || [];
  const current = leagues.find(l => l.id === active) || null;
  const myInThisLeague = data?.myLeague === active;
  const entries = current?.entries || [];
  const rest = entries.filter(e => e.rank > 3);

  // Локально скрытый сундук (после «Забрать») — чтобы баннер исчез сразу, не дожидаясь
  // перезапроса. Сервер снимает «висящую» награду через ack.
  const [chestDismissed, setChestDismissed] = useState(false);
  const leagueChest = (!chestDismissed && data?.leagueChest) || null;

  // Сундук за переход начислен сервером при заходе — обновим игровое состояние,
  // чтобы новый баланс/яйца сразу отобразились (один раз на пришедший сундук).
  useEffect(() => {
    if (data?.leagueChest) onClaimed && onClaimed();
  }, [data?.leagueChest]);

  const claimChest = async () => {
    setChestDismissed(true);
    try { await ackLeagueChest(); } catch { /* награда уже начислена, ack не критичен */ }
  };

  return (
    <div className="battle-leagues-inline">
      {/* Сундук за переход в лигу (Oleg 2026-08-20): виден даже когда Лиги свёрнуты. */}
      <LeagueChestBanner chest={leagueChest} onClaim={claimChest} />

      {/* Заголовок-переключатель — можно свернуть как выставление войск. */}
      <button
        type="button"
        className={`battle-troops-toggle${open ? ' battle-troops-toggle--open' : ''}`}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
      >
        <span className="battle-troops-toggle__label">{t('lgx.toggleLabel')}</span>
        <span className="battle-troops-toggle__chevron">{open ? '▾' : '▸'}</span>
      </button>

      {open && (
        <>
          <div className="rankings-panel__tabs">
            {leagues.map((l) => (
              <button
                key={l.id}
                className={`rankings-panel__tab${active === l.id ? ' rankings-panel__tab--active' : ''}`}
                onClick={() => setActive(l.id)}
                style={l.color ? (active === l.id
                  ? { borderColor: l.color, background: `${l.color}26`, color: l.color }
                  : { borderColor: `${l.color}55`, color: l.color }) : undefined}
              >
                <span className="rankings-panel__tab-icon">{l.icon}</span>
                <span className="rankings-panel__tab-label">{formatBand(l.min, l.max)}</span>
              </button>
            ))}
          </div>

          {current && (
            <div className="rankings-panel__my-rank" style={{ background: `${current.color || '#4da6ff'}14`, borderColor: `${current.color || '#4da6ff'}55`, color: current.color || '#8bb8d8' }}>
              {current.icon} <b>{current.name}</b> · {t('lgx.playersCount', { count: current.count })}
              {myInThisLeague && data?.myRank && (
                <> · {t('lgx.yourPlace')} <b style={{ color: '#ffd700' }}>#{data.myRank}</b></>
              )}
            </div>
          )}

          {loading && <div className="rankings-panel__loading">{t('lgx.loading')}</div>}
          {error && <div className="rankings-panel__error">{error}</div>}
          {!loading && !error && current && entries.length === 0 && (
            <div className="rankings-panel__empty">{t('lgx.emptyLeague')}</div>
          )}

          {!loading && !error && entries.length > 0 && <Podium entries={entries} />}

          {!loading && rest.length > 0 && (
            <div className="rankings-panel__list battle-leagues-inline__list">
              {rest.map((entry) => (
                <div
                  key={entry.id}
                  className={`rankings-panel__row${entry.isMe ? ' rankings-panel__row--me' : ''}`}
                >
                  <div className="rankings-panel__rank">
                    {entry.rank <= 3 ? MEDAL[entry.rank - 1] : `#${entry.rank}`}
                  </div>

                  <div className="rankings-panel__avatar-cell">
                    {(() => {
                      const silver = entry.shieldFrame && !entry.eliteFrame;
                      const avatarInner = entry.avatarUrl ? (
                        <img src={entry.avatarUrl} className="rankings-panel__avatar" alt=""
                          loading="lazy" decoding="async" width={32} height={32} />
                      ) : (
                        <div className="rankings-panel__avatar rankings-panel__avatar--placeholder">👤</div>
                      );
                      return (entry.eliteFrame || entry.shieldFrame) ? (
                        <span className={`elite-frame${silver ? ' elite-frame--silver' : ''}`}>{avatarInner}</span>
                      ) : avatarInner;
                    })()}
                  </div>

                  <div className="rankings-panel__info">
                    <div className="rankings-panel__name">
                      {entry.name}
                      {entry.isMe && <span className="rankings-panel__badge rankings-panel__badge--me">{trx('YOU')}</span>}
                    </div>
                    {entry.clanName && (
                      <div className="rankings-panel__clan">{entry.clanName}</div>
                    )}
                  </div>

                  <div className="rankings-panel__value">
                    <span className="rankings-panel__main-val">
                      <GameIcon icon="/uploads/icon_power.png" size={13} /> {formatNumber(entry.value)}
                    </span>
                    <span className="rankings-panel__sub-val">
                      ⚔️ {t('lgx.armyLabel', { power: formatNumber(entry.armyPower || 0) })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
