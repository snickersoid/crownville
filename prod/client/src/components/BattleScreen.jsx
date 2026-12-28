import { trx } from '../i18n/tx.js';
import { Component, useState, useEffect, useRef, useCallback } from 'react';
import ValleyFight from './ValleyFight'; // «Битва за долину»: настоящий PvP в долине (15.12)
import { startBattle, completeBattle, removeDomeApi, scoutTarget, getScoutStatus, clearScout, startKingBattle, completeKingBattle, solveCaptcha, getOffenders, logClientError } from '../api';
import { ResIcon } from '../contexts/UiIconsContext';
import GameIcon from './GameIcon';
import { formatNumber } from '../utils';
import BattleStatsPanel from './BattleStatsPanel';
import LeaguesInline from './LeaguesInline';
import RuinsPanel from './RuinsPanel';
import { useT } from '../i18n/index.jsx';
import { tItemName, tBuildingName } from '../i18n/translate.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const TROOP_EMOJI = { infantry: '/uploads/icon_troop_infantry.png', archers: '/uploads/icon_troop_archers.png', cavalry: '/uploads/icon_troop_cavalry.png', catapults: '/uploads/icon_troop_catapults.png' };
const TROOP_CHAR = { infantry: '⚔', archers: '🏹', cavalry: '🐴', catapults: '🪨' };

// 2026-12-04 (Олег: «в PvP исправь этот кошмар»): на медленной сети фон, стены и
// замки (~7.6 МБ PNG) приходили через ~25 с, бой шёл на пустом поле с
// цветными заглушками. Теперь арена берёт ужатые webp из /assets/battle/lite/
// (~0.46 МБ всего, размер под реальную отрисовку). Оригиналы PNG не тронуты.
const SPRITE_PATHS = {
  infantry: '/assets/battle/lite/unit-infantry.webp',
  archers: '/assets/battle/lite/unit-archers.webp',
  cavalry: '/assets/battle/lite/unit-cavalry.webp',
  catapults: '/assets/battle/lite/unit-catapults.webp',
  catapults_fired: '/assets/battle/lite/unit-catapults-fired.webp',
  arrow: '/assets/battle/lite/projectile-arrow.webp',
  rock: '/assets/battle/lite/projectile-rock.webp',
  hit_infantry: '/assets/battle/lite/hit-infantry.webp',
  hit_archers: '/assets/battle/lite/hit-archers.webp',
  hit_cavalry: '/assets/battle/lite/hit-cavalry.webp',
  hit_catapults: '/assets/battle/lite/hit-catapults.webp',
  hit_base: '/assets/battle/lite/hit-base.webp',
  castle: '/assets/battle/castle.png',
  townhallRender: '/assets/battle/lite/townhall-render.webp',
  castleRender: '/assets/battle/lite/castle-render.webp',
  fortressWall: '/assets/battle/lite/fortress-wall.webp',
  wallTower: '/assets/battle/lite/wall-tower.webp',
  bg: '/assets/battle/lite/bg-village.webp',
};
const WINTER_BG_PATH = '/assets/bg-village-winter.jpg';
// Sprites the arena truly needs before it can start rendering. The bulky
// hit-effect PNGs are intentionally excluded so the battle opens fast and they
// stream in afterwards.
const ESSENTIAL_SPRITE_KEYS = ['infantry', 'archers', 'cavalry', 'catapults', 'catapults_fired', 'arrow', 'rock', 'castle', 'townhallRender', 'castleRender', 'fortressWall', 'wallTower', 'bg'];
const UNIT_DRAW_H = { infantry: 24, archers: 22, cavalry: 38, catapults: 42 };
const ANIM_INTENSITY = { infantry: 0.4, archers: 0.35, cavalry: 1.0, catapults: 0.5 };
const HIT_EFFECT_RATIO = { infantry: 2, archers: 1, cavalry: 3, catapults: 3 };
const HIT_KF = [[0,0.1],[0.17,0.5],[0.33,1],[0.5,0.5],[0.67,0.2],[0.83,0.1],[1,0]];
function lerpHitKF(t) {
  if (t <= 0) return 0.1; if (t >= 1) return 0;
  for (let i = 1; i < HIT_KF.length; i++) {
    if (t <= HIT_KF[i][0]) { const f = (t - HIT_KF[i-1][0]) / (HIT_KF[i][0] - HIT_KF[i-1][0]); return HIT_KF[i-1][1] + (HIT_KF[i][1] - HIT_KF[i-1][1]) * f; }
  }
  return 0;
}

function getTelegramId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); }
  catch { return ''; }
}

function getTelegramPhoto() {
  try { return window.Telegram?.WebApp?.initDataUnsafe?.user?.photo_url || null; }
  catch { return null; }
}

/* ============ SPRITES ============ */
function useSprites(winterActive) {
  const [sprites, setSprites] = useState({});
  const loadedRef = useRef(false);
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    const imgs = {};
    const failed = [];
    let count = 0;
    const entries = Object.entries(SPRITE_PATHS).map(([key, src]) =>
      key === 'bg' && winterActive ? [key, WINTER_BG_PATH] : [key, src]);
    const total = entries.length;
    // 2026-12-04: эффекты ударов качаются ПОСЛЕ основного набора, чтобы не отнимать
    // канал у фона/стен/замков на медленной сети.
    const essential = entries.filter(([k]) => ESSENTIAL_SPRITE_KEYS.includes(k));
    const extra = entries.filter(([k]) => !ESSENTIAL_SPRITE_KEYS.includes(k));
    let essLeft = essential.length, extraStarted = false;
    const startExtra = () => { if (extraStarted) return; extraStarted = true; extra.forEach(load); };
    const check = (key) => {
      count++;
      if (ESSENTIAL_SPRITE_KEYS.includes(key) && --essLeft <= 0) startExtra();
      if (count >= total) { retryFailed(); }
    };
    function load([key, src]) {
      const img = new Image();
      // Publish each sprite the moment it decodes so the arena can start on the
      // essential set instead of waiting for the hit-effect sprites.
      img.onload = () => { imgs[key] = img; setSprites(prev => ({ ...prev, [key]: img })); check(key); };
      img.onerror = () => { failed.push([key, src]); check(key); };
      img.src = src;
    }
    essential.forEach(load);
    // Страховка: не держим эффекты дольше 8 с, даже если что-то из основного зависло.
    setTimeout(startExtra, 8000);
    function retryFailed() {
      if (!failed.length) return;
      for (const [key, src] of failed) {
        const img = new Image();
        img.onload = () => { imgs[key] = img; setSprites(prev => ({ ...prev, [key]: img })); };
        img.src = src + '?retry=' + Date.now();
      }
    }
  }, []);
  return sprites;
}

function tintImage(src, color) {
  const c = document.createElement('canvas');
  c.width = src.width || src.naturalWidth || 100;
  c.height = src.height || src.naturalHeight || 100;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

function useTintedSprites(sprites) {
  const [tinted, setTinted] = useState({});
  useEffect(() => {
    const result = {};
    for (const type of TROOP_TYPES) {
      if (sprites[type]) result[type] = tintImage(sprites[type], 'rgba(255,50,50,0.3)');
    }
    if (sprites.catapults_fired) result.catapults_fired = tintImage(sprites.catapults_fired, 'rgba(255,50,50,0.3)');
    if (sprites.castle) result.castleEnemy = tintImage(sprites.castle, 'rgba(255,50,50,0.25)');
    if (sprites.castleRender) result.castleRenderEnemy = tintImage(sprites.castleRender, 'rgba(255,50,50,0.28)');
    if (sprites.fortressWall) result.fortressWallEnemy = tintImage(sprites.fortressWall, 'rgba(255,50,50,0.3)');
    if (sprites.wallTower) result.wallTowerEnemy = tintImage(sprites.wallTower, 'rgba(255,50,50,0.3)');
    setTinted(result);
  }, [sprites]);
  return tinted;
}

function isImgUrl(v) { return v && (v.startsWith('/') || v.startsWith('http')); }

function useTownhallSprites(battleData) {
  const [thSprites, setThSprites] = useState({ player: null, enemy: null });
  const loadedRef = useRef(null);
  useEffect(() => {
    if (!battleData?.player?.townhall) return;
    const key = `${battleData.player.townhall?.icon}_${battleData.opponent?.townhall?.icon}`;
    if (loadedRef.current === key) return;
    loadedRef.current = key;
    const result = { player: null, enemy: null };
    let remaining = 0;
    const done = () => { remaining--; if (remaining <= 0) { if (result.enemy) result.enemyTinted = tintImage(result.enemy, 'rgba(255,50,50,0.25)'); setThSprites({ ...result }); } };
    const sources = { player: battleData.player, enemy: battleData.opponent };
    for (const side of ['player', 'enemy']) {
      const icon = sources[side]?.townhall?.icon;
      if (isImgUrl(icon)) {
        remaining++;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => { result[side] = img; done(); };
        img.onerror = () => done();
        img.src = icon;
      }
    }
    if (remaining === 0) setThSprites({});
  }, [battleData]);
  return thSprites;
}

/* ============ AVATAR ============ */
function PlayerAvatar({ name, photoUrl, size = 48 }) {
  const letter = (name || '?')[0].toUpperCase();
  const hash = (name || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  const hue = hash % 360;
  if (photoUrl) {
    return <img className="battle-avatar" src={photoUrl} alt="" style={{ width: size, height: size, borderRadius: '50%' }} />;
  }
  return (
    <div className="battle-avatar" style={{ width: size, height: size, borderRadius: '50%', background: `hsl(${hue}, 50%, 35%)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.45, fontWeight: 700, color: '#fff' }}>
      {letter}
    </div>
  );
}

/* ============ TROOP SELECTOR ============ */
// 2026-05-20: Counter matrix helper. Given a unit type and the global
// counterMatrix from server state, produce a short "strong vs X / weak vs Y"
// hint for the selector row. We only show entries whose multiplier deviates
// meaningfully from 1.0 (>= 1.2 = strong, <= 0.8 = weak) so the row stays
// compact. Falls back to nothing if the matrix isn't loaded yet.
function getCounterHint(type, counterMatrix, t) {
  if (!counterMatrix || !counterMatrix[type]) return null;
  const row = counterMatrix[type];
  const strong = [];
  const weak = [];
  for (const [target, mult] of Object.entries(row)) {
    if (target === type) continue;
    if (mult >= 1.2) strong.push({ target, mult });
    if (mult <= 0.8) weak.push({ target, mult });
  }
  return { strong, weak };
}

// 2026-05-20: render counter targets as ICONS (not text). Previously we
// printed "vs Пехота" / "vs Cavalry" which broke Russian grammar
// (genitive case needed: "против Пехоты", not "против Пехота"). Icons
// dodge the per-language declension problem entirely and stay compact
// in the narrow troop row.
function CounterHint({ hint, troopConfig }) {
  if (!hint || (hint.strong.length === 0 && hint.weak.length === 0)) return null;
  const iconFor = (type) => troopConfig?.[type]?.icon || TROOP_EMOJI[type];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 3, fontSize: 10, lineHeight: 1.2 }}>
      {hint.strong.map(s => (
        <span key={`s_${s.target}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#9dd29d', background: 'rgba(120,200,120,0.12)', padding: '1px 5px', borderRadius: 4 }}>
          ⚔ +{Math.round((s.mult - 1) * 100)}% <GameIcon icon={iconFor(s.target)} size={14} />
        </span>
      ))}
      {hint.weak.map(w => (
        <span key={`w_${w.target}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#e8a07a', background: 'rgba(220,140,80,0.12)', padding: '1px 5px', borderRadius: 4 }}>
          🛡 {Math.round((w.mult - 1) * 100)}% <GameIcon icon={iconFor(w.target)} size={14} />
        </span>
      ))}
    </div>
  );
}

// 2026-05-20: Enemy army composition (percent breakdown). After we introduced
// the counter matrix, knowing the *shape* of an enemy army matters as much
// as its raw power — but we don't leak exact counts (would trivialize PvP).
// Server sends `troopMix` = { infantry:65, archers:20, cavalry:10, catapults:5 }
// already normalised to 100. Here we render:
//   1) horizontal stacked bar (color per troop type, width = %),
//   2) percent label row with unit icons,
//   3) a counter advice line — "you'd want X" — derived from the dominant
//      type(s) on the enemy side using the same counter matrix the server
//      enforces in combat. Icons are used everywhere instead of unit names
//      to avoid declension issues across 7 languages.
const TROOP_COLORS = {
  infantry: '#6b7fb8',
  archers:  '#6fae5a',
  cavalry:  '#c19a4b',
  catapults: '#b65c5c',
};

// Olegka 2026-08-27: «после победы вернулся в PvP, нажал разведку — чёрный экран,
// перезагрузка не помогала». Причина: любое исключение при рендере карточки
// разведки всплывало в корневой ErrorBoundary и роняло ВСЁ приложение, а сервер
// при перезагрузке отдавал ту же «токсичную» цель (state.current) — поэтому релоад
// не спасал. Изолируем карточку разведки в собственный барьер: ловим ошибку,
// показываем аккуратную заглушку с кнопкой «другая цель», ЧИСТИМ серверный
// state.current (onReset) и шлём маячок с реальной ошибкой в лог сервера.
class ScoutCardBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, info) {
    try {
      // eslint-disable-next-line no-console
      console.error('[ScoutCardBoundary]', error, info && info.componentStack);
      logClientError({
        context: 'scout_card',
        message: (error && (error.message || String(error))) || 'unknown',
        stack: (error && error.stack) || '',
        componentStack: (info && info.componentStack) || '',
        targetId: this.props.targetId != null ? String(this.props.targetId) : '',
      });
    } catch (_) { /* маячок не должен ронять обработчик ошибки */ }
    if (typeof this.props.onCaught === 'function') {
      try { this.props.onCaught(); } catch (_) { /* no-op */ }
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="battle-scout-card" style={{ padding: 16, textAlign: 'center' }}>
          <div style={{ fontSize: 28, marginBottom: 8 }}>🔍⚠️</div>
          <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 12 }}>
            {this.props.message}
          </div>
          <button className="battle-scout-card__skip" onClick={this.props.onRetry}>
            🔄 {this.props.retryLabel}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Olegka 2026-08-30: «после каждого PvP-сражения вылетает тёмный экран, надо всё
// перезагружать». Причина: любое исключение при рендере экрана боя (чаще всего —
// экрана результата) всплывало в КОРНЕВОЙ ErrorBoundary (main.jsx, тёмный фон
// #0a1a0a + кнопка Reload) и роняло ВСЁ приложение — игроку приходилось
// перезапускать мини-апп. Изолируем весь экран боя в собственный барьер: ловим
// ошибку, шлём маячок с реальным стеком в лог сервера и показываем аккуратную
// заглушку с кнопкой «Вернуться в город», которая перечитывает состояние и
// закрывает бой — без жёсткой перезагрузки Telegram.
class BattleScreenBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, info) {
    try {
      // eslint-disable-next-line no-console
      console.error('[BattleScreenBoundary]', error, info && info.componentStack);
      logClientError({
        context: 'battle_screen',
        message: (error && (error.message || String(error))) || 'unknown',
        stack: (error && error.stack) || '',
        componentStack: (info && info.componentStack) || '',
      });
    } catch (_) { /* маячок не должен ронять обработчик ошибки */ }
  }
  render() {
    if (this.state.hasError) {
      const t = this.props.t || ((k) => k);
      return (
        <div className="battle-result" style={{ padding: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>⚔️✅</div>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
            {t('battle.resultSavedTitle')}
          </div>
          <div style={{ fontSize: 13, opacity: 0.8, marginBottom: 18 }}>
            {t('battle.resultSavedNote')}
          </div>
          <button
            className="battle-btn-primary battle-result-close-btn"
            onClick={() => { try { this.props.onRecover && this.props.onRecover(); } catch (_) { /* no-op */ } }}
          >
            {t('battle.returnCity')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function EnemyArmyMix({ mix, totalTroops, troopConfig, counterMatrix, t }) {
  if (!mix) return null;
  const total = (mix.infantry || 0) + (mix.archers || 0) + (mix.cavalry || 0) + (mix.catapults || 0);
  if (total <= 0 || !totalTroops) return null;
  const iconFor = (type) => troopConfig?.[type]?.icon || TROOP_EMOJI[type];

  // Recommended counters: for every dominant enemy type (>= 30%), find the
  // type that hard-counters it (counter-matrix value >= 1.3) and isn't the
  // same type itself. Deduplicate so we don't suggest the same counter twice.
  const recommended = (() => {
    if (!counterMatrix) return [];
    const dominant = TROOP_TYPES.filter(t => (mix[t] || 0) >= 30);
    if (dominant.length === 0) return [];
    const out = new Set();
    for (const dom of dominant) {
      for (const candidate of TROOP_TYPES) {
        if (candidate === dom) continue;
        const mult = counterMatrix[candidate]?.[dom] ?? 1;
        if (mult >= 1.3) out.add(candidate);
      }
    }
    return [...out];
  })();

  return (
    <div style={{ marginTop: 6, padding: '6px 8px', background: 'rgba(255,255,255,0.04)', borderRadius: 6, border: '1px solid rgba(232,196,74,0.18)' }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#e8c44a', marginBottom: 4 }}>
        🪖 {t('battle.enemyMix')}
      </div>
      <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: 'rgba(0,0,0,0.3)' }}>
        {TROOP_TYPES.map(type => {
          const pct = mix[type] || 0;
          if (pct <= 0) return null;
          return (
            <div key={type} title={`${t('troops.' + type)} ${pct}%`} style={{ width: `${pct}%`, background: TROOP_COLORS[type] }} />
          );
        })}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 5, fontSize: 11, lineHeight: 1.2 }}>
        {TROOP_TYPES.map(type => {
          const pct = mix[type] || 0;
          if (pct <= 0) return null;
          return (
            <span key={type} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: TROOP_COLORS[type], display: 'inline-block' }} />
              <GameIcon icon={iconFor(type)} size={13} />
              <span style={{ color: '#e8e8f0', fontWeight: 600 }}>{pct}%</span>
            </span>
          );
        })}
      </div>
      {recommended.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 11, color: '#9dd29d', display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <span>🎯 {t('battle.recommendCounter')}:</span>
          {recommended.map(r => (
            <GameIcon key={r} icon={iconFor(r)} size={16} />
          ))}
        </div>
      )}
    </div>
  );
}

// Olegka 2026-08-17: явное предупреждение о КОНТРЕ в карточке разведки. Сервер
// (routes/battle.js) считает counterInfo между МОИМ живым составом и составом цели
// той же формулой, что боёвка применяет к потерям. adv<1 (disadvantaged) → мой
// состав контрят, потери будут выше «голой» силы — вот почему можно проиграть
// с виду слабому игроку. Подсказываем, какой тип юнитов вести против цели.
// Counter advantage of the SELECTED troops vs the target's composition — mirrors the
// server (armyCounterScore + counterPowerAdvantage: sqrt(mine/theirs), clamped 1/3..3),
// which is what actually decides the battle (effAtk = power x counterAdv). Fed into the
// scout power bar so «вы сильнее/слабее» reflects the REAL matchup and responds to troop
// selection. Дрон 2026-09-02: bar showed «126% вы сильнее» while the counter warning said
// −61% and he lost (катапульты в 89% конницы). enemyMix = troopMix percentages from scout.
function calcCounterAdv(myTroops, enemyMix, matrix) {
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  if (!matrix) return 1;
  const myTotal = TYPES.reduce((s, t) => s + (myTroops?.[t] || 0), 0);
  const enTotal = TYPES.reduce((s, t) => s + (enemyMix?.[t] || 0), 0);
  if (myTotal <= 0 || enTotal <= 0) return 1;
  const mine = {}, en = {};
  for (const t of TYPES) { mine[t] = (myTroops[t] || 0) / myTotal; en[t] = (enemyMix[t] || 0) / enTotal; }
  const score = (a, d) => {
    let sc = 0;
    for (const i of TYPES) { if (!a[i]) continue; for (const j of TYPES) { if (!d[j]) continue; const m = (matrix[i] && matrix[i][j] != null) ? matrix[i][j] : 1; sc += a[i] * d[j] * m; } }
    return sc;
  };
  const a = score(mine, en), b = score(en, mine);
  if (!(a > 0) || !(b > 0)) return 1;
  return Math.max(1 / 3, Math.min(3, Math.sqrt(a / b)));
}

function CounterWarning({ ci, troopConfig, t }) {
  if (!ci) return null;
  const iconFor = (type) => troopConfig?.[type]?.icon || TROOP_EMOJI[type];
  const advPct = Math.round((ci.adv - 1) * 100); // >0 = преимущество, <0 = невыгода
  const bad = ci.disadvantaged;
  const good = ci.advantaged;
  const border = bad ? 'rgba(214,92,92,0.55)' : good ? 'rgba(110,174,90,0.5)' : 'rgba(232,196,74,0.3)';
  const bg = bad ? 'rgba(182,60,60,0.14)' : good ? 'rgba(90,150,70,0.12)' : 'rgba(232,196,74,0.08)';
  const headColor = bad ? '#f0a0a0' : good ? '#9dd29d' : '#e8c44a';
  return (
    <div style={{ marginTop: 6, padding: '7px 9px', background: bg, borderRadius: 6, border: `1px solid ${border}` }}>
      <div style={{ fontSize: 11.5, fontWeight: 800, color: headColor, marginBottom: 3, display: 'flex', alignItems: 'center', gap: 5 }}>
        {bad ? t('bsx.counterBad') : good ? t('bsx.counterGood') : t('bsx.counterNeutral')}
        {advPct !== 0 && (
          <span style={{ fontWeight: 700, opacity: 0.9 }}>
            ({advPct > 0 ? '+' : ''}{advPct}% {t('bsx.counterToBattle')})
          </span>
        )}
      </div>
      {bad && (
        <div style={{ fontSize: 11, lineHeight: 1.4, color: '#f0d0d0' }}>
          {t('bsx.counterTargetHas')} <b>{ci.defMainLabel}</b> ({ci.defMainPct}%)
          {ci.myMainCounteredBy ? <> {t('bsx.counterTheyCounter')} <b>{ci.myMainLabel}</b>.</> : '.'}
          {' '}{t('bsx.counterSeemWeak')}{' '}
          <b>{ci.recLabel}</b> <GameIcon icon={iconFor(ci.recType)} size={14} />.
        </div>
      )}
      {good && (
        <div style={{ fontSize: 11, lineHeight: 1.4, color: '#d0f0d0' }}>
          {t('bsx.counterYouBeat1')} <b>{ci.defMainLabel}</b> {t('bsx.counterYouBeat2', { pct: ci.defMainPct })}
        </div>
      )}
      {!bad && !good && (
        <div style={{ fontSize: 11, lineHeight: 1.4, color: '#e8e8f0' }}>
          {t('bsx.counterTargetHas')} <b>{ci.defMainLabel}</b> ({ci.defMainPct}%). {t('bsx.counterEffective')}{' '}
          <b>{ci.recLabel}</b> <GameIcon icon={iconFor(ci.recType)} size={14} />.
        </div>
      )}
      {ci.v2 && (
        <div style={{ fontSize: 10.5, lineHeight: 1.35, color: '#b8b8c8', marginTop: 4 }}>
          {(() => { const v = t('bsx.counterV2Note'); return v && v !== 'bsx.counterV2Note' ? v : trx("Контра в бою даёт лишь несколько процентов. Исход решают число войск и их прокачка — смотри строку «Формула боя» выше."); })()}
        </div>
      )}
    </div>
  );
}

function TroopSelector({ troops, troopConfig, counterMatrix, selected, onChange }) {
  const { t } = useT();
  const hasAnyCounter = !!counterMatrix && Object.keys(counterMatrix).length > 0;
  return (
    <div className="battle-troop-selector">
      {hasAnyCounter && (
        <div style={{
          fontSize: 11, lineHeight: 1.45, padding: '8px 10px', marginBottom: 8,
          background: 'rgba(232,196,74,0.10)', border: '1px solid rgba(232,196,74,0.35)',
          borderRadius: 8, color: '#e8e8f0',
        }}>
          <div style={{ fontWeight: 700, color: '#e8c44a', marginBottom: 2 }}>
            ⚔ {t('battle.counterTitle')}
          </div>
          <div style={{ opacity: 0.85 }}>
            {t('battle.counterDesc')}
          </div>
        </div>
      )}
      {TROOP_TYPES.map((type) => {
        const available = troops?.[type] || 0;
        const val = selected[type] || 0;
        const cfg = troopConfig?.[type];
        if (!cfg && available <= 0) return null;
        const hint = getCounterHint(type, counterMatrix, t);
        return (
          <div key={type} className="battle-troop-row">
            <div className="battle-troop-info">
              <span className="battle-troop-icon"><GameIcon icon={cfg?.icon || TROOP_EMOJI[type]} size={20} /></span>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                <div>
                  <span className="battle-troop-name">{t('troops.' + type)}</span>
                  <span className="battle-troop-avail">({available})</span>
                </div>
                <CounterHint hint={hint} troopConfig={troopConfig} />
              </div>
            </div>
            <div className="battle-troop-controls">
              <button className="battle-btn-sm" onClick={() => onChange(type, Math.max(0, val - 1))}>−</button>
              <input
                type="number"
                inputMode="numeric"
                className="battle-troop-count battle-troop-count--input"
                value={val}
                min={0}
                max={available}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') return onChange(type, 0);
                  const n = parseInt(raw, 10);
                  if (Number.isNaN(n)) return;
                  onChange(type, Math.max(0, Math.min(available, n)));
                }}
                onFocus={(e) => e.target.select()}
              />
              <button className="battle-btn-sm" onClick={() => onChange(type, Math.min(available, val + 1))}>+</button>
              <button className="battle-btn-sm battle-btn-max" onClick={() => onChange(type, available)}>MAX</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ============ PRE-BATTLE VS SCREEN ============ */
function PreBattleScreen({ battleData, onDone, spectatorMode = false }) {
  const { t } = useT();
  const [auto, setAuto] = useState(3);
  useEffect(() => {
    const iv = setInterval(() => setAuto(p => { if (p <= 1) { clearInterval(iv); onDone(); return 0; } return p - 1; }), 1000);
    return () => clearInterval(iv);
  }, [onDone]);

  const p = battleData.player;
  const e = battleData.opponent;
  const playerPhoto = spectatorMode ? null : getTelegramPhoto();

  return (
    <div className="battle-vs" onClick={onDone}>
      <div className="battle-vs__players">
        <div className="battle-vs__side">
          <PlayerAvatar name={p.username} photoUrl={playerPhoto} size={56} />
          <div className="battle-vs__name">{p.username}</div>
          <div className="battle-vs__stats">
            <div>❤️ {formatNumber(p.cityHp)}</div>
            <div>🛡 {formatNumber(p.cityDef)}</div>
            <div>⚔️ {p.totalTroops} {t('battle.unitsLabel')}</div>
          </div>
        </div>
        <div className="battle-vs__center">
          <div className="battle-vs__sword">⚔️</div>
          <div className="battle-vs__label">VS</div>
        </div>
        <div className="battle-vs__side">
          <PlayerAvatar name={e.username} size={56} />
          <div className="battle-vs__name">{e.username}</div>
          <div className="battle-vs__stats">
            <div>❤️ {formatNumber(e.cityHp)}</div>
            <div>🛡 {formatNumber(e.cityDef)}</div>
            <div>⚔️ {e.totalTroops} {t('battle.unitsLabel')}</div>
          </div>
        </div>
      </div>
      {battleData.isPvP && <div className="battle-vs__pvp-badge">{t('battle.pvpBadge')}</div>}
      <div className="battle-vs__bar">
        <span className="battle-vs__bar-name">{p.username}</span>
        <span className="battle-vs__bar-sep">⚔</span>
        <span className="battle-vs__bar-name">{e.username}</span>
      </div>
      <div className="battle-vs__tap">{t('battle.tapToStart', { auto })}</div>
    </div>
  );
}

/* ============ BATTLE ARENA (with preloader + countdown) ============ */
const COUNTDOWN_LABELS = ['3', '2', '1', 'FIGHT!'];

function BattleArena({ battleData, speed, paused, onFinished, onBaseDamage, winterActive = false }) {
  const { t } = useT();
  const canvasRef = useRef(null);
  const tickRef = useRef(0);
  const [currentTick, setCurrentTick] = useState(0);
  const effectsRef = useRef([]);
  const hitEffectsRef = useRef([]);
  const sprites = useSprites(winterActive);
  const tinted = useTintedSprites(sprites);
  const thSprites = useTownhallSprites(battleData);
  const fieldWidth = battleData?.fieldWidth || 600;

  const [arenaPhase, setArenaPhase] = useState('loading');
  const [countdownStep, setCountdownStep] = useState(0);

  // Start the battle as soon as the essentials are ready (units, projectiles,
  // castle, background). Heavy hit-flash PNGs stream in the background and each
  // draw call already guards with `if (sprites.x)`, so they pop in when ready.
  useEffect(() => {
    if (arenaPhase !== 'loading') return;
    if (ESSENTIAL_SPRITE_KEYS.every((k) => sprites[k])) setArenaPhase('countdown');
  }, [sprites, arenaPhase]);

  // Hard safety cap: never let "Loading textures…" hang. If the essentials
  // aren't ready within 10s (dead sprite on a bad connection), start anyway —
  // the canvas falls back to solid colours for anything still missing.
  useEffect(() => {
    if (arenaPhase !== 'loading') return;
    const to = setTimeout(() => setArenaPhase('countdown'), 10000); // 2026-12-04: 6→10 с, лучше «Загрузка» чем пустое поле
    return () => clearTimeout(to);
  }, [arenaPhase]);

  useEffect(() => {
    if (arenaPhase !== 'countdown') return;
    let step = 0;
    setCountdownStep(0);
    const iv = setInterval(() => {
      step++;
      if (step >= COUNTDOWN_LABELS.length) {
        clearInterval(iv);
        setTimeout(() => setArenaPhase('playing'), 600);
        return;
      }
      setCountdownStep(step);
    }, 800);
    return () => clearInterval(iv);
  }, [arenaPhase]);

  useEffect(() => {
    if (arenaPhase !== 'playing' || !battleData?.ticks?.length || paused) return;
    tickRef.current = Math.max(tickRef.current, 0);
    const ms = Math.round(200 / speed);
    const interval = setInterval(() => {
      tickRef.current++;
      const t = tickRef.current;
      if (t >= battleData.ticks.length) { clearInterval(interval); setTimeout(() => onFinished(), 1500); return; }
      setCurrentTick(t);
      const tick = battleData.ticks[t];
      if (tick.effects) for (const e of tick.effects) effectsRef.current.push({ ...e, ttl: 0.8, maxTtl: 0.8 });
      for (const u of tick.units) {
        if ((u.state === 'fighting' || u.state === 'shooting' || u.state === 'attacking_base') && Math.random() < 0.12 / speed) {
          const ox = u.side === 'player' ? 8 : -8;
          hitEffectsRef.current.push({ type: u.type, x: u.x + ox, y: u.y || 0, startTime: performance.now() });
        }
      }
      if (hitEffectsRef.current.length > 60) hitEffectsRef.current.splice(0, hitEffectsRef.current.length - 60);
      if (tick.bases) {
        onBaseDamage(Math.max(0, 1 - tick.bases.player.hp / (tick.bases.player.maxHp || 1)));
      }
    }, ms);
    return () => clearInterval(interval);
  }, [arenaPhase, battleData, speed, paused, onFinished, onBaseDamage]);

  /* --- Canvas draw (runs for countdown + playing) --- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !battleData?.ticks?.length || arenaPhase === 'loading') return;
    const ctx = canvas.getContext('2d');
    // PERF/CRASH FIX (2026-08-30): only reallocate the canvas backing store when the
    // size actually changes - NOT every tick. Reassigning canvas.width/height each tick
    // reallocated a full-screen bitmap dozens of times per battle, crashing low-end
    // Telegram WebViews (crash after each PvP, no JS error -> not caught by ErrorBoundary,
    // no beacon). DPR capped at 2 to bound memory on 3x-density phones.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const tick = battleData.ticks[Math.min(currentTick, battleData.ticks.length - 1)];
    const scaleX = w / fieldWidth;
    const groundY = h * 0.78;
    ctx.clearRect(0, 0, w, h);

    if (sprites.bg) {
      const imgAspect = sprites.bg.width / sprites.bg.height;
      const canvasAspect = w / h;
      let sw, sh, sx, sy;
      if (canvasAspect > imgAspect) { sw = sprites.bg.width; sh = sw / canvasAspect; sx = 0; sy = (sprites.bg.height - sh) / 2; }
      else { sh = sprites.bg.height; sw = sh * canvasAspect; sx = (sprites.bg.width - sw) / 2; sy = 0; }
      ctx.drawImage(sprites.bg, sx, sy, sw, sh, 0, 0, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, w, h);
    } else { ctx.fillStyle = '#1a2844'; ctx.fillRect(0, 0, w, h); }

    // Fortress zones (moat, spikes)
    const zones = tick.zones || battleData.zones;
    if (zones) {
      if (zones.moat) {
        const mx1 = zones.moat.x1 * scaleX, mx2 = zones.moat.x2 * scaleX;
        const mzH = 60;
        ctx.fillStyle = 'rgba(30, 100, 200, 0.18)';
        ctx.fillRect(mx1, groundY - mzH, mx2 - mx1, mzH);
        ctx.strokeStyle = 'rgba(30, 100, 200, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(mx1, groundY - mzH, mx2 - mx1, mzH);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(100, 180, 255, 0.55)';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('battle.moat'), (mx1 + mx2) / 2, groundY - mzH + 10);
      }
      if (zones.spikes) {
        const sx1 = zones.spikes.x1 * scaleX, sx2 = zones.spikes.x2 * scaleX;
        const szH = 60;
        ctx.fillStyle = 'rgba(200, 60, 30, 0.18)';
        ctx.fillRect(sx1, groundY - szH, sx2 - sx1, szH);
        ctx.strokeStyle = 'rgba(200, 60, 30, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(sx1, groundY - szH, sx2 - sx1, szH);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255, 120, 80, 0.55)';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('battle.spikes'), (sx1 + sx2) / 2, groundY - szH + 10);
      }
      if (zones.eMoat) {
        const mx1 = zones.eMoat.x1 * scaleX, mx2 = zones.eMoat.x2 * scaleX;
        const mzH = 60;
        ctx.fillStyle = 'rgba(30, 100, 200, 0.12)';
        ctx.fillRect(mx1, groundY - mzH, mx2 - mx1, mzH);
        ctx.strokeStyle = 'rgba(30, 100, 200, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(mx1, groundY - mzH, mx2 - mx1, mzH);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(100, 180, 255, 0.4)';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('battle.moat'), (mx1 + mx2) / 2, groundY - mzH + 10);
      }
      if (zones.eSpikes) {
        const sx1 = zones.eSpikes.x1 * scaleX, sx2 = zones.eSpikes.x2 * scaleX;
        const szH = 60;
        ctx.fillStyle = 'rgba(200, 60, 30, 0.12)';
        ctx.fillRect(sx1, groundY - szH, sx2 - sx1, szH);
        ctx.strokeStyle = 'rgba(200, 60, 30, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(sx1, groundY - szH, sx2 - sx1, szH);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255, 120, 80, 0.4)';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('battle.spikes'), (sx1 + sx2) / 2, groundY - szH + 10);
      }
    }

    // Base buildings backdrop (owner 2026-09-04, fixed 2026-09-05): show each
    // player's REAL main building near the side edges, ~1/4 hanging off the
    // border so 3/4 stays on the field. We draw the actual per-level Town Hall
    // image the player owns (/uploads/townhall_N.png — the very render they see
    // on their own village screen), loaded by useTownhallSprites into thSprites.
    // Owner complaint: the arena was showing generic placeholder renders instead
    // of the buildings people actually have. We fall back to the generic renders
    // only if the real image hasn't loaded / the icon is an emoji. The defender
    // keeps a subtle red tint so attacker vs defender stays readable; the level
    // badge shows their actual level.
    const drawBaseBuilding = (side) => {
      const info = (side === 'player' ? battleData.player : battleData.opponent)?.townhall || {};
      let spr;
      if (side === 'player') spr = thSprites.player || sprites.townhallRender || sprites.castleRender;
      else spr = thSprites.enemyTinted || thSprites.enemy || tinted.castleRenderEnemy || sprites.castleRender || sprites.townhallRender;
      if (!spr) return;
      const sprW = spr.width || 1024, sprH = spr.height || 1024;
      // Owner 2026-09-05 ("уменьши здания в 2 раза и засунь их за поля на 2/4,
      // сдвинь вниз чтоб упирались вверху в крепостную стену"): halve the base
      // building, tuck it 2/4 off-screen at each edge (was 1/4), and drop it so
      // its bottom rests on the TOP of the fortress wall.
      const bh = h * 0.15;
      const bw = bh * (sprW / sprH);
      // Owner 2026-09-06 ("выдвинь их на поле битвы чтобы они были на 3/4 на поле"):
      // push the building out onto the field so 3/4 stays visible (only 1/4 hangs
      // off the side edge). Was 1/2 off-screen.
      const x0 = side === 'player' ? -bw * 0.25 : (w - bw * 0.75);
      // Wall top = where drawCastle plants the fortress wall (h - wallH); sit the
      // building bottom there, then drop it ~5mm lower onto the field (owner
      // 2026-09-06 "опусти ниже на 5млм"). 5mm ≈ 19px at 96dpi.
      const wallTop = h - Math.min(groundY * 0.9, 320) * 0.5;
      const y0 = wallTop - bh + 19;
      ctx.save();
      ctx.globalAlpha = 0.96;
      ctx.drawImage(spr, x0, y0, bw, bh);
      ctx.restore();
      // Level badge near the top of the visible part.
      const badgeX = side === 'player' ? x0 + bw * 0.62 : x0 + bw * 0.38;
      const badgeY = y0 + bh * 0.10;
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath(); ctx.arc(badgeX, badgeY, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = side === 'player' ? '#6ab4ff' : '#ff6a6a';
      ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#ffd700';
      ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(info.level || 1, badgeX, badgeY);
      ctx.restore();
    };
    drawBaseBuilding('player');
    drawBaseBuilding('enemy');

    for (const u of tick.units) {
      const ux = u.x * scaleX;
      const laneY = (u.y || 0) * 1.5;

      // Tower archers (owner request 2026-09-04, "убери эту кучу лучников тупо
      // там стоящих"): do not render the wall-garrison archer sprites at all.
      // The two fortress walls (drawn by drawCastle at each corner) stay put;
      // the idle archer cluster that stood next to them is removed entirely.
      if (u.type === 'tower_archer' || u.isTower) {
        continue;
      }

      const drawH = UNIT_DRAW_H[u.type] || 28;
      let spr = u.side === 'player' ? sprites[u.type] : tinted[u.type];
      if (u.type === 'catapults' && (u.state === 'fighting' || u.state === 'shooting' || u.state === 'attacking_base')) {
        const cycle = Math.sin(performance.now() * 0.004 + (u.id || i) * 7);
        if (cycle > -0.3) {
          spr = u.side === 'player' ? sprites.catapults_fired : tinted.catapults_fired;
        }
      }

      const now = performance.now();
      const uid = u.id || i;
      const h1 = Math.sin(uid * 127.1 + 311.7) * 43758.5453;
      const h2 = Math.sin(uid * 269.5 + 183.3) * 23421.6312;
      const h3 = Math.sin(uid * 419.2 + 571.1) * 67543.1234;
      const r1 = h1 - Math.floor(h1);
      const r2 = h2 - Math.floor(h2);
      const r3 = h3 - Math.floor(h3);
      const intensity = ANIM_INTENSITY[u.type] || 0.5;
      const phase = r1 * 6000;
      const speed = (0.003 + r2 * 0.008) * 0.67 * 0.8;
      const amp = (1 + r3 * 2) * intensity;
      const isCavalry = u.type === 'cavalry';
      const isArcher = u.type === 'archers';
      const gallopDeg = 10 * (Math.PI / 180);
      const archerDeg = 10 * (Math.PI / 180);
      let animOffsetY = 0, animOffsetX = 0, animRotation = 0, animScale = 1, animAlpha = 1;

      if (u.state === 'moving') {
        animOffsetY = Math.sin(now * speed + phase) * amp;
        if (isCavalry) {
          const cavSpeed = speed * 1.08;
          const gallop = Math.sin(now * cavSpeed + phase);
          animRotation = gallop * gallopDeg;
          animOffsetY = Math.abs(Math.sin(now * cavSpeed + phase)) * 4;
        } else if (isArcher) {
          animRotation = Math.sin(now * speed + phase + r2 * 100) * archerDeg;
        } else {
          animRotation = Math.sin(now * (speed * 0.9) + phase + r2 * 100) * (0.01 + r1 * 0.03) * intensity;
        }
        animOffsetX = Math.sin(now * (speed * 0.5) + phase + r3 * 200) * (0.3 + r2 * 1) * intensity;
      } else if (u.state === 'fighting') {
        const atkSpeed = (0.006 + r1 * 0.01) * 0.67 * 0.8;
        const atkPhase = phase + r3 * 3000;
        const swing = Math.sin(now * atkSpeed + atkPhase);
        const lunge = Math.abs(swing) * (1 + r2 * 2.5) * intensity;
        animOffsetX = u.side === 'player' ? lunge : -lunge;
        if (isCavalry) {
          const cavSwing = Math.sin(now * atkSpeed * 0.6 + atkPhase);
          animRotation = cavSwing * gallopDeg;
          animOffsetY = Math.abs(cavSwing) * 3;
        } else if (isArcher) {
          animRotation = swing * archerDeg;
          animOffsetY = Math.sin(now * (atkSpeed * 1.4) + atkPhase + 50) * (0.5 + r2 * 1) * intensity;
        } else {
          animRotation = swing * (0.04 + r1 * 0.08) * intensity;
          animOffsetY = Math.sin(now * (atkSpeed * 1.4) + atkPhase + 50) * (0.5 + r2 * 1.2) * intensity;
        }
        animScale = 1 + Math.abs(swing) * (0.02 + r3 * 0.04) * intensity;
      }

      if (u.hp <= 0) {
        animAlpha = 0.3;
        animScale = 0.6;
        animOffsetY = 4;
      } else if (u.hp < u.maxHp * 0.3) {
        const flash = Math.sin(now * (0.006 + r1 * 0.008) + phase) > 0.4 ? 0.5 : 1;
        animAlpha = flash;
      }

      if (spr) {
        const aspect = (spr.width || 50) / (spr.height || 50);
        const dh = drawH, dw = dh * aspect;
        const dx = ux + animOffsetX, dy = groundY - dh + laneY + animOffsetY;
        ctx.save();
        ctx.globalAlpha = animAlpha;
        // Enemy units run right→left, so mirror every sprite (archers included)
        // to face their movement direction — otherwise they run backwards.
        if (u.side === 'enemy') { ctx.translate(dx, 0); ctx.scale(-1, 1); ctx.translate(-dx, 0); }
        ctx.translate(dx, dy + dh);
        ctx.rotate(animRotation);
        ctx.scale(animScale, animScale);
        ctx.translate(-dx, -(dy + dh));
        ctx.drawImage(spr, dx - dw / 2, dy, dw, dh);
        ctx.restore();
      } else {
        ctx.fillStyle = u.side === 'player' ? '#5599dd' : '#dd4444';
        ctx.beginPath(); ctx.arc(ux, groundY - 14 + laneY, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(TROOP_CHAR[u.type] || '?', ux, groundY - 14 + laneY);
      }
      if (u.hp < u.maxHp && u.hp > 0) {
        const hpW = 20, hpH = 3, hpX = ux - hpW / 2, hpY = groundY - drawH - 6 + laneY, pct = u.hp / u.maxHp;
        ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(hpX, hpY, hpW, hpH);
        ctx.fillStyle = pct > 0.5 ? '#5aad4a' : pct > 0.2 ? '#c9952c' : '#cc5555';
        ctx.fillRect(hpX, hpY, hpW * pct, hpH);
      }
      if (u.state === 'fighting') { ctx.strokeStyle = 'rgba(255,200,50,0.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(ux + animOffsetX, groundY - drawH / 2 + laneY + animOffsetY, drawH / 2 + 3, 0, Math.PI * 2); ctx.stroke(); }
    }

    const drawCastle = (baseX, hp, maxHp, def, side) => {
      const bx = baseX * scaleX;
      const hpPct = Math.max(0, hp / maxHp);
      // Rolled back (owner 2026-09-04 "откати обратно, просто вниз опусти эти две
      // стены"): dropped the building-behind + low-rampart redesign. Draw just the
      // tall fortress wall on each side (enemy red-tinted + mirrored), scaled by
      // height, shifted DOWN so both walls sit lower.
      const mirror = side === 'enemy';
      const wall = side === 'player' ? sprites.fortressWall : (tinted.fortressWallEnemy || sprites.fortressWall);
      if (wall) {
        const sprW = wall.width || 100, sprH = wall.height || 100;
        // Owner 2026-09-04: halve the walls and anchor them to the very bottom of the
        // screen, so each wall starts at the screen bottom and rises upward.
        const ch = Math.min(groundY * 0.9, 320) * 0.5;
        const cw = (sprW / sprH) * ch;
        ctx.save();
        if (mirror) { ctx.translate(bx, 0); ctx.scale(-1, 1); ctx.translate(-bx, 0); }
        ctx.drawImage(wall, bx - cw / 2, h - ch, cw, ch);
        ctx.restore();
      } else {
        ctx.fillStyle = side === 'player' ? '#2a5a8a' : '#8a2a2a'; ctx.fillRect(bx - 30, groundY - 90, 60, 90);
      }
      const thInfo = (side === 'enemy' ? battleData.opponent : battleData.player)?.townhall || {};
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.beginPath(); ctx.arc(bx, groundY - 108, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd700'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(thInfo.level || 1, bx, groundY - 108);
      ctx.restore();
      ctx.fillStyle = side === 'player' ? '#6ab4ff' : '#ff6a6a'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(side === 'player' ? t('battle.you') : t('battle.enemy'), bx, groundY - 122);
      const barW = 60, barH = 6, barX = bx - barW / 2, hpBarY = groundY - 140;
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(barX - 1, hpBarY - 1, barW + 2, barH + 2);
      ctx.fillStyle = '#222'; ctx.fillRect(barX, hpBarY, barW, barH);
      ctx.fillStyle = '#e04040'; ctx.fillRect(barX, hpBarY, barW * hpPct, barH);
      const defBarY = hpBarY + barH + 3;
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(barX - 1, defBarY - 1, barW + 2, barH + 2);
      ctx.fillStyle = '#222'; ctx.fillRect(barX, defBarY, barW, barH);
      ctx.fillStyle = '#4a9eff'; ctx.fillRect(barX, defBarY, barW, barH);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`\u2764 ${hp}/${maxHp}`, bx, hpBarY + barH / 2);
      ctx.fillText(`\uD83D\uDEE1 ${def}`, bx, defBarY + barH / 2);
    };
    // Owner 2026-09-04 ("Не вижу катапульт на башнях и не вижу лучников на
    // стенах"): the fortress-wall render is a VERTICAL run of three stacked
    // towers joined by crenellated ramparts — so garrison defenders must be
    // spread along the wall VERTICALLY, not at two horizontal "corners". The
    // old code put both catapults on top of each other in the middle of a
    // ~20px-wide wall (invisible), and only ran when the side had explicit
    // garrison data (the attacker/player side never gets one). Now we plant a
    // catapult on each visible tower top and line archers along the rampart
    // runs, ALWAYS manning both walls (a baseline crew) so the defence is
    // visible; the crew grows with the real garrison when the side has one.
    const drawGarrisonOnWall = (baseX, side) => {
      const src = side === 'player' ? battleData.player : battleData.opponent;
      const garr = src?.garrison || {};
      const gA = garr.archers || 0, gC = garr.catapults || 0;
      const bx = baseX * scaleX;
      const ch = Math.min(groundY * 0.9, 320) * 0.5;
      const wall = side === 'player' ? sprites.fortressWall : (tinted.fortressWallEnemy || sprites.fortressWall);
      const cw = wall ? (wall.width / wall.height) * ch : 24;
      const wallTop = h - ch;
      const now = performance.now();
      const flip = side === 'enemy' ? -1 : 1; // enemy wall is mirrored around bx
      const drawDefender = (type, dx, feetY, dh, seed) => {
        const spr = side === 'player' ? sprites[type] : tinted[type];
        const bob = Math.sin(now * 0.003 + seed) * 1.2;
        const cx = bx + dx * flip;
        ctx.save();
        ctx.globalAlpha = 0.97;
        if (spr) {
          const aspect = (spr.width || 50) / (spr.height || 50), dw = dh * aspect;
          if (side === 'enemy') { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
          ctx.drawImage(spr, cx - dw / 2, feetY - dh + bob, dw, dh);
        } else {
          ctx.fillStyle = side === 'player' ? '#5599dd' : '#dd4444';
          ctx.beginPath(); ctx.arc(cx, feetY - dh / 2 + bob, dh / 2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      };
      // Catapults on the tower tops. The very top tower sits behind the town-hall
      // render that overlaps the wall crown, so we use the middle + lower towers.
      const towerSlots = [{ f: 0.42, dx: cw * 0.04 }, { f: 0.80, dx: 0 }];
      const nC = Math.max(1, Math.min(towerSlots.length, Math.round(gC / 6) || 1));
      for (let i = 0; i < nC; i++) {
        const s = towerSlots[i];
        drawDefender('catapults', s.dx, wallTop + ch * s.f, 20, 3.1 + i * 2);
      }
      // Archers manning the crenellated rampart runs between the towers.
      const archerSlots = [
        { f: 0.30, dx: -cw * 0.18 }, { f: 0.37, dx: cw * 0.14 },
        { f: 0.55, dx: cw * 0.16 }, { f: 0.63, dx: -cw * 0.16 },
        { f: 0.71, dx: cw * 0.02 },
      ];
      const nA = Math.max(2, Math.min(archerSlots.length, Math.round(gA / 12) || 2));
      for (let i = 0; i < nA; i++) {
        const s = archerSlots[i];
        drawDefender('archers', s.dx, wallTop + ch * s.f, 15, i * 1.7 + 0.5);
      }
    };
    if (tick.bases) {
      drawCastle(30, tick.bases.player.hp, tick.bases.player.maxHp, tick.bases.player.def || 0, 'player');
      drawCastle(570, tick.bases.enemy.hp, tick.bases.enemy.maxHp, tick.bases.enemy.def || 0, 'enemy');
      drawGarrisonOnWall(30, 'player');
      drawGarrisonOnWall(570, 'enemy');
    }

    for (const p of (tick.projectiles || [])) {
      const px = p.x * scaleX, py = groundY - Math.max(0, p.y) * 2.2;
      if (p.type === 'log') {
        // Rolling log: brown cylinder rolling on ground
        ctx.fillStyle = '#8B5E3C';
        ctx.beginPath(); ctx.arc(px, groundY - 8, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#6B3E1C';
        ctx.beginPath(); ctx.arc(px, groundY - 8, 6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#4a2a0a';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(px, groundY - 8, 10, 0, Math.PI * 2); ctx.stroke();
      }
      else if (p.type === 'arrow') {
        if (sprites.arrow) {
          const ah = 24, aw = ah * ((sprites.arrow.width || 50) / (sprites.arrow.height || 20));
          ctx.save();
          ctx.translate(px, py);
          if (p.side === 'enemy') ctx.scale(-1, 1);
          ctx.rotate(45 * Math.PI / 180);
          ctx.drawImage(sprites.arrow, -aw / 2, -ah / 2, aw, ah);
          ctx.restore();
        } else {
          ctx.strokeStyle = p.side === 'player' ? '#bbffbb' : '#ffbbbb'; ctx.lineWidth = 2; const dir = p.side === 'player' ? 1 : -1; ctx.beginPath(); ctx.moveTo(px - 10 * dir, py + 3); ctx.lineTo(px, py); ctx.lineTo(px + 2 * dir, py - 1); ctx.stroke();
        }
      }
      else if (p.type === 'rock') {
        if (sprites.rock) {
          const rh = 16, rw = rh * ((sprites.rock.width || 50) / (sprites.rock.height || 50));
          const rot = (performance.now() / 1000) * Math.PI * 6;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(rot);
          ctx.drawImage(sprites.rock, -rw / 2, -rh / 2, rw, rh);
          ctx.restore();
        } else {
          ctx.fillStyle = '#888'; ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
        }
      }
      else { ctx.fillStyle = '#cc8833'; ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill(); }
    }

    const nowHit = performance.now();
    const hits = hitEffectsRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      const he = hits[i];
      const ht = (nowHit - he.startTime) / 1000;
      if (ht >= 1) { hits.splice(i, 1); continue; }
      const v = lerpHitKF(ht);
      if (v <= 0.01) continue;
      const hitSpr = sprites[`hit_${he.type}`];
      if (!hitSpr) continue;
      const baseSize = (UNIT_DRAW_H[he.type] || 24) * (HIT_EFFECT_RATIO[he.type] || 1);
      const size = baseSize * v;
      const hx = he.x * scaleX;
      const hy = groundY - (he.y || 0) * 1.5;
      ctx.save();
      ctx.globalAlpha = he.type === 'catapults' ? Math.min(v, 0.25) : v;
      ctx.drawImage(hitSpr, hx - size / 2, hy - size / 2, size, size);
      ctx.restore();
    }

    const effs = effectsRef.current;
    for (let i = effs.length - 1; i >= 0; i--) {
      const e = effs[i]; e.ttl -= 0.1;
      if (e.ttl <= 0) { effs.splice(i, 1); continue; }
      const alpha = e.ttl / e.maxTtl, ex = e.x * scaleX, ey = groundY - (e.y || 0) * 2.2;
      ctx.globalAlpha = alpha;
      if (e.type === 'death') { ctx.fillStyle = '#ff4444'; ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('💀', ex, ey - 10 - (1 - alpha) * 20); }
      else if (e.type === 'spike_hit') { ctx.fillStyle = '#ff3300'; ctx.beginPath(); ctx.arc(ex, ey, 6 * (1 - alpha * 0.3), 0, Math.PI * 2); ctx.fill(); }
      else if (e.type === 'log_hit' || e.type === 'log_launch') { ctx.fillStyle = '#8B5E3C'; ctx.beginPath(); ctx.arc(ex, groundY - 8, 14 * alpha, 0, Math.PI * 2); ctx.fill(); }
      else if (e.type === 'melee' || e.type === 'hit') { ctx.strokeStyle = '#ffcc44'; ctx.lineWidth = 2.5; const s = (1 - alpha) * 10; ctx.beginPath(); ctx.moveTo(ex - s, ey - s); ctx.lineTo(ex + s, ey + s); ctx.moveTo(ex + s, ey - s); ctx.lineTo(ex - s, ey + s); ctx.stroke(); }
      else if (e.type === 'baseHit') {
        const baseSpr = sprites.hit_base;
        if (baseSpr) {
          const bSize = 50 * alpha;
          ctx.drawImage(baseSpr, ex - bSize / 2, ey - bSize / 2, bSize, bSize);
        } else {
          ctx.fillStyle = '#ff6622'; ctx.beginPath(); ctx.arc(ex, ey, 10 * (1 - alpha * 0.5), 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
  }, [currentTick, battleData, fieldWidth, sprites, tinted, thSprites, arenaPhase]);

  if (!battleData?.ticks?.length) return null;
  const progress = Math.round((currentTick / (battleData.ticks.length - 1)) * 100);
  const p = battleData.player;
  const e = battleData.opponent;
  const playerPhoto = getTelegramPhoto();

  return (
    <div className="battle-arena">
      {arenaPhase === 'loading' && (
        <div className="battle-preloader">
          <div className="battle-preloader__spinner" />
          <div className="battle-preloader__text">{t('battle.loadingTextures')}</div>
        </div>
      )}
      <canvas ref={canvasRef} className="battle-canvas" style={{ visibility: arenaPhase === 'loading' ? 'hidden' : 'visible' }} />
      {arenaPhase !== 'loading' && (
        <div className="battle-hud">
          <div className="battle-hud__side">
            <PlayerAvatar name={p.username} photoUrl={playerPhoto} size={28} />
            <div className="battle-hud__info">
              <div className="battle-hud__name">{p.username}</div>
              <div className="battle-hud__stats">❤️ {formatNumber(p.cityHp)}  🛡 {formatNumber(p.cityDef)}  ⚔️ {p.totalTroops}</div>
            </div>
          </div>
          <div className="battle-hud__vs">VS</div>
          <div className="battle-hud__side battle-hud__side--enemy">
            <div className="battle-hud__info battle-hud__info--right">
              <div className="battle-hud__name">{e.username}</div>
              <div className="battle-hud__stats">❤️ {formatNumber(e.cityHp)}  🛡 {formatNumber(e.cityDef)}  ⚔️ {e.totalTroops}</div>
            </div>
            <PlayerAvatar name={e.username} size={28} />
          </div>
        </div>
      )}
      {arenaPhase === 'countdown' && (
        <div className="battle-countdown-overlay">
          <div key={countdownStep} className="battle-countdown__text">{countdownStep === 3 ? t('battle.fight') : COUNTDOWN_LABELS[countdownStep]}</div>
        </div>
      )}
      {arenaPhase === 'playing' && (
        <div className="battle-progress"><div className="battle-progress-bar" style={{ width: `${progress}%` }} /></div>
      )}
    </div>
  );
}

/* ============ QUIT DIALOG ============ */
function QuitDialog({ currentLoss, maxResourceLoss, baseDmgPct, onConfirm, onCancel }) {
  const { t } = useT();
  const RES_KEYS = ['gold', 'food', 'wood', 'ore'];
  return (
    <div className="battle-quit-overlay" onClick={onCancel}>
      <div className="battle-quit-dialog" onClick={e => e.stopPropagation()}>
        <div className="battle-quit-dialog__title">{t('battle.confirmExit')}</div>
        <div className="battle-quit-dialog__desc">{t('battle.exitLoss')}</div>
        <div className="battle-quit-dialog__loss-label">{t('battle.exitPenalty', { pct: Math.round(baseDmgPct * 100) })}</div>
        <div className="battle-quit-dialog__loss-items">
          {RES_KEYS.map(r => {
            const val = Math.floor((maxResourceLoss[r] || 0) * baseDmgPct);
            return val > 0 ? <span key={r}><ResIcon res={r} size={16} /> −{formatNumber(val)}</span> : null;
          })}
          {RES_KEYS.every(r => Math.floor((maxResourceLoss[r] || 0) * baseDmgPct) === 0) && <span>{t('battle.noLosses')}</span>}
        </div>
        <div className="battle-quit-dialog__btns">
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--yes" onClick={onConfirm}>{t('battle.exitYes')}</button>
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--no" onClick={onCancel}>{t('battle.continue')}</button>
        </div>
      </div>
    </div>
  );
}

/* ============ BATTLE CONTROLS ============ */
function BattleControlsBar({ speed, onSpeedChange, paused, onPause, onEndBattle }) {
  return (
    <div className="battle-controls">
      <div className="battle-controls__speeds">
        {[1, 2, 3].map(s => (
          <button key={s} className={`battle-controls__speed${speed === s ? ' active' : ''}`} onClick={() => onSpeedChange(s)}>{s}X</button>
        ))}
      </div>
      <button className="battle-controls__pause" onClick={onPause}>{paused ? '▶' : '⏸'}</button>
      <button className="battle-controls__end" onClick={onEndBattle}>✕</button>
    </div>
  );
}

/* ============ BATTLE RESULT ============ */
function TroopRow({ type, count, losses, stats, icon, troopConfig }) {
  const { t } = useT();
  if (!count && !losses) return null;
  const tc = troopConfig?.[type];
  const ico = icon || tc?.icon || TROOP_EMOJI[type];
  const name = t('troops.' + type);
  return (
    <div className="br-troop-row">
      <div className="br-troop-row__icon"><GameIcon icon={ico} size={22} /></div>
      <div className="br-troop-row__info">
        <div className="br-troop-row__name">{name}</div>
        <div className="br-troop-row__stats">
          {stats && <span>⚔{stats.atk} ❤️{stats.hp} 🛡{stats.def}</span>}
        </div>
      </div>
      <div className="br-troop-row__count">{formatNumber(count || 0)}</div>
      {losses > 0 && <div className="br-troop-row__loss">−{formatNumber(losses)}</div>}
    </div>
  );
}

function BattleResult({ battleData, troopConfig, onClose, onReload, onRepair, onReturnToPvP }) {
  const { t } = useT();
  const won = battleData.winner === 'player';
  const ds = battleData.damageSummary;
  const RES_KEYS = ['gold', 'food', 'wood', 'ore'];
  const [repairing, setRepairing] = useState(false);
  const [repairDone, setRepairDone] = useState(false);
  const [repairError, setRepairError] = useState(null);
  const [showReport, setShowReport] = useState(false);
  const handleRepair = async () => {
    if (!onRepair) return;
    setRepairing(true); setRepairError(null);
    try { await onRepair(); setRepairDone(true); } catch (e) { setRepairError(e.message || 'Error'); }
    setRepairing(false);
  };
  const hpPct = ds ? Math.round(ds.cityCurrentHp / ds.cityMaxHp * 100) : 100;

  const p = battleData.player || {};
  const o = battleData.opponent || {};
  const pPower = p.power || 0;
  const ePower = o.power || 0;
  const maxPow = Math.max(pPower, ePower, 1);
  const pPowPct = Math.round(pPower / maxPow * 100);
  const ePowPct = Math.round(ePower / maxPow * 100);
  const pTotalLoss = battleData.losses ? TROOP_TYPES.reduce((s, t) => s + (battleData.losses[t] || 0), 0) : 0;
  const dLosses = battleData.defenderLosses;
  const dTotalLoss = dLosses ? TROOP_TYPES.reduce((s, t) => s + (dLosses[t] || 0), 0) : 0;

  return (
    <div className="battle-result">
      <div className="battle-result-sticky">
        <div className={`battle-result-title ${won ? 'battle-win' : 'battle-lose'}`}>
          {won ? t('battle.victory') : t('battle.defeat')}
        </div>
        {/* realmark 15.12: это настоящий бой — показать прямо */}
        <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 700, margin: '2px 0 6px', color: won ? '#8fe08a' : '#ffb0a0' }}>
          {(won ? trx("✅ Добыча зачислена на склад") : trx("⚔️ Бой засчитан, потери списаны"))}
        </div>
        <div className="battle-result-actions">
          {onReturnToPvP && (
            <button className="battle-btn-primary battle-result-close-btn" style={{ marginRight: 8, background: 'linear-gradient(#e2503f, #a82519)' }} onClick={onReturnToPvP}>
              ⚔️ {t('battle.continuePvp')}
            </button>
          )}
          <button className="battle-btn-primary battle-result-close-btn" onClick={() => { onReload(); onClose(); }}>{t('battle.returnCity')}</button>
        </div>
      </div>
      <div className="battle-result-scroll">
        <div className="battle-result-opponent">
          {battleData.isPvP && <span className="battle-pvp-tag">PvP</span>}
          {battleData.isKing && <span className="battle-pvp-tag" style={{ background: 'rgba(218,165,32,0.25)', color: '#daa520' }}>{trx('👑 King')}</span>}
          {t('battle.opponent')} <strong>{o.username || trx('King of Crownville')}</strong>
        </div>
        {battleData.counterInfo && !battleData.isKing && (
          <div style={{ margin: '2px 0 4px' }}>
            <CounterWarning ci={battleData.counterInfo} troopConfig={troopConfig} t={t} />
          </div>
        )}
        {battleData.isKing && battleData.crowned && (
          <div className="battle-result-section" style={{ background: 'rgba(218,165,32,0.1)', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ textAlign: 'center', padding: '10px 12px', background: 'rgba(255,215,0,0.15)', borderRadius: 10, border: '1px solid rgba(255,215,0,0.3)' }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#ffd700', marginBottom: 4 }}>👑 {t('king.crowned')}</div>
              {battleData.treasuryReward > 0 && (
                <div style={{ fontSize: 14, color: '#fbbf24' }}>💰 {t('king.crownedReward', { amount: battleData.treasuryReward.toFixed(2) })}</div>
              )}
              <div style={{ fontSize: 12, color: '#aaa', marginTop: 4 }}>{t('king.crownedCommission')}</div>
            </div>
          </div>
        )}
        {won && battleData.rewards && (
          <div className="battle-result-section">
            <div className="battle-result-label">{t('battle.reward')}</div>
            <div className="battle-result-items">{RES_KEYS.map(r => battleData.rewards[r] > 0 ? <span key={r}><ResIcon res={r} size={18} /> {formatNumber(battleData.rewards[r])}</span> : null)}</div>
            {/* EMPTYWIN-2812: пустая награда — объясняем почему, а не показываем пустой блок */}
            {battleData.isPvP && !RES_KEYS.some(r => battleData.rewards[r] > 0) && (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.75)', lineHeight: 1.35 }}>
                {t('battle.emptyLoot')}
                {battleData.pvpBonusNote?.reason === 'weak_limit' && <div style={{ marginTop: 4, color: '#fbbf24' }}>{t('battle.weakBonusLimit', { limit: battleData.pvpBonusNote.limit || 10 })}</div>}
              </div>
            )}
          </div>
        )}
        {!won && battleData.resourceLoss && Object.values(battleData.resourceLoss).some(v => v > 0) && (
          <div className="battle-result-section">
            <div className="battle-result-label">{t('battle.lostRes')}</div>
            <div className="battle-result-items battle-result-losses">{RES_KEYS.map(r => battleData.resourceLoss[r] > 0 ? <span key={r}><ResIcon res={r} size={18} /> −{formatNumber(battleData.resourceLoss[r])}</span> : null)}</div>
          </div>
        )}
        {battleData.losses && Object.values(battleData.losses).some(v => v > 0) && (
          <div className="battle-result-section">
            <div className="battle-result-label">{t('battle.troopLoss')}</div>
            <div className="battle-result-items battle-result-losses">{TROOP_TYPES.map(type => battleData.losses[type] > 0 ? <span key={type}><GameIcon icon={troopConfig?.[type]?.icon || TROOP_EMOJI[type]} size={18} /> −{battleData.losses[type]}</span> : null)}</div>
          </div>
        )}
        {dLosses && dTotalLoss > 0 && (
          <div className="battle-result-section">
            <div className="battle-result-label">{t('battle.enemyLoss')}</div>
            <div className="battle-result-items" style={{color:'#81c784'}}>{TROOP_TYPES.map(type => dLosses[type] > 0 ? <span key={type}><GameIcon icon={troopConfig?.[type]?.icon || TROOP_EMOJI[type]} size={18} /> −{dLosses[type]}</span> : null)}</div>
          </div>
        )}

        {battleData.garrisonSurrender && ((battleData.garrisonSurrender.archers || 0) + (battleData.garrisonSurrender.catapults || 0)) > 0 && (
          <div className="battle-result-section" style={{ background: 'rgba(245,247,250,0.08)', border: '1px solid rgba(245,247,250,0.4)', borderRadius: 10, padding: '10px 12px' }}>
            <div className="battle-result-label">🏳️ {t('battle.garrisonSurrenderTitle') || t('bsx.garrisonFlag')}</div>
            <div className="battle-result-items" style={{ color: '#a5f0a8' }}>
              {battleData.garrisonSurrender.archers > 0 && <span><GameIcon icon={troopConfig?.archers?.icon || TROOP_EMOJI.archers} size={18} /> +{battleData.garrisonSurrender.archers}</span>}
              {battleData.garrisonSurrender.catapults > 0 && <span><GameIcon icon={troopConfig?.catapults?.icon || TROOP_EMOJI.catapults} size={18} /> +{battleData.garrisonSurrender.catapults}</span>}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 4 }}>{t('battle.garrisonSurrenderNote') || t('bsx.garrisonJoined')}</div>
          </div>
        )}

        {battleData.lootDrops && battleData.lootDrops.length > 0 && (
          <div className="battle-result-section">
            <div className="battle-result-label">{t('battle.lootFound')}</div>
            <div className="battle-result-loot">
              {battleData.lootDrops.map((d, i) => (
                <div key={i} className="battle-loot-item">
                  <span className="battle-loot-icon">{d.icon?.startsWith('/') ? <GameIcon icon={d.icon} size={22} /> : d.icon}</span>
                  <span className="battle-loot-name">{d.itemId ? tItemName(d.itemId, d, t) : d.name}</span>
                  <span className="battle-loot-rarity" style={{ color: d.color }}>{d.rarityName}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {battleData.pvpBonus && (battleData.pvpBonus.tons > 0 || battleData.pvpBonus.eggs > 0 || battleData.pvpBonus.speedupSec > 0 || battleData.pvpBonus.domeSec > 0 || (battleData.pvpBonus.res && Object.keys(battleData.pvpBonus.res).some(r => battleData.pvpBonus.res[r] > 0))) && (
          <div className="battle-result-section pvp-bonus-banner">
            <div className="battle-result-label">🎁 {t('battle.pvpBonus')}</div>
            <div className="pvp-bonus-items">
              {battleData.pvpBonus.tons > 0 && <span className="pvp-bonus-chip">💎 +{battleData.pvpBonus.tons} GRAM</span>}
              {battleData.pvpBonus.res?.gold > 0 && <span className="pvp-bonus-chip">🪙 +{battleData.pvpBonus.res.gold}</span>}
              {battleData.pvpBonus.res?.food > 0 && <span className="pvp-bonus-chip">🍖 +{battleData.pvpBonus.res.food}</span>}
              {battleData.pvpBonus.res?.wood > 0 && <span className="pvp-bonus-chip">🪵 +{battleData.pvpBonus.res.wood}</span>}
              {battleData.pvpBonus.res?.ore > 0 && <span className="pvp-bonus-chip">⛏️ +{battleData.pvpBonus.res.ore}</span>}
              {battleData.pvpBonus.eggs > 0 && <span className="pvp-bonus-chip">🥚 +{battleData.pvpBonus.eggs}</span>}
              {battleData.pvpBonus.speedupSec > 0 && <span className="pvp-bonus-chip">⚡ +{Math.round(battleData.pvpBonus.speedupSec / 60)} {t('battle.minShort')}</span>}
              {battleData.pvpBonus.domeSec > 0 && <span className="pvp-bonus-chip">🛡️ +{Math.round(battleData.pvpBonus.domeSec / 60)} {t('battle.minShort')}</span>}
            </div>
          </div>
        )}

        {Number(battleData.lootedTons) >= 0.0005 && (
          <div className="battle-result-section pvp-bonus-banner">
            <div className="battle-result-label">💰 {t('battle.lootedTon') || t('bsx.lootedFromVault')}</div>
            <div className="pvp-bonus-items">
              <span className="pvp-bonus-chip">💎 +{Number(battleData.lootedTons).toFixed(3)} GRAM</span>
            </div>
          </div>
        )}

        {battleData.specialEnding && (
          <div className="battle-result-section" style={{ textAlign: 'center', marginTop: 10 }}>
            <img src={battleData.specialEnding.image} alt="" style={{ maxWidth: '100%', borderRadius: 12, display: 'block', margin: '0 auto 10px' }} />
            <div style={{ fontSize: 22, fontWeight: 800, color: '#ffd54f' }}>{battleData.specialEnding.message}</div>
          </div>
        )}

        {/* Full report toggle */}
        <button className="br-report-toggle" onClick={() => setShowReport(s => !s)}>
          {showReport ? t('battle.hideReport') : t('battle.fullReport')}
        </button>

        {showReport && (
          <div className="br-report">
            {/* Power comparison */}
            {(pPower > 0 || ePower > 0) && (
              <div className="br-power-section">
                <div className="br-power-header">{t('battle.comparison')}</div>
                <div className="br-power-row">
                  <span className="br-power-label">{t('battle.youLabel')}</span>
                  <div className="br-power-bar"><div className="br-power-fill br-power-fill--player" style={{width: pPowPct+'%'}} /></div>
                  <span className="br-power-val">{formatNumber(pPower)}</span>
                </div>
                <div className="br-power-row">
                  <span className="br-power-label">{t('battle.enemyLabel')}</span>
                  <div className="br-power-bar"><div className="br-power-fill br-power-fill--enemy" style={{width: ePowPct+'%'}} /></div>
                  <span className="br-power-val">{formatNumber(ePower)}</span>
                </div>
                {pPower > 0 && ePower > 0 && (
                  <div className="br-power-ratio">
                    {t('battle.ratio')} <strong>{(pPower / ePower).toFixed(2)}x</strong>
                    {pPower > ePower * 2 && <span className="br-power-note"> {t('battle.overwhelming')}</span>}
                    {ePower > pPower * 2 && <span className="br-power-note"> {t('battle.overwhelmingEnemy')}</span>}
                  </div>
                )}
              </div>
            )}

            {/* City stats comparison */}
            <div className="br-city-section">
              <div className="br-city-row">
                <div className="br-city-side">
                  <div className="br-city-title">{t('battle.yourCity')}</div>
                  <div className="br-city-stat">{t('build.prevHp')} {formatNumber(p.cityHp || 0)}</div>
                  <div className="br-city-stat">{t('build.prevDef')} {formatNumber(p.cityDef || 0)}</div>
                </div>
                <div className="br-city-vs">VS</div>
                <div className="br-city-side">
                  <div className="br-city-title">{t('battle.enemyCity')}</div>
                  <div className="br-city-stat">{t('build.prevHp')} {formatNumber(o.cityHp || 0)}</div>
                  <div className="br-city-stat">{t('build.prevDef')} {formatNumber(o.cityDef || 0)}</div>
                </div>
              </div>
            </div>

            {/* Your troops */}
            <div className="br-troops-section">
              <div className="br-troops-header">{t('battle.yourTroops')} ({formatNumber(p.totalTroops || 0)}) {pTotalLoss > 0 && <span className="br-troops-loss-total">−{formatNumber(pTotalLoss)}</span>}</div>
              {TROOP_TYPES.map(type => (
                <TroopRow key={type} type={type} count={p.troops?.[type]} losses={battleData.losses?.[type]} stats={p.stats?.[type]} troopConfig={troopConfig} />
              ))}
            </div>

            {/* Enemy troops */}
            <div className="br-troops-section">
              <div className="br-troops-header">{t('battle.enemyTroops')} ({formatNumber(o.totalTroops || 0)}) {dTotalLoss > 0 && <span className="br-troops-loss-total">−{formatNumber(dTotalLoss)}</span>}</div>
              {TROOP_TYPES.map(type => (
                <TroopRow key={type} type={type} count={o.troops?.[type]} losses={dLosses?.[type]} stats={o.stats?.[type]} troopConfig={troopConfig} />
              ))}
              {o.garrison && ((o.garrison.archers || 0) + (o.garrison.catapults || 0)) > 0 && (
                <>
                  <div className="br-troops-header" style={{ marginTop: 6, fontSize: 12 }}>{t('battle.enemyGarrison')}</div>
                  {o.garrison.archers > 0 && <TroopRow type="archers" count={o.garrison.archers} troopConfig={troopConfig} />}
                  {o.garrison.catapults > 0 && <TroopRow type="catapults" count={o.garrison.catapults} troopConfig={troopConfig} />}
                </>
              )}
            </div>

            {/* Battle summary */}
            <div className="br-summary">
              <div className="br-summary-header">{t('battle.summary')}</div>
              <div className="br-summary-row"><span>{t('battle.result')}</span><strong className={won ? 'br-win' : 'br-lose'}>{won ? t('battle.victoryLabel') : t('battle.defeatLabel')}</strong></div>
              <div className="br-summary-row"><span>{t('battle.yourLosses')}</span><strong>{formatNumber(pTotalLoss)} {t('battle.unitsLabel')}</strong></div>
              {dTotalLoss > 0 && <div className="br-summary-row"><span>{t('battle.enemyLosses')}</span><strong>{formatNumber(dTotalLoss)} {t('battle.unitsLabel')}</strong></div>}
              {won && battleData.rewards && <div className="br-summary-row"><span>{t('battle.loot')}</span><strong>{RES_KEYS.filter(r => battleData.rewards[r] > 0).map(r => `${formatNumber(battleData.rewards[r])} ${r}`).join(', ') || '-'}</strong></div>}
            </div>
          </div>
        )}

        {!won && ds && (
          <div className="battle-dmg-summary">
            <div className="battle-dmg-summary__title">{t('battle.cityDamage')}</div>
            <div className="battle-dmg-summary__hp-row"><span>❤️ {formatNumber(ds.cityCurrentHp)} / {formatNumber(ds.cityMaxHp)}</span><span className="battle-dmg-summary__hp-pct">{hpPct}%</span></div>
            <div className="battle-dmg-summary__bar"><div className="battle-dmg-summary__bar-fill" style={{ width: hpPct + '%' }} /></div>
            <div className="battle-dmg-summary__stat"><span>⚠️ {t('battle.slowdown')}</span><strong className="battle-dmg-summary__penalty">−{ds.damagePenalty}%</strong></div>
            <div className="battle-dmg-summary__stat"><span>🔄 {t('battle.autoRegen')}</span><strong>+{formatNumber(ds.regenPerHour)} HP/{t('common.hour')}</strong></div>
            {ds.damagedBuildings?.length > 0 && (
              <div className="battle-dmg-summary__buildings">{ds.damagedBuildings.map((b, i) => {
                const pct = b.maxHp > 0 ? Math.round(b.currentHp / b.maxHp * 100) : 100;
                return (<div key={i} className="battle-dmg-summary__bld-row"><GameIcon icon={b.icon} size={20} /><span className="battle-dmg-summary__bld-name">{tBuildingName(b.type, b, t)} {t('common.level')}{b.level}</span><div className="battle-dmg-summary__bld-bar"><div className="battle-dmg-summary__bld-fill" style={{ width: pct + '%' }} /></div><span className="battle-dmg-summary__bld-val">{pct}%</span></div>);
              })}</div>
            )}
            {ds.repairCost && !repairDone && (
              <div className="battle-dmg-summary__repair">
                <div className="battle-dmg-summary__repair-label">{t('battle.repairCost')}</div>
                <div className="battle-dmg-summary__repair-cost">{RES_KEYS.filter(r => ds.repairCost[r] > 0).map(r => <span key={r}><ResIcon res={r} size={16} /> {formatNumber(ds.repairCost[r])}</span>)}</div>
                <div className="battle-dmg-summary__repair-time">⏱ {Math.floor(ds.repairTimeSec / 60)} {t('common.min')} {ds.repairTimeSec % 60} {t('common.sec')}</div>
                <button className="battle-dmg-summary__repair-btn" disabled={repairing} onClick={handleRepair}>{repairing ? t('battle.repairLoading') : t('battle.repairStart')}</button>
                {repairError && <div className="battle-dmg-summary__error">{repairError}</div>}
              </div>
            )}
            {repairDone && <div className="battle-dmg-summary__repair-done">{t('battle.repairStarted')}</div>}
          </div>
        )}
        {!won && battleData.isPvP && (
          <div className="battle-result-section" style={{ fontSize: 12, color: '#aaa', textAlign: 'center', padding: '8px 12px' }}>
            🛡 {t('battle.shieldHintAttacker')}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============ BUY EXTRA ATTACK ============ */
function BuyExtraAttackDialog({ attackInfo, goldNow, onConfirm, onCancel, onGoToMarket, onRefresh, refreshing }) {
  const { t } = useT();
  const price = Number(attackInfo?.extraNextPrice) || 0;
  const bought = Number(attackInfo?.extraBought) || 0;
  const max = Number(attackInfo?.extraMax) || 5;
  const left = Math.max(0, max - bought);
  const prices = Array.isArray(attackInfo?.extraPrices) ? attackInfo.extraPrices : [];
  const nextNextPrice = prices[bought + 1] || null;
  const canAfford = goldNow >= price;
  const deficit = canAfford ? 0 : (price - goldNow);

  return (
    <div className="battle-quit-overlay" onClick={onCancel}>
      <div className="battle-quit-dialog" onClick={e => e.stopPropagation()}>
        <div className="battle-quit-dialog__title">{t('battle.buyExtraTitle')}</div>
        <div className="battle-quit-dialog__desc">
          {t('battle.buyExtraDesc')}
          <br /><br />
          <div style={{ fontSize: 14, color: '#ddd' }}>
            {t('battle.buyExtraUsedToday', { used: bought, max })}
            {' · '}
            {t('battle.buyExtraLeftToday', { left })}
          </div>
        </div>
        <div className="bxa-price-row">
          <div className="bxa-price-row__label">{t('battle.buyExtraPrice')}</div>
          <div className={`bxa-price-row__cost${canAfford ? '' : ' bxa-price-row__cost--lack'}`}>
            <GameIcon icon="gold" size={20} />
            <span>{formatNumber(price)}</span>
          </div>
        </div>
        <div className="bxa-balance-row" style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
          <span>
            {t('battle.buyExtraBalance')}: <span className={canAfford ? 'bxa-ok' : 'bxa-lack'}>{formatNumber(goldNow)}</span>
          </span>
          {typeof onRefresh === 'function' && (
            <button
              onClick={onRefresh}
              disabled={refreshing}
              title={t('battle.buyExtraRefresh') || t('bsx.refreshBalance')}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid rgba(255,255,255,0.18)',
                background: 'rgba(255,255,255,0.05)',
                color: '#cfd5e0',
                fontSize: 11,
                cursor: refreshing ? 'wait' : 'pointer',
                opacity: refreshing ? 0.6 : 1,
              }}
            >
              {refreshing ? '⏳' : '🔄'}
            </button>
          )}
        </div>
        {nextNextPrice && (
          <div className="bxa-balance-row" style={{ fontSize: 11, color: '#aaa', marginTop: 4 }}>
            {t('battle.buyExtraNextWillBe', { price: formatNumber(nextNextPrice) })}
          </div>
        )}
        {!canAfford && (
          <div className="bxa-deficit">{t('battle.buyExtraNeedMore', { amount: formatNumber(deficit) })}</div>
        )}
        <div className="battle-quit-dialog__btns">
          <button
            className="battle-quit-dialog__btn battle-quit-dialog__btn--yes"
            onClick={onConfirm}
            disabled={!canAfford}
            style={!canAfford ? { opacity: 0.5, cursor: 'not-allowed' } : null}
          >
            {t('battle.buyExtraConfirm')}
          </button>
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--no" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
        {/* If the player is short on gold, surface a one-tap path to the
            market (which is gold's main inflow). Several players hit the
            "Не хватает 5к золота" wall on 2026-05-16 and concluded the
            feature was broken — adding a button so the dead-end state has
            an obvious next step. */}
        {!canAfford && typeof onGoToMarket === 'function' && (
          <button
            onClick={() => { onCancel(); onGoToMarket(); }}
            style={{
              marginTop: 10,
              width: '100%',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid rgba(255,215,0,0.4)',
              background: 'rgba(255,215,0,0.10)',
              color: '#ffd966',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            🛒 {t('battle.buyExtraGoMarket') || t('bsx.buyGoldMarket')}
          </button>
        )}
      </div>
    </div>
  );
}

/* ============ DOME WARNING ============ */
function DomeWarningDialog({ dome, onConfirm, onCancel }) {
  const { t } = useT();
  const _domeMin = Math.ceil((dome?.remainingSec || 0) / 60); // 3ч-щит читается как «3ч», не «2ч 59м» (Олег 2026-08-21)
  const hours = Math.floor(_domeMin / 60);
  const mins = _domeMin % 60;
  return (
    <div className="battle-quit-overlay" onClick={onCancel}>
      <div className="battle-quit-dialog" onClick={e => e.stopPropagation()}>
        <div className="battle-quit-dialog__title">{t('battle.domeActive')}</div>
        <div className="battle-quit-dialog__desc">
          {t('battle.domeDesc')} <strong>{hours}{t('common.hour')} {mins}{t('common.min')}</strong>.
          <br /><br />
          <span dangerouslySetInnerHTML={{ __html: t('battle.domeWarn') }} />
        </div>
        <div className="battle-quit-dialog__btns">
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--yes" onClick={onConfirm}>{t('battle.domeAttack')}</button>
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--no" onClick={onCancel}>{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}

/* ============ СПИСОК ОБИДЧИКОВ / МЕСТЬ ============ */
function OffendersDialog({ offenders, myPower = 0, prices, troopConfig, goldNow, tonNow, totalSelected, onRevenge, onClose, t }) {
  // Медиевальный «Список обидчиков»: сплошная подложка (не полупрозрачная),
  // в списке — только аватар + имя + актуальная сила армии обидчика, чтобы
  // сравнить со своей. Слабее тебя → кнопка «Отомстить» → окно выбора платы.
  const canGold = goldNow >= (prices?.gold || 10000);
  const canTon = tonNow >= (prices?.ton || 0.01);
  // Обидчик, по которому открыто окно подтверждения платы за отмщение.
  const [confirmTarget, setConfirmTarget] = useState(null);

  const panelBg = 'linear-gradient(180deg,#2a1a0d 0%,#1c1108 100%)';
  const rowBg = 'linear-gradient(180deg,#3a2413 0%,#2a1809 100%)';

  const Avatar = ({ o, size }) => (
    o.avatarUrl ? (
      <img src={o.avatarUrl} alt="" style={{
        width: size, height: size, borderRadius: '50%', objectFit: 'cover',
        border: '2px solid var(--border-gold)', flexShrink: 0, background: '#1a0f0a',
      }} />
    ) : (
      <div style={{
        width: size, height: size, borderRadius: '50%', flexShrink: 0,
        border: '2px solid var(--border-gold)', background: 'radial-gradient(circle at 50% 35%,#5a3d1a,#2a1809)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.5,
      }}>{o.thIcon && !String(o.thIcon).includes('/') ? o.thIcon : '⚔️'}</div>
    )
  );

  return (
    <div className="battle-quit-overlay" onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        style={{
          maxWidth: 440, width: '94%', maxHeight: '84vh', display: 'flex', flexDirection: 'column',
          background: panelBg, border: '2px solid var(--border-gold)', borderRadius: 14,
          boxShadow: '0 0 0 2px rgba(0,0,0,0.5), 0 10px 34px rgba(0,0,0,0.7)', padding: '16px 16px 14px',
        }}
      >
        <div style={{ fontFamily: 'var(--font-title)', fontSize: 21, color: 'var(--text-gold)', textAlign: 'center', textShadow: '0 2px 3px rgba(0,0,0,0.8)' }}>
          🗡️ {t('battle.offendersTitle') || t('bsx.offendersTitle')}
        </div>
        <div style={{ color: 'var(--text-dim)', fontSize: 12, textAlign: 'center', margin: '4px 0 8px', lineHeight: 1.35 }}>
          {t('battle.offendersDesc') || t('bsx.offendersDesc')}
        </div>

        {/* Своя сила — для сравнения */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          background: 'rgba(240,192,64,0.1)', border: '1px solid var(--border-dim)', borderRadius: 10,
          padding: '6px 10px', marginBottom: 8, fontSize: 13, color: 'var(--text-light)',
        }}>
          <span>{t('battle.yourPower') || t('bsx.yourPower')}:</span>
          <span style={{ fontWeight: 800, color: 'var(--text-gold)' }}>⚡ {formatNumber(myPower || 0)}</span>
        </div>

        {totalSelected === 0 && (
          <div style={{ fontSize: 12, color: '#fbbf24', margin: '0 0 8px', textAlign: 'center' }}>
            ⚠️ {t('battle.selectTroopsFirst') || t('bsx.selectTroopsFirst')}
          </div>
        )}

        <div style={{ overflowY: 'auto', flex: 1, margin: '0 -4px', padding: '0 4px' }}>
          {offenders.length === 0 && (
            <div style={{ textAlign: 'center', color: 'var(--text-dim)', fontSize: 13, padding: '18px 0' }}>
              {t('battle.offendersEmpty') || t('bsx.offendersEmpty')}
            </div>
          )}
          {offenders.map((o, i) => {
            const weaker = (o.power || 0) < (myPower || 0);
            return (
              <div key={`${o.id}_${i}`} style={{
                display: 'flex', alignItems: 'center', gap: 10,
                background: rowBg, border: '1px solid var(--border-dim)',
                borderRadius: 12, padding: '9px 11px', marginBottom: 8,
              }}>
                <Avatar o={o} size={44} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, color: 'var(--text-light)', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {o.name}
                  </div>
                  <div style={{ fontSize: 13, marginTop: 2, color: weaker ? 'var(--accent-green)' : 'var(--accent-red)', fontWeight: 700 }}>
                    ⚡ {formatNumber(o.power || 0)}
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-dim)', marginLeft: 6 }}>
                      {weaker ? (t('battle.offenderWeaker') || t('bsx.offenderWeaker')) : (t('battle.offenderStronger') || t('bsx.offenderStronger'))}
                    </span>
                  </div>
                </div>
                {/* Oleg 2026-08-20: сняли замочек с сильных обидчиков — пусть
                    игрок сам решает, идти в отмщение или нет. Кнопка «Отомстить»
                    доступна всем, независимо от силы. */}
                <button
                  onClick={() => setConfirmTarget(o)}
                  disabled={totalSelected === 0}
                  style={{
                    flexShrink: 0, padding: '9px 12px', borderRadius: 10, fontSize: 13, fontWeight: 800, cursor: totalSelected === 0 ? 'default' : 'pointer',
                    fontFamily: 'var(--font-title)',
                    background: totalSelected === 0 ? 'rgba(120,90,40,0.3)' : 'linear-gradient(180deg,#c9952c,#8a5a12)',
                    color: totalSelected === 0 ? '#9c8a68' : '#1a0f0a',
                    border: '1px solid var(--border-gold)', boxShadow: totalSelected === 0 ? 'none' : '0 2px 0 rgba(0,0,0,0.4)',
                  }}
                >
                  🗡️ {t('battle.revenge') || t('bsx.revenge')}
                </button>
              </div>
            );
          })}
        </div>

        <div className="battle-quit-dialog__btns" style={{ marginTop: 10 }}>
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--no" onClick={onClose}>{t('common.close') || t('common.cancel') || t('bsx.close')}</button>
        </div>
      </div>

      {/* Окно подтверждения платы за отмщение */}
      {confirmTarget && (
        <div
          onClick={(e) => { e.stopPropagation(); setConfirmTarget(null); }}
          style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              maxWidth: 340, width: '88%', background: panelBg, border: '2px solid var(--border-gold)',
              borderRadius: 14, padding: '18px 18px 16px', textAlign: 'center',
              boxShadow: '0 0 0 2px rgba(0,0,0,0.5), 0 10px 34px rgba(0,0,0,0.7)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
              <Avatar o={confirmTarget} size={38} />
              <div style={{ fontFamily: 'var(--font-title)', fontSize: 18, color: 'var(--text-gold)' }}>
                {t('battle.revenge') || t('bsx.revenge')}
              </div>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-light)', marginBottom: 4 }}>
              {(t('battle.revengeOn') || t('bsx.revengeOn'))} <b style={{ color: 'var(--text-gold)' }}>{confirmTarget.name}</b>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 14 }}>
              {t('battle.revengeCost') || t('bsx.revengeCost')}
            </div>
            <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
              <button
                onClick={() => { const o = confirmTarget; setConfirmTarget(null); onRevenge(o, 'gold'); }}
                disabled={!canGold}
                style={{
                  flex: 1, padding: '11px 6px', borderRadius: 10, fontSize: 14, fontWeight: 800, cursor: canGold ? 'pointer' : 'default',
                  fontFamily: 'var(--font-title)',
                  background: canGold ? 'linear-gradient(180deg,#c9952c,#8a5a12)' : 'rgba(120,90,40,0.3)',
                  color: canGold ? '#1a0f0a' : '#9c8a68', border: '1px solid var(--border-gold)',
                }}
              >
                {formatNumber(prices?.gold || 10000)} 🪙
              </button>
              <button
                onClick={() => { const o = confirmTarget; setConfirmTarget(null); onRevenge(o, 'ton'); }}
                disabled={!canTon}
                style={{
                  flex: 1, padding: '11px 6px', borderRadius: 10, fontSize: 14, fontWeight: 800, cursor: canTon ? 'pointer' : 'default',
                  fontFamily: 'var(--font-title)',
                  background: canTon ? 'linear-gradient(180deg,#4a9fd4,#1c5a86)' : 'rgba(60,90,120,0.3)',
                  color: canTon ? '#fff' : '#7e93a6', border: '1px solid var(--accent-blue)',
                }}
              >
                {prices?.ton ?? 0.01} GRAM
              </button>
            </div>
            <button
              className="battle-quit-dialog__btn battle-quit-dialog__btn--no"
              style={{ width: '100%' }}
              onClick={() => setConfirmTarget(null)}
            >
              {t('common.cancel') || t('bsx.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============ ANTI-AUTOCLICKER CAPTCHA ============ */
function CaptchaDialog({ captcha, busy, error, onPick, onCancel, t }) {
  const targetName = t(`captcha.icons.${captcha.targetKey}`) || captcha.targetKey;
  return (
    <div className="battle-quit-overlay" onClick={busy ? undefined : onCancel}>
      <div className="battle-quit-dialog" onClick={e => e.stopPropagation()} style={{ maxWidth: 320 }}>
        <div className="battle-quit-dialog__title">🛡️ {t('captcha.title')}</div>
        <div className="battle-quit-dialog__desc" style={{ textAlign: 'center' }}>
          {t('captcha.prompt')} <strong style={{ color: '#ffd700' }}>{targetName}</strong>
        </div>
        {error && (
          <div style={{ color: '#f87171', fontSize: 13, textAlign: 'center', marginBottom: 6 }}>
            {t('captcha.wrong')}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap', margin: '14px 0 6px' }}>
          {(captcha.options || []).map((emo, i) => (
            <button
              key={i}
              disabled={busy}
              onClick={() => onPick(emo)}
              style={{
                fontSize: 34,
                width: 60,
                height: 60,
                borderRadius: 12,
                border: '2px solid rgba(218,165,32,0.4)',
                background: 'rgba(0,0,0,0.35)',
                cursor: busy ? 'default' : 'pointer',
                opacity: busy ? 0.6 : 1,
                lineHeight: 1,
              }}
            >
              {emo}
            </button>
          ))}
        </div>
        <div className="battle-quit-dialog__btns">
          <button className="battle-quit-dialog__btn battle-quit-dialog__btn--no" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
        </div>
      </div>
    </div>
  );
}

/* ============ SPECTATOR RESULT ============ */
function SpectatorResult({ battleData, onClose }) {
  const { t } = useT();
  const won = battleData.winner === 'player';
  const p = battleData.player || {};
  const o = battleData.opponent || {};

  return (
    <div className="battle-result">
      <div className="battle-result-sticky">
        <div style={{ textAlign: 'center', padding: '12px 0 6px', fontSize: 12, color: '#ffd700', fontWeight: 700 }}>
          👁️ {t('king.spectating')}
        </div>
        <div className={`battle-result-title ${won ? 'battle-win' : 'battle-lose'}`}>
          {won ? `🏆 ${p.username || '???'} ${t('battle.victory')}!` : `💀 ${o.username || 'King'} ${t('battle.victory')}!`}
        </div>
        <button className="battle-btn-primary battle-result-close-btn" onClick={onClose}>✕ {t('common.close')}</button>
      </div>
      <div className="battle-result-scroll">
        {battleData.isKing && battleData.crowned && (
          <div style={{ textAlign: 'center', padding: '14px 12px', margin: '8px 0', background: 'rgba(255,215,0,0.12)', borderRadius: 10, border: '1px solid rgba(255,215,0,0.3)' }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: '#ffd700', marginBottom: 4 }}>👑 {p.username}</div>
            <div style={{ fontSize: 14, color: '#ccc' }}>{t('king.crowned')} — {battleData.clanName}</div>
            {battleData.treasuryReward > 0 && (
              <div style={{ fontSize: 13, color: '#fbbf24', marginTop: 6 }}>💰 {battleData.treasuryReward.toFixed(2)} GRAM → {t('king.clanTreasury')}</div>
            )}
          </div>
        )}
        {!won && battleData.isKing && (
          <div style={{ textAlign: 'center', padding: '14px 12px', margin: '8px 0', background: 'rgba(244,67,54,0.12)', borderRadius: 10, border: '1px solid rgba(244,67,54,0.3)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#f44336' }}>💀 {battleData.clanName || p.username} — {t('battle.defeat')}</div>
          </div>
        )}
        <div className="battle-result-section">
          <div className="battle-result-label">⚔️ {t('battle.summary')}</div>
          <div style={{ fontSize: 13, color: '#ccc', padding: '4px 0' }}>
            <div>🏰 {p.username} ({battleData.clanName}) — ⚡ {formatNumber(p.power || 0)}</div>
            <div>👑 {o.username} — ⚡ {formatNumber(o.power || 0)}</div>
            {battleData.poolTotalTroops && <div>🪖 {t('king.troops')}: {formatNumber(battleData.poolTotalTroops)} ({battleData.poolContributors} {t('king.clanContributors').toLowerCase()})</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============ GARRISON SURRENDER (белый флаг) ============ */
// Защитник с ПУСТЫМ полем, но с гарнизоном в башнях: когда пришёл нападающий
// сильнее, гарнизон поднимает белый флаг и переходит на его сторону. Вместо
// боя показываем короткую кат-сцену — флаг взмывает над замком, дезертиры из
// башен маршируют к нападающему (Olegka 2026-08-19).
function GarrisonSurrenderScene({ battleData, onFinished, winterActive = false }) {
  const { t } = useT();
  const gs = battleData.garrisonSurrender || {};
  const [stage, setStage] = useState(0); // 0 флаг встаёт → 1 марш → 2 присоединились
  useEffect(() => {
    const t1 = setTimeout(() => setStage(1), 1200);
    const t2 = setTimeout(() => setStage(2), 2700);
    const done = setTimeout(() => { if (onFinished) onFinished(); }, 4200);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(done); };
  }, [onFinished]);

  const nA = Math.min(gs.archers || 0, 6);
  const nC = Math.min(gs.catapults || 0, 3);
  const marchers = [];
  for (let i = 0; i < nA; i++) marchers.push({ src: SPRITE_PATHS.archers, key: `a${i}`, idx: i });
  for (let i = 0; i < nC; i++) marchers.push({ src: SPRITE_PATHS.catapults, key: `c${i}`, idx: nA + i });

  return (
    <div className="gsr-scene" style={{ backgroundImage: `url(${winterActive ? WINTER_BG_PATH : SPRITE_PATHS.bg})` }}>
      <div className="gsr-overlay" />
      <div className="gsr-castle">
        <img src={SPRITE_PATHS.castle} alt="" className="gsr-castle-img" />
        <div className="gsr-flagpole">
          <div className={`gsr-flag ${stage >= 1 ? 'gsr-flag--up' : ''}`}>🏳️</div>
        </div>
      </div>
      <div className="gsr-marchers">
        {marchers.map(m => (
          <img key={m.key} src={m.src} alt=""
            className={`gsr-unit ${stage >= 1 ? 'gsr-unit--march' : ''}`}
            style={{ animationDelay: `${0.18 * m.idx}s`, bottom: `${16 + (m.idx % 3) * 11}%` }} />
        ))}
      </div>
      <div className="gsr-text">
        <div className="gsr-title">🏳️ {t('battle.garrisonSurrenderTitle') || t('bsx.garrisonFlag')}</div>
        {stage >= 1 && <div className="gsr-sub">{t('battle.garrisonSurrenderSub') || t('bsx.garrisonMarching')}</div>}
        {stage >= 2 && (
          <div className="gsr-join">
            {gs.archers > 0 && <span><img src={SPRITE_PATHS.archers} className="gsr-join-ic" alt="" /> +{gs.archers}</span>}
            {gs.catapults > 0 && <span><img src={SPRITE_PATHS.catapults} className="gsr-join-ic" alt="" /> +{gs.catapults}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============ MAIN ============ */
import InfoButton from './InfoButton';

export default function BattleScreen({ valleyMode = false, troops, troopConfig, counterMatrix, onClose, onReload, onRepair, onGoToMarket, dome: initialDome, attackInfo: initialAttackInfo, resources, tons = 0, kingMode = false, siegeBattleData = null, spectatorMode = false, spectatorData = null, battleDeployCap = 0, winterActive = false, winter = null, eggs = 0, onFeedTroops = null }) {
  const { t } = useT();
  const [phase, setPhase] = useState('select');
  const valleyTidRef = useRef(null); // «Битва за долину» 15.12
  const [selected, setSelected] = useState({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });

  useEffect(() => {
    setSelected((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const type of TROOP_TYPES) {
        const max = troops?.[type] || 0;
        if (next[type] > max) {
          next[type] = max;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [troops]);
  const [battleData, setBattleData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem('cv_battle_speed') || 1));
  const [paused, setPaused] = useState(false);
  const [showQuit, setShowQuit] = useState(false);
  const [quitDmgPct, setQuitDmgPct] = useState(0);
  const [showDomeWarning, setShowDomeWarning] = useState(false);
  const [domeData, setDomeData] = useState(initialDome || null);
  const [showStats, setShowStats] = useState(false);
  // Выставление войск сворачивается по галочке на титульной странице PvP (Oleg 2026-08-19).
  const [troopsOpen, setTroopsOpen] = useState(true);
  const [scoutData, setScoutData] = useState(null);
  const [scoutHistory, setScoutHistory] = useState([]);
  const [scoutPos, setScoutPos] = useState(-1);
  const [scoutInfo, setScoutInfo] = useState(null);
  const [scouting, setScouting] = useState(false);
  // Журнал целей авто-поиска (долина) — для кнопки «Назад» (Дрон 19.12: «вернуться, если случайно нажал дальше»).
  const [foeHist, setFoeHist] = useState([]);
  const [foePos, setFoePos] = useState(-1);
  // «Список обидчиков» — те, от кого игрок потерпел поражение (атака/защита).
  const [offenders, setOffenders] = useState([]);
  const [myPower, setMyPower] = useState(0);
  const [revengePrices, setRevengePrices] = useState({ gold: 10000, ton: 0.01 });
  const [showOffenders, setShowOffenders] = useState(false);
  // 🍗 Бунт войск зимой (Олег 2026-08-22): паёк яиц Василиска войскам.
  const [troopFeedAmount, setTroopFeedAmount] = useState('');
  const [troopFeedBusy, setTroopFeedBusy] = useState(false);
  const startOptsRef = useRef({});
  const [atkInfo, setAtkInfo] = useState(initialAttackInfo || null);
  const [extraBuyOpen, setExtraBuyOpenRaw] = useState(false);
  const [extraBuyRefreshing, setExtraBuyRefreshing] = useState(false);
  // Anti-autoclicker captcha: server returns 428 + a challenge; we show a modal,
  // the player taps the right icon, then we replay the original attack.
  const [captcha, setCaptcha] = useState(null); // { token, targetKey, options }
  const [captchaArgs, setCaptchaArgs] = useState(null); // { forceDomeRemove, useExtraAttack }
  const [captchaBusy, setCaptchaBusy] = useState(false);
  const [captchaError, setCaptchaError] = useState(false);
  // Wrapper that always force-refreshes the parent state when the modal
  // opens. The dialog reads `resources.gold` from props captured at the
  // last App-level state poll; on slow networks (Telegram WebApp inside
  // a phone) that can be 10–30s stale, which manifests as "Баланс: 0,
  // Не хватает 5к золота" even when the player actually has enough gold
  // (Olegka, Рожден et al, 2026-05-15/16). We wait for the reload to
  // finish before flipping `extraBuyOpen` to true so the modal first
  // renders against fresh data — otherwise it'd show the stale 0 for
  // a tick and confuse the player. If the reload fails (e.g. 503 during
  // a deploy) we still open the modal so the player isn't blocked, but
  // the `Refresh` button inside the dialog gives them a manual retry.
  const setExtraBuyOpen = async (open) => {
    if (!open) {
      setExtraBuyOpenRaw(false);
      return;
    }
    if (typeof onReload === 'function') {
      setExtraBuyRefreshing(true);
      try { await onReload(); } catch {}
      setExtraBuyRefreshing(false);
    }
    setExtraBuyOpenRaw(true);
  };
  const refreshExtraBuyBalance = async () => {
    if (typeof onReload !== 'function') return;
    setExtraBuyRefreshing(true);
    try { await onReload(); } catch {}
    setExtraBuyRefreshing(false);
  };
  const baseDmgRef = useRef(0);
  const completingRef = useRef(false);
  const battleDataRef = useRef(null);
  useEffect(() => { battleDataRef.current = battleData; }, [battleData]);

  useEffect(() => {
    if (spectatorMode && spectatorData) {
      setBattleData(spectatorData);
      setPhase('prebattle');
      return;
    }
    if (siegeBattleData && siegeBattleData.battleId) {
      setBattleData(siegeBattleData);
      setPhase('prebattle');
    }
  }, [siegeBattleData, spectatorMode, spectatorData]);

  const [scoutCountdown, setScoutCountdown] = useState('');

  useEffect(() => {
    if (kingMode) return;
    getScoutStatus(getTelegramId()).then(r => {
      setScoutInfo(r.scoutInfo);
      if (r.current) { setScoutData(r.current); setScoutHistory([r.current]); setScoutPos(0); }
      if (r.attackInfo) setAtkInfo(r.attackInfo);
    }).catch(() => {});
  }, [kingMode]);

  const loadOffenders = useCallback(() => {
    if (kingMode) return;
    getOffenders(getTelegramId()).then(r => {
      setOffenders(r.offenders || []);
      if (r.myPower != null) setMyPower(r.myPower);
      if (r.revengeGoldPrice != null || r.revengeTonPrice != null) {
        setRevengePrices({ gold: r.revengeGoldPrice ?? 10000, ton: r.revengeTonPrice ?? 0.01 });
      }
    }).catch(() => {});
  }, [kingMode]);

  useEffect(() => { loadOffenders(); }, [loadOffenders]);

  useEffect(() => {
    if (!scoutInfo || !scoutInfo.nextTicketAt || scoutInfo.tickets >= scoutInfo.max) {
      setScoutCountdown('');
      return;
    }
    const tick = () => {
      const diff = scoutInfo.nextTicketAt - Date.now();
      if (diff <= 0) {
        setScoutInfo(prev => {
          if (!prev) return prev;
          const newTickets = Math.min(prev.max, (prev.tickets || 0) + 1);
          const nextAt = newTickets < prev.max ? Date.now() + prev.regenMs : 0;
          return { ...prev, tickets: newTickets, nextTicketAt: nextAt };
        });
        return;
      }
      const m = Math.floor(diff / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setScoutCountdown(`${m}:${String(s).padStart(2, '0')}`);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [scoutInfo?.nextTicketAt, scoutInfo?.tickets, scoutInfo?.max]);

  const handleSpeedChange = (s) => { setSpeed(s); localStorage.setItem('cv_battle_speed', String(s)); };

  // Бой пачками (Дрон 17.12): в PvP войска до боя не выбираются — вся армия идёт «картами»,
  // отряды выпускаются по ходу боя. Выбор остался только для осады короля.
  const armyAll = {};
  for (const ty of TROOP_TYPES) armyAll[ty] = Math.max(0, Math.floor(troops?.[ty] || 0));
  const pick = kingMode ? selected : armyAll;
  const totalSelected = TROOP_TYPES.reduce((s, t) => s + (pick[t] || 0), 0);
  const handleChange = (type, val) => setSelected(prev => ({ ...prev, [type]: val }));

  const handleScout = async () => {
    setScouting(true); setError(null);
    try {
      const data = await scoutTarget(getTelegramId());
      setScoutData(data.target);
      setScoutInfo(data.scoutInfo);
      setScoutHistory(h => [...h, data.target]);
      setScoutPos(p => p + 1);
    } catch (e) {
      if (e.data?.error === 'scout_limit') {
        setScoutInfo(e.data?.scoutInfo || { tickets: 0, max: scoutInfo?.max || 20, regenMs: scoutInfo?.regenMs || 72000, nextTicketAt: Date.now() + (scoutInfo?.regenMs || 72000) });
        setError(t('battle.scoutLimit'));
      } else if (e.data?.error === 'no_targets') {
        setError(t('battle.noTargets'));
      } else {
        setError(e.message);
      }
    } finally { setScouting(false); }
  };

  // Навигация по уже просмотренным целям: назад = из истории (без траты билета),
  // вперёд = либо следующая из истории, либо новая разведка (тратит билет).
  const scoutGoPrev = () => {
    if (scoutPos <= 0) return;
    const np = scoutPos - 1;
    setScoutPos(np); setScoutData(scoutHistory[np]); setError(null);
  };
  const scoutGoNext = () => {
    if (scoutPos < scoutHistory.length - 1) {
      const np = scoutPos + 1;
      setScoutPos(np); setScoutData(scoutHistory[np]); setError(null);
    } else {
      handleScout();
    }
  };

  const handleStart = async (forceDomeRemove = false, useExtraAttack = false, opts = {}) => {
    startOptsRef.current = opts;
    setLoading(true); setError(null);
    try {
      let data;
      if (kingMode) {
        data = await startKingBattle(getTelegramId(), selected);
      } else {
        const revenge = !!opts.revenge;
        const tid = revenge ? opts.targetId : (opts.targetId || scoutData?.id || null);
        valleyTidRef.current = tid; // «Битва за долину»: кого рисовать на поле
        data = await startBattle(getTelegramId(), pick, forceDomeRemove, tid, useExtraAttack, revenge, opts.revengePay || null);
      }
      setDomeData(null);
      setBattleData(data);
      setScoutData(null);
      setFoeHist([]); setFoePos(-1); // сброс журнала целей после старта боя (Дрон 19.12)
      if (opts.revenge) loadOffenders();
      if (data.attackInfo) setAtkInfo(data.attackInfo);
      setPhase('prebattle');
    } catch (e) {
      if (e.status === 428 && e.data?.error === 'captcha_required') {
        setCaptchaArgs({ forceDomeRemove, useExtraAttack, ...opts });
        setCaptchaError(false);
        setCaptcha(e.data.captcha);
      } else if (e.status === 429 && e.data?.error === 'pvp_captcha_ban') {
        setCaptcha(null);
        setCaptchaArgs(null);
        const mins = Math.ceil((e.data.remainingSec || 0) / 60);
        setError(t('battle.captchaBan', { mins, defaultValue: t('bsx.captchaBan', { mins }) }));
      } else if (e.code === 'dome_active' && opts.auto) {
        // dome-ask-1712 (Олег): купол снимается по желанию — спрашиваем и нападаем.
        const ask = (msg) => new Promise((ok) => { const W = window.Telegram?.WebApp; if (W?.showConfirm) { try { W.showConfirm(msg, (y) => ok(!!y)); return; } catch { /* */ } } ok(window.confirm(msg)); });
        ask(trx("🛡️ У тебя стоит купол. Снять его и напасть? Тебя тоже снова смогут атаковать.")).then((yes) => {
          if (yes) handleStart(true, useExtraAttack, opts); else setError(trx("🛡️ Купол на месте — нападение отменено."));
        });
      } else if (e.code === 'dome_active') {
        setDomeData(e.dome);
        setShowDomeWarning(true);
      } else if (e.status === 409 && e.data?.error?.includes?.('active shield')) {
        setScoutData(null);
        setError(t('battle.targetShielded'));
      } else if (e.status === 409 && e.data?.code === 'pvp_pair_cooldown') {
        setScoutData(null);
        const sec = e.data?.retrySec || 0;
        const hours = Math.floor(sec / 3600);
        const mins = Math.ceil((sec % 3600) / 60);
        setError((t('battle.targetPairCooldown') || 'Wait {hours}h {mins}m').replace('{hours}', hours).replace('{mins}', mins));
      } else if (e.status === 409 && e.data?.code === 'target_reserved') {
        setScoutData(null);
        setError(e.data?.error || t('bsx.targetReserved'));
      } else if (e.status === 409 && (e.data?.code === 'target_busy' || e.data?.error?.includes?.('already being attacked') || e.data?.error?.includes?.('recently attacked'))) {
        setScoutData(null);
        setError(t('battle.targetCooldown'));
        // Дрон 19.12: «не получается цели новые найти» — цель ушла (кулдаун/чужой бой),
        // сразу подбираем свежую, а не оставляем мёртвую кнопку и пустой экран.
        // В авто-бое не лезем — там свой цикл подбора следующего соперника.
        if (!opts.auto) handleScout();
      } else if (e.data?.error === 'attack_limit') {
        if (e.data.attackInfo) setAtkInfo(e.data.attackInfo);
        // If gold purchase is still available today, open the buy-extra
        // modal instead of showing the dead-end error message — this lets
        // the player keep playing without leaving the screen.
        if (e.data.attackInfo?.extraNextPrice != null && !opts.auto) {
          setExtraBuyOpen(true);
        } else {
          setError(t('battle.attackLimit'));
        }
      } else if (e.data?.error === 'extra_attack_limit') {
        if (e.data.attackInfo) setAtkInfo(e.data.attackInfo);
        setError(t('battle.extraAttackLimit'));
      } else if (e.data?.error === 'not_enough_gold') {
        setError(e.data.message || t('battle.notEnoughGold'));
      } else if (e.data?.error === 'not_enough_ton') {
        setError(e.data.message || t('bsx.notEnoughTon'));
      } else if (e.data?.error === 'not_an_offender') {
        setError(e.data.message || t('bsx.notAnOffender'));
        loadOffenders();
      } else if (e.data?.error === 'battle_deploy_cap') {
        const cap = e.data.cap || 10000;
        setError(t('battle.deployCapHit', { cap }) || t('bsx.deployCapHit', { cap: cap.toLocaleString('ru-RU') }));
      } else if (e.data?.error === 'cooldown') {
        setError(`${t('king.cooldown')} ${Math.ceil(e.data.remainingSec / 60)} min`);
      } else if (e.data?.error === 'daily_limit') {
        setError(t('king.dailyLimit'));
      } else if (e.data?.error === 'king_defeated') {
        setError(t('king.alreadyDefeated'));
      } else if (e.data?.error === 'not_started') {
        setError(t('king.notStarted'));
      } else if (opts.auto && e.status === 400 && /at least 1 unit/i.test(e.data?.rawError || e.data?.error || '')) {
        setError(trx("Нет войск. Обучи армию в казармах, тогда можно в бой."));
      } else if (e.data?.error === 'troop_mutiny') {
        // 🍗 Бунт войск зимой (Олег 2026-08-22): нужен паёк яйцами Василиска.
        setError(e.data.message || t('bsx.troopMutinyErr'));
      } else {
        setError(e.message);
      }
    }
    finally { setLoading(false); }
  };

  // Схватка отмщения: платим 10000 голд ИЛИ 0.01 GRAM и идём на обидчика.
  // Нужны выбранные войска (как в обычной атаке).
  const handleRevenge = (offender, pay) => {
    if (totalSelected === 0) {
      setShowOffenders(false);
      setError(t('battle.selectTroopsFirst') || t('bsx.selectTroopsFirst'));
      return;
    }
    setShowOffenders(false);
    handleStart(false, false, { revenge: true, revengePay: pay, targetId: offender.id });
  };

  const handleCaptchaPick = async (answer) => {
    if (captchaBusy || !captcha?.token) return;
    setCaptchaBusy(true);
    setCaptchaError(false);
    try {
      await solveCaptcha(getTelegramId(), captcha.token, answer);
      const args = captchaArgs || {};
      setCaptcha(null);
      setCaptchaArgs(null);
      // Replay the original attack now that the pass is granted (сохраняя opts мести).
      await handleStart(args.forceDomeRemove || false, args.useExtraAttack || false, args);
    } catch (e) {
      if (e.data?.banRemainingSec > 0) {
        setCaptcha(null);
        setCaptchaArgs(null);
        const mins = Math.ceil(e.data.banRemainingSec / 60);
        setError(t('battle.captchaBan', { mins, defaultValue: t('bsx.captchaBan', { mins }) }));
      } else if (e.data?.captcha) {
        setCaptcha(e.data.captcha);
        setCaptchaError(true);
      } else {
        setCaptcha(null);
        setCaptchaArgs(null);
        setError(e.message);
      }
    } finally {
      setCaptchaBusy(false);
    }
  };

  const handlePrebattleDone = useCallback(() => setPhase('battle'), []);

  const handleBattleFinished = useCallback(async () => {
    if (completingRef.current) return;
    completingRef.current = true;
    try {
      const bd = battleDataRef.current;
      // Дмитрий @licmen78 (2026-08-25): войска списываются на /start, а награда+лог
      // применяются сервером только на /complete. Если этот запрос тихо падал
      // (обрыв сети), бой оставался незачисленным (армия убита, добычи/лога нет).
      // Ретраим до 3 раз, чтобы разовый сбой не «съедал» победу; серверный
      // сталый до-финал (120с) — второй предохранитель.
      let result;
      for (let attempt = 0; ; attempt++) {
        try {
          if (bd.isKing) {
            result = await completeKingBattle(getTelegramId(), bd.battleId, false);
          } else {
            result = await completeBattle(getTelegramId(), bd.battleId, baseDmgRef.current, false);
          }
          break;
        } catch (e) {
          if (attempt >= 2) throw e;
          await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      setBattleData(prev => ({ ...prev, ...result }));
      // perf 2026-12-02: экран результата рисуется по ответу /complete, а полный
      // /state догружается в фоне (раньше результат ждал его целиком).
      if (typeof onReload === 'function') {
        try { Promise.resolve(onReload()).catch(() => {}); } catch {}
      }
      setSelected({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });
    } catch {}
    setPhase('result');
    completingRef.current = false;
  }, [onReload]);

  // Живой бой (17.12): итог пришёл с сервера — это ответ старого /start с победителем живого боя.
  const handleLiveFinal = useCallback((final) => {
    const b = final && final.body;
    if (final && final.status === 200 && b && b.battleId) { battleDataRef.current = b; setBattleData(b); handleBattleFinished(); return; }
    if (b && b.error === 'no_squads') { setBattleData(null); setPhase('select'); if (typeof onClose === 'function') onClose(); return; } // вышел до первого отряда — в город (exit-20261217)
    setBattleData(null); setPhase('select');
    setError((b && (b.message || b.error)) || trx("Бой не засчитан"));
    if (b && b.code === 'vasilisk_guard' && typeof onReload === 'function') { try { Promise.resolve(onReload()).catch(() => {}); } catch { /* */ } } // армия после Василиска
  }, [handleBattleFinished, onReload, onClose]);

  const handleEndBattle = () => { setPaused(true); setQuitDmgPct(baseDmgRef.current); setShowQuit(true); };
  const handleCancelQuit = () => { setShowQuit(false); setPaused(false); };
  const handleConfirmQuit = async () => {
    setShowQuit(false);
    if (completingRef.current) return;
    completingRef.current = true;
    try {
      const bd = battleDataRef.current;
      let result;
      if (bd.isKing) {
        result = await completeKingBattle(getTelegramId(), bd.battleId, true);
      } else {
        result = await completeBattle(getTelegramId(), bd.battleId, baseDmgRef.current, true);
      }
      setBattleData(prev => ({ ...prev, ...result, winner: 'enemy' }));
      if (typeof onReload === 'function') {
        try { Promise.resolve(onReload()).catch(() => {}); } catch {} // perf: /state в фоне
      }
      setSelected({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });
    } catch {}
    setPhase('result');
    completingRef.current = false;
  };

  const handleBaseDamage = useCallback((pct) => { baseDmgRef.current = pct; }, []);

  // Окно «Битва» убрано (Дрон 17.12, ответы 1В 2А 3А 4Б): значок сразу ищет противника и открывает поле боя.
  // Лиги, обидчики и статистика здесь больше не показываются. Если в бой нельзя — только сообщение с причиной.
  // Осада короля и просмотр чужого боя — по-старому.
  const autoMode = valleyMode && !kingMode && !spectatorMode && !(siegeBattleData && siegeBattleData.battleId);
  const [autoBusy, setAutoBusy] = useState(autoMode);
  const autoFightRef = useRef(null);
  const foeScoutRef = useRef(null); // карточка разведки текущего соперника (добыча, щит) — для карточки в долине (18.12)
  const extraBuyRef = useRef(false); // куплен доп. бой — применить его при «В бой» (Дрон 19.12)
  autoFightRef.current = async (fresh = false, useExtra = false) => {
    extraBuyRef.current = useExtra;
    setError(null); setBattleData(null); setPhase('select'); setAutoBusy(true);
    try {
      if (totalSelected <= 0) { setError(trx("Нет войск. Обучи армию в казармах, тогда можно в бой.")); return; }
      let target = null;
      try { // и счётчик атак на сегодня (Олег/Иван 18.12: «где было видно лимит атак?»)
        const r = await getScoutStatus(getTelegramId());
        if (r.scoutInfo) setScoutInfo(r.scoutInfo);
        if (r.attackInfo) setAtkInfo(r.attackInfo);
        if (!fresh) target = r.current || null; // уже разведанная цель
      } catch { /* ищем новую */ }
      if (!target) {
        try {
          const d = await scoutTarget(getTelegramId());
          target = d.target; if (d.scoutInfo) setScoutInfo(d.scoutInfo);
        } catch (e) {
          if (e.data?.error === 'scout_limit') {
            const si = e.data?.scoutInfo; if (si) setScoutInfo(si);
            const mins = si?.nextTicketAt ? Math.max(1, Math.ceil((si.nextTicketAt - Date.now()) / 60000)) : 0;
            setError(t('battle.scoutLimit') + (mins ? trx(". Новая разведка через {0} мин.", [mins]) : ''));
          } else if (e.data?.error === 'no_targets') setError(t('battle.noTargets'));
          else setError(e.message);
          return;
        }
      }
      if (!target?.id) { setError(t('battle.noTargets')); return; }
      setScoutData(target); foeScoutRef.current = target;
      // Дрон 19.12: «без моего согласия иду в бой на сильных» — бой больше не стартует сам.
      // Показываем карточку соперника (сила/добыча/щит), игрок сам жмёт «В бой» или «Искать другого».
      // Ведём журнал показанных целей, чтобы можно было вернуться «Назад».
      setFoeHist(h => [...h, target]); setFoePos(p => p + 1);
    } finally { setAutoBusy(false); }
  };
  useEffect(() => { if (autoMode) autoFightRef.current(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const handleNextFoe = useCallback(() => { autoFightRef.current(true); }, []); // «Другой соперник» в долине (3А)

  // «Назад» / «вперёд» по журналу целей (Дрон 19.12: «вернуться, если случайно нажал дальше»).
  // Назад идёт по уже показанным целям без траты билета; вперёд на последней цели — новая разведка.
  const foeGoPrev = () => {
    if (foePos <= 0) return;
    const np = foePos - 1;
    const prev = foeHist[np];
    if (!prev) return;
    setFoePos(np); setScoutData(prev); foeScoutRef.current = prev; setError(null);
  };
  const foeGoNext = () => {
    if (foePos < foeHist.length - 1) {
      const np = foePos + 1;
      const next = foeHist[np];
      setFoePos(np); setScoutData(next); foeScoutRef.current = next; setError(null);
    } else {
      autoFightRef.current(true); // свежая цель — тратит билет
    }
  };

  // «Вернуться в PvP» — не выходим в город, а сбрасываем экран боя обратно
  // к выбору соперника, чтобы игрок сразу атаковал следующего. Обновляем
  // родительский стейт (ресурсы/армия) и статусы разведки/обидчиков.
  // «Продолжить бой» (Олег 15.12): из итогов сразу к поиску следующего соперника, без выхода в город.
  const handleContinueFight = () => {
    if (autoMode) { if (typeof onReload === 'function') { try { Promise.resolve(onReload()).catch(() => {}); } catch {} } autoFightRef.current(true); return; }
    if (typeof onReload === 'function') { try { Promise.resolve(onReload()).catch(() => {}); } catch {} }
    setBattleData(null);
    setError(null);
    setScoutData(null);
    setPhase('select');
    loadOffenders();
    handleScout();
  };

  const handleReturnToPvP = async () => {
    if (typeof onReload === 'function') { try { await onReload(); } catch {} }
    setBattleData(null);
    setError(null);
    setPhase('select');
    if (!kingMode) {
      getScoutStatus(getTelegramId()).then(r => {
        setScoutInfo(r.scoutInfo);
        setScoutData(r.current || null);
        if (r.attackInfo) setAtkInfo(r.attackInfo);
      }).catch(() => {});
      loadOffenders();
    }
  };

  return (
    <div className="battle-overlay">
      <div className="battle-screen" style={{ position: 'relative' }}>
        <BattleScreenBoundary t={t} onRecover={() => { try { onReload && onReload(); } catch (_) { /* no-op */ } try { onClose && onClose(); } catch (_) { /* no-op */ } }}>
        {spectatorMode && (
          <button onClick={onClose} style={{
            position: 'absolute', top: 8, right: 8, zIndex: 100,
            width: 36, height: 36, borderRadius: '50%',
            background: 'rgba(0,0,0,0.7)', border: '1px solid rgba(255,255,255,0.3)',
            color: '#fff', fontSize: 18, fontWeight: 700, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>✕</button>
        )}
        {phase === 'select' && autoMode && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <div style={{ background: 'linear-gradient(#2b2218,#1b150e)', border: '2px solid #b9924a', borderRadius: 16, padding: 20, maxWidth: 360, width: '100%', textAlign: 'center', color: '#f3ead6' }}>
              {(autoBusy || loading) && !error ? (
                <div style={{ fontSize: 18, fontWeight: 700 }}>{trx("⚔️ Ищем противника…")}</div>
              ) : scoutData ? (
                <>
                  {/* Дрон 19.12: карточка соперника ДО боя — согласие, «без моего согласия в бой» */}
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#ffd98a', marginBottom: 8 }}>{trx("⚔️ Соперник")}</div>
                  {error && <div style={{ marginBottom: 10, fontSize: 13, color: '#ff9b9b', lineHeight: 1.4 }}>{error}</div>}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 10 }}>
                    {scoutData.avatarUrl
                      ? <img src={scoutData.avatarUrl} alt="" style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', border: '1px solid rgba(255,255,255,0.25)' }} />
                      : <GameIcon icon={scoutData.thIcon} size={26} />}
                    <div style={{ fontSize: 16, fontWeight: 700, textAlign: 'left' }}>
                      {(scoutData.clanTag || scoutData.clanName) ? `[${scoutData.clanTag || scoutData.clanName}] ` : ''}{scoutData.username}
                      {scoutData.leagueName && <div style={{ fontSize: 12, color: '#9fb6d0', fontWeight: 600 }}>{scoutData.leagueIcon} {scoutData.leagueName}</div>}
                    </div>
                  </div>
                  {/* Дрон 19.12: щит показываем ПЕРВЫМ, чтобы игрок решил, нападать ли. */}
                  {scoutData.shieldFrame && (
                    <div style={{ background: 'rgba(255,80,80,0.16)', border: '1px solid #ff6b6b', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 800, color: '#ffb3b3', lineHeight: 1.35 }}>{trx("🛡️ У соперника NFT-щит — {0}", [scoutData.scouterHasSword ? trx("меч пробьёт") : trx("без меча не пробьёшь")])}</div>
                  )}
                  {!scoutData.shieldFrame && scoutData.underShield && (
                    <div style={{ background: 'rgba(255,80,80,0.16)', border: '1px solid #ff6b6b', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 800, color: '#ffb3b3', lineHeight: 1.35 }}>{trx("🛡️ Цель под куполом — {0}", [scoutData.scouterHasSword ? trx("меч пробьёт") : trx("обычная атака не пройдёт")])}</div>
                  )}
                  {(() => {
                    const enemyPower = Math.max(0, Math.round(scoutData.effectivePower || scoutData.power || 0));
                    const myPower = Math.max(0, Math.round(scoutData.myPower || 0));
                    const f2 = scoutData.v2Forecast;
                    const ratio = f2 ? Math.min(99, Number(f2.ratio) || 0) : (myPower / Math.max(1, enemyPower));
                    const pct = Math.round(ratio * 100);
                    let color, verdict;
                    if (ratio >= 1.15) { color = '#4caf50'; verdict = trx("вы сильнее"); }
                    else if (ratio >= 0.85) { color = '#ff9800'; verdict = trx("силы равны"); }
                    else if (ratio >= 0.5) { color = '#f44336'; verdict = trx("вы слабее"); }
                    else { color = '#d32f2f'; verdict = trx("противник намного сильнее"); }
                    return (
                      <div style={{ background: 'rgba(0,0,0,0.22)', borderRadius: 10, padding: '9px 12px', marginBottom: 10, border: `1px solid ${color}55` }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <span style={{ fontSize: 13, color: '#ff9e6b', fontWeight: 700 }}>{trx("⚔️ Сила противника")}</span>
                          <span style={{ fontSize: 15, fontWeight: 800, color: '#ffd166' }}>{formatNumber(enemyPower)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                          <span style={{ fontSize: 13, color: '#7cb3ff', fontWeight: 700 }}>{trx("🛡️ Твоя сила")}</span>
                          <span style={{ fontSize: 15, fontWeight: 800, color }}>{formatNumber(myPower)}</span>
                        </div>
                        <div style={{ width: '100%', height: 8, background: 'rgba(255,255,255,0.08)', borderRadius: 4, overflow: 'hidden', marginBottom: 5 }}>
                          <div style={{ width: `${Math.min(100, pct)}%`, height: '100%', background: color, borderRadius: 4 }} />
                        </div>
                        <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color }}>{verdict} · {pct}%</div>
                      </div>
                    );
                  })()}
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 8, fontSize: 13, color: '#cfc3a8', flexWrap: 'wrap' }}>
                    <span>{trx("🏛️ {0} ур.", [scoutData.thLevel])}</span>
                    <span>{trx("🗡️ {0} войск", [formatNumber(scoutData.totalTroops)])}</span>
                    {scoutData.fortressLevel > 0 && <span>{trx("🏰 {0} ур.", [scoutData.fortressLevel])}</span>}
                  </div>
                  {(() => {
                    const lp = scoutData.lootPreview;
                    if (!lp) return null;
                    const rows = [];
                    if (lp.gold > 0) rows.push(<span key="g">💰 {formatNumber(lp.gold)}</span>);
                    if (lp.food > 0) rows.push(<span key="f">🌾 {formatNumber(lp.food)}</span>);
                    if (lp.wood > 0) rows.push(<span key="w">🪵 {formatNumber(lp.wood)}</span>);
                    if (lp.ore > 0) rows.push(<span key="o">⛏️ {formatNumber(lp.ore)}</span>);
                    if (lp.tons > 0) rows.push(<span key="t">💎 {lp.tons.toFixed(3)} GRAM</span>);
                    if (!rows.length) return null;
                    return (
                      <div style={{ marginBottom: 10, fontSize: 13, color: '#d9c48a' }}>
                        <div style={{ fontWeight: 700, color: '#ffd98a', marginBottom: 4 }}>{trx("Можно забрать")}</div>
                        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>{rows}</div>
                      </div>
                    );
                  })()}
                  {/* «атак осталось» перенесено из карточки долины сюда (Дрон 19.12): карточка долины больше не дублируется */}
                  {atkInfo && !atkInfo.unlimited && (() => {
                    const left = Math.max(0, (atkInfo.limit ?? 0) - (atkInfo.used || 0));
                    return (
                      <div style={{ marginBottom: 10, fontSize: 13, color: '#cfc3a8' }}>{trx("⚔️ Атак сегодня осталось:")}{' '}<b style={{ color: left > 0 ? '#6bff6b' : '#ff6b6b' }}>{left}/{atkInfo.limit}</b>
                        {atkInfo.tickets > 0 ? <span style={{ color: '#ff9b55' }}> +🎫{atkInfo.tickets}</span> : null}
                      </div>
                    );
                  })()}
                  <button onClick={() => handleStart(false, extraBuyRef.current, { targetId: scoutData.id, auto: true })} disabled={loading} style={{ width: '100%', padding: '13px 10px', marginBottom: 8, border: 0, borderRadius: 12, fontWeight: 800, fontSize: 16, color: '#fff', background: 'linear-gradient(#e2503f,#a82519)' }}>
                    {loading ? '…' : trx("⚔️ В бой")}
                  </button>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <button onClick={foeGoPrev} disabled={loading || foePos <= 0} style={{ flex: 1, padding: '11px 8px', border: 0, borderRadius: 12, fontWeight: 800, fontSize: 14, color: '#fff', background: foePos <= 0 ? 'linear-gradient(#4a4a52,#33333a)' : 'linear-gradient(#5a7bb8,#3a5588)', opacity: foePos <= 0 ? 0.55 : 1 }}>{trx("⬅️ Назад")}</button>
                    <button onClick={foeGoNext} disabled={loading} style={{ flex: 1, padding: '11px 8px', border: 0, borderRadius: 12, fontWeight: 800, fontSize: 14, color: '#fff', background: 'linear-gradient(#4a6db0,#2f4a7a)' }}>{trx("🔄 Искать другого")}</button>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => setShowStats(true)} style={{ flex: 1, padding: '10px 8px', border: 0, borderRadius: 12, fontWeight: 700, fontSize: 14, color: '#f3ead6', background: 'linear-gradient(#4a5a3a,#33422a)' }}>{trx("📊 История боёв")}</button>
                    <button onClick={onClose} style={{ flex: 1, padding: '10px 8px', border: 0, borderRadius: 12, fontWeight: 700, fontSize: 14, color: '#f3ead6', background: 'linear-gradient(#6b5a3a,#463a24)' }}>{trx("Закрыть")}</button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#ffd98a', marginBottom: 8 }}>{error ? trx("⚔️ Сейчас в бой нельзя") : trx("⚔️ Битва")}</div>
                  {error && <div style={{ marginBottom: 16, lineHeight: 1.4 }}>{error}</div>}
                  {atkInfo && !atkInfo.unlimited && (() => {
                    // Лимит атак виден и в новом бою (Олег/Иван 18.12).
                    const left = Math.max(0, (atkInfo.limit ?? 0) - (atkInfo.used || 0));
                    const extraLeft = Math.max(0, (atkInfo.extraMax || 0) - (atkInfo.extraBought || 0));
                    const canBuy = left <= 0 && (atkInfo.tickets || 0) <= 0 && atkInfo.extraNextPrice != null && extraLeft > 0;
                    return (
                      <>
                        <div style={{ marginBottom: 12, fontSize: 14 }}>{trx("⚔️ Атак сегодня осталось:")}{' '}<b style={{ color: left > 0 ? '#6bff6b' : '#ff6b6b' }}>{left}/{atkInfo.limit}</b>{atkInfo.tickets > 0 ? <span style={{ color: '#ff9b55' }}> +🎫{atkInfo.tickets}</span> : null}</div>
                        {canBuy && (
                          <button onClick={async () => { if (typeof onReload === 'function') { try { await onReload(); } catch { /* */ } } setExtraBuyOpen(true); }} style={{ width: '100%', padding: '12px 10px', marginBottom: 8, borderRadius: 12, fontWeight: 800, fontSize: 15, color: '#ffe066', border: '1px solid rgba(255,215,0,0.55)', background: 'linear-gradient(90deg, rgba(255,215,0,0.22), rgba(255,180,40,0.32))' }}>
                            ➕⚔️ {t('battle.buyExtraCta', { price: formatNumber(atkInfo.extraNextPrice) })}
                          </button>
                        )}
                      </>
                    );
                  })()}
                  <button onClick={() => autoFightRef.current(false)} style={{ width: '100%', padding: '12px 10px', marginBottom: 8, border: 0, borderRadius: 12, fontWeight: 800, fontSize: 16, color: '#fff', background: 'linear-gradient(#e2503f,#a82519)' }}>{trx("🔄 Искать снова")}</button>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => setShowStats(true)} style={{ flex: 1, padding: '10px 8px', border: 0, borderRadius: 12, fontWeight: 700, fontSize: 14, color: '#f3ead6', background: 'linear-gradient(#4a5a3a,#33422a)' }}>{trx("📊 История боёв")}</button>
                    <button onClick={onClose} style={{ flex: 1, padding: '10px 8px', border: 0, borderRadius: 12, fontWeight: 700, fontSize: 14, color: '#f3ead6', background: 'linear-gradient(#6b5a3a,#463a24)' }}>{trx("Закрыть")}</button>
                  </div>
                </>
              )}
            </div>
            {captcha && (
              <CaptchaDialog captcha={captcha} busy={captchaBusy} error={captchaError} onPick={handleCaptchaPick} onCancel={() => { setCaptcha(null); setCaptchaArgs(null); }} t={t} />
            )}
            {extraBuyOpen && atkInfo?.extraNextPrice != null && (
              <BuyExtraAttackDialog
                attackInfo={atkInfo}
                goldNow={Math.floor(Number(resources?.gold) || 0)}
                onConfirm={() => { setExtraBuyOpen(false); autoFightRef.current(false, true); }}
                onCancel={() => setExtraBuyOpen(false)}
                onGoToMarket={onGoToMarket}
                onRefresh={refreshExtraBuyBalance}
                refreshing={extraBuyRefreshing}
              />
            )}
          </div>
        )}
        {phase === 'select' && !autoMode && (
          <>
            <div className="battle-header">
              <span className="battle-header-icon">{kingMode ? '👑' : '⚔️'}</span>
              <span>{kingMode ? t('king.attackTitle') : t('battle.title')}</span>
              {!kingMode && <button className="battle-stats-btn" onClick={() => setShowStats(true)}>📊</button>}
              <button className="battle-close" onClick={onClose}>✕</button>
            </div>
            <div className="battle-select-phase">
              {/* PvP-лиги вверху титульной странички (Oleg 2026-08-19) —
                  подиум топ-3, сворачивается шевроном как выставление войск. */}
              {!kingMode && <LeaguesInline onClaimed={onReload} />}
              {/* 🏚️ Весенний ивент «Руины после зимы» (Олег 2026-08-24) —
                  инлайн, сам скрывается для высоких лиг / <100 войск. */}
              {!kingMode && !winter?.active && <RuinsPanel onLooted={onReload} />}
              {/* 🍗 Бунт войск зимой (Олег 2026-08-22): войска требуют паёк —
                  1/10 яйца Василиска на бойца в сутки, иначе в бой не идут. */}
              {!kingMode && winter?.active && (winter.troopCount > 0) && (() => {
                // 🔱 Копьё Ходока кормит армию (Дрон 2026-09-19): армия сыта и
                // согрета без пайка — показываем плашку вместо кормёжки.
                if (winter.troopFedBySpear) {
                  return (
                    <div className="battle-mutiny">
                      <div className="battle-mutiny__head">
                        <span className="battle-mutiny__icon">🔱</span>
                        <strong>{t('bsx.spearArmyTitle')}</strong>
                      </div>
                      <div className="battle-mutiny__text">
                        {t('bsx.spearArmyText', { n: winter.troopCount })}
                      </div>
                    </div>
                  );
                }
                const mutiny = !!winter.troopMutiny;
                const dailyCost = Math.max(0, Math.floor(winter.troopDailyEggCost || 0));
                const hoursLeft = Math.max(0, Number(winter.hoursTroopWarmLeft || 0));
                const eggBal = Math.max(0, Math.floor(eggs || 0));
                const warmStr = hoursLeft >= 24 ? `${(hoursLeft / 24).toFixed(1)} ${t('bsx.unitDay')}` : `${Math.floor(hoursLeft)} ${t('bsx.unitHour')}`;
                const feed = async () => {
                  const amt = Math.floor(Number(troopFeedAmount) || 0);
                  if (!(amt > 0) || amt > eggBal || troopFeedBusy || !onFeedTroops) return;
                  setTroopFeedBusy(true);
                  try { await onFeedTroops(amt); setTroopFeedAmount(''); }
                  catch (_) { /* тост покажет вызывающий слой */ }
                  finally { setTroopFeedBusy(false); }
                };
                const amt = Math.floor(Number(troopFeedAmount) || 0);
                return (
                  <div className={`battle-mutiny${mutiny ? ' battle-mutiny--active' : ''}`}>
                    <div className="battle-mutiny__head">
                      <span className="battle-mutiny__icon">🍗</span>
                      <strong>{mutiny ? t('bsx.mutinyTitle') : t('bsx.rationTitle')}</strong>
                    </div>
                    <div className="battle-mutiny__text">
                      {mutiny
                        ? t('bsx.mutinyText')
                        : t('bsx.rationText')}
                    </div>
                    <div className="battle-mutiny__grid">
                      <span>{t('bsx.mutinyArmy')}: <b>{winter.troopCount}</b></span>
                      <span>{t('bsx.mutinyRation')}: <b>{dailyCost} 🥚/{t('bsx.perDay')}</b></span>
                      <span>{mutiny ? t('bsx.mutinyStarving') : t('bsx.mutinyFedFor', { time: warmStr })}</span>
                    </div>
                    <div className="battle-mutiny__feed">
                      <div className="battle-mutiny__bal">{t('bsx.mutinyInStock')}: <b>{eggBal} 🥚</b></div>
                      <div className="battle-mutiny__row">
                        <input
                          type="number"
                          min="0"
                          max={eggBal}
                          value={troopFeedAmount}
                          placeholder={String(dailyCost || 0)}
                          onChange={(e) => setTroopFeedAmount(e.target.value)}
                        />
                        <button
                          type="button"
                          className="battle-mutiny__btn"
                          disabled={troopFeedBusy || !(amt > 0) || amt > eggBal}
                          onClick={feed}
                        >
                          {troopFeedBusy ? '…' : `🍗 ${t('bsx.giveRation')}`}
                        </button>
                      </div>
                      {dailyCost > 0 && dailyCost <= eggBal && (
                        <button
                          type="button"
                          className="battle-mutiny__quick"
                          onClick={() => setTroopFeedAmount(String(dailyCost))}
                        >
                          {t('bsx.rationForDay', { cost: dailyCost })}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
              {!kingMode && (domeData || initialDome) && (domeData?.active ?? initialDome?.active) && (() => {
                const dome = domeData || initialDome;
                const _dm = Math.ceil((dome?.remainingSec || 0) / 60); // 3ч-щит читается как «3ч» (Олег 2026-08-21)
                const h = Math.floor(_dm / 60);
                const m = _dm % 60;
                return (
                  <div className="battle-dome-banner">
                    <span className="battle-dome-banner__icon">🛡️</span>
                    <div className="battle-dome-banner__text">
                      <strong>{t('battle.domeBanner')}</strong>
                      <span>{t('battle.domeBannerSub')} ({h}{t('common.hour')} {m}{t('common.min')})</span>
                      {dome?.lastAttacker && (
                        <span style={{ fontSize: 11, color: '#ff8866' }}>{t('battle.lastAttacker')} {dome.lastAttacker}</span>
                      )}
                    </div>
                    <button
                      className="battle-dome-banner__remove"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!confirm(t('battle.domeRemove'))) return;
                        try {
                          await removeDomeApi(getTelegramId());
                          setDomeData(null);
                        } catch {}
                      }}
                      style={{ background: 'rgba(255,100,80,0.2)', border: '1px solid rgba(255,100,80,0.4)', color: '#ff8866', borderRadius: 8, padding: '4px 10px', fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap', marginLeft: 8 }}
                    >
                      {t('battle.domeRemoveBtn')}
                    </button>
                  </div>
                );
              })()}
              {!kingMode && atkInfo && (() => {
                // 2026-05-20: extra-attack purchasing UX rework.
                // 1) Always show the "{extraLeft}/{extraMax} buys remain
                //    today" row, even when free attacks haven't run out
                //    yet — so players discover the feature exists.
                // 2) When attacks ARE exhausted and the player has no
                //    ticket left, the "buy now" button becomes the
                //    primary CTA (big, golden, full-width) instead of
                //    a tiny pill — multiple players (Olegka, Рожден,
                //    Дмитрий) complained they "couldn't buy battles"
                //    when the old UI was a 5px ➕ chip easy to miss.
                const unlimitedAttacks = !!atkInfo?.unlimited;
                const attacksLeft = unlimitedAttacks ? 999 : Math.max(0, (atkInfo.limit ?? 0) - atkInfo.used);
                const noFreeAttacks = !unlimitedAttacks && attacksLeft <= 0 && (atkInfo.tickets || 0) <= 0;
                const extraLeft = Math.max(0, (atkInfo.extraMax || 0) - (atkInfo.extraBought || 0));
                // 2026-05-21 fix (ScAy555/Lulu): the buy-extra button is now
                // ONLY rendered when there are zero free attacks AND zero
                // inventory tickets. Before, players who still had tickets
                // could tap "Докупить", confirm, but server would never
                // reach the gold-charging branch (attackInfo.used < limit),
                // so the battle silently spent a ticket instead. Result:
                // "докупил 5 боев за gold а билеты тратятся" — exactly the
                // reported bug. Now the button only appears in the actual
                // gold-only path.
                const canBuyMore = !unlimitedAttacks && atkInfo.extraNextPrice != null && extraLeft > 0 && noFreeAttacks;
                return (
                  <>
                    {!unlimitedAttacks && (
                    <div className="battle-attack-counter" style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap',
                      padding: '6px 12px', margin: '0 0 6px', borderRadius: 10,
                      background: noFreeAttacks ? 'rgba(255,70,70,0.15)' : 'rgba(255,255,255,0.07)',
                      fontSize: 13, color: '#ccc',
                    }}>
                      <span>⚔️ {t('battle.attacksLeft')}</span>
                      <span style={{ fontWeight: 700, color: attacksLeft <= 0 ? '#ff6b6b' : '#6bff6b' }}>
                        {attacksLeft}/{atkInfo.limit}
                      </span>
                      {atkInfo.tickets > 0 && (
                        <span style={{ color: '#ff6b35' }}>+🎫{atkInfo.tickets}</span>
                      )}
                    </div>
                    )}

                    {canBuyMore && (
                      noFreeAttacks ? (
                        // PRIMARY: free attacks exhausted → make this the
                        // hero CTA. Wide, golden, count + price visible,
                        // can't be missed.
                        //
                        // 2026-05-21 UX fix (Alex zarya / Oleg in chat):
                        // The counter pill USED to show `extraLeft/extraMax`
                        // ("1/5" when 4 already bought), which players
                        // read as "this is purchase 1 of 5 → should cost
                        // the cheapest tier". Combined with the progressive
                        // price (5k → 10k → 20k → 40k → 80k), a player
                        // looking at "1/5 ... 80k" thought we'd raised
                        // prices. Now we show `(bought+1)/max` — i.e. the
                        // ORDINAL of this purchase ("5/5" when about to
                        // buy the 5th and final), so a player seeing
                        // "5/5 ... 80k" understands "this is my fifth
                        // purchase today, that's the max-tier price".
                        <button
                          onClick={async () => {
                            // Also force-refresh attackInfo before any user
                            // interaction with the CTA — covers stale TWA
                            // sessions where the client cached extraBought
                            // from yesterday and is showing an inflated
                            // price even though the server reset at MSK
                            // midnight.
                            if (typeof onReload === 'function') {
                              try { await onReload(); } catch {}
                            }
                            setExtraBuyOpen(true);
                          }}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            gap: 10, width: '100%', margin: '0 0 8px',
                            padding: '11px 14px', borderRadius: 12,
                            border: '1px solid rgba(255,215,0,0.55)',
                            background: 'linear-gradient(90deg, rgba(255,215,0,0.22), rgba(255,180,40,0.32))',
                            color: '#ffe066',
                            fontSize: 14, fontWeight: 800,
                            boxShadow: '0 2px 10px rgba(255,200,40,0.25)',
                            cursor: 'pointer', touchAction: 'manipulation',
                          }}
                        >
                          <span style={{ fontSize: 18 }}>➕⚔️</span>
                          <span>{t('battle.buyExtraCta', { price: formatNumber(atkInfo.extraNextPrice) })}</span>
                          <span style={{
                            fontSize: 11, fontWeight: 600, opacity: 0.85,
                            padding: '2px 8px', borderRadius: 99,
                            background: 'rgba(0,0,0,0.25)',
                          }}>
                            {(atkInfo.extraBought || 0) + 1}/{atkInfo.extraMax}
                          </span>
                        </button>
                      ) : (
                        // SECONDARY: free attacks still available — show
                        // a low-key info row so the player knows the
                        // option exists ahead of time. Tappable for the
                        // dialog with pricing schedule.
                        <button
                          onClick={() => setExtraBuyOpen(true)}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            gap: 6, width: '100%', margin: '0 0 8px',
                            padding: '5px 10px', borderRadius: 8,
                            border: '1px dashed rgba(255,215,0,0.3)',
                            background: 'rgba(255,215,0,0.06)',
                            color: '#ddb86c', fontSize: 11,
                            cursor: 'pointer', touchAction: 'manipulation',
                          }}
                        >
                          <span>💰 {t('battle.buyExtraHint', { left: extraLeft, max: atkInfo.extraMax, price: formatNumber(atkInfo.extraNextPrice) })}</span>
                        </button>
                      )
                    )}

                    {/* Buy cap reached: explain it resets at midnight MSK
                        instead of leaving the player wondering why no
                        buy option appears. */}
                    {atkInfo.extraNextPrice == null && (atkInfo.extraBought || 0) >= (atkInfo.extraMax || 0) && (
                      <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        gap: 6, width: '100%', margin: '0 0 8px',
                        padding: '6px 10px', borderRadius: 8,
                        background: 'rgba(120,120,140,0.1)',
                        border: '1px solid rgba(160,160,180,0.2)',
                        color: '#999', fontSize: 11,
                      }}>
                        <span>🕛 {t('battle.buyExtraExhausted')}</span>
                      </div>
                    )}
                  </>
                );
              })()}
              {!kingMode && (
                <div className="battle-waves-hint" style={{ margin: '0 0 8px', padding: '8px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.06)', fontSize: 12, color: '#d8cfb8', lineHeight: 1.35, textAlign: 'center' }}>
                  🗡️ {formatNumber(totalSelected)} · {(() => { const v = t('bsx.wavesHint'); return v && v !== 'bsx.wavesHint' ? v : trx("Вся армия идёт в бой. Отряды выпускаешь пачками прямо в бою — потери только у тех, кого выпустил."); })()}
                </div>
              )}
              {kingMode && (<>
              <button
                type="button"
                className={`battle-troops-toggle${troopsOpen ? ' battle-troops-toggle--open' : ''}`}
                onClick={() => setTroopsOpen(o => !o)}
                aria-expanded={troopsOpen}
              >
                <span className="battle-troops-toggle__label">{t('battle.selectTroops')}</span>
                {totalSelected > 0 && (
                  <span className="battle-troops-toggle__count">🗡️ {formatNumber(totalSelected)}</span>
                )}
                <span className="battle-troops-toggle__chevron">{troopsOpen ? '▾' : '▸'}</span>
              </button>
              {troopsOpen && (
              <TroopSelector troops={troops} troopConfig={troopConfig} counterMatrix={counterMatrix} selected={selected} onChange={handleChange} />
              )}
              <div className="battle-pct-row">
                {[5, 10, 25, 50, 75, 100].map(pct => (
                  <button key={pct} className="battle-btn-pct" onClick={() => {
                    const sel = {};
                    let total = 0;
                    for (const type of TROOP_TYPES) {
                      sel[type] = Math.floor((troops?.[type] || 0) * pct / 100);
                      total += sel[type];
                    }
                    if (battleDeployCap > 0 && total > battleDeployCap) {
                      const scale = battleDeployCap / total;
                      let placed = 0;
                      for (const type of TROOP_TYPES) {
                        sel[type] = Math.floor(sel[type] * scale);
                        placed += sel[type];
                      }
                      const overflow = battleDeployCap - placed;
                      if (overflow > 0) {
                        let max = 0, maxType = null;
                        for (const type of TROOP_TYPES) {
                          const room = (troops?.[type] || 0) - sel[type];
                          if (room > max) { max = room; maxType = type; }
                        }
                        if (maxType) sel[maxType] += Math.min(overflow, max);
                      }
                    }
                    setSelected(sel);
                  }}>{pct}%</button>
                ))}
              </div>
              {battleDeployCap > 0 && totalSelected > battleDeployCap && (
                <div className="battle-deploy-cap-warn" style={{
                  margin: '6px 4px 0', padding: '8px 10px', borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  color: '#fca5a5', fontSize: 12, lineHeight: 1.35,
                  display: 'flex', alignItems: 'center', gap: 8,
                }}>
                  <span style={{ fontSize: 16 }}>⚠️</span>
                  <span>
                    {(t('battle.deployCapWarn') || t('bsx.deployCapWarn')).replace('{cap}', battleDeployCap.toLocaleString('ru-RU')).replace('{n}', totalSelected.toLocaleString('ru-RU'))}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const total = totalSelected;
                      if (total <= battleDeployCap) return;
                      const scale = battleDeployCap / total;
                      const sel = {};
                      let placed = 0;
                      for (const type of TROOP_TYPES) {
                        sel[type] = Math.floor((selected[type] || 0) * scale);
                        placed += sel[type];
                      }
                      const overflow = battleDeployCap - placed;
                      if (overflow > 0) {
                        let max = 0, maxType = null;
                        for (const type of TROOP_TYPES) {
                          const room = (selected[type] || 0) - sel[type];
                          if (room > max) { max = room; maxType = type; }
                        }
                        if (maxType) sel[maxType] += Math.min(overflow, max);
                      }
                      setSelected(sel);
                    }}
                    style={{
                      marginLeft: 'auto', flexShrink: 0,
                      background: 'rgba(239, 68, 68, 0.25)',
                      border: '1px solid rgba(239, 68, 68, 0.55)',
                      color: '#fecaca', fontSize: 11, fontWeight: 700,
                      padding: '4px 8px', borderRadius: 6, cursor: 'pointer',
                    }}
                  >
                    ✂ {(t('battle.deployCapTrim') || t('bsx.deployCapTrim'))}
                  </button>
                </div>
              )}
              </>)}

              {scoutData && !kingMode && (
                <ScoutCardBoundary
                  key={scoutData.id || 'scout'}
                  targetId={scoutData.id}
                  message={t('bsx.scoutErrMsg')}
                  retryLabel={t('bsx.scoutErrRetry')}
                  onCaught={() => { clearScout(getTelegramId()).catch(() => {}); }}
                  onRetry={() => { setError(null); handleScout(); }}
                >
                <div className="battle-scout-card">
                  <div className="battle-scout-card__header">
                    <span className="battle-scout-card__icon">🔍</span>
                    <span className="battle-scout-card__title">{t('battle.scoutTarget')}</span>
                    {!scoutData.isBot && <span className="battle-scout-card__pvp">⚔️ PvP</span>}
                  </div>
                  <div className="battle-scout-card__body">
                    <div className="battle-scout-card__name" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {scoutData.avatarUrl ? (
                        (scoutData.eliteFrame || scoutData.shieldFrame) ? (
                          <span className={`elite-frame${scoutData.shieldFrame && !scoutData.eliteFrame ? ' elite-frame--silver' : ''}`} style={{ marginRight: 2 }}>
                            <img src={scoutData.avatarUrl} alt="" style={{ width: 26, height: 26, objectFit: 'cover' }} />
                          </span>
                        ) : (
                          <img src={scoutData.avatarUrl} alt="" style={{ width: 26, height: 26, objectFit: 'cover', borderRadius: '50%', border: '1px solid rgba(255,255,255,0.25)' }} />
                        )
                      ) : (scoutData.eliteFrame || scoutData.shieldFrame) ? (
                        // Sword/shield-holder (NFT Relikt) who never uploaded a photo — still
                        // wear the gold/silver ring, around the town-hall icon, so scouts see
                        // the marker even without an avatar (e.g. @Kylagin / Дрон).
                        <span className={`elite-frame${scoutData.shieldFrame && !scoutData.eliteFrame ? ' elite-frame--silver' : ''}`} style={{ marginRight: 2 }}>
                          <GameIcon icon={scoutData.thIcon} size={22} />
                        </span>
                      ) : (
                        <GameIcon icon={scoutData.thIcon} size={20} />
                      )}
                      {(scoutData.clanTag || scoutData.clanName) && (
                        <span className="battle-scout-card__clan" title={scoutData.clanName || ''}>
                          [{scoutData.clanTag || scoutData.clanName}]
                        </span>
                      )}
                      {' '}{scoutData.username}
                    </div>
                    {/* Лига цели (Olegka 2026-08-20): цвет по радуге + название лиги. */}
                    {scoutData.leagueName && (
                      <div
                        className="battle-scout-card__league"
                        style={{
                          color: scoutData.leagueColor || '#8bb8d8',
                          borderColor: scoutData.leagueColor || 'rgba(255,255,255,0.25)',
                          background: `${scoutData.leagueColor || '#8bb8d8'}22`,
                        }}
                      >
                        {scoutData.leagueIcon} {scoutData.leagueName}
                      </div>
                    )}
                    {scoutData.nftSwordUrl && (
                      <div className="battle-scout-card__sword">
                        <img className="battle-scout-card__sword-img" src={scoutData.nftSwordUrl} alt="" />
                        <span className="battle-scout-card__sword-label">
                          🗡️ {t('battle.scoutSword') || t('bsx.scoutSword')}
                          <small>{t('battle.scoutSwordDesc') || t('bsx.scoutSwordDesc')}</small>
                        </span>
                      </div>
                    )}
                    {scoutData.shieldFrame && (
                      <div className="battle-scout-card__sword battle-scout-card__shield">
                        {scoutData.nftShieldUrl && <img className="battle-scout-card__sword-img" src={scoutData.nftShieldUrl} alt="" />}
                        <span className="battle-scout-card__sword-label">
                          🛡️ {t('bsx.scoutShield')}
                          <small>{t('bsx.scoutShieldDesc')}</small>
                        </span>
                      </div>
                    )}
                    {/* Скинбокс (Olegka 2026-08-27): косметический скин — только
                        картинка/статус, в бою НИЧЕГО не значит. */}
                    {scoutData.skinUrl && (
                      <div className="battle-scout-card__sword battle-scout-card__skin">
                        <img className="battle-scout-card__sword-img" src={scoutData.skinUrl} alt="" />
                        <span className="battle-scout-card__sword-label">
                          🎭 {t('bsx.scoutSkin')}
                          <small>{t('bsx.scoutSkinDesc')}</small>
                        </span>
                      </div>
                    )}
                    {/* Белый флаг (Олег 2026-08-17): заброшенное королевство —
                        открыто для грабежа, гарнизон выйдет навстречу в обороне. */}
                    {scoutData.whiteFlag && (
                      <div className="battle-scout-card__whiteflag">
                        🏳️ {t('bsx.scoutWhiteFlag')}
                      </div>
                    )}
                    {/* Меч NFT Relikt (Олег 2026-08-17): владельцу меча видно, кто под
                        куполом/защитой (меч пробивает), а кто открыт для обычной атаки. */}
                    {scoutData.scouterHasSword && !scoutData.isBot && (
                      <div className={`battle-scout-card__dome-status${scoutData.underShield ? ' battle-scout-card__dome-status--shielded' : ' battle-scout-card__dome-status--open'}`}>
                        {scoutData.underShield
                          ? <span>🛡️ {t('bsx.scoutUnderDome')}</span>
                          : <span>🟢 {t('bsx.scoutNoDome')}</span>}
                      </div>
                    )}
                    <div className="battle-scout-card__stats">
                      <span>⚡ {formatNumber(scoutData.effectivePower || scoutData.power)}</span>
                      {scoutData.fortressLevel > 0 && <span>🏰 {t('common.level')}{scoutData.fortressLevel} (+{scoutData.fortressBonus}%)</span>}
                      <span>🏛️ {t('common.level')}{scoutData.thLevel}</span>
                      <span>🗡️ {scoutData.totalTroops}</span>
                    </div>
                    {(() => {
                      // Oleg 2026-08-12: наглядное сравнение «моя сила vs сила
                      // противника» — сразу видно, имеет ли смысл нападать.
                      const enemyPower = Math.max(0, Math.round(scoutData.effectivePower || scoutData.power || 0));
                      // Oleg 2026-08-12: шкала «Ваша сила» ДИНАМИЧНА — она должна
                      // показывать силу ИМЕННО отправляемого отряда, а не всей армии.
                      // 100% войск → полная сила (3.1M), 25% → четверть и т.д.
                      // Масштабируем по доле отправляемых войск (как и на сервере:
                      // и армейская, и донат/GRAM-сила боя множатся на deployFraction).
                      const fullMyPower = Math.max(0, Math.round(scoutData.myPower || 0));
                      const totalOwned = TROOP_TYPES.reduce((s, ty) => s + (troops?.[ty] || 0), 0);
                      const deployFrac = totalOwned > 0 ? Math.min(1, totalSelected / totalOwned) : 0;
                      const rawMyPower = Math.round(fullMyPower * deployFrac);
                      // Контра решает исход (сервер: effAtk = сила x counterAdv). Полоса силы
                      // ДОЛЖНА это учитывать — иначе «126% вы сильнее» врёт при жёсткой контре
                      // (Дрон 2026-09-02: катапульты в 89% конницы = 20.2M сырья → ~8M эффективных → проигрыш).
                      // Дрон 12.12: при формуле v2 старая матрица давала ×3 («123.8 + 200% = 247.6»), а бой
                      // решает R из v2 (контра ≈ ±5%). Тогда полоса = R × доля войск, множитель = контра v2.
                      const f2 = scoutData.v2Forecast;
                      const v2Counter = f2 && scoutData.counterInfo && scoutData.counterInfo.v2 ? Number(scoutData.counterInfo.adv) || 1 : 1;
                      const counterAdv = f2 ? v2Counter : (!scoutData.isBot ? calcCounterAdv(pick, scoutData.troopMix, counterMatrix) : 1);
                      const ratio = f2 ? Math.min(99, (Number(f2.ratio) || 0) * deployFrac) : Math.round(rawMyPower * counterAdv) / Math.max(1, enemyPower); // >1 = эффективно сильнее (с учётом контры)
                      const myPower = f2 ? Math.round(enemyPower * ratio) : Math.round(rawMyPower * counterAdv);
                      const pct = Math.round(ratio * 100);
                      let color, verdict;
                      if (ratio >= 1.15) { color = '#4caf50'; verdict = t('battle.scoutVerdictStronger'); }
                      else if (ratio >= 0.85) { color = '#ff9800'; verdict = t('battle.scoutVerdictEven'); }
                      else if (ratio >= 0.5) { color = '#f44336'; verdict = t('battle.scoutVerdictWeaker'); }
                      else { color = '#d32f2f'; verdict = t('battle.scoutVerdictMuchWeaker'); }
                      return (
                        <div className="battle-scout-card__power-cmp" style={{
                          background: 'rgba(0,0,0,0.22)', borderRadius: 10, padding: '9px 12px', margin: '8px 0 2px',
                          border: `1px solid ${color}55`,
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                            <span style={{ fontSize: 13, color: '#ff9e6b', fontWeight: 700 }}>⚔️ {t('battle.scoutEnemyPower')}</span>
                            <span style={{ fontSize: 16, fontWeight: 800, color: '#ffd166' }}>{formatNumber(enemyPower)}</span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                            <span style={{ fontSize: 13, color: '#7cb3ff', fontWeight: 700 }}>🛡️ {t('battle.scoutMyPower')}</span>
                            <span style={{ fontSize: 16, fontWeight: 800, color }}>
                              {formatNumber(myPower)}
                              {counterAdv < 0.97 && <span style={{ fontSize: 11, fontWeight: 700, color: '#f0a0a0', marginLeft: 5 }}>×{counterAdv.toFixed(2)} 🛡</span>}
                              {counterAdv > 1.03 && <span style={{ fontSize: 11, fontWeight: 700, color: '#9dd29d', marginLeft: 5 }}>×{counterAdv.toFixed(2)} ⚔️</span>}
                            </span>
                          </div>
                          <div style={{ width: '100%', height: 8, background: 'rgba(255,255,255,0.08)', borderRadius: 4, overflow: 'hidden', marginBottom: 5 }}>
                            <div style={{ width: `${Math.min(100, pct)}%`, height: '100%', background: color, borderRadius: 4, transition: 'width 0.5s' }} />
                          </div>
                          <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color }}>
                            {verdict} · {pct}% {t('battle.scoutOfEnemyPower')}
                          </div>
                          {scoutData.v2Forecast && (() => {
                            // Прогноз формулы боя v2.1 (сервер): R за всю армию × доля отправляемых войск.
                            const tt = (k, d) => { const v = t(k); return v && v !== k ? v : d; };
                            const f = scoutData.v2Forecast;
                            const r = (Number(f.ratio) || 0) * deployFrac;
                            const w = r > f.win ? 'win' : r < f.lose ? 'lose' : 'grey';
                            const c = w === 'win' ? '#4caf50' : w === 'lose' ? '#f44336' : '#ff9800';
                            const label = w === 'win' ? tt('battle.forecastWin', trx("победа")) : w === 'lose' ? tt('battle.forecastLose', trx("поражение")) : tt('battle.forecastGrey', trx("серая зона — решит симуляция"));
                            return (
                              <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: c, marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                                📐 {tt('battle.forecast', trx("Формула боя"))}: R = {r >= 99 ? '∞' : r.toFixed(2)} · {label}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}
                    {(scoutData.heroDefBonus > 0 || scoutData.researchDefBonus > 0 || scoutData.clanDefBonus > 0 || scoutData.garrisonedArchers > 0 || scoutData.garrisonedCatapults > 0) && (
                      <div className="battle-scout-card__stats battle-scout-card__stats--sub">
                        {scoutData.heroDefBonus > 0 && <span title={t('bsx.tipHeroDef')}>🦸 +{scoutData.heroDefBonus}%</span>}
                        {scoutData.researchDefBonus > 0 && <span title={t('bsx.tipResearchDef')}>🔬 +{scoutData.researchDefBonus}%</span>}
                        {scoutData.clanDefBonus > 0 && <span title={t('bsx.tipClanDef')}>🛡️ +{scoutData.clanDefBonus}%</span>}
                        {scoutData.garrisonedArchers > 0 && <span title={t('bsx.tipGarrisonArchers')}>🏹 {scoutData.garrisonedArchers}</span>}
                        {scoutData.garrisonedCatapults > 0 && <span title={t('bsx.tipGarrisonCatapults')}>🎯 {scoutData.garrisonedCatapults}</span>}
                      </div>
                    )}
                    <EnemyArmyMix
                      mix={scoutData.troopMix}
                      totalTroops={scoutData.totalTroops}
                      troopConfig={troopConfig}
                      counterMatrix={counterMatrix}
                      t={t}
                    />
                    {scoutData.counterInfo && !scoutData.isBot && (
                      <CounterWarning ci={scoutData.counterInfo} troopConfig={troopConfig} t={t} />
                    )}
                    {scoutData.lootPreview && !scoutData.isBot && (() => {
                      // 2026-05-20: previously rendered ALL 4 res keys even when
                      // lootPreview[r] === 0, which produced an ugly "❓0 ❓0 ❓0 ❓0"
                      // row (ResIcon used to take `type` instead of `res`, so the
                      // icon itself fell back to ❓ — both bugs reported on the
                      // same screenshot). Now: filter zero/missing, and hide the
                      // whole loot block if nothing remains.
                      const visible = ['gold', 'food', 'wood', 'ore']
                        .filter(r => Number(scoutData.lootPreview[r]) > 0);
                      const tonLoot = Number(scoutData.lootPreview.tons) || 0;
                      if (visible.length === 0 && tonLoot <= 0) return null;
                      return (
                        <div className="battle-scout-card__loot">
                          <span className="battle-scout-card__loot-title">{t('battle.scoutLoot')}</span>
                          <div className="battle-scout-card__loot-row">
                            {visible.map(r => (
                              <span key={r}><ResIcon res={r} size={14} /> {formatNumber(scoutData.lootPreview[r])}</span>
                            ))}
                            {tonLoot > 0 && (
                              <span>💎 {tonLoot.toFixed(3)} GRAM</span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  <div className="battle-scout-card__actions">
                    <button className="battle-btn-primary" disabled={totalSelected === 0 || loading} onClick={() => handleStart(false)}>
                      {loading ? t('battle.searchEnemy') : `⚔️ ${t('battle.attackTarget')}`}
                    </button>
                    <button className="battle-scout-card__skip" disabled={scoutPos <= 0} onClick={scoutGoPrev}>
                      ⬅️ {t('battle.scoutPrev')}
                    </button>
                    <button className="battle-scout-card__skip" disabled={scouting || (scoutPos >= scoutHistory.length - 1 && scoutInfo && scoutInfo.tickets <= 0)} onClick={scoutGoNext}>
                      {scouting ? '...' : `${scoutPos < scoutHistory.length - 1 ? '➡️' : '🔄'} ${t('battle.scoutNext')}`}
                      {scoutInfo && scoutPos >= scoutHistory.length - 1 && <span style={{opacity:0.7, fontSize:11}}> ({scoutInfo.tickets}/{scoutInfo.max})</span>}
                    </button>
                    <button className="battle-scout-card__skip" onClick={() => { setScoutData(null); setScoutHistory([]); setScoutPos(-1); setError(null); clearScout(getTelegramId()).catch(() => {}); }}>
                      ✕ {t('common.cancel')}
                    </button>
                  </div>
                </div>
                </ScoutCardBoundary>
              )}

              {!scoutData && !kingMode && (
                <div className="battle-actions">
                  <button className="battle-btn-primary" disabled={totalSelected === 0 || loading} onClick={() => handleStart(false)}>
                    {loading ? t('battle.searchEnemy') : t('battle.goFight', { n: totalSelected })}
                  </button>
                  <button className="battle-scout-btn" disabled={totalSelected === 0 || scouting || (scoutInfo && scoutInfo.tickets <= 0)} onClick={handleScout}>
                    {scouting ? '...' : `🔍 ${t('battle.scoutBtn')}`}
                    {scoutInfo && <span className="battle-scout-btn__count"> ({scoutInfo.tickets}/{scoutInfo.max})</span>}
                  </button>
                  {scoutCountdown && scoutInfo?.tickets < scoutInfo?.max && (
                    <div style={{textAlign:'center', fontSize:12, color:'#fbbf24', marginTop:4, opacity:0.85}}>
                      {t('battle.scoutNextIn', { time: scoutCountdown })}
                    </div>
                  )}
                  <button
                    className="battle-scout-btn"
                    style={{ background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5' }}
                    onClick={() => { loadOffenders(); setShowOffenders(true); }}
                  >
                    🗡️ {t('battle.offendersBtn') || t('bsx.offendersTitle')}
                    <span className="battle-scout-btn__count"> ({offenders.length})</span>
                  </button>
                </div>
              )}

              {showOffenders && (
                <OffendersDialog
                  offenders={offenders}
                  myPower={myPower}
                  prices={revengePrices}
                  troopConfig={troopConfig}
                  goldNow={Math.floor(Number(resources?.gold) || 0)}
                  tonNow={Number(tons ?? resources?.tons) || 0}
                  totalSelected={totalSelected}
                  onRevenge={handleRevenge}
                  onClose={() => setShowOffenders(false)}
                  t={t}
                />
              )}

              {kingMode && (
                <div className="battle-actions">
                  <button className="battle-btn-primary" disabled={totalSelected === 0 || loading} onClick={() => handleStart(false)}
                    style={{ background: 'linear-gradient(135deg, #b8860b, #daa520)', fontSize: 16 }}>
                    {loading ? '...' : `👑 ${t('king.attackNow')} (${totalSelected})`}
                  </button>
                </div>
              )}

              {loading && (
                <div className="battle-loading-overlay">
                  <div className="battle-loading-spinner" />
                  <div className="battle-loading-text">{t('battle.searching')}</div>
                </div>
              )}
              {error && <div className="battle-error">{error}</div>}
              {showDomeWarning && domeData && (
                <DomeWarningDialog
                  dome={domeData}
                  onConfirm={() => { setShowDomeWarning(false); handleStart(true, false, startOptsRef.current || {}); }}
                  onCancel={() => setShowDomeWarning(false)}
                />
              )}
              {extraBuyOpen && atkInfo?.extraNextPrice != null && (
                <BuyExtraAttackDialog
                  attackInfo={atkInfo}
                  goldNow={Math.floor(Number(resources?.gold) || 0)}
                  onConfirm={() => { setExtraBuyOpen(false); handleStart(false, true); }}
                  onCancel={() => setExtraBuyOpen(false)}
                  onGoToMarket={onGoToMarket}
                  onRefresh={refreshExtraBuyBalance}
                  refreshing={extraBuyRefreshing}
                />
              )}
              {captcha && (
                <CaptchaDialog
                  captcha={captcha}
                  busy={captchaBusy}
                  error={captchaError}
                  onPick={handleCaptchaPick}
                  onCancel={() => { setCaptcha(null); setCaptchaArgs(null); }}
                  t={t}
                />
              )}
            </div>
          </>
        )}

        {phase === 'prebattle' && battleData && valleyMode && !kingMode && !spectatorMode && (
          <ValleyFight battleData={battleData} targetId={valleyTidRef.current} scout={foeScoutRef.current && foeScoutRef.current.id === valleyTidRef.current ? foeScoutRef.current : null} attackInfo={atkInfo} onFinished={handleBattleFinished} onLiveFinal={handleLiveFinal} onNext={autoMode ? handleNextFoe : undefined} />
        )}
        {phase === 'prebattle' && battleData && !(valleyMode && !kingMode && !spectatorMode) && (
          <PreBattleScreen battleData={battleData} onDone={handlePrebattleDone} spectatorMode={spectatorMode} />
        )}

        {phase === 'battle' && battleData && battleData.garrisonSurrender && !spectatorMode && (
          <GarrisonSurrenderScene battleData={battleData} onFinished={handleBattleFinished} winterActive={winterActive} />
        )}

        {phase === 'battle' && battleData && !(battleData.garrisonSurrender && !spectatorMode) && (
          <>
            {spectatorMode && (
              <div style={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', zIndex: 30, background: 'rgba(218,165,32,0.2)', border: '1px solid rgba(218,165,32,0.4)', borderRadius: 8, padding: '4px 14px', color: '#ffd700', fontSize: 12, fontWeight: 700 }}>
                👁️ {t('king.spectating')}
              </div>
            )}
            <BattleArena battleData={battleData} speed={speed} paused={paused} onFinished={spectatorMode ? () => setPhase('result') : handleBattleFinished} onBaseDamage={handleBaseDamage} winterActive={winterActive} />
            <BattleControlsBar speed={speed} onSpeedChange={handleSpeedChange} paused={paused} onPause={() => setPaused(p => !p)} onEndBattle={spectatorMode ? onClose : handleEndBattle} />
            {!spectatorMode && showQuit && <QuitDialog currentLoss={{}} maxResourceLoss={battleData.maxResourceLoss || {}} baseDmgPct={quitDmgPct} onConfirm={handleConfirmQuit} onCancel={handleCancelQuit} />}
          </>
        )}

        {phase === 'result' && battleData && spectatorMode && (
          <SpectatorResult battleData={battleData} onClose={onClose} />
        )}
        {phase === 'result' && battleData && !spectatorMode && (
          <BattleResult battleData={battleData} troopConfig={battleData.troopConfig || troopConfig} onClose={onClose} onReload={onReload} onRepair={onRepair} onReturnToPvP={kingMode ? null : handleContinueFight} />
        )}
        </BattleScreenBoundary>
      </div>
      {showStats && (
        <BattleStatsPanel troopConfig={troopConfig} onClose={() => setShowStats(false)} />
      )}
    </div>
  );
}
