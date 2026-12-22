import { trx, dloc } from '../i18n/tx.js';
// Окно «Хранитель Сокровищ» / Квест «Спящий Василиск» — поход в пещеру Василиска.
// Перенос со стейджа на ПРОД (задача Олега 2026-08-18).
//
// Push-your-luck: рыцарь спускается вглубь пещеры за древними сокровищами. На
// каждом спуске руна-загадка (ошибёшься — минус жизнь, их 3). На дне ждёт
// Василиск. В любой момент можно «Забрать сокровища».
//
// Экономика (правки Олега): сокровища пещеры = 10% казны Дома (золото/яйца/GRAM),
// победитель уносит 1% от показанного; плюс рандомно — легендарка / ускорение 1ч
// / купол 1ч. Один заход в неделю. Вход 0.49 GRAM.
import { useState, useEffect, useCallback } from 'react';
import * as api from '../api';
import { ResIcon } from '../contexts/UiIconsContext';
import BasiliskMarioGame from './BasiliskMarioGame';
import CavePuzzle from './CavePuzzle';
import CaveRuneLock from './CaveRuneLock';
import TavernIntro from './TavernIntro';
import { startSunsetRomance, stopSunsetRomance, playDefeatMusic } from '../utils/questAudio';
import { useT } from '../i18n/index.jsx';

const RES = ['gold', 'food', 'wood', 'ore'];
const RES_NAME_KEY = { gold: 'bbx.resGold', food: 'bbx.resFood', wood: 'bbx.resWood', ore: 'bbx.resOre' };

function fmt(n) {
  n = Math.floor(Number(n) || 0);
  if (n >= 1000) return n.toLocaleString('ru-RU');
  return String(n);
}

function fmtTon(n) {
  const v = Number(n) || 0;
  if (v >= 100) return Math.round(v).toLocaleString('ru-RU');
  return (Math.round(v * 100) / 100).toString();
}

// Обратный отсчёт до открытия квеста (для тех, кто победил Василиска и ждёт сутки).
function fmtCountdown(secLeft, t) {
  let s = Math.max(0, Math.floor(secLeft));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const pad = (x) => String(x).padStart(2, '0');
  if (h > 0) return t('bbx.cdHms', { h, m: pad(m), s: pad(s) });
  if (m > 0) return t('bbx.cdMs', { m, s: pad(s) });
  return t('bbx.cdS', { s });
}

function dropLabel(drop, t) {
  if (!drop) return null;
  if (drop.type === 'artifact') return t('bbx.dropArtifact', { name: drop.name });
  if (drop.type === 'speedup') return t('bbx.dropSpeedup', { hours: drop.hours });
  if (drop.type === 'dome') return t('bbx.dropDome', { hours: drop.hours });
  return null;
}

function Pouch({ pouch }) {
  const { t } = useT();
  const nonzero = RES.filter(k => (pouch?.[k] || 0) > 0);
  if (nonzero.length === 0) {
    return <div className="tkp-pouch tkp-pouch--empty">{t('bbx.pouchEmpty')}</div>;
  }
  return (
    <div className="tkp-pouch">
      {nonzero.map(k => (
        <span key={k} className="tkp-pouch__item">
          <ResIcon res={k} size={18} /> {fmt(pouch[k])}
        </span>
      ))}
    </div>
  );
}

export default function BankBasiliskPanel({ onClose, onReload }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState(null);
  const [fighting, setFighting] = useState(false);
  const [puzzle, setPuzzle] = useState(null);
  const [runeLock, setRuneLock] = useState(null); // головоломка-печать после загадки
  const [descending, setDescending] = useState(false);
  const [phase, setPhase] = useState('intro');
  const [cutscene, setCutscene] = useState(null);
  const [candleLit, setCandleLit] = useState(false);
  const [candleBusy, setCandleBusy] = useState(false);
  const [candleErr, setCandleErr] = useState(null);
  const [nowTs, setNowTs] = useState(() => Math.floor(Date.now() / 1000));

  const lightCandle = async () => {
    if (candleBusy || candleLit) return;
    setCandleErr(null); setCandleBusy(true);
    try {
      const s = await api.treasureCandle();
      setState(s);
      setCandleLit(true);
      onReload?.();
    } catch (e) {
      setCandleErr(e.data?.error === 'not_enough_tons'
        ? t('bbx.candleNeedTon', { have: (e.data.have ?? 0) })
        : (e.message || t('bbx.candleFail')));
    } finally { setCandleBusy(false); }
  };

  const load = useCallback(async () => {
    try {
      const s = await api.treasureState();
      setState(s);
      if (s?.run?.awakened) setFighting(true);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (cutscene?.kind === 'ride') {
      startSunsetRomance();
      return () => stopSunsetRomance();
    }
    if (cutscene?.kind === 'greedy' || cutscene?.kind === 'grave') {
      playDefeatMusic();
    }
  }, [cutscene?.kind]);

  const run = state?.run || null;
  const cfg = state?.config || { entryTon: 0.49, entryEggs: 100, maxDepth: 3, startLives: 3, winnerTakePct: 0.01 };
  const entryTon = cfg.entryTon ?? 0.49;
  const tons = state?.tons ?? 0;
  const winPct = Math.round((state?.winChance || 0) * 100);
  const gear = state?.gear || null;
  const lives = run?.lives ?? cfg.startLives ?? 3;
  // Сокровища пещеры (10% казны Дома) и что уносит победитель (1% от показанного).
  const pool = run?.pool || state?.cavePool || { gold: 0, eggs: 0, tons: 0 };
  const take = run?.reward || state?.winnerTake || { gold: 0, eggs: 0, tons: 0 };
  const canEnter = state?.canEnter !== false;
  const nextEntryAt = state?.nextEntryAt || 0;
  const nextEntryStr = nextEntryAt
    ? new Date(nextEntryAt * 1000).toLocaleString(dloc(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : null;
  const secLeft = nextEntryAt ? nextEntryAt - nowTs : 0;
  const countdownStr = (!canEnter && nextEntryAt && secLeft > 0) ? fmtCountdown(secLeft, t) : null;

  // Тикаем раз в секунду, пока квест закрыт (после победы над Василиском), — живой обратный отсчёт.
  useEffect(() => {
    if (canEnter || !nextEntryAt) return;
    const id = setInterval(() => setNowTs(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [canEnter, nextEntryAt]);

  // Как только отсчёт дошёл до нуля — перезагрузим состояние, чтобы открыть квест.
  useEffect(() => {
    if (!canEnter && nextEntryAt && secLeft <= 0) load();
  }, [canEnter, nextEntryAt, secLeft]);

  const requestStart = () => {
    if (busy || tons < entryTon || !canEnter) return;
    doStart();
  };

  const doStart = async () => {
    setPuzzle(null);
    setError(null); setFlash(null); setBusy(true);
    try {
      const s = await api.treasureStart();
      setState(s);
      onReload?.();
    } catch (e) {
      if (e.data?.error === 'weekly_limit') {
        const d = e.data.nextEntryAt
          ? new Date(e.data.nextEntryAt * 1000).toLocaleString(dloc(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
          : null;
        setError(d ? t('bbx.errWeeklyReturn', { d }) : t('bbx.errWeekly'));
        load();
      } else {
        setError(e.data?.error === 'not_enough_tons'
          ? t('bbx.errNeedTon', { entryTon, have: e.data.have ?? 0 })
          : e.message);
      }
    } finally { setBusy(false); }
  };

  const requestDescend = () => {
    if (!run || run.atMaxDepth) return;
    setError(null); setFlash(null);
    setPuzzle({ to: run.depth + 1 });
  };

  const loseLife = async () => {
    try {
      const s = await api.treasureLoseLife();
      setState(s);
      if (s.event === 'lives_out') {
        setPuzzle(null);
        setFlash({ type: 'lives_out', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
        setCutscene({ kind: 'grave', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
      }
    } catch (e) { setError(e.message); }
  };

  // Неверный узор руны-печати: жизнь не теряется, но «прохождение» Василиска
  // падает на 10% (Olegka 2026-09-11). Обновляем состояние, чтобы шанс осел в UI.
  const runeFail = async () => {
    try {
      const s = await api.treasureRuneFail();
      setState(s);
    } catch (e) { /* некритично — печать просто сбросится на клиенте */ }
  };

  const performDescend = async () => {
    setPuzzle(null); setRuneLock(null);
    setError(null); setBusy(true);
    setDescending(true);
    const anim = new Promise((r) => setTimeout(r, 1250));
    try {
      const s = await api.treasureDescend();
      await anim;
      setState(s);
      if (s.event === 'awakened') {
        setFlash(s.chest ? { type: 'chest', chest: s.chest } : null);
        setFighting(true);
      } else if (s.event === 'chest') setFlash({ type: 'chest', chest: s.chest });
    } catch (e) { await anim.catch(() => {}); setError(e.message); }
    finally { setDescending(false); setBusy(false); }
  };

  const finishFight = async (opts) => {
    setFighting(false); setBusy(true);
    try {
      const s = await api.treasureResolve(opts);
      setState(s);
      if (s.event === 'survived') setFlash({ type: 'survived', savedTotal: s.savedTotal, reachedDepth: s.reachedDepth });
      else {
        setFlash({ type: 'bust', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
        setCutscene({ kind: 'grave', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
      }
    } catch (e) { setError(e.message); load(); }
    finally { setBusy(false); }
  };

  const finishGreedy = async () => {
    setFighting(false); setBusy(true);
    try {
      const s = await api.treasureResolve({ knightDied: true });
      setState(s);
      setFlash({ type: 'bust', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
      setCutscene({ kind: 'greedy', reachedDepth: s.reachedDepth, lostTotal: s.lostTotal });
    } catch (e) { setError(e.message); load(); }
    finally { setBusy(false); }
  };

  const doCollect = async () => {
    setError(null); setBusy(true);
    try {
      const s = await api.treasureCollect();
      setState(s);
      setFlash({ type: 'collect', collected: s.collected, collectedTotal: s.collectedTotal,
        atBottom: s.atBottom, bonusTon: s.bonusTon, bonusEggs: s.bonusEggs, drop: s.drop });
      setCutscene({ kind: 'ride', collectedTotal: s.collectedTotal,
        atBottom: s.atBottom, bonusTon: s.bonusTon, bonusEggs: s.bonusEggs, drop: s.drop });
      onReload?.();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // После таверны квест «Спящий Василиск» ведёт во внешний 3D-квест Crownville Survival.
  // Задача Олега 2026-09-24: открывать сразу МИНИ-АПП CS (выбор персонажа в оружейной),
  // а не чат бота. Ключ — параметр `startapp` (запускает Main Mini App напрямую и
  // передаёт значение в start_param для роутинга) вместо `start` (открывал бы чат бота).
  const openSurvivalQuest = () => {
    const url = 'https://t.me/NewCrownVilleSurvivorBot?startapp=armory';
    const tg = window.Telegram?.WebApp;
    if (tg && typeof tg.openTelegramLink === 'function') { tg.openTelegramLink(url); }
    else if (tg && typeof tg.openLink === 'function') { tg.openLink(url); }
    else window.open(url, '_blank', 'noopener,noreferrer');
    onClose?.();
  };

  if (phase === 'intro') {
    return <TavernIntro onDone={openSurvivalQuest} onSkip={openSurvivalQuest} />;
  }

  return (
    <div className="bbk-overlay" onClick={onClose}>
      <div className="bbk-panel tkp-panel tkp-panel--tavern" onClick={(e) => e.stopPropagation()}>
        <button className="bbk-close" onClick={onClose}>✕</button>

        <div className="tkp-hero tkp-hero--tavern">
          <div className="tkp-hero__glow" />
          <img className="tkp-hero__basilisk tkp-hero__tavern-sign" src="/assets/treasure-chest.png" alt={t('bbx.treasureAlt')} />
          <div className="tkp-title">{t('bbx.title')}</div>
          <div className="tkp-sub">{t('bbx.subtitle')}</div>
        </div>

        <div className="bbk-intro" style={{ margin: '0 0 10px' }}>
          {t('bbx.introA')}<b>{t('bbx.introLevels')}</b>{t('bbx.introB')}
          <b>{t('bbx.introMinusLife')}</b>{t('bbx.introC')}
          <b>{t('bbx.introCollect')}</b>{t('bbx.introD')}
        </div>

        {/* Сокровища пещеры = 10% казны Дома (золото / яйца / GRAM) */}
        <div className="tkp-stats">
          <div className="tkp-stat">
            <div className="tkp-stat__k">{t('bbx.statGold')}</div>
            <div className="tkp-stat__v">{fmt(pool.gold)}</div>
          </div>
          <div className="tkp-stat">
            <div className="tkp-stat__k">
              <img className="tkp-stat__egg" src="/assets/basilisk-egg.png" alt="" draggable="false" /> {t('bbx.statEggs')}
            </div>
            <div className="tkp-stat__v">{fmt(pool.eggs)}</div>
          </div>
          <div className="tkp-stat">
            <div className="tkp-stat__k">💎 GRAM</div>
            <div className="tkp-stat__v">{fmtTon(pool.tons)}</div>
          </div>
        </div>

        {/* Что уносит победитель — 1% от показанного + случайные бонусы */}
        <div className="tkp-take-note" style={{
          margin: '0 0 12px', padding: '9px 12px', borderRadius: 12, fontSize: 12.5,
          background: 'linear-gradient(180deg,rgba(30,24,14,0.75),rgba(22,17,10,0.75))',
          border: '1px solid rgba(201,162,74,0.30)', color: '#f0e0b8',
        }}>
          {t('bbx.takeA')}<b>{t('bbx.takePct')}</b>{t('bbx.takeB')}
          <b> {fmt(take.gold)}</b> 🪙 · <b>{fmt(take.eggs)}</b> 🥚 · <b>{fmtTon(take.tons)}</b> GRAM.
          <div style={{ marginTop: 4, opacity: 0.85 }}>
            {t('bbx.takeBonusA')}<b>{t('bbx.takeBonusArtifact')}</b>{t('bbx.takeBonusMid')}<b>{t('bbx.takeBonusSpeedup')}</b>{t('bbx.takeBonusOr')}<b>{t('bbx.takeBonusDome')}</b>{t('bbx.takeBonusEnd')}
          </div>
        </div>

        {/* Шанс победы над Василиском по снаряжению рыцаря */}
        <div className="tkp-winchance" style={{
          margin: '0 0 12px', padding: '10px 12px', borderRadius: 12,
          background: 'linear-gradient(180deg,rgba(30,20,45,0.75),rgba(20,14,32,0.75))',
          border: '1px solid rgba(201,162,74,0.35)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontWeight: 700, color: '#ffe08a' }}>{t('bbx.winChanceLabel')}</span>
            <span style={{ fontWeight: 800, fontSize: 20, color: winPct >= 50 ? '#8effc0' : '#ffae6b' }}>{winPct}%</span>
          </div>
          {gear && (
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span>{gear.relikt ? '✅' : '▫️'} TG NFTrelikt</span>
              <span>🐲 HydraNFT: {gear.hydra}/12</span>
              <span>{gear.legendary ? '✅' : '▫️'} {t('bbx.gearLegendary')}</span>
            </div>
          )}
        </div>

        {error && <div className="bank-panel__error" style={{ marginBottom: 10 }}>{error}</div>}

        {flash && flash.type === 'chest' && (
          <div className="tkp-flash tkp-flash--chest">
            {t('bbx.flashChest', { amount: fmt(flash.chest.amount), res: t(RES_NAME_KEY[flash.chest.res]) })}
          </div>
        )}
        {flash && flash.type === 'bust' && (
          <div className="tkp-flash tkp-flash--bust">
            {t('bbx.flashBust', { depth: flash.reachedDepth, lost: fmt(flash.lostTotal) })}
          </div>
        )}
        {flash && flash.type === 'lives_out' && (
          <div className="tkp-flash tkp-flash--bust">
            {t('bbx.flashLivesOut', { depth: flash.reachedDepth, lost: fmt(flash.lostTotal) })}
          </div>
        )}
        {flash && flash.type === 'survived' && (
          <div className="tkp-flash tkp-flash--chest">
            {t('bbx.flashSurvived', { saved: fmt(flash.savedTotal) })}
          </div>
        )}
        {flash && flash.type === 'collect' && (
          <div className="tkp-flash tkp-flash--collect">
            {t('bbx.flashCollect', { total: fmt(flash.collectedTotal) })}
            {flash.atBottom && (flash.bonusTon > 0 || flash.bonusEggs > 0) && (
              <div style={{ marginTop: 6, fontWeight: 800, color: '#ffe08a' }}>
                {t('bbx.grandPrize', { eggs: fmt(flash.bonusEggs) })}
                {flash.bonusTon > 0 && <> {t('bbx.grandPrizeTon', { ton: fmtTon(flash.bonusTon) })}</>}
              </div>
            )}
            {flash.drop && (
              <div style={{ marginTop: 6, fontWeight: 800, color: '#a8ffd0' }}>
                🎁 {dropLabel(flash.drop, t)}
              </div>
            )}
          </div>
        )}

        {/* Активный заход */}
        {run ? (
          <div className="tkp-run">
            <div className="tkp-depth">
              <span className="tkp-depth__label">{t('bbx.mineLevel')}</span>
              <span className="tkp-depth__val">{run.depth} / {cfg.maxDepth}</span>
              <span className="tkp-lives-row" title={t('bbx.knightLives')}>
                {Array.from({ length: cfg.startLives || 3 }).map((_, i) => (
                  <span key={i}>{i < lives ? '❤️' : '🖤'}</span>
                ))}
              </span>
            </div>
            <div className="tkp-track">
              {Array.from({ length: cfg.maxDepth }).map((_, i) => (
                <span key={i} className={`tkp-track__cell ${i < run.depth ? 'is-done' : ''} ${i === run.depth ? 'is-next' : ''}`}>
                  {i < run.depth ? '🔥' : (i === run.depth ? '⬇' : '·')}
                </span>
              ))}
            </div>

            <div className="tkp-sec-title">{t('bbx.inPouch')}</div>
            <Pouch pouch={run.pouch} />

            {run.atMaxDepth && (
              <div className="tkp-risk tkp-risk--max">
                {t('bbx.riskMax')}
              </div>
            )}

            <div className="tkp-actions">
              <button
                className="tkp-btn tkp-btn--descend"
                onClick={requestDescend}
                disabled={busy || run.atMaxDepth}
              >
                {run.atMaxDepth
                  ? t('bbx.btnNoDeeper')
                  : (run.depth + 1 >= cfg.maxDepth
                      ? t('bbx.btnDescendBottom')
                      : t('bbx.btnDescendDeeper'))}
              </button>
              <button
                className="tkp-btn tkp-btn--collect"
                onClick={doCollect}
                disabled={busy || run.pouchTotal <= 0}
              >
                {t('bbx.btnCollect', { total: fmt(run.pouchTotal) })}
              </button>
            </div>
          </div>
        ) : (
          <div className="tkp-start">
            <button
              className="tkp-btn tkp-btn--start"
              onClick={requestStart}
              disabled={busy || tons < entryTon || !canEnter}
            >
              {!canEnter
                ? (countdownStr
                    ? t('bbx.startOpensIn', { countdown: countdownStr })
                    : (nextEntryStr ? t('bbx.startOpensAt', { at: nextEntryStr }) : t('bbx.startClosed')))
                : (tons < entryTon
                    ? t('bbx.startNeedTon', { entryTon })
                    : t('bbx.startGo', { entryTon }))}
            </button>
            <div className="tkp-foot">
              {t('bbx.startFoot', { entryTon })}
            </div>
          </div>
        )}
      </div>

      {puzzle && (
        <CavePuzzle
          level={puzzle.to}
          depthTo={puzzle.to}
          lives={lives}
          startLives={cfg.startLives}
          busy={busy}
          // Загадку разгадали → впускаем к головоломке-печати (второй барьер).
          onSolve={() => { setRuneLock({ to: puzzle.to }); setPuzzle(null); }}
          onWrong={loseLife}
          onCancel={() => setPuzzle(null)}
        />
      )}

      {runeLock && (
        <CaveRuneLock
          level={runeLock.to}
          busy={busy}
          onSolve={performDescend}
          onWrong={runeFail}
          onCancel={() => setRuneLock(null)}
        />
      )}

      {descending && (
        <div className="tkp-descend" onClick={(e) => e.stopPropagation()}>
          <div className="tkp-descend__shaft" />
          <div className="tkp-descend__shaft tkp-descend__shaft--2" />
          <div className="tkp-descend__vignette" />
          <div className="tkp-descend__specks">
            {Array.from({ length: 14 }).map((_, i) => (
              <span key={i} className="tkp-descend__speck" style={{ left: `${(i * 7 + 4) % 100}%`, animationDelay: `${(i % 7) * 0.13}s` }} />
            ))}
          </div>
          <div className="tkp-descend__hero">
            <span className="tkp-descend__flame">🔥</span>
            <img className="tkp-descend__knight" src="/assets/battle/unit-infantry.png" alt="" />
            <div className="tkp-descend__rope" />
          </div>
          <div className="tkp-descend__label">{t('bbx.descending')}</div>
        </div>
      )}

      {fighting && (
        <BasiliskMarioGame
          hasHydra={!!state?.hasHydraNft}
          hydraCount={gear?.hydra ?? 0}
          relikt={!!gear?.relikt}
          forcedWin={run?.fateWin}
          winChance={run?.winChance ?? state?.winChance}
          onWin={finishFight}
          onLose={finishFight}
          onGreedy={finishGreedy}
        />
      )}

      {cutscene && (
        <div className="tkp-cutscene" onClick={(e) => e.stopPropagation()}>
          <div className="tkp-cutscene__card">
            <div className="tkp-cutscene__imgwrap">
              <img
                className="tkp-cutscene__img"
                src={cutscene.kind === 'ride' ? '/assets/basilisk-ending-win.png'
                  : cutscene.kind === 'greedy' ? '/assets/basilisk-ending-greedy.png'
                  : '/assets/basilisk-ending-rip.png'}
                alt=""
              />
              {cutscene.kind === 'grave' && candleLit && (
                <div className="tkp-candle" aria-hidden="true">
                  <span className="tkp-candle__flame">🔥</span>
                  <span className="tkp-candle__body">🕯️</span>
                </div>
              )}
            </div>
            <div className={`tkp-cutscene__cap ${cutscene.kind === 'grave' ? 'is-grave' : 'is-ride'}`}>
              {cutscene.kind === 'ride' ? (
                <>
                  <div className="tkp-cutscene__title">{t('bbx.rideTitle')}</div>
                  <div className="tkp-cutscene__text">
                    {t('bbx.rideTextA')}<b>{fmt(cutscene.collectedTotal)}</b>{t('bbx.rideTextB')}
                    {cutscene.atBottom && (cutscene.bonusTon > 0 || cutscene.bonusEggs > 0) && (
                      <div style={{ marginTop: 6, color: '#ffe08a', fontWeight: 800 }}>
                        {t('bbx.grandPrizeShort', { eggs: fmt(cutscene.bonusEggs) })}
                        {cutscene.bonusTon > 0 && <> {t('bbx.grandPrizeTon', { ton: fmtTon(cutscene.bonusTon) })}</>}
                      </div>
                    )}
                    {cutscene.drop && (
                      <div style={{ marginTop: 6, color: '#a8ffd0', fontWeight: 800 }}>
                        🎁 {dropLabel(cutscene.drop, t)}
                      </div>
                    )}
                  </div>
                </>
              ) : cutscene.kind === 'greedy' ? (
                <>
                  <div className="tkp-cutscene__title">{t('bbx.greedyTitle')}</div>
                  <div className="tkp-cutscene__text">
                    {t('bbx.greedyTextA')}<b>{fmt(cutscene.lostTotal)}</b>{t('bbx.greedyTextB')}
                  </div>
                </>
              ) : (
                <>
                  <div className="tkp-cutscene__title">{t('bbx.graveTitle')}</div>
                  <div className="tkp-cutscene__text">
                    {t('bbx.graveTextA', { depth: cutscene.reachedDepth })}<b>{fmt(cutscene.lostTotal)}</b>{t('bbx.graveTextB')}
                  </div>
                </>
              )}
            </div>
            {(cutscene.kind === 'ride' || cutscene.kind === 'greedy') ? (
              <button className="tkp-btn tkp-cutscene__btn" onClick={() => { setCutscene(null); setCandleLit(false); }}>
                {t('bbx.btnDone')}
              </button>
            ) : (
              <>
                {candleErr && (
                  <div className="bank-panel__error" style={{ margin: '6px 0 0' }}>{candleErr}</div>
                )}
                <div className="tkp-cutscene__btns">
                  <button
                    className="tkp-btn tkp-cutscene__btn2 tkp-cutscene__btn--candle"
                    onClick={lightCandle}
                    disabled={candleLit || candleBusy}
                  >
                    {candleLit ? t('bbx.candleLit') : (candleBusy ? '…' : t('bbx.candlePlace'))}
                  </button>
                  <button
                    className="tkp-btn tkp-cutscene__btn2 tkp-cutscene__btn--leave"
                    onClick={() => { setCutscene(null); setCandleLit(false); setCandleErr(null); }}
                  >
                    {t('bbx.btnLeave')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
