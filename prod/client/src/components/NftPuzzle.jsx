// Головоломка перед минтом NFT-скина (Олег 14.12.2026). Сервер: server/nft-puzzles.js — ответ знает и проверяет только он.
// Лёд: шар покрыт инеем → держать палец 5 с → лучи снежинки вспыхивают → нажать их в том же порядке.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './nft-puzzle.css';

const TXT = {
  ru: { solve: 'Разгадать головоломку', need: 'Минт открывается после головоломки.', soon: 'Головоломка этого скина ещё не открылась, минт пока закрыт.', vid: 'Хотите минтить NFT — смотрите видео.', watch: 'Смотреть видео',
    h: 'Не бей. Согрей.', look: 'Смотри…', tap: 'Теперь ты', again: 'Показать ещё раз', wrong: 'Лёд тебя не узнал.', wait: 'Шар замёрз. Подожди {t}', win: 'Лёд открылся', later: 'Позже', err: 'Нет связи, попробуй ещё раз' },
  en: { solve: 'Solve the puzzle', need: 'Minting opens after a puzzle.', soon: 'The puzzle for this skin is not open yet, so minting is closed for now.', vid: 'Want to mint NFTs? Watch the videos.', watch: 'Watch videos',
    h: 'Don’t hit it. Warm it.', look: 'Watch…', tap: 'Your turn', again: 'Show again', wrong: 'The ice did not recognise you.', wait: 'The ball froze over. Wait {t}', win: 'The ice has opened', later: 'Later', err: 'No connection, try again' },
  uk: { solve: 'Розгадати головоломку', need: 'Мінт відкривається після головоломки.', soon: 'Головоломка цього скіна ще не відкрилася, мінт поки закрито.', vid: 'Хочете мінтити NFT — дивіться відео.', watch: 'Дивитися відео',
    h: 'Не бий. Зігрій.', look: 'Дивись…', tap: 'Тепер ти', again: 'Показати ще раз', wrong: 'Лід тебе не впізнав.', wait: 'Куля замерзла. Зачекай {t}', win: 'Лід відкрився', later: 'Пізніше', err: 'Немає зв’язку, спробуй ще раз' },
  es: { solve: 'Resolver el acertijo', need: 'La acuñación se abre tras un acertijo.', soon: 'El acertijo de esta skin aún no está abierto; por ahora no se puede acuñar.', vid: '¿Quieres acuñar NFT? Mira los vídeos.', watch: 'Ver vídeos',
    h: 'No la golpees. Caliéntala.', look: 'Mira…', tap: 'Tu turno', again: 'Mostrar otra vez', wrong: 'El hielo no te ha reconocido.', wait: 'La bola se ha helado. Espera {t}', win: 'El hielo se ha abierto', later: 'Más tarde', err: 'Sin conexión, inténtalo de nuevo' },
  pt: { solve: 'Resolver o enigma', need: 'A cunhagem abre depois de um enigma.', soon: 'O enigma desta skin ainda não abriu; a cunhagem está fechada por enquanto.', vid: 'Quer cunhar NFT? Assista aos vídeos.', watch: 'Ver vídeos',
    h: 'Não bata. Aqueça.', look: 'Observe…', tap: 'Sua vez', again: 'Mostrar de novo', wrong: 'O gelo não reconheceu você.', wait: 'A bola congelou. Espere {t}', win: 'O gelo se abriu', later: 'Depois', err: 'Sem conexão, tente de novo' },
  tr: { solve: 'Bulmacayı çöz', need: 'NFT basımı bulmacadan sonra açılır.', soon: 'Bu görünümün bulmacası henüz açılmadı, basım şimdilik kapalı.', vid: 'NFT basmak ister misiniz? Videoları izleyin.', watch: 'Videoları izle',
    h: 'Vurma. Isıt.', look: 'İzle…', tap: 'Sıra sende', again: 'Tekrar göster', wrong: 'Buz seni tanımadı.', wait: 'Top dondu. Bekle: {t}', win: 'Buz açıldı', later: 'Sonra', err: 'Bağlantı yok, tekrar dene' },
  ar: { solve: 'حلّ اللغز', need: 'يُفتح السكّ بعد حلّ اللغز.', soon: 'لغز هذا المظهر لم يُفتح بعد، والسكّ مغلق حاليًا.', vid: 'تريد سكّ NFT؟ شاهد الفيديوهات.', watch: 'شاهد الفيديوهات',
    h: 'لا تضرب. دفّئ.', look: 'انظر…', tap: 'دورك الآن', again: 'أعد العرض', wrong: 'لم يتعرّف عليك الجليد.', wait: 'تجمّدت الكرة. انتظر {t}', win: 'انفتح الجليد', later: 'لاحقًا', err: 'لا يوجد اتصال، حاول مجددًا' },
};
const HOLD_MS = 5000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const buzz = (k) => { try { const h = window.Telegram?.WebApp?.HapticFeedback; if (k === 'ok' || k === 'bad') h?.notificationOccurred(k === 'ok' ? 'success' : 'error'); else h?.impactOccurred(k); } catch { /* */ } };
async function call(body) {
  const h = { 'Content-Type': 'application/json' }; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
  const r = await fetch('/api/nft-mint/puzzle', { method: 'POST', headers: h, cache: 'no-store', body: JSON.stringify(body) });
  return r.json();
}
const openVideos = () => {
  const url = 'https://www.youtube.com/@MarinaSwim';
  try { if (window.Telegram?.WebApp?.openLink) { window.Telegram.WebApp.openLink(url); return; } } catch { /* */ }
  window.open(url, '_blank', 'noopener');
};

/** Вместо кнопки «Сделать NFT»: решена — обычная кнопка минта, нет — вход в головоломку. */
export default function MintGate({ skin, lang, mintLabel, onMint }) {
  const T = TXT[lang] || TXT.en;
  const [st, setSt] = useState(null);
  const [play, setPlay] = useState(false);
  const load = useCallback(() => { setSt(null); call({ skin, op: 'state' }).then((j) => setSt(j && j.ok ? j : { fail: true })).catch(() => setSt({ fail: true })); }, [skin]);
  useEffect(load, [load]);
  if (!st) return <small>…</small>;
  if (st.fail) return <button type="button" className="tp-mint-go" onClick={load}>{T.err}</button>;
  const game = play && createPortal(<IcePuzzle T={T} lang={lang} mintLabel={mintLabel} onMint={onMint} onSolved={() => setSt({ ok: true, ready: true, solved: true })} onClose={() => setPlay(false)} />, document.body);
  return ( // game всегда на одном месте дерева, иначе финальный экран пересоздаётся
    <>
      {st.solved && <button type="button" className="tp-mint-go" onClick={onMint}>{mintLabel}</button>}
      {!st.solved && <small className="tp-mint-need">🔒 {st.ready ? T.need : T.soon}</small>}
      {!st.solved && st.ready && <button type="button" className="tp-mint-go" onClick={() => { buzz('medium'); setPlay(true); }}>{T.solve}</button>}
      {!st.solved && <small>{T.vid}</small>}
      {!st.solved && <button type="button" className="npz-vid" onClick={openVideos}>▶ {T.watch}</button>}
      {game}
    </>
  );
}

// Снежинка нарисована на самом шаре (ball-0.webp): центр и длина луча сняты с картинки, 500×610.
const CX = 250, CY = 355, R = 135;
const pt = (i, r) => { const a = (i * 60 - 90) * Math.PI / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; };

function IcePuzzle({ T, lang, mintLabel, onMint, onSolved, onClose }) {
  const [phase, setPhase] = useState('cold'); // cold → show → tap → check | wrong | win
  const [warm, setWarm] = useState(0);
  const [lit, setLit] = useState(-1);
  const [picked, setPicked] = useState([]);
  const [msg, setMsg] = useState('');
  const [lock, setLock] = useState(0);
  const alive = useRef(true), rays = useRef(null), hold = useRef(null), warmRef = useRef(0), ph = useRef('cold'), started = useRef(null);
  ph.current = phase;
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancelAnimationFrame(hold.current?.raf); }; }, []);
  useEffect(() => {
    if (!lock) return undefined;
    const t = setInterval(() => setLock((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(t);
  }, [lock > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const freeze = () => { cancelAnimationFrame(hold.current?.raf); hold.current = null; started.current = null; warmRef.current = 0; setWarm(0); setPicked([]); setLit(-1); setPhase('cold'); };
  const isLocked = (j) => { if (j && j.error === 'locked') { setLock(j.wait); freeze(); return true; } return false; };

  const show = async () => {
    setPicked([]); setMsg(''); setPhase('show');
    await sleep(500);
    for (const i of rays.current) {
      if (!alive.current) return;
      setLit(i); buzz('light'); await sleep(620);
      setLit(-1); await sleep(230);
    }
    if (alive.current) setPhase('tap');
  };
  const melted = async () => {
    buzz('medium'); setPhase('show');
    try {
      const w = await started.current;
      if (!alive.current || isLocked(w)) return;
      if (w && w.solved) { win(); return; }
      let j = await call({ skin: 'ice', op: 'reveal' });
      if (j && j.error === 'cold') { await sleep(1200); j = await call({ skin: 'ice', op: 'reveal' }); } // медленная сеть
      if (!alive.current || isLocked(j)) return;
      if (j && j.solved) { win(); return; }
      if (!j || !j.ok) throw new Error('x');
      rays.current = j.rays; await show();
    } catch { if (alive.current) { setMsg(T.err); freeze(); } }
  };
  const tick = () => {
    const h = hold.current; if (!h || !alive.current) return;
    const now = performance.now(); const dt = now - h.t; h.t = now;
    const w = Math.max(0, Math.min(1, warmRef.current + (h.on ? dt / HOLD_MS : -dt / 2500)));
    warmRef.current = w; setWarm(w);
    if (w >= 1) { hold.current = null; melted(); return; }
    if (!h.on && w <= 0) { hold.current = null; return; }
    h.raf = requestAnimationFrame(tick);
  };
  const down = (e) => {
    if (ph.current !== 'cold' || lock) return;
    e.preventDefault(); setMsg('');
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ }
    if (warmRef.current === 0 || !started.current) { started.current = call({ skin: 'ice', op: 'warm' }).catch(() => null); started.current.then((j) => { if (alive.current) isLocked(j); }); }
    if (hold.current) { hold.current.on = true; return; }
    hold.current = { on: true, t: performance.now(), raf: 0 };
    hold.current.raf = requestAnimationFrame(tick);
  };
  const up = () => { if (hold.current) hold.current.on = false; };
  const win = () => { setPhase('win'); setMsg(''); buzz('ok'); onSolved(); };
  const pick = async (i) => {
    if (phase !== 'tap' || picked.includes(i)) return;
    buzz('light');
    const p = [...picked, i]; setPicked(p);
    if (p.length < rays.current.length) return;
    setPhase('check');
    try {
      const j = await call({ skin: 'ice', op: 'answer', answer: p });
      if (!alive.current) return;
      if (j && j.solved) { win(); return; }
      if (isLocked(j)) return;
      if (!j || j.error !== 'wrong') throw new Error('x');
      buzz('bad'); setPhase('wrong'); setMsg(T.wrong);
      await sleep(1500); if (!alive.current) return;
      if (j.wait) { setLock(j.wait); freeze(); setMsg(T.wrong); } else show();
    } catch { if (alive.current) { setMsg(T.err); setPicked([]); setPhase('tap'); } }
  };
  const glow = (i) => phase === 'win' || lit === i || picked.includes(i);
  const head = phase === 'win' ? T.win : phase === 'show' ? T.look : phase === 'tap' || phase === 'check' ? T.tap : T.h;
  return (
    <div className={`npz npz--${phase}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <button type="button" className="npz-x" aria-label={T.later} onClick={onClose}>✕</button>
      <b className="npz-h" aria-live="polite">{head}</b>
      <div className="npz-ball" style={{ '--m': phase === 'cold' ? warm : 1 }} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
        <img src="/assets/tapper/ball-0.webp" alt="" draggable={false} />
        <i className="npz-frost" />
        <i className="npz-heat" />
        <svg viewBox="0 0 500 610" className="npz-rays">
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const [x1, y1] = pt(i, 24), [x2, y2] = pt(i, R), [hx, hy] = pt(i, 104);
            const n = picked.indexOf(i);
            return (
              <g key={i} className={glow(i) ? 'on' : ''}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} /><circle className="npz-tip" cx={x2} cy={y2} r="13" />
                {n >= 0 && phase !== 'win' && <text x={pt(i, R + 34)[0]} y={pt(i, R + 34)[1] + 9} textAnchor="middle">{n + 1}</text>}
                <circle className="npz-hit" data-ray={i} cx={hx} cy={hy} r="52" onPointerDown={(e) => { if (phase === 'tap') { e.stopPropagation(); pick(i); } }} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="npz-foot">
        <span className="npz-msg">{lock > 0 ? T.wait.replace('{t}', mmss(lock)) : msg}</span>
        {phase === 'tap' && <button type="button" className="npz-vid" onClick={show}>↻ {T.again}</button>}
        {phase === 'win' && <><button type="button" className="tp-mint-go" onClick={onMint}>{mintLabel}</button><button type="button" className="tp-mint-later" onClick={onClose}>{T.later}</button></>}
      </div>
    </div>
  );
}
