import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import * as api from '../api';
import { useT } from '../i18n/index.jsx';

// «Ходоки» + «Амулет Дракариса» — общегородское событие Crownville.
// Панель самодостаточна: сама грузит /api/walkers/state и шлёт действия.
// Правки экономики (золото) — задача Олега 2026-08-21 (стейдж).

const SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter'];

function fmt(n) {
  const v = Math.floor(Number(n) || 0);
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(2).replace(/\.00$/, '') + (" " + trx("млрд"));
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2).replace(/\.00$/, '') + (" " + trx("млн"));
  if (v >= 1_000) return (v / 1_000).toFixed(1).replace(/\.0$/, '') + trx("к");
  return String(v);
}

function fmtDur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return trx("{0}д {1}ч", [d, h]);
  if (h > 0) return trx("{0}ч {1}м", [h, m]);
  return trx("{0}м", [m]);
}

// Живой обратный отсчёт до абсолютного момента (Д ЧЧ:ММ:СС) — для таймеров
// смены сезона и приближения Ходоков (задача Олега 2026-09-07).
function fmtClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return (d > 0 ? (trx("{0}д", [d]) + " ") : '') + `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

// Лента клана (2026-12-04): «сколько времени назад» и значки ресурсов.
const FEED_RES_ICON = { gold: '🪙', food: '🌾', wood: '🪵', ore: '⛏️', tons: '💎' };
function feedAgo(t, ts, now) {
  const s = Math.max(0, Math.floor((now - (Number(ts) || 0)) / 1000));
  if (s < 60) return t('wpx.feedAgoNow');
  if (s < 3600) return t('wpx.feedAgoMin', { n: Math.floor(s / 60) });
  if (s < 86400) return t('wpx.feedAgoHour', { n: Math.floor(s / 3600) });
  return t('wpx.feedAgoDay', { n: Math.floor(s / 86400) });
}
function feedAmounts(a) {
  return Object.entries(a || {})
    .filter(([, v]) => Number(v) > 0)
    .map(([k, v]) => `${k === 'tons' ? (+Number(v).toFixed(3)) : fmt(v)} ${FEED_RES_ICON[k] || k}`)
    .join(' · ');
}

export default function WalkersPanel({ onClose, onReload, myGold = 0, myRes = {}, onWatchSiege = null }) {
  const { t } = useT();
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  // Стену копим РЕСУРСАМИ (еда/дерево/руда) — 2026-08-22.
  const [wallFood, setWallFood] = useState('');
  const [wallWood, setWallWood] = useState('');
  const [wallOre, setWallOre] = useState('');
  const [drakAmt, setDrakAmt] = useState('');
  const [guardToId, setGuardToId] = useState('');
  const [guardHours, setGuardHours] = useState('24');
  const [showGuardMgr, setShowGuardMgr] = useState(false);
  const [voteNoteOpen, setVoteNoteOpen] = useState(false); // «конверт» с памяткой о голосовании (Olegka 2026-08-27)
  const [openSeason, setOpenSeason] = useState(null); // тап по сезону → что изменится для игрока (Дрон 2026-09-24)
  const [strikeTargetId, setStrikeTargetId] = useState('');
  // Василиск Александрина: одолжить Посох арендатору (Olegka 2026-09-23).
  const [lendStaffId, setLendStaffId] = useState('');
  const [lendStaffDays, setLendStaffDays] = useState('7');
  // Казна Амулета: управление держателем (банк/кредит) — Olegka 2026-08-31.
  const [treasBankAmt, setTreasBankAmt] = useState('');
  const [treasLendId, setTreasLendId] = useState('');
  const [treasLendAmt, setTreasLendAmt] = useState('');
  const [showTreasury, setShowTreasury] = useState(false);
  const [treasRepayAmt, setTreasRepayAmt] = useState({}); // сумма досрочного погашения кредита казны (по id займа)
  // Стройка Стены: окно наёма безработных (Oleg 2026-08-25).
  const [showBuild, setShowBuild] = useState(false);
  const [showProgress, setShowProgress] = useState(false); // полноэкранный вид стройки (Oleg 2026-08-25)
  const [laborN, setLaborN] = useState('');
  const [now, setNow] = useState(() => Date.now()); // тикает раз в секунду для живых таймеров

  const myFood = Math.floor(Number(myRes.food) || 0);
  const myWood = Math.floor(Number(myRes.wood) || 0);
  const myOre = Math.floor(Number(myRes.ore) || 0);

  const load = useCallback(async () => {
    try {
      const s = await api.fetchWalkersState();
      setSt(s);
    } catch (e) { setErr(e.message || t('wpx.errLoad')); }
  }, [t]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const run = useCallback(async (fn, okMsg) => {
    if (busy) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await fn();
      if (r && r.state) setSt(r.state); else await load();
      if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      if (onReload) { try { await onReload(); } catch { /* ignore */ } }
    } catch (e) {
      const code = (e.data && e.data.error) || e.message || t('wpx.err');
      setErr(code === 'prepare_locked' ? t('wpx.prepareLocked') : code === 'walkers_paused' ? t('wpx.walkersPausedNote') : code);
    } finally { setBusy(false); }
  }, [busy, load, onReload, t]);

  if (!st) {
    return (
      <div className="walkers-overlay" onClick={onClose}>
        <div className="walkers-modal" onClick={(e) => e.stopPropagation()}>
          <button className="walkers-close" onClick={onClose}>✕</button>
          <div className="walkers-loading">{err || t('wpx.loading')}</div>
        </div>
      </div>
    );
  }

  const wall = st.wall || {};
  const labor = wall.labor || {};
  const walkers = st.walkers || {};
  const drk = st.drakaris || {};
  const siege = !!st.siege;
  const wallHolds = !!wall.holds;
  // Осада этой зимы уже отгремела и Стена устояла (Olegka 2026-09-18): показываем
  // только РЕЗУЛЬТАТ «кто что получил от скидывания в Стену ресов», а всю подготовку
  // к зиме (укрепить Стену, выкупить Амулет, оброк-предупреждения, лор про яйца,
  // кланы, казна) прячем — она уже неактуальна. Флаг живёт ровно текущую зиму:
  // сервер обнуляет siegeVictory со сменой winterKey (walkers.js winterResolvedHeld).
  const siegeOver = !!(st.siegeVictory && st.siegeVictory.won);
  const rebuild = !!wall.rebuild;
  const armyRatio = walkers.peak > 0 ? Math.min(1, (wall.power || 0) / walkers.peak) : 0;

  // Обветшавшая Стена (22.12.2026): вид зависит от того, сколько уже восстановили.
  const wallStage = wallHolds ? 'strong' : armyRatio < 0.4 ? 'ruin' : 'repair';
  const wallArt = { ruin: '/assets/wall-ruin.jpg', repair: '/assets/wall-repair.jpg', strong: '/assets/wall-strong.jpg' }[wallStage];
  const pc = (x) => Math.round((Number(x) || 0) * 100);

  // ── Живые таймеры (Олег 2026-09-07) ──────────────────────────────────────────
  // Смена сезона: seasonEndsAt — абсолютный ms конца текущего сезона.
  const seasonMsLeft = Math.max(0, (st.seasonEndsAt || 0) - now);
  // Примерное наступление Ходоков — СЕРЕДИНА зимы (холода самые жёсткие). Зиму
  // выводим из абсолютного конца сезона + число сезонов до неё, чтобы таймер
  // тикал точно (msToWinter с сервера — статичная длительность на момент загрузки).
  const seasonLenMs = (st.seasonLenSec || 7 * 86400) * 1000;
  // Начало зимы: если сейчас УЖЕ зима — это конец сезона минус длина; иначе —
  // отсчитываем сезоны вперёд. Приход Ходоков = середина зимы (siege на сервере
  // включается в этот же момент, поэтому таймер и осада согласованы).
  const winterStartAt = st.season === 'winter'
    ? (st.seasonEndsAt || 0) - seasonLenMs
    : (st.seasonEndsAt || 0) + ((SEASON_ORDER.indexOf('winter') - SEASON_ORDER.indexOf(st.season) + 4) % 4 - 1) * seasonLenMs;
  // Приход = точное время с сервера (arriveAt) при наличии, иначе середина зимы.
  const walkersArriveMsLeft = Math.max(0, (Number(st.arriveAt) || (winterStartAt + seasonLenMs / 2)) - now);
  // Подготовка (Стена + выкуп Амулета) закрывается за сутки до прихода Ходоков
  // (Olegka 2026-09-14). Сервер отдаёт абсолютный ms закрытия; таймер тикает тут.
  const prepareLockAtMs = Number(st.prepareLockAt) || 0;
  const prepareLockMsLeft = prepareLockAtMs > 0 ? Math.max(0, prepareLockAtMs - now) : 0;
  const prepareLocked = !!st.prepareLocked || (prepareLockAtMs > 0 && now >= prepareLockAtMs);

  return (
    <div className="walkers-overlay" onClick={onClose}>
      <div className="walkers-modal" onClick={(e) => e.stopPropagation()}>
        <button className="walkers-close" onClick={onClose}>✕</button>

        {/* Заголовок + сезон */}
        <div className="walkers-hero" style={{ backgroundImage: 'url(/assets/walkers-army.png)' }}>
          <div className="walkers-hero__scrim" />
          <div className="walkers-hero__title">{t('wpx.heroTitle')}</div>
          <div className="walkers-hero__sub">
            {siege
              ? t('wpx.heroSiege')
              : st.season === 'winter'
                ? (st.walkersCancelled ? t('wpx.heroWalkersCancelled') : t('wpx.heroWalkersApproach', { dur: fmtDur(walkersArriveMsLeft) }))
                : t('wpx.heroToWinter', { dur: fmtDur(st.msToWinter) })}
          </div>
        </div>

        {/* Симуляция осады отключена до зимы (задача Олега 2026-08-24) — кнопка появляется только во время реальной осады */}
        {onWatchSiege && (siege || siegeOver) && (
          <button className="walkers-siege-btn" onClick={onWatchSiege}>
            {t('wpx.watchSiege')}
          </button>
        )}

        {/* Победный пост «Люди Crownville отбили Ходоков» (Olegka 2026-09-18) */}
        {st.siegeVictory && st.siegeVictory.won && (
          <div style={{
            margin: '10px 0', padding: '14px 14px', borderRadius: 14,
            background: 'linear-gradient(160deg,rgba(30,58,42,.92),rgba(18,36,54,.92))',
            border: '1px solid #3ea06b', boxShadow: '0 6px 20px rgba(62,160,107,.25)',
          }}>
            <div style={{ fontWeight: 900, fontSize: 15.5, color: '#c8ffe0', marginBottom: 6 }}>
              {st.siegeVictory.withoutAmulet ? t('wpx.victoryTitleNoAmulet') : t('wpx.victoryTitle')}
            </div>
            <div style={{ fontSize: 13, color: '#e8fff2', lineHeight: 1.5, marginBottom: 8 }}>
              {st.siegeVictory.withoutAmulet ? t('wpx.victoryBodyNoAmulet') : t('wpx.victoryBody')}
            </div>
            <div style={{ fontSize: 12.5, color: '#a7e8c4', fontWeight: 700 }}>
              {t('wpx.victoryStats', {
                players: fmt(st.siegeVictory.reinforcePlayers),
                units: fmt(st.siegeVictory.reinforceUnits),
                ton: st.siegeVictory.reinforceTon,
              })}
            </div>
          </div>
        )}

        {/* Лента сезонов — тап показывает, что изменится для игрока (Дрон 2026-09-24) */}
        <div className="walkers-seasons">
          {SEASON_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              className={`walkers-season ${st.season === s ? 'is-now' : ''} ${s === 'winter' ? 'is-winter' : ''} ${openSeason === s ? 'is-open' : ''}`}
              onClick={() => setOpenSeason(openSeason === s ? null : s)}
            >
              {t(`wpx.season_${s}`)}
            </button>
          ))}
        </div>
        {openSeason && (
          <div className="walkers-season-detail">
            <div className="walkers-season-detail__title">{t(`wpx.season_${openSeason}`)}</div>
            <div className="walkers-season-detail__body">{t(`wpx.seasonDetail_${openSeason}`)}</div>
          </div>
        )}
        {(openSeason || !rebuild) && (
          <div className="walkers-note">
            {t(openSeason ? 'wpx.seasonsTapHint' : 'wpx.seasonsNote')}
          </div>
        )}

        {/* Живые таймеры: смена сезона + примерный приход Ходоков (Олег 2026-09-07) */}
        <div className="walkers-timers">
          <div className="walkers-timer">
            <span className="walkers-timer__lbl">{t('wpx.tSeasonChange', { season: st.seasonRu })}</span>
            <span className="walkers-timer__val">{fmtClock(seasonMsLeft)}</span>
          </div>
          {!siege && !st.walkersCancelled && walkersArriveMsLeft > 0 && (
            <div className="walkers-timer walkers-timer--danger">
              <span className="walkers-timer__lbl">{t('wpx.tWalkersArrive')}</span>
              <span className="walkers-timer__val">{fmtClock(walkersArriveMsLeft)}</span>
            </div>
          )}
          {/* Закрытие подготовки: Стена + выкуп Амулета — за сутки до прихода (Olegka 2026-09-14) */}
          {!prepareLocked && prepareLockMsLeft > 0 && (
            <div className="walkers-timer walkers-timer--warn">
              <span className="walkers-timer__lbl">{t('wpx.tPrepareClose')}</span>
              <span className="walkers-timer__val">{fmtClock(prepareLockMsLeft)}</span>
            </div>
          )}
        </div>
        {!siegeOver && prepareLocked && !st.walkersPaused && (
          <div className="walkers-verdict warn">{t('wpx.prepareLocked')}</div>
        )}
        {/* Механика Ходоков и Стены на паузе (Olegka 2026-11-09) */}
        {st.walkersPaused && (
          <div className="walkers-verdict warn">{t('wpx.walkersPausedNote')}</div>
        )}
        {/* Приход Ходоков на эту зиму отменён (Olegka 2026-10-11) */}
        {st.walkersCancelled && !st.walkersPaused && (
          <div className="walkers-verdict ok">{t('wpx.walkersCancelledNote')}</div>
        )}

        {/* ── Василиск Александрина: круглогодичная охота держателей Посоха (Olegka 2026-09-23) ── */}
        {st.basiliskHunt && st.basiliskHunt.enabled && st.basiliskHunt.staffAccess && (() => {
          const bh = st.basiliskHunt;
          const DOW = [t('wpx.dowMon'), t('wpx.dowTue'), t('wpx.dowWed'), t('wpx.dowThu'), t('wpx.dowFri'), t('wpx.dowSat'), t('wpx.dowSun')];
          const pct = Math.round((bh.winChance || 0.02) * 100);
          return (
            <div className={`walkers-card walkers-basilisk ${bh.canHunt ? 'is-hunt' : ''}`}>
              <div className="walkers-card__head">
                <img src="/assets/basilisk-boss.png" alt="" className="walkers-icon walkers-basilisk__img" />
                <div>
                  <div className="walkers-card__title">🐉 {bh.name}</div>
                  <div className="walkers-card__meta">{t('wpx.bhSub', { pct })}</div>
                </div>
              </div>
              {bh.iHoldAmulet ? (
                <div className="walkers-verdict ok">{t('wpx.bhIHold', { amulet: bh.amuletName })}</div>
              ) : bh.amuletHeld ? (
                <div className="walkers-verdict">{t('wpx.bhTaken', { name: bh.amuletHolderName || '—' })}</div>
              ) : bh.canHunt ? (<>
                <div className="walkers-verdict ok">{t('wpx.bhToday')}</div>
                <div className="walkers-input-row">
                  <button
                    className="walkers-fortify"
                    disabled={busy}
                    onClick={() => run(
                      () => api.basiliskHunt(),
                      (r) => r.won ? t('wpx.bhWon', { amulet: bh.amuletName }) : t('wpx.bhLost'),
                    )}
                  >{t('wpx.bhHuntBtn', { pct })}</button>
                </div>
              </>) : bh.usedThisWeek ? (
                <div className="walkers-verdict">{(bh.lastResult && bh.lastResult.won) ? t('wpx.bhWonPast', { amulet: bh.amuletName }) : t('wpx.bhUsed')}</div>
              ) : (
                <div className="walkers-verdict">{t('wpx.bhNextDay', { day: DOW[bh.huntDayIndex] || '' })}</div>
              )}
              {bh.staffVia === 'rent' && (
                <div className="walkers-note">{t('wpx.bhRented')}</div>
              )}
              {/* Одолжить Посох другому игроку — только держатель */}
              {bh.isLeaderStaffHolder && (
                <div className="walkers-strike">
                  <div className="walkers-strike__title">{t('wpx.bhLendTitle')}</div>
                  <div className="walkers-input-row">
                    <input
                      type="text" inputMode="numeric" placeholder={t('wpx.phTargetId')}
                      value={lendStaffId} onChange={(e) => setLendStaffId(e.target.value)}
                    />
                    <input
                      type="number" min="1" max="30" inputMode="numeric" placeholder={t('wpx.bhLendDaysPh')}
                      value={lendStaffDays} onChange={(e) => setLendStaffDays(e.target.value)}
                      style={{ maxWidth: '72px' }}
                    />
                    <button
                      disabled={busy || !String(lendStaffId).trim()}
                      onClick={() => run(
                        () => api.leaderStaffLend(String(lendStaffId).trim(), Math.max(1, Math.floor(Number(lendStaffDays) || 7))),
                        (r) => t('wpx.bhLendDone', { name: r.toName || r.toId, days: r.days }),
                      ).then(() => setLendStaffId(''))}
                    >{t('wpx.bhLendBtn')}</button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Лор грядущей суровой зимы (Олег 2026-09-07) — прячем после победы */}
        {!siegeOver && !rebuild && (
          <div className="walkers-lore">
            {t('wpx.winterLore')}
          </div>
        )}
        {!siegeOver && rebuild && (
          <div className="walkers-ruin">
            <img key={wallArt} src={wallArt} alt={t('wpx.wallTitle')} className="walkers-ruin__img" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            <div className="walkers-ruin__title">{t(`wpx.ruinTitle_${wallStage}`)}</div>
            {!prepareLocked && (
              <button type="button" className="walkers-ruin__go" onClick={() => document.getElementById('wall-give')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{t('wpx.fortify')}</button>
            )}
            <div className="walkers-ruin__text">{t(`wpx.ruinLore_${wallStage}`)}</div>
          </div>
        )}

        {/* Стена vs Ходоки + стройка — прячем после победы этой зимы (Olegka 2026-09-18) */}
        {!siegeOver && (<>
        <div className="walkers-card">
          <div className="walkers-card__head">
            <img src="/assets/city-wall.png" alt="" className="walkers-icon" />
            <div>
              <div className="walkers-card__title">{t('wpx.wallTitle')}</div>
              <div className="walkers-card__meta">{t('wpx.wallPower')} <b>{fmt(wall.power)}</b> · {t('wpx.wallYourContrib')} {fmt(wall.myContribution)}</div>
            </div>
          </div>
          <div className="walkers-bar">
            <div className={`walkers-bar__fill ${wallHolds ? 'ok' : 'warn'}`} style={{ width: `${Math.round(armyRatio * 100)}%` }} />
            <span className="walkers-bar__label">{t('wpx.wallBar', { wall: fmt(wall.power), walkers: fmt(walkers.peak) })}</span>
          </div>
          <div className={`walkers-verdict ${wallHolds ? 'ok' : 'warn'}`}>
            {wallHolds
              ? t('wpx.wallHolds')
              : (wall.holdsWithDrakaris && !rebuild
                  ? t('wpx.wallEdge')
                  : t('wpx.wallWeak', { need: fmt(Math.max(0, (walkers.peak || 0) - (wall.power || 0))) }))}
          </div>
          {siege && (
            <div className="walkers-siege-now">{t('wpx.walkersNow', { cur: fmt(walkers.current), peak: fmt(walkers.peak), wave: (walkers.level || 0) + 1 })}</div>
          )}
          {rebuild && wall.losses && (
            <div className="walkers-losses">
              <div><b>{t('wpx.lossHeld')}</b> {t('wpx.lossRow', { paid: pc(wall.losses.held.paid), unpaid: pc(wall.losses.held.unpaid) })}</div>
              <div><b>{t('wpx.lossFell')}</b> {t('wpx.lossRow', { paid: pc(wall.losses.fell.paid), unpaid: pc(wall.losses.fell.unpaid) })}</div>
            </div>
          )}
          <div className="walkers-note walkers-note--tight">{t('wpx.wallResHint')}</div>
          <div className="walkers-res-row" id="wall-give">
            {/* Кнопка Max под каждым полем — подставляет весь запас ресурса (Олег 23.12) */}
            {[
              [wallFood, setWallFood, myFood, 'wpx.phFood'],
              [wallWood, setWallWood, myWood, 'wpx.phWood'],
              [wallOre, setWallOre, myOre, 'wpx.phOre'],
            ].map(([val, setVal, max, ph]) => (
              <div className="walkers-res-cell" key={ph}>
                <input
                  type="number" min="0" inputMode="numeric" placeholder={t(ph)}
                  value={val} onChange={(e) => setVal(e.target.value)}
                />
                <button type="button" className="walkers-res-max" disabled={!(max > 0)}
                  onClick={() => setVal(String(max))}>Max</button>
              </div>
            ))}
          </div>
          {(() => {
            const f = Math.floor(Number(wallFood) || 0);
            const w = Math.floor(Number(wallWood) || 0);
            const o = Math.floor(Number(wallOre) || 0);
            const sum = f + w + o;
            return (
              <div className="walkers-input-row">
                <button
                  className="walkers-fortify"
                  disabled={busy || prepareLocked || !(sum > 0)}
                  onClick={() => run(
                    () => api.contributeWall({ food: f, wood: w, ore: o }),
                    t('wpx.wallFortified'),
                  ).then(() => { setWallFood(''); setWallWood(''); setWallOre(''); })}
                >{st.walkersPaused ? t('wpx.pausedBtn') : prepareLocked ? t('wpx.prepareClosedBtn') : sum > 0 ? t('wpx.fortifyN', { n: fmt(sum) }) : t('wpx.fortify')}</button>
              </div>
            );
          })()}
          <div className="walkers-mygold">🌾 {fmt(myFood)} · 🪵 {fmt(myWood)} · ⛏️ {fmt(myOre)}</div>
        </div>

        {/* ── Блок «Посмотреть прогресс восстановления Стены» + наём безработных
             удалён по просьбе Olegka (2026-09-24, «этот блок тоже удали»). ──── */}
        </>)}

        {/* ── Оброк Стене + награды топ-3 ─────────────────────────────────── */}
        {(() => {
          const tr = st.tribute || {};
          if (!(tr.required > 0)) return null;
          const rn = tr.rewardNames || {};
          return (
            <div className={`walkers-card walkers-tribute ${tr.marketBanned ? 'is-banned' : tr.satisfied ? 'is-ok' : 'is-warn'}`}>
              <div className="walkers-card__title">{t('wpx.tributeTitle')}</div>
              {/* Оброк-предупреждения и шкала лиг — только ДО победы; после битвы
                  оставляем лишь награды «кто что получил» (Olegka 2026-09-18) */}
              {!siegeOver && (<>
              {tr.marketBanned ? (
                <div className="walkers-tribute__body">
                  {t('wpx.tributeBanned', { pct: Math.round((tr.plunderFrac || 0.5) * 100) })}
                </div>
              ) : tr.satisfied ? (
                <div className="walkers-tribute__body">
                  {t('wpx.tributePaid', { paid: fmt(tr.paid), required: fmt(tr.required) })}
                  {tr.leagueName ? <> · {tr.leagueIcon || ''} {tr.leagueName}</> : null}). {rebuild ? t('wpx.ruinPaidTail') : t('wpx.tributePaidTail')}
                  {tr.hasSpear && (
                    <div className="walkers-tribute__staff">
                      <img src="/assets/walker-spear.png" alt="" className="walkers-staff-icon" />
                      <span><b>{tr.spearName || t('wpx.walkerSpear')}</b> {t('wpx.spearGot')}</span>
                    </div>
                  )}
                  <details className="walkers-tribute__envelope">
                    <summary>{t('wpx.envelopeSummary')}</summary>
                    <div className="walkers-tribute__envelope-body">
                      {t('wpx.envelopeBody')} 🛡️
                    </div>
                  </details>
                </div>
              ) : (
                <div className="walkers-tribute__body">
                  {t('wpx.tributeNeed1')} <b>{fmt(tr.remaining)}</b> {t('wpx.tributeNeed2', { required: fmt(tr.required) })}
                  {tr.leagueName ? <> {t('wpx.tributeForLeague')} {tr.leagueIcon || ''} {tr.leagueName}</> : null}).
                  {' '}{rebuild && wall.losses ? t('wpx.ruinNeedTail', { held: pc(wall.losses.held.unpaid), fell: pc(wall.losses.fell.unpaid) }) : t('wpx.tributeNeedTail', { pct: Math.round((tr.plunderFrac || 0.5) * 100) })}
                  <div className="walkers-tribute__reward">
                    <img src="/assets/walker-spear.png" alt="" className="walkers-staff-icon" />
                    <span>{t('wpx.spearRewardPre')} <b>{rn.spear || t('wpx.walkerSpear')}</b> {t('wpx.spearRewardPost')}</span>
                  </div>
                </div>
              )}

              {/* Шкала оброка по лигам — «чем выше лига, тем больше оброк» */}
              {Array.isArray(tr.byLeague) && tr.byLeague.length > 0 && (
                <div className="walkers-tribute__scale">
                  <div className="walkers-tribute__scale-title">{t('wpx.scaleTitle')}</div>
                  {tr.byLeague.map((L) => (
                    <div key={L.idx} className={`walkers-tribute__scale-row ${L.idx === tr.leagueIdx ? 'me' : ''}`}>
                      <span>{L.icon || ''} {L.name || t('wpx.leagueN', { n: L.idx })}</span>
                      <b>{fmt(L.required)}</b>
                    </div>
                  ))}
                  <div className="walkers-tribute__scale-note muted">{t('wpx.scaleNote')}</div>
                </div>
              )}
              </>)}

              {/* Награда за Стену — ТОЛЬКО Копьё Ходока за выполненную квоту (Olegka
                  2026-09-24). Топ-3 (Амулет/Посох/Факел) и «скидка на Амулет» убраны —
                  это была механика первой зимы, теперь не актуальна. */}

              {/* После битвы: подтверждение выданного Копья тем, кто закрыл квоту */}
              {siegeOver && tr.hasSpear && (
                <div className="walkers-tribute__staff">
                  <img src="/assets/walker-spear.png" alt="" className="walkers-staff-icon" />
                  <span><b>{tr.spearName || t('wpx.walkerSpear')}</b> {t('wpx.spearGot')}</span>
                </div>
              )}

              {/* Заморозка моего замка чужим Посохом */}
              {tr.frozenUntil && (
                <div className="walkers-verdict warn">{t('wpx.frozen', { dur: fmtDur(tr.frozenUntil - Date.now()) })}</div>
              )}
            </div>
          );
        })()}

        {/* ── Кланы — прячем после победы этой зимы (Olegka 2026-09-18). Блок «Амулет
              Дракариса» и публичный список должников казны удалены (Olegka 2026-09-24). ── */}
        {!siegeOver && (<>
        {(() => {
          const tr = st.tribute || {};
          const rows = Array.isArray(tr.clanStandings) ? tr.clanStandings : [];
          const raid = tr.raid || {};
          const myClan = tr.myClan || null;
          const showRows = rows; // показываем ВСЕ кланы (рейтинг уже отсортирован лучший→худший)
          return (
            <div className="walkers-card walkers-clanwall">
              <div className="walkers-card__title">{t('wpx.clanWallTitle')}</div>
              <div className="walkers-tribute__body">
                {rebuild ? t('wpx.ruinClan') : t('wpx.clanWallBody', { maxExtra: Math.round((raid.clanMaxExtra || 0.4) * 100), worstBonus: Math.round((raid.worstBonus || 0.15) * 100) })}
              </div>

              {tr.clanless ? (
                <div className="walkers-verdict warn">
                  {t('wpx.clanless', { pct: Math.round(((tr.plunderFrac || 0.5) + (raid.clanlessExtra || 0.25)) * 100) })}
                </div>
              ) : myClan ? (
                <div className={`walkers-verdict ${myClan.isWorst ? 'warn' : myClan.pct >= 100 ? 'ok' : ''}`}>
                  {myClan.isWorst ? '🔥' : myClan.pct >= 100 ? '🛡️' : '📊'} {t('wpx.myClanPre')} <b>{myClan.name}</b> {t('wpx.myClanMid', { pct: myClan.pct, done: fmt(myClan.done), required: fmt(myClan.required) })}
                  {myClan.isWorst && !rebuild
                    ? t('wpx.myClanWorst')
                    : myClan.pct >= 100
                      ? t('wpx.myClanOk')
                      : t('wpx.myClanRank', { rank: myClan.rank, total: rows.length })}
                </div>
              ) : null}

              {showRows.length > 0 && (
                <div className="walkers-tribute__board">
                  {showRows.map((r) => (
                    <div key={r.id} className={`walkers-tribute__board-row ${myClan && r.id === myClan.id ? 'me' : ''}`}>
                      {r.isWorst ? '🔥' : '🏰'} <b>{r.name}</b> — {r.pct}% <span className="muted">({fmt(r.done)}/{fmt(r.required)}, {t('wpx.membersN', { n: r.members })})</span>
                    </div>
                  ))}
                </div>
              )}

              {/* ── Лента клана (2026-12-04): прогресс до цели + последние вклады ── */}
              {!tr.clanless && myClan && !st.walkersPaused && myClan.required > 0 && (
                <div className="walkers-bar">
                  <div className={`walkers-bar__fill ${myClan.pct >= 100 ? 'ok' : 'warn'}`} style={{ width: `${Math.min(100, myClan.pct)}%` }} />
                  <span className="walkers-bar__label">
                    {myClan.left > 0 ? t('wpx.feedGoalLeft', { left: fmt(myClan.left), pct: myClan.pct }) : t('wpx.feedGoalDone')}
                  </span>
                </div>
              )}
              {!tr.clanless && (
                <>
                  <div className="walkers-card__title" style={{ marginTop: 10 }}>{t('wpx.feedTitle')}</div>
                  {Array.isArray(tr.clanFeed) && tr.clanFeed.length > 0 ? (
                    <div className="walkers-tribute__board">
                      {tr.clanFeed.map((e, i) => (
                        <div key={`${e.t}-${e.playerId}-${i}`} className="walkers-tribute__board-row">
                          <b>{e.name}</b>{' '}
                          {e.what === 'treasury'
                            ? t('wpx.feedTreasury', { amt: feedAmounts(e.amounts) })
                            : e.what === 'gold'
                              ? t('wpx.feedGold', { amt: fmt(e.amount) })
                              : e.what === 'workers'
                                ? t('wpx.feedWorkers', { amt: fmt(e.amount) })
                                : t('wpx.feedRes', { amt: fmt(e.amount) })}
                          {' '}<span className="muted">· {feedAgo(t, e.t, now)}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="walkers-tribute__body muted">{t('wpx.feedEmpty')}</div>
                  )}
                  {st.walkersPaused && (
                    <div className="walkers-tribute__scale-note muted">{t('wpx.feedPausedNote')}</div>
                  )}
                </>
              )}
            </div>
          );
        })()}
        </>)}

        {/* ── Заёмщику: кредиты Казны Амулета — ВСЕГДА видны (даже после победы),
              чтобы можно было принять/отклонить и погасить долг (Дрон 2026-09-19) ── */}
        {Array.isArray(drk.myPendingLoans) && drk.myPendingLoans.length > 0 && (
          <div className="walkers-guard" style={{ marginTop: 10 }}>
            <div className="walkers-note walkers-note--tight">{trx("💳 Держатель Казны Амулета предлагает тебе кредит. Голд придёт на руки; возврат списывается постепенно (не более ~20% твоего голда в сутки — добыча остаётся тебе). Прими или отклони:")}</div>
            {drk.myPendingLoans.map((pl) => (
              <div key={pl.id} className="walkers-input-row" style={{ alignItems: 'center' }}>
                <div className="walkers-tribute__board-row" style={{ flex: 1 }}>
                  🪙 <b>&nbsp;{fmt(pl.amount)}</b>{' '}{trx("голд")}{' '}<span className="muted">{' '}{trx("({0}%/сут)", [(((pl.ratePerDay) || 0) * 100).toFixed(2)])}</span>
                </div>
                <button className="walkers-guard__rent" disabled={busy}
                  onClick={() => run(() => api.treasuryRespondLoan(pl.id, true), trx("Кредит принят"))}>{trx("Принять")}</button>
                <button className="walkers-guard__transfer" disabled={busy}
                  onClick={() => run(() => api.treasuryRespondLoan(pl.id, false), trx("Отклонено"))}>{trx("Отклонить")}</button>
              </div>
            ))}
          </div>
        )}

        {Array.isArray(drk.myTreasuryLoans) && drk.myTreasuryLoans.length > 0 && (
          <div className="walkers-guard" style={{ marginTop: 10 }}>
            <div className="walkers-note walkers-note--tight">{trx("💳 Твои кредиты Казны Амулета. Возврат списывается сам (не более ~20% голда в сутки — добыча остаётся тебе), но можно погасить и досрочно — полностью или частью.")}</div>
            {drk.myTreasuryLoans.map((l) => {
              const paid = Number(l.repaidTotal) || 0;
              const owed = Number(l.owed) || 0;
              const denom = paid + owed;
              const pct = denom > 0 ? Math.max(0, Math.min(100, Math.round((paid / denom) * 100))) : 0;
              const amt = Math.floor(Number(treasRepayAmt[l.id]) || 0);
              return (
                <div key={l.id} style={{ margin: '8px 0', padding: '8px 10px', borderRadius: 8, background: 'rgba(224,122,95,.06)', border: '1px solid rgba(224,122,95,.3)' }}>
                  <div className="walkers-tribute__board-row">{trx("🪙 Долг:")}{' '}<b style={{ color: '#e07a5f' }}>&nbsp;{fmt(owed)}</b> <span className="muted">{' '}{trx("(взято {0})", [fmt(l.principal)])}</span></div>
                  <div style={{ margin: '6px 0 4px', height: 10, borderRadius: 6, background: 'rgba(140,140,140,.25)', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg,#6fbf73,#4caf50)', transition: 'width .3s' }} />
                  </div>
                  <div style={{ fontSize: 11, color: '#9ccc9e', marginBottom: 6 }}>{trx("Погашено: {0} ({1}%)", [fmt(paid), pct])}</div>
                  <div className="walkers-input-row" style={{ alignItems: 'center' }}>
                    <input
                      type="number" min="1" inputMode="numeric" placeholder={trx("Сумма (пусто = весь долг)")}
                      value={treasRepayAmt[l.id] || ''}
                      onChange={(e) => setTreasRepayAmt((m) => ({ ...m, [l.id]: e.target.value }))}
                    />
                    <button className="walkers-guard__rent" disabled={busy}
                      onClick={() => run(
                        () => api.treasuryRepayLoan(l.id, amt > 0 ? amt : null),
                        (r) => r?.closed ? trx("Кредит погашен полностью") : trx("Погашено {0} голд", [fmt(r?.paid)]),
                      ).then(() => setTreasRepayAmt((m) => ({ ...m, [l.id]: '' })))}>
                      {amt > 0 ? trx("Погасить") : trx("Погасить весь долг")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}


        {msg && <div className="walkers-toast ok">{msg}</div>}
        {err && <div className="walkers-toast err">{err}</div>}
      </div>

      {/* ── Окно «Назначить людей на стройку Стены» ──────────────────────────── */}
      {showBuild && (
        <div className="walkers-build-modal-overlay" onClick={() => setShowBuild(false)}>
          <div className="walkers-build-modal" onClick={(e) => e.stopPropagation()}>
            <button className="walkers-close" onClick={() => setShowBuild(false)}>✕</button>
            <button className="walkers-build-modal__imgbtn" onClick={() => setShowProgress(true)} title={t('wpx.viewFullscreen')}>
              <img src="/assets/wall-progress-full.jpg" alt={t('wpx.progressAlt')} className="walkers-build-modal__img" />
              <span className="walkers-build-modal__imghint">{t('wpx.progressHint')}</span>
            </button>
            <div className="walkers-build-modal__title">{t('wpx.buildModalTitle')}</div>
            <div className="walkers-bar">
              <div className={`walkers-bar__fill ${wallHolds ? 'ok' : 'warn'}`} style={{ width: `${Math.round(armyRatio * 100)}%` }} />
              <span className="walkers-bar__label">{t('wpx.buildProgress', { pct: Math.round(armyRatio * 100), power: fmt(wall.power), peak: fmt(walkers.peak) })}</span>
            </div>
            <div className="walkers-note walkers-note--tight">
              {t('wpx.buildModalNote', { power: fmt(labor.powerPerWorker || 0) })}
            </div>
            {labor.recruitmentOpen === false && (
              <div className="walkers-note walkers-note--tight" style={{ background: 'rgba(120,120,120,0.18)', borderColor: 'rgba(150,150,150,0.4)' }}>
                {t('wpx.recruitClosed')}
              </div>
            )}
            <div className="walkers-build-stats">
              <div>{t('wpx.statFree')} <b>{fmt(labor.unemployed || 0)}</b></div>
              <div>{t('wpx.statDailyLimit')} <b>{fmt(labor.dailyCapLeft || 0)}</b> / {fmt(labor.dailyCap || 0)}</div>
              {(labor.payPerWorker || 0) > 0 && (
                <div>{t('wpx.statTreasuryHire', { left: fmt(labor.lifetimeLeft ?? labor.lifetimeCap ?? 0), cap: fmt(labor.lifetimeCap ?? 0) })}</div>
              )}
              {(labor.debt || 0) > 0 && (
                <div>{t('wpx.statDebt', { debt: fmt(labor.debt || 0) })}</div>
              )}
            </div>
            <div className="walkers-input-row">
              <input
                type="number" min="1" inputMode="numeric" placeholder={t('wpx.phHowMany')}
                value={laborN} onChange={(e) => setLaborN(e.target.value)}
              />
              <button
                className="walkers-fortify"
                disabled={busy || prepareLocked || !(Math.floor(Number(laborN) || 0) > 0) || !((labor.canSend || 0) > 0)}
                onClick={() => run(
                  () => api.contributeWallLabor(Math.floor(Number(laborN) || 0)),
                  (r) => t('wpx.laborSent', { workers: fmt(r.workersSent), power: fmt(r.powerAdded) }),
                ).then(() => setLaborN(''))}
              >
                {prepareLocked
                  ? t('wpx.prepareClosedBtn')
                  : (labor.canSend || 0) > 0
                    ? t('wpx.sendToBuild')
                    : (labor.recruitmentOpen === false ? t('wpx.recruitClosedBtn') : t('wpx.noFreePeople'))}
              </button>
            </div>
            {(labor.canSend || 0) > 0 && (
              <button className="walkers-build-all" disabled={busy}
                onClick={() => setLaborN(String(labor.canSend))}>
                {t('wpx.sendAll', { n: fmt(labor.canSend) })}
              </button>
            )}
            <div className="walkers-mygold">{t('wpx.laborFooter')}</div>
            {msg && <div className="walkers-toast ok">{msg}</div>}
            {err && <div className="walkers-toast err">{err}</div>}
          </div>
        </div>
      )}

      {/* ── Прогресс стройки Стены во весь экран (Oleg 2026-08-25) ───────────── */}
      {showProgress && (
        <div className="walkers-progress-overlay" onClick={() => setShowProgress(false)}>
          <button className="walkers-progress-close" onClick={() => setShowProgress(false)}>✕</button>
          <img
            src="/assets/wall-progress-full.jpg"
            alt={t('wpx.progressAlt')}
            className="walkers-progress-img"
            onClick={(e) => e.stopPropagation()}
          />
          <div className="walkers-progress-cap">{t('wpx.progressCap')}</div>
        </div>
      )}
    </div>
  );
}
