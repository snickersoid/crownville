// Головоломка перед минтом NFT-скина (Олег 14.12.2026). Сервер: server/nft-puzzles.js — ответ знает и проверяет только он.
// Лёд: шар покрыт инеем → держать палец 5 с → лучи снежинки вспыхивают → нажать их в том же порядке.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './nft-puzzle.css';
import './nft-cyber.css'; // CYBERPUZ-2012
import './nft-zone.css'; // ZONEPUZ-2612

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

// Готика: тексты отдельно. Разгадку («в обратном порядке») здесь и в постах не писать.
const GOTH = {
  ru: { h: 'Кто-то смотрит', intro: 'Ты стоишь там, где стоял Эрик. Ему не открыли, а Марине открыли.', knock: 'Постучи в дверь', look: 'Смотри…', tap: 'Постучи в ответ', you: 'Ты постучал', clear: 'Стереть', send: 'Ответить', wrong: 'Тебе не открыли.', hint: 'С той стороны этот ряд выглядит иначе.', wait: 'Глаза закрылись. Подожди {t}', win: 'Дверь открыта' },
  en: { h: 'Someone is watching', intro: 'You stand where Erik stood. The door stayed shut for him, but it opened for Marina.', knock: 'Knock on the door', look: 'Watch…', tap: 'Knock back', you: 'You knocked', clear: 'Clear', send: 'Answer', wrong: 'The door stays shut.', hint: 'From the other side, this row looks different.', wait: 'The eyes have closed. Wait {t}', win: 'The door is open' },
  uk: { h: 'Хтось дивиться', intro: 'Ти стоїш там, де стояв Ерік. Йому не відчинили, а Марині відчинили.', knock: 'Постукай у двері', look: 'Дивись…', tap: 'Постукай у відповідь', you: 'Твій стук', clear: 'Стерти', send: 'Відповісти', wrong: 'Тобі не відчинили.', hint: 'З того боку цей ряд виглядає інакше.', wait: 'Очі заплющилися. Зачекай {t}', win: 'Двері відчинено' },
  es: { h: 'Alguien observa', intro: 'Estás donde estuvo Erik. A él no le abrieron, pero a Marina sí.', knock: 'Llama a la puerta', look: 'Mira…', tap: 'Responde con golpes', you: 'Tus golpes', clear: 'Borrar', send: 'Responder', wrong: 'No te han abierto.', hint: 'Desde el otro lado, esta fila se ve distinta.', wait: 'Los ojos se han cerrado. Espera {t}', win: 'La puerta está abierta' },
  pt: { h: 'Alguém observa', intro: 'Você está onde Erik esteve. Não abriram para ele, mas abriram para Marina.', knock: 'Bata na porta', look: 'Observe…', tap: 'Responda batendo', you: 'Suas batidas', clear: 'Apagar', send: 'Responder', wrong: 'Não abriram para você.', hint: 'Do outro lado, esta fileira parece diferente.', wait: 'Os olhos se fecharam. Espere {t}', win: 'A porta está aberta' },
  tr: { h: 'Biri bakıyor', intro: 'Erik’in durduğu yerdesin. Kapı ona açılmadı ama Marina’ya açıldı.', knock: 'Kapıyı çal', look: 'İzle…', tap: 'Vurarak yanıt ver', you: 'Vuruşların', clear: 'Sil', send: 'Yanıtla', wrong: 'Kapı sana açılmadı.', hint: 'Bu sıra öbür taraftan farklı görünür.', wait: 'Gözler kapandı. Bekle: {t}', win: 'Kapı açıldı' },
  ar: { h: 'هناك من يراقب', intro: 'أنت تقف حيث وقف إريك. لم يُفتح الباب له، لكنه فُتح لمارينا.', knock: 'اطرق الباب', look: 'انظر…', tap: 'اطرق ردًّا عليه', you: 'طرقاتك', clear: 'امسح', send: 'أجب', wrong: 'لم يُفتح لك الباب.', hint: 'من الجهة الأخرى يبدو هذا الصف مختلفًا.', wait: 'أُغلقت العينان. انتظر {t}', win: 'الباب مفتوح' },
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
  const Puzzle = skin === 'goth' ? GothPuzzle : skin === 'cyber' ? CyberPuzzle : skin === 'zone' ? ZonePuzzle : IcePuzzle; // CYBERPUZ-2012, ZONEPUZ-2612
  const game = play && createPortal(<Puzzle T={T} lang={lang} mintLabel={mintLabel} onMint={onMint} onSolved={() => setSt({ ok: true, ready: true, solved: true })} onClose={() => setPlay(false)} />, document.body);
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

// Готика. Дверь нарисована во Flow (768×1376): стекло x 146…630, y 352…674; накладка для стука - центр 385,908, радиус 94.
const GW = 768, GH = 1376, GLASS = { x: 146, y: 352, w: 484, h: 322 };
const PITCH = 34, GAP = 30, DOT_Y = 606, GROUP_MS = 1200, GROUPS = 3, MAX = 4;
function dotXs(row) { // центры точек: серии через промежуток, весь ряд по центру стекла
  const n = row.reduce((s, x) => s + x, 0); const w = (n - 1) * PITCH + (row.length - 1) * GAP;
  const xs = []; let x = GLASS.x + GLASS.w / 2 - w / 2;
  row.forEach((k) => { for (let i = 0; i < k; i++) { xs.push(x); x += PITCH; } x += GAP; });
  return xs;
}

function GothPuzzle({ T, lang, mintLabel, onMint, onSolved, onClose }) {
  const G = GOTH[lang] || GOTH.en;
  const [phase, setPhase] = useState('idle'); // idle → show → tap → check | wrong | win
  const [row, setRow] = useState([]);
  const [lit, setLit] = useState(0);          // сколько точек уже горит
  const [shut, setShut] = useState(false);    // глаза моргнули
  const [away, setAway] = useState(false);    // глаза отвернулись на ту сторону
  const [ans, setAns] = useState([]);
  const [open, setOpen] = useState(false);    // последняя серия ещё набирается
  const [hit, setHit] = useState(0);
  const [msg, setMsg] = useState('');
  const [hint, setHint] = useState(false);
  const [lock, setLock] = useState(0);
  const alive = useRef(true), timer = useRef(0), busy = useRef(false), cur = useRef({ ans: [], open: false });
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);
  useEffect(() => {
    if (!lock) return undefined;
    const t = setInterval(() => setLock((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(t);
  }, [lock > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const put = (a, o) => { cur.current = { ans: a, open: o }; setAns(a); setOpen(o); };
  const clear = () => { clearTimeout(timer.current); put([], false); };
  const win = () => { clear(); setShut(true); setPhase('win'); setMsg(''); buzz('ok'); onSolved(); };
  const locked = (j) => { if (j && j.hint) setHint(true); if (j && j.error === 'locked') { clear(); setLock(j.wait); setLit(0); setPhase('idle'); return true; } return false; };

  const show = async (r) => {
    clear(); setMsg(''); setLit(0); setShut(false); setAway(false); setPhase('show');
    await sleep(1000);
    let n = 0;
    for (const k of r) {
      for (let i = 0; i < k; i++) {
        if (!alive.current) return;
        setShut(true); n += 1; setLit(n); buzz('light'); await sleep(190);
        setShut(false); await sleep(370); // не чаще двух морганий в секунду
      }
      await sleep(560);
    }
    if (!alive.current) return;
    setAway(true); setPhase('tap');
  };
  const start = async () => {
    if (busy.current) return; busy.current = true;
    try {
      const j = await call({ skin: 'goth', op: 'reveal' });
      if (!alive.current || locked(j)) return;
      if (j && j.solved) { win(); return; }
      if (!j || !j.ok) throw new Error('x');
      setRow(j.row); show(j.row);
    } catch { if (alive.current) setMsg(T.err); } finally { busy.current = false; }
  };
  const knock = (e) => {
    e.preventDefault();
    if (lock || (phase !== 'idle' && phase !== 'tap')) return;
    if (phase === 'idle') { buzz('medium'); setHit((x) => x + 1); start(); return; }
    const { ans: a, open: o } = cur.current;
    if (!o && a.length >= GROUPS) return;      // три серии уже набраны
    if (o && a[a.length - 1] >= MAX) return;   // больше четырёх в серии не бывает
    buzz('medium'); setHit((x) => x + 1); setMsg('');
    put(o ? [...a.slice(0, -1), a[a.length - 1] + 1] : [...a, 1], true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (alive.current) put(cur.current.ans, false); }, GROUP_MS); // пауза закрывает серию
  };
  const send = async () => {
    clearTimeout(timer.current); const a = cur.current.ans; put(a, false); setPhase('check');
    try {
      const j = await call({ skin: 'goth', op: 'answer', answer: a });
      if (!alive.current) return;
      if (j && j.solved) { win(); return; }
      if (locked(j)) return;
      if (!j || j.error !== 'wrong') throw new Error('x');
      buzz('bad'); setAway(false); setPhase('wrong'); setMsg(G.wrong);
      await sleep(1700); if (!alive.current) return;
      clear();
      if (j.wait) { setLock(j.wait); setLit(0); setPhase('idle'); } else { setAway(true); setPhase('tap'); }
    } catch { if (alive.current) { setMsg(T.err); setPhase('tap'); } }
  };
  const xs = dotXs(row);
  const head = phase === 'win' ? G.win : phase === 'show' ? G.look : phase === 'idle' || phase === 'wrong' ? G.h : G.tap;
  const answering = phase === 'tap' || phase === 'check' || phase === 'wrong';
  return (
    <div className={`npz npz-goth npz--${phase}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <div className="npg-door" data-hit={hit % 2} style={hit ? { animationName: hit % 2 ? 'npgHitA' : 'npgHitB' } : undefined}>
        <img src="/assets/tapper/goth-door.webp" alt="" draggable={false} />
        <svg viewBox={`0 0 ${GW} ${GH}`} className={`npg-svg${shut ? ' is-shut' : ''}${away ? ' is-away' : ''}`}>
          <defs>
            <radialGradient id="npgEye"><stop offset="0" stopColor="#ffd9a0" /><stop offset=".28" stopColor="#ff5a2a" /><stop offset=".7" stopColor="#f01208" /><stop offset="1" stopColor="#8a0500" /></radialGradient>
            <radialGradient id="npgFar"><stop offset="0" stopColor="#ff5a3a" stopOpacity=".55" /><stop offset="1" stopColor="#ff2a1a" stopOpacity="0" /></radialGradient>
          </defs>
          <rect className="npg-dark" x={GLASS.x} y={GLASS.y} width={GLASS.w} height={GLASS.h} rx="10" />
          <ellipse className="npg-far" cx="388" cy="478" rx="210" ry="96" fill="url(#npgFar)" />
          <g className="npg-eyes">
            {[-1, 1].map((s) => (
              <g key={s} transform={`translate(${388 + s * 92} 478) rotate(${s * -9})`}><g className="npg-eye">
                <path d="M-62 0 Q0 -50 62 0 Q0 38 -62 0Z" fill="url(#npgEye)" /><ellipse className="npg-pupil" rx="8" ry="25" />
              </g></g>
            ))}
          </g>
          {xs.map((x, i) => <circle key={i} className={`npg-dot${i < lit ? ' on' : ''}`} cx={x} cy={DOT_Y} r="11.5" />)}
          {!lock && <circle className="npg-ring" cx="385" cy="908" r="98" />}
          <circle className="npg-plate" data-knock="1" cx="385" cy="908" r="150" onPointerDown={knock} />
        </svg>
      </div>
      {phase === 'win' && [1, 2].map((n) => <img key={n} className={`npg-bat npg-bat--${n}`} src={`/assets/skins/goth/scene/bat-${n}.webp`} alt="" />)}
      <button type="button" className="npz-x" aria-label={T.later} onClick={onClose}>✕</button>
      <b className="npz-h" aria-live="polite">{head}</b>
      <div className="npz-foot">
        {phase === 'idle' && !lock && <span className="npg-intro">{G.intro}</span>}
        {answering && (
          <div className="npg-ans"><small>{G.you}</small>
            <div className="npg-groups" dir="ltr">{Array.from({ length: GROUPS }, (_, i) => <i key={i} className={`${ans[i] ? 'on' : ''}${open && i === ans.length - 1 ? ' live' : ''}`}>{ans[i] || ''}</i>)}</div>
          </div>
        )}
        <span className="npz-msg" aria-live="polite">{lock > 0 ? G.wait.replace('{t}', mmss(lock)) : msg || (phase === 'idle' ? G.knock : hint && phase === 'tap' ? G.hint : '')}</span>
        {(phase === 'tap' || phase === 'check') && (
          <div className="npg-btns">
            <button type="button" className="npz-vid" disabled={phase !== 'tap'} aria-label={T.again} title={T.again} onClick={() => show(row)}>↻</button>
            <button type="button" className="npz-vid" disabled={phase !== 'tap' || !ans.length} onClick={clear}>{G.clear}</button>
            <button type="button" className="tp-mint-go" disabled={phase !== 'tap' || ans.length < GROUPS} onClick={send}>{G.send}</button>
          </div>
        )}
        {phase === 'win' && <><button type="button" className="tp-mint-go" onClick={onMint}>{mintLabel}</button><button type="button" className="tp-mint-later" onClick={onClose}>{T.later}</button></>}
      </div>
    </div>
  );
}

// Кибер «Взлом ядра» (Олег 20.12, CYBERPUZ-2012). Ответ знает только сервер (server/nft-puzzles.js).
// Разгадку (порядок по яркости, только бирюзовые) в тексты и посты не писать — подсказка в серии Марины.
const CYB = {
  ru: { h: 'Не трогай ядро', cold: 'Ядро слушает. Не касайся его 10 секунд.', touched: 'Ты спугнул сигнал — начни заново', look: 'Смотри в помехи…', ring: 'Сведи знаки под оком', lock: 'Закрепить', clear: 'Стереть', send: 'Вскрыть', eye: 'Око говорит…', beat: 'Ответь ритмом — коротко и долго', wrong: 'Ядро перезагружено.', left: 'Попыток сегодня: {n}', wait: 'Ядро закрыто. Подожди {t}', win: 'Доступ к ядру открыт', again: 'Показать ещё раз', hint: 'Не все сигналы одинаково сильны.' },
  en: { h: 'Don’t touch the core', cold: 'The core is listening. Don’t touch it for 10 seconds.', touched: 'You scared the signal — start again', look: 'Watch the noise…', ring: 'Align the signs under the eye', lock: 'Lock', clear: 'Clear', send: 'Crack', eye: 'The eye is speaking…', beat: 'Answer with the rhythm — short and long', wrong: 'The core has rebooted.', left: 'Tries left today: {n}', wait: 'The core is locked. Wait {t}', win: 'Core access granted', again: 'Show again', hint: 'Not all signals are equally strong.' },
  uk: { h: 'Не чіпай ядро', cold: 'Ядро слухає. Не торкайся його 10 секунд.', touched: 'Ти сполохав сигнал — почни знову', look: 'Дивись у перешкоди…', ring: 'Зведи знаки під оком', lock: 'Закріпити', clear: 'Стерти', send: 'Зламати', eye: 'Око говорить…', beat: 'Відповідай ритмом — коротко й довго', wrong: 'Ядро перезавантажено.', left: 'Спроб сьогодні: {n}', wait: 'Ядро закрите. Зачекай {t}', win: 'Доступ до ядра відкрито', again: 'Показати ще раз', hint: 'Не всі сигнали однаково сильні.' },
  es: { h: 'No toques el núcleo', cold: 'El núcleo escucha. No lo toques durante 10 segundos.', touched: 'Has asustado la señal: empieza de nuevo', look: 'Mira las interferencias…', ring: 'Alinea los signos bajo el ojo', lock: 'Fijar', clear: 'Borrar', send: 'Abrir', eye: 'El ojo habla…', beat: 'Responde con el ritmo: corto y largo', wrong: 'El núcleo se ha reiniciado.', left: 'Intentos hoy: {n}', wait: 'El núcleo está cerrado. Espera {t}', win: 'Acceso al núcleo concedido', again: 'Mostrar otra vez', hint: 'No todas las señales son igual de fuertes.' },
  pt: { h: 'Não toque no núcleo', cold: 'O núcleo está ouvindo. Não toque nele por 10 segundos.', touched: 'Você assustou o sinal — comece de novo', look: 'Olhe as interferências…', ring: 'Alinhe os sinais sob o olho', lock: 'Fixar', clear: 'Apagar', send: 'Abrir', eye: 'O olho está falando…', beat: 'Responda com o ritmo — curto e longo', wrong: 'O núcleo reiniciou.', left: 'Tentativas hoje: {n}', wait: 'O núcleo está fechado. Espere {t}', win: 'Acesso ao núcleo liberado', again: 'Mostrar de novo', hint: 'Nem todos os sinais são igualmente fortes.' },
  tr: { h: 'Çekirdeğe dokunma', cold: 'Çekirdek dinliyor. 10 saniye dokunma.', touched: 'Sinyali ürküttün — baştan başla', look: 'Parazite bak…', ring: 'İşaretleri gözün altında hizala', lock: 'Sabitle', clear: 'Sil', send: 'Kır', eye: 'Göz konuşuyor…', beat: 'Ritimle yanıt ver — kısa ve uzun', wrong: 'Çekirdek yeniden başladı.', left: 'Bugün kalan deneme: {n}', wait: 'Çekirdek kilitli. Bekle: {t}', win: 'Çekirdeğe erişim açıldı', again: 'Tekrar göster', hint: 'Sinyallerin hepsi aynı güçte değil.' },
  ar: { h: 'لا تلمس النواة', cold: 'النواة تُصغي. لا تلمسها لمدة 10 ثوانٍ.', touched: 'أخفت الإشارة — ابدأ من جديد', look: 'انظر إلى التشويش…', ring: 'اجعل الرموز تحت العين', lock: 'ثبّت', clear: 'امسح', send: 'افتح', eye: 'العين تتكلم…', beat: 'أجب بالإيقاع — قصير وطويل', wrong: 'أُعيد تشغيل النواة.', left: 'المحاولات المتبقية اليوم: {n}', wait: 'النواة مغلقة. انتظر {t}', win: 'تم فتح الوصول إلى النواة', again: 'أعد العرض', hint: 'ليست كل الإشارات بالقوة نفسها.' },
};
const CY_QUIET_MS = 10000, CY_LONG_MS = 330, CY_BEATS = 3, CY_SIGNS = 4; // CYBERBEAT3-3012 (Олег): 3 касания, было 5; точное число берём из ритма сервера
// 8 неоновых знаков (свои, рисуем кодом): поле 100×100
const GLYPHS = [
  'M50 14 L86 80 L14 80 Z',
  'M50 16 A34 34 0 1 1 49.9 16 Z M50 38 A12 12 0 1 0 50.1 38 Z',
  'M50 10 L90 50 L50 90 L10 50 Z M50 34 L66 50 L50 66 L34 50 Z',
  'M20 20 L80 80 M80 20 L20 80',
  'M18 26 L82 26 M18 50 L82 50 M18 74 L82 74 M50 14 L50 86',
  'M50 12 L83 31 L83 69 L50 88 L17 69 L17 31 Z',
  'M20 30 L50 54 L80 30 M20 56 L50 80 L80 56',
  'M12 50 Q50 14 88 50 Q50 86 12 50 Z M50 42 A8 8 0 1 0 50.1 42 Z',
];
function Glyph({ g, cls, style }) {
  return <svg viewBox="0 0 100 100" className={`ncy-g ${cls || ''}`} style={style} aria-hidden="true"><path d={GLYPHS[g]} /></svg>;
}

function CyberPuzzle({ T, lang, mintLabel, onMint, onSolved, onClose }) {
  const C = CYB[lang] || CYB.en;
  const [phase, setPhase] = useState('cold'); // cold → show → ring → check → eye → beat → check2 | wrong | win
  const [quiet, setQuiet] = useState(0);       // 0..1 — сколько ядро уже «слушает»
  const [flash, setFlash] = useState(null);    // текущий знак в помехах
  const [rot, setRot] = useState(0);           // поворот кольца, шагов по 45°
  const [locks, setLocks] = useState([]);
  const [eyeOn, setEyeOn] = useState(false);
  const [beats, setBeats] = useState([]);
  const [msg, setMsg] = useState('');
  const [lock, setLock] = useState(0);
  const [hint, setHint] = useState(false);     // CYBERHINT-3012: намёк после трёх ошибок, решает сервер
  const alive = useRef(true), raf = useRef(0), t0 = useRef(0), flashes = useRef([]), rhythm = useRef([]), drag = useRef(null), press = useRef(0), ph = useRef('cold');
  ph.current = phase;
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancelAnimationFrame(raf.current); }; }, []);
  useEffect(() => {
    if (!lock) return undefined;
    const t = setInterval(() => setLock((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(t);
  }, [lock > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = (j) => { if (j && j.error === 'locked') { setLock(j.wait); setPhase('cold'); setQuiet(0); return true; } return false; };
  const win = () => { setPhase('win'); setMsg(''); buzz('ok'); onSolved(); };

  // 1) тишина 10 с: любое касание ядра сбрасывает отсчёт
  const listen = useCallback(() => {
    cancelAnimationFrame(raf.current);
    if (lock) return;
    call({ skin: 'cyber', op: 'warm' }).then((j) => { if (alive.current) locked(j); }).catch(() => null);
    t0.current = performance.now(); setQuiet(0);
    const tick = () => {
      if (!alive.current || ph.current !== 'cold') return;
      const q = Math.min(1, (performance.now() - t0.current) / CY_QUIET_MS);
      setQuiet(q);
      if (q >= 1) { reveal(); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [lock]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase === 'cold' && !lock) listen(); }, [phase, lock]); // eslint-disable-line react-hooks/exhaustive-deps

  const showFlashes = async () => {
    setPhase('show'); setFlash(null); setMsg('');
    await sleep(700);
    for (const f of flashes.current) {
      if (!alive.current) return;
      setFlash(f); buzz('light'); await sleep(950); // CYBERFIX-3012: было 480 — яркость не успевали сравнить
      setFlash(null); await sleep(300);
    }
    if (alive.current) { setLocks([]); setPhase('ring'); }
  };
  const reveal = async () => {
    try {
      let j = await call({ skin: 'cyber', op: 'reveal' });
      if (j && j.error === 'cold') { await sleep(1200); j = await call({ skin: 'cyber', op: 'reveal' }); }
      if (!alive.current || locked(j)) return;
      if (j && j.hint) setHint(true);
      if (j && j.solved) { win(); return; }
      if (!j || !j.ok) throw new Error('x');
      if (j.stage === 2) { rhythm.current = j.rhythm; showEye(); return; }
      flashes.current = j.flashes; showFlashes();
    } catch { // CYBERFIX-3012: фаза и так 'cold', эффект сам не сработает — отсчёт запускаем заново, иначе экран зависал
      if (!alive.current) return;
      setMsg(T.err); setPhase('cold'); setQuiet(0);
      await sleep(1500); if (alive.current && ph.current === 'cold') listen();
    }
  };
  const touchCore = (e) => {
    if (phase === 'cold') { e.preventDefault(); if (!lock) { buzz('rigid'); setMsg(C.touched); t0.current = performance.now(); setQuiet(0); } return; }
    if (phase === 'beat') { e.preventDefault(); press.current = performance.now(); setEyeOn(true); }
  };
  const releaseCore = () => {
    if (phase !== 'beat' || !press.current) return;
    const long = performance.now() - press.current >= CY_LONG_MS ? 1 : 0;
    press.current = 0; setEyeOn(false); buzz(long ? 'heavy' : 'light');
    const b = [...beats, long]; setBeats(b);
    if (b.length >= (rhythm.current.length || CY_BEATS)) sendBeats(b);
  };

  // 2) кольцо: тянем пальцем по кругу, знак под «оком» (сверху) закрепляем
  const ringDown = (e) => { if (phase !== 'ring') return; e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ } drag.current = { x: e.clientX, r: rot }; };
  const ringMove = (e) => { const d = drag.current; if (!d) return; const step = Math.round((e.clientX - d.x) / 34); if (d.r - step !== rot) { setRot(d.r - step); buzz('light'); } };
  const ringUp = () => { drag.current = null; };
  const topGlyph = ((rot % 8) + 8) % 8;
  const lockOne = () => { if (phase !== 'ring' || locks.length >= CY_SIGNS) return; buzz('medium'); setLocks([...locks, topGlyph]); };
  const fail = async (j) => {
    if (j.hint) setHint(true);
    buzz('bad'); setPhase('wrong'); setMsg(C.wrong + (j.left ? ' ' + C.left.replace('{n}', j.left) : ''));
    await sleep(1900); if (!alive.current) return;
    setLocks([]); setBeats([]); setRot(0);
    if (j.wait) setLock(j.wait);
    setPhase('cold');
  };
  const sendSigns = async () => {
    setPhase('check');
    try {
      const j = await call({ skin: 'cyber', op: 'answer', answer: locks });
      if (!alive.current) return;
      if (j && j.solved) { win(); return; }
      if (locked(j)) return;
      if (j && j.ok && j.stage === 2) { rhythm.current = j.rhythm; buzz('ok'); showEye(); return; }
      if (!j || j.error !== 'wrong') throw new Error('x');
      fail(j);
    } catch { if (alive.current) { setMsg(T.err); setPhase('ring'); } }
  };

  // 3) око мигает ритмом, игрок отвечает: короткое касание / долгое
  const showEye = async () => {
    setPhase('eye'); setBeats([]); setMsg('');
    await sleep(900);
    for (const b of rhythm.current) {
      if (!alive.current) return;
      setEyeOn(true); buzz(b ? 'heavy' : 'light'); await sleep(b ? 700 : 220);
      setEyeOn(false); await sleep(420);
    }
    if (alive.current) setPhase('beat');
  };
  const sendBeats = async (b) => {
    setPhase('check2');
    try {
      const j = await call({ skin: 'cyber', op: 'answer', answer: b });
      if (!alive.current) return;
      if (j && j.solved) { win(); return; }
      if (locked(j)) return;
      if (!j || j.error !== 'wrong') throw new Error('x');
      fail(j);
    } catch { if (alive.current) { setMsg(T.err); setBeats([]); setPhase('beat'); } }
  };

  const head = phase === 'win' ? C.win : phase === 'show' ? C.look : phase === 'ring' || phase === 'check' ? C.ring
    : phase === 'eye' ? C.eye : phase === 'beat' || phase === 'check2' ? C.beat : C.h;
  const noisy = phase === 'show' || (phase === 'cold' && quiet > 0.6);
  return (
    <div className={`npz ncy ncy--${phase}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <button type="button" className="npz-x" aria-label={T.later} onClick={onClose}>✕</button>
      <b className="npz-h" aria-live="polite">{head}</b>
      <div className={`ncy-core${noisy ? ' is-noisy' : ''}${eyeOn ? ' is-eye' : ''}`} style={{ '--q': quiet }}
        onPointerDown={touchCore} onPointerUp={releaseCore} onPointerCancel={releaseCore} onLostPointerCapture={releaseCore}>
        <img className="ncy-ball" src={phase === 'win' ? '/assets/tapper/bot/cyber-open.webp' : '/assets/tapper/obj/cyber-0.webp'} alt="" draggable={false} />
        {phase === 'cold' && <svg className="ncy-quiet" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" pathLength="1" style={{ strokeDashoffset: 1 - quiet }} /></svg>}
        <i className="ncy-noise" />
        <i className="ncy-eye" />
        {flash && <span className="ncy-flash" style={{ left: flash.x + '%', top: flash.y + '%' }}><Glyph g={flash.g} cls={flash.c ? 'is-cyan' : 'is-pink'} style={{ opacity: flash.l / 100 }} /></span>}
        {(phase === 'ring' || phase === 'check') && (
          <div className="ncy-ring" onPointerDown={ringDown} onPointerMove={ringMove} onPointerUp={ringUp} onPointerCancel={ringUp}>
            {Array.from({ length: 8 }, (_, i) => {
              const a = (i - rot) * 45;
              return <Glyph key={i} g={i} cls={i === topGlyph ? 'is-top' : ''} style={{ transform: `rotate(${a}deg) translateY(-138px) rotate(${-a}deg)` }} />;
            })}
            <i className="ncy-window" />
          </div>
        )}
      </div>
      <div className="npz-foot">
        {(phase === 'ring' || phase === 'check') && (
          <>
            <div className="ncy-slots" dir="ltr">{Array.from({ length: CY_SIGNS }, (_, i) => <span key={i}>{locks[i] != null && <Glyph g={locks[i]} cls="is-cyan" />}</span>)}</div>
            <div className="npg-btns">
              <button type="button" className="npz-vid" disabled={phase !== 'ring'} aria-label={C.again} title={C.again} onClick={showFlashes}>↻</button>
              <button type="button" className="npz-vid" disabled={phase !== 'ring' || !locks.length} onClick={() => setLocks([])}>{C.clear}</button>
              {locks.length < CY_SIGNS
                ? <button type="button" className="tp-mint-go" disabled={phase !== 'ring'} onClick={lockOne}>{C.lock}</button>
                : <button type="button" className="tp-mint-go" disabled={phase !== 'ring'} onClick={sendSigns}>{C.send}</button>}
            </div>
          </>
        )}
        {(phase === 'beat' || phase === 'check2' || phase === 'eye') && (
          <div className="ncy-beats" dir="ltr">{Array.from({ length: rhythm.current.length || CY_BEATS }, (_, i) => <span key={i} className={beats[i] == null ? '' : beats[i] ? 'is-long' : 'is-short'} />)}</div>
        )}
        <span className="npz-msg" aria-live="polite">{lock > 0 ? C.wait.replace('{t}', mmss(lock)) : msg || (phase === 'cold' ? C.cold : hint && (phase === 'show' || phase === 'ring') ? C.hint : '')}</span>
        {phase === 'win' && <><button type="button" className="tp-mint-go" onClick={onMint}>{mintLabel}</button><button type="button" className="tp-mint-later" onClick={onClose}>{T.later}</button></>}
      </div>
    </div>
  );
}

// Аномальная зона «Слушай треск» (Олег 23.12/26.12, ZONEPUZ-2612). Ответ сверяет только сервер (server/nft-puzzles.js).
// Разгадку (наклон ведёт, на треске замри) в тексты и посты не писать — подсказка в ролике «Она висит криво».
const ZN = {
  ru: { h: 'Слушай треск.', intro: 'Возьми гирю и води ею по зоне.', found: 'Аномалия утихла', slip: 'Гиря сорвалась!', wait: 'Гиря раскачалась. Подожди {t}', win: 'Путь открыт' },
  en: { h: 'Listen to the crackle.', intro: 'Take the weight and move it around the zone.', found: 'The anomaly has calmed', slip: 'The weight broke loose!', wait: 'The weight is swinging. Wait {t}', win: 'The way is open' },
  uk: { h: 'Слухай тріск.', intro: 'Візьми гирю й води нею по зоні.', found: 'Аномалія вщухла', slip: 'Гиря зірвалася!', wait: 'Гиря розгойдалася. Зачекай {t}', win: 'Шлях відкрито' },
  es: { h: 'Escucha el chisporroteo.', intro: 'Toma la bola y muévela por la zona.', found: 'La anomalía se ha calmado', slip: '¡La bola se ha soltado!', wait: 'La bola se balancea. Espera {t}', win: 'El camino está abierto' },
  pt: { h: 'Ouça o estalo.', intro: 'Pegue a bola e mova-a pela zona.', found: 'A anomalia se acalmou', slip: 'A bola se soltou!', wait: 'A bola está balançando. Espere {t}', win: 'O caminho está aberto' },
  tr: { h: 'Çıtırtıyı dinle.', intro: 'Gülleyi al ve bölgede gezdir.', found: 'Anomali yatıştı', slip: 'Gülle koptu!', wait: 'Gülle sallanıyor. Bekle: {t}', win: 'Yol açıldı' },
  ar: { h: 'استمع إلى الطقطقة.', intro: 'خذ الكرة الحديدية وحرّكها في المنطقة.', found: 'هدأت الحالة الشاذة', slip: 'انفلتت الكرة!', wait: 'الكرة تتأرجح. انتظر {t}', win: 'الطريق مفتوح' },
};
const ZN_LIFT = 74;          // гиря висит над пальцем, чтобы палец её не закрывал
const ZN_HEAR = 17;          // % поля: дальше треска нет
const ZN_CORE = 6;           // % поля: «максимальный треск»
const ZN_HOLD = 2000;        // мс неподвижно на треске
const ZN_STILL = 13;         // px: дрожь пальца, которая ещё не считается рывком
let znAC = null;
function znAudio() { try { znAC = znAC || new (window.AudioContext || window.webkitAudioContext)(); if (znAC.state === 'suspended') znAC.resume(); } catch { znAC = null; } return znAC; }
function znCrack(gain) { // короткий электрический щелчок
  const ac = znAC; if (!ac) return;
  try {
    const t = ac.currentTime, len = Math.floor(ac.sampleRate * 0.03), b = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = b; f.type = 'highpass'; f.frequency.value = 1800 + Math.random() * 2500; g.gain.value = gain;
    s.connect(f).connect(g).connect(ac.destination); s.start(t);
  } catch { /* */ }
}
function znSmash() { // удар и звон стекла
  const ac = znAC; if (!ac) return;
  try {
    const t = ac.currentTime, o = ac.createOscillator(), og = ac.createGain();
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    og.gain.setValueAtTime(0.8, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(og).connect(ac.destination); o.start(t); o.stop(t + 0.32);
    for (let i = 0; i < 6; i++) setTimeout(() => znCrack(0.35), 30 + i * 45);
  } catch { /* */ }
}
const zig = (x1, y1, x2, y2, n = 7, amp = 9) => { // ломаная молния между двумя точками
  const p = [[x1, y1]];
  for (let i = 1; i < n; i++) { const k = i / n; p.push([x1 + (x2 - x1) * k + (Math.random() * 2 - 1) * amp, y1 + (y2 - y1) * k + (Math.random() * 2 - 1) * amp]); }
  p.push([x2, y2]); return p.map((q) => q.join(',')).join(' ');
};

function ZonePuzzle({ T, lang, mintLabel, onMint, onSolved, onClose }) {
  const Z = ZN[lang] || ZN.en;
  const [phase, setPhase] = useState('idle'); // idle → play → final → win | slip
  const [, setFrame] = useState(0);
  const [msg, setMsg] = useState('');
  const [lock, setLock] = useState(0);
  const alive = useRef(true), field = useRef(null), pts = useRef(null), raf = useRef(0), ph = useRef('idle');
  const S = useRef({ ball: null, finger: false, ring: 0, anchor: null, found: [], arcs: [], crackle: 0, tilt: 0, last: 0, spark: 0, nextClick: 0, slipAt: null, sparks: '' });
  ph.current = phase;
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancelAnimationFrame(raf.current); }; }, []);
  useEffect(() => {
    if (!lock) return undefined;
    const t = setInterval(() => setLock((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(t);
  }, [lock > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = () => { const r = field.current?.getBoundingClientRect(); return r ? { w: r.width, h: r.height, l: r.left, t: r.top } : { w: 1, h: 1, l: 0, t: 0 }; };
  const pct = (b) => { const z = size(); return [b.x / z.w * 100, b.y / z.h * 100]; };
  const locked = (j) => { if (j && j.error === 'locked') { setLock(j.wait); return true; } return false; };
  const win = () => { setPhase('win'); setMsg(''); buzz('ok'); onSolved(); };

  const start = useCallback(async () => {
    try {
      const j = await call({ skin: 'zone', op: 'reveal' });
      if (!alive.current || locked(j)) return;
      if (j && j.solved) { win(); return; }
      if (!j || !j.ok) throw new Error('x');
      pts.current = j.pts;
      const z = size(); const s = S.current;
      s.ball = { x: z.w * 0.5, y: z.h * 0.84 }; s.found = []; s.arcs = []; s.ring = 0; s.anchor = null;
      setPhase('play');
    } catch { if (alive.current) setMsg(T.err); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { start(); }, [start]);

  const nearest = () => { // ближайшая ещё не найденная аномалия: индекс, расстояние в % и смещение по x в %
    const s = S.current; const [bx, by] = pct(s.ball); let best = null;
    (pts.current || []).forEach((p, i) => { if (s.found.includes(i)) return; const d = Math.hypot(p[0] - bx, p[1] - by); if (!best || d < best.d) best = { i, d, dx: p[0] - bx }; });
    return best;
  };
  const slip = async () => {
    const s = S.current; s.ring = 0; s.anchor = null; s.finger = false; s.slipAt = { ...s.ball };
    buzz('bad'); znSmash(); setMsg(Z.slip); setPhase('slip');
    let j = null; try { j = await call({ skin: 'zone', op: 'fail' }); } catch { /* */ }
    await sleep(1500); if (!alive.current) return;
    s.slipAt = null;
    if (j && j.wait) setLock(j.wait);
    if (!locked(j)) setPhase('play');
  };
  const finish = async () => {
    setPhase('final'); buzz('ok');
    await sleep(1700); if (!alive.current) return;
    try {
      const j = await call({ skin: 'zone', op: 'answer', answer: S.current.arcs.map((a) => a.p) });
      if (!alive.current) return;
      if (j && j.solved) { win(); return; }
      if (locked(j)) return;
      throw new Error('x');
    } catch { if (alive.current) { setMsg(T.err); setPhase('play'); } }
  };

  // один кадр: треск, кольцо, наклон
  const tick = useCallback((now) => {
    if (!alive.current) return;
    const s = S.current; const dt = s.last ? Math.min(64, now - s.last) : 16; s.last = now;
    if (ph.current === 'play' && s.ball && pts.current) {
      const n = nearest();
      s.crackle = n ? Math.max(0, 1 - n.d / ZN_HEAR) : 0;
      s.tilt += ((n && !s.finger ? Math.max(-30, Math.min(30, n.dx * 0.9 + Math.sign(n.dx) * 6)) : 0) - s.tilt) * Math.min(1, dt / 260);
      const core = n && n.d <= ZN_CORE;
      if (s.finger && core) {
        if (!s.anchor) s.anchor = { ...s.ball };
        else if (Math.hypot(s.ball.x - s.anchor.x, s.ball.y - s.anchor.y) > ZN_STILL) { if (s.ring > 0.15) { slip(); } else { s.anchor = { ...s.ball }; s.ring = 0; } }
        if (ph.current === 'play' && s.anchor) {
          s.ring = Math.min(1, s.ring + dt / ZN_HOLD);
          if (s.ring >= 1) {
            s.found = [...s.found, n.i]; s.arcs = [...s.arcs, { p: pct(s.ball).map((v) => Math.round(v * 10) / 10), x: s.ball.x, y: s.ball.y }];
            s.ring = 0; s.anchor = null; buzz('ok'); setMsg(Z.found);
            if (s.found.length >= 3) finish();
          }
        }
      } else if (s.ring > 0.15) slip();
      else { s.ring = 0; s.anchor = null; }
      if (s.crackle > 0.05 && now >= s.nextClick) { // чем ближе, тем чаще щелчки
        znCrack(0.08 + s.crackle * 0.3); if (s.crackle > 0.5) buzz('light');
        s.nextClick = now + 520 - s.crackle * 470 + Math.random() * 60;
      }
      if (now - s.spark > 70) { s.spark = now; s.sparks = s.crackle > 0.15 ? Array.from({ length: 2 + Math.round(s.crackle * 4) }, () => { const a = Math.random() * 6.28, r1 = 30, r2 = 34 + s.crackle * 40 * Math.random(); return zig(Math.cos(a) * r1, Math.sin(a) * r1, Math.cos(a) * r2, Math.sin(a) * r2, 3, 5); }) : []; }
    }
    setFrame((x) => (x + 1) % 1e6);
    raf.current = requestAnimationFrame(tick);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { raf.current = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf.current); }, [tick]);

  const toBall = (e) => { const z = size(); return { x: Math.max(18, Math.min(z.w - 18, e.clientX - z.l)), y: Math.max(18, Math.min(z.h - 18, e.clientY - z.t - ZN_LIFT)) }; };
  const down = (e) => {
    if (phase !== 'play' || lock) return;
    e.preventDefault(); znAudio(); setMsg('');
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ }
    const s = S.current; s.finger = true; s.ball = toBall(e); s.anchor = null; s.ring = 0;
  };
  const move = (e) => { const s = S.current; if (!s.finger || phase !== 'play') return; s.ball = toBall(e); };
  const up = () => { S.current.finger = false; };

  const s = S.current; const z = size();
  const b = s.slipAt || s.ball;
  const shake = s.crackle > 0.3 && phase === 'play' ? (Math.random() * 2 - 1) * s.crackle * 3 : 0;
  const head = phase === 'win' ? Z.win : Z.h;
  return (
    <div className={`npz nzn nzn--${phase}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <button type="button" className="npz-x" aria-label={T.later} onClick={onClose}>✕</button>
      <b className="npz-h" aria-live="polite">{head}</b>
      <div className="nzn-field" ref={field} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
        <svg className="nzn-svg" width={z.w} height={z.h} viewBox={`0 0 ${z.w} ${z.h}`}>
          {s.arcs.map((a, i) => <polyline key={'a' + i} className="nzn-arc" points={zig(a.x - 26, a.y + 8, a.x + 26, a.y - 8, 5, 7)} />)}
          {(phase === 'final' || phase === 'win') && s.arcs.length === 3 && [0, 1].map((k) => (
            <polyline key={'l' + k} className="nzn-bolt" points={zig(s.arcs[k].x, s.arcs[k].y, s.arcs[k + 1].x, s.arcs[k + 1].y, 9, 12)} />
          ))}
          {b && phase !== 'win' && (
            <g transform={`translate(${b.x + shake} ${b.y})`}><g className={`nzn-ball${s.finger ? ' is-held' : ''}${phase === 'slip' ? ' is-slip' : ''}`}>
              <g transform={`rotate(${s.finger ? 0 : s.tilt} 0 -118)`}>
                <line className="nzn-chain" x1="0" y1="-118" x2="0" y2="-36" />
                <image href="/assets/tapper/obj/zone-0.webp" x="-40" y="-46" width="80" height="92" style={{ filter: s.crackle > 0.05 ? `drop-shadow(0 0 ${4 + s.crackle * 14}px rgba(120,200,255,${0.4 + s.crackle * 0.5}))` : 'none' }} />
                {(s.sparks || []).map((p, i) => <polyline key={i} className="nzn-spark" points={p} />)}
              </g>
              {s.ring > 0 && <circle className="nzn-ring" r="54" pathLength="1" style={{ strokeDashoffset: 1 - s.ring }} transform="rotate(-90)" />}
            </g></g>
          )}
        </svg>
        {phase === 'slip' && s.slipAt && (
          <svg className="nzn-crack" viewBox={`0 0 ${z.w} ${z.h}`}>
            {Array.from({ length: 12 }, (_, i) => { const a = i * 0.52 + 0.2, L = Math.max(z.w, z.h); return <polyline key={i} points={zig(s.slipAt.x, s.slipAt.y, s.slipAt.x + Math.cos(a) * L, s.slipAt.y + Math.sin(a) * L, 6, 14)} />; })}
          </svg>
        )}
      </div>
      <div className="npz-foot">
        <span className="npz-msg" aria-live="polite">{lock > 0 ? Z.wait.replace('{t}', mmss(lock)) : msg || (phase === 'play' && !s.arcs.length ? Z.intro : '')}</span>
        {phase === 'win' && <><button type="button" className="tp-mint-go" onClick={onMint}>{mintLabel}</button><button type="button" className="tp-mint-later" onClick={onClose}>{T.later}</button></>}
      </div>
    </div>
  );
}
