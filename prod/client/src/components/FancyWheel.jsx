import { useEffect, useMemo, useRef } from 'react';
import { isImageUrl } from './GameIcon';
import { playSound } from '../utils/sound';

// ═══════════════════════════════════════
//  FANCY WHEEL (Flow-арт, Олег 2026-12-19)
//  Ширина клина = реальный шанс (с минимумом, чтобы подпись влезла);
//  редкие призы (< 1.5%) собраны в один «Сундук удачи». Шансы на сервере
//  не меняются — только рисунок. Откат: FairPanel.jsx.bak-fairwheel-20261219.
// ═══════════════════════════════════════

const FW_MIN_DEG = 20;
const FW_CHEST_MIN_DEG = 28;
const FW_RARE_SHARE = 0.015;
const FW_R = 83; // радиус клиньев в viewBox -100..100 (внутренний край обода 0.817)
const FW_ASSET = '/assets/fair/';

export function fancyWheelGeometry(sectors) {
  const list = sectors || [];
  const total = list.reduce((s, x) => s + Math.max(0, x.weight || 0), 0) || 1;
  const isRare = (s) => !(s.weight > 0) || (s.weight / total) < FW_RARE_SHARE || s.grandPrize || s.isGift;
  const rareIdx = list.map((s, i) => (isRare(s) ? i : -1)).filter(i => i >= 0);
  const groupRare = rareIdx.length >= 2;
  const wedges = [];
  list.forEach((s, i) => {
    if (groupRare && isRare(s)) {
      if (i === rareIdx[0]) wedges.push({ key: 'chest', chest: true, idx: rareIdx, share: rareIdx.reduce((a, j) => a + Math.max(0, list[j].weight || 0), 0) / total, sector: s });
      return;
    }
    wedges.push({ key: s.id || String(i), idx: [i], share: Math.max(0, s.weight || 0) / total, sector: s });
  });
  let deg = wedges.map(w => Math.max(w.chest ? FW_CHEST_MIN_DEG : FW_MIN_DEG, w.share * 360));
  const k = 360 / deg.reduce((a, b) => a + b, 0);
  deg = deg.map(d => d * k);
  let a = 0;
  const byIndex = {};
  wedges.forEach((w, n) => {
    w.start = a; w.end = a + deg[n]; w.mid = a + deg[n] / 2; a = w.end;
    w.idx.forEach(i => { byIndex[i] = w; });
  });
  return { wedges, byIndex };
}

function fwShort(s) {
  const r = s.reward || {};
  if (r.type === 'resource' || r.type === 'tons' || r.type === 'basiliskEggs') return String(r.amount ?? '');
  if (r.type === 'paidSpin' || r.type === 'freeSpin') return `+${r.amount}`;
  const m = String(s.label || '').match(/[\d.]+/);
  return m ? m[0] : '';
}

// Тёплая «ярмарочная» палитра поверх цветов сервера (только рисунок).
const FW_RES_COLORS = { gold: ['#e3aa36', '#c98f22'], wood: ['#6fa83a'], food: ['#dc7130'], ore: ['#5a86b0'] };
function fwColor(s, n) {
  const r = s.reward || {};
  if (r.type === 'resource' && FW_RES_COLORS[r.resource]) {
    const list = FW_RES_COLORS[r.resource];
    return list[n % list.length];
  }
  if (r.type === 'paidSpin' || r.type === 'freeSpin') return '#2f9a62';
  if (r.type === 'artifact') return r.rarity === 'common' ? '#8c78b0' : '#7448b8';
  return s.color || '#888';
}

const fwPt = (deg, r) => {
  const t = (deg * Math.PI) / 180;
  return [r * Math.sin(t), -r * Math.cos(t)];
};

export default function FancyWheelVisual({ sectors, spinning, rotation, duration = 4000, showWin }) {
  const geo = useMemo(() => fancyWheelGeometry(sectors), [sectors]);
  const wheelRef = useRef(null);
  const ptrRef = useRef(null);
  useEffect(() => {
    if (!spinning) return undefined;
    let last = -1; let lastT = 0;
    const tg = window.Telegram?.WebApp?.HapticFeedback;
    const loop = () => {
      const now = Date.now();
      const el = wheelRef.current;
      if (el) {
        const m = getComputedStyle(el).transform;
        let rot = 0;
        if (m && m !== 'none') {
          const v = m.match(/matrix\(([^)]+)\)/);
          if (v) { const [ma, mb] = v[1].split(',').map(Number); rot = (Math.atan2(mb, ma) * 180) / Math.PI; }
        }
        const under = ((360 - rot) % 360 + 360) % 360;
        const w = geo.wedges.findIndex(x => under >= x.start && under < x.end);
        if (w !== last) {
          if (last !== -1 && now - lastT > 45) {
            lastT = now;
            playSound('tick');
            try { tg?.impactOccurred?.('light'); } catch { /* no haptics */ }
            ptrRef.current?.animate?.(
              [{ transform: 'translateX(-50%) rotate(0deg)' }, { transform: 'translateX(-50%) rotate(-14deg)' }, { transform: 'translateX(-50%) rotate(0deg)' }],
              { duration: 160, easing: 'ease-out' },
            );
          }
          last = w;
        }
      }
    };
    // таймер, а не rAF: в свёрнутых/фоновых WebView rAF может не идти
    const timer = setInterval(loop, 25);
    return () => clearInterval(timer);
  }, [spinning, geo]);

  const dur = (duration / 1000).toFixed(1);
  const cls = ['fw-scene'];
  if (spinning) cls.push('fw-scene--spinning');
  if (showWin) cls.push('fw-scene--win');
  return (
    <div className={cls.join(' ')}>
      <div className="fw-box">
        <img ref={ptrRef} className="fw-pointer" src={`${FW_ASSET}wheel-pointer.webp`} alt="" draggable="false" />
        <div
          ref={wheelRef}
          className="fw-wheel"
          style={{
            transform: `rotate(${rotation === 0 && geo.wedges[0] ? -geo.wedges[0].mid : rotation}deg)`,
            transition: spinning ? `transform ${dur}s cubic-bezier(0.12, 0.7, 0.18, 1)` : 'transform 0.6s ease',
          }}
        >
          <svg viewBox="-100 -100 200 200" className="fw-svg" aria-hidden="true">
            <defs>
              <radialGradient id="fwShade" cx="0" cy="0" r={FW_R} gradientUnits="userSpaceOnUse">
                <stop offset="0.2" stopColor="#fff6dc" stopOpacity="0.30" />
                <stop offset="0.6" stopColor="#000" stopOpacity="0" />
                <stop offset="1" stopColor="#1a0c02" stopOpacity="0.5" />
              </radialGradient>
              <radialGradient id="fwChest" cx="0" cy="0" r={FW_R} gradientUnits="userSpaceOnUse">
                <stop offset="0.3" stopColor="#ff4fa3" />
                <stop offset="1" stopColor="#b0157a" />
              </radialGradient>
              <linearGradient id="fwGold" x1="0" y1="-1" x2="0" y2="1">
                <stop offset="0" stopColor="#fff3b0" />
                <stop offset="0.5" stopColor="#f2c445" />
                <stop offset="1" stopColor="#a8701a" />
              </linearGradient>
              <pattern id="fwWood" patternUnits="userSpaceOnUse" x="-100" y="-100" width="100" height="100">
                <image href={`${FW_ASSET}wheel-wood.webp`} width="100" height="100" preserveAspectRatio="none" />
              </pattern>
            </defs>
            {geo.wedges.map((w, n) => {
              const [x0, y0] = fwPt(w.start, FW_R);
              const [x1, y1] = fwPt(w.end, FW_R);
              const large = w.end - w.start > 180 ? 1 : 0;
              return (
                <path key={w.key} d={`M0 0 L${x0.toFixed(2)} ${y0.toFixed(2)} A${FW_R} ${FW_R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`}
                  fill={w.chest ? 'url(#fwChest)' : fwColor(w.sector, n)}
                  className={w.chest ? 'fw-chest' : undefined} />
              );
            })}
            <circle r={FW_R} fill="url(#fwWood)" style={{ mixBlendMode: 'multiply' }} />
            <circle r={FW_R} fill="#5a3a1a" opacity="0.05" />
            <circle r={FW_R} fill="url(#fwShade)" />
            {geo.wedges.map((w) => {
              const [x0, y0] = fwPt(w.start, FW_R);
              return <line key={`s-${w.key}`} x1="0" y1="0" x2={x0.toFixed(2)} y2={y0.toFixed(2)} stroke="#e8c468" strokeWidth="1.6" />;
            })}
            {geo.wedges.filter(w => w.chest).map((w) => {
              const [x0, y0] = fwPt(w.start + 0.6, FW_R - 1.2);
              const [x1, y1] = fwPt(w.end - 0.6, FW_R - 1.2);
              return (
                <path key="chest-glow" className="fw-chest-edge" fill="none" stroke="#ffd95a" strokeWidth="2.2" strokeLinejoin="round"
                  d={`M0 0 L${x0.toFixed(2)} ${y0.toFixed(2)} A${FW_R - 1.2} ${FW_R - 1.2} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`} />
              );
            })}
            {geo.wedges.map((w) => {
              const flip = w.mid > 180;
              const icon = w.sector.icon;
              const img = !w.chest && isImageUrl(icon);
              const text = w.chest ? '' : fwShort(w.sector);
              return (
                <g key={`l-${w.key}`} transform={`rotate(${w.mid.toFixed(2)})`}>
                  {w.chest ? (
                    <g className="fw-chest-star" transform={`translate(0 -58) rotate(${(-w.mid).toFixed(2)})`}>
                      <image href={`${FW_ASSET}wheel-chest.webp`} x="-14.5" y="-14" width="29" height="28" />
                    </g>
                  ) : (
                    <>
                      {img
                        ? (() => { const sz = Math.min(28, (w.end - w.start) * Math.PI / 180 * 65 * 0.9); const cy = (w.end - w.start) < 24 ? 65 : 60; return <image href={icon} x={-sz / 2} y={-cy - sz / 2} width={sz} height={sz} />; })()
                        : <text y="-68" textAnchor="middle" dominantBaseline="central" className="fw-emoji">{icon}</text>}
                      {text && (
                        <text transform={`translate(0 ${(w.end - w.start) < 24 ? -42 : -36}) rotate(${flip ? 90 : -90})`} textAnchor="middle" dominantBaseline="central"
                          className={`fw-label${(w.end - w.start) < 24 ? ' fw-label--sm' : ''}`}>{text}</text>
                      )}
                    </>
                  )}
                </g>
              );
            })}
          </svg>
          <img className="fw-rim" src={`${FW_ASSET}wheel-rim.webp`} alt="" draggable="false" />
        </div>
        <img className="fw-hub" src={`${FW_ASSET}wheel-hub.webp`} alt="" draggable="false" />
        {showWin && <div className="pw-confetti" aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => <span key={i} className="pw-confetti__piece" style={{ '--i': i }} />)}
        </div>}
      </div>
    </div>
  );
}

