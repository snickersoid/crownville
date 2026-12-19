// «Витрина королевств» (Олег 09.12 и 13.12.2026): чужая титульная без кнопок — только посмотреть.
// Открывается из рейтинга поверх всего; рейтинг под ней остаётся на том же месте.
// Скин на время просмотра подменяет движок (setViewSkin), свой выбор игрока не меняется.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { useSkin, setViewSkin, skinAsset } from '../skins';
import { SkinBackdrop, SkinImg } from '../skins/SkinLayer';
import { castleImg, castleFallback } from '../utils/castleDecor';
import { sceneGeometry, BG_W, BG_H } from '../utils/kingdomView';
import { festivePlaces, castlePlace } from '../utils/festivePlaces';
import GardenGuide from './GardenGuide';
import { PathComposition, TilePattern } from './GardenPathDraw';
import { fetchKingdom, likeKingdom, hideKingdom, giftKingdom } from '../api';
import { kingdomText } from './kingdomText';
import './kingdom.css';

const haptic = (k) => { try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(k); } catch { /* ignore */ } };

const IcoBack = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const IcoHeart = ({ on }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5S3.5 15.4 3.5 9.3C3.5 6.4 5.7 4.5 8 4.5c1.7 0 3.2 1 4 2.5.8-1.5 2.3-2.5 4-2.5 2.3 0 4.5 1.9 4.5 4.8 0 6.1-8.5 11.2-8.5 11.200z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>;
const IcoEye = ({ off }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" fill="currentColor" />{off && <path d="M4 20L20 4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}</svg>;
const IcoGift = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16v9H4zM3 7.500h18V11H3zM12 7.500V20M12 7.500C9 7.5 7 6.5 7 5s2.8-2.2 5 2.500C14.2 2.8 17 3.5 17 5s-2 2.5-5 2.500z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;

function Castle({ lvl, style }) {
  useSkin();
  const orig = castleImg(lvl);
  return (
    <img className="kv-item" src={skinAsset(orig)} alt="" draggable={false} style={style}
      onError={(e) => {
        const img = e.currentTarget; const cur = img.getAttribute('src'); const last = castleFallback(lvl);
        if (cur !== orig && cur !== last) img.setAttribute('src', orig); else if (cur !== last) img.setAttribute('src', last);
      }} />
  );
}

const isImg = (s) => typeof s === 'string' && /^(\/uploads\/|\/assets\/|https?:)/.test(s);

// Сцена: фон скина + предметы. Скины, у которых фон на телефоне опущен под шапку игры, здесь поднимаем
// на ту же высоту (шапки нет, был бы виден пустой край): сдвигаем всю сцену целиком.
const ownerView = (data) => (data.saved && data.layout.vw ? { w: data.layout.vw, h: data.layout.vh } : { w: 390, h: 844 });
// Рамка сцены = «экран хозяина» (Дрон 15.12): сцену рисуем ровно в размерах его экрана (vw×vh) и целиком
// уменьшаем/увеличиваем под экран гостя. Обрезка фона, площадки и предметы — те же пиксели, что у хозяина,
// на любом телефоне и компьютере картинка одна. По бокам/сверху-снизу — размытый тот же фон.
function Frame({ data, children }) {
  const ref = useRef(null);
  const [s, setS] = useState(null);
  const own = ownerView(data);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const upd = () => { if (el.clientWidth && el.clientHeight) setS(Math.min(el.clientWidth / own.w, el.clientHeight / own.h)); };
    upd();
    let ro = null; try { ro = new ResizeObserver(upd); ro.observe(el); } catch { /* ignore */ }
    return () => { if (ro) ro.disconnect(); };
  }, [own.w, own.h]);
  return (
    <div ref={ref} className="kv-frame-wrap">
      {s ? (
        <div className="kv-frame" style={{ width: Math.round(own.w * s), height: Math.round(own.h * s) }}>
          <div className="kv-frame__screen" style={{ width: own.w, height: own.h, transform: `scale(${s})` }}>{children}</div>
        </div>
      ) : null}
    </div>
  );
}

function Scene({ data, classicBg }) {
  const appRef = useRef(null);
  const { id: skinId, decor, bg } = useSkin();
  const [g, setG] = useState(null);
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!app) return undefined;
    const upd = () => setG(sceneGeometry(app));
    upd();
    const raf = requestAnimationFrame(upd);            // фон-слой скина мог появиться этим же кадром
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(app); } catch { /* ignore */ }
    return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); };
  }, [skinId]);
  const lift = g ? Math.max(0, g.oy) : 0;
  const stage = (children) => (
    <div ref={appRef} className="kv-stage" aria-hidden="true" style={{ top: -lift, '--kv-lift': `-${lift}px`, '--kv-bgw': g ? `${BG_W * g.k}px` : undefined }}>
      {bg ? <SkinBackdrop /> : classicBg && <div className="fair-title-video-wrap"><div className="fair-title-poster" style={{ backgroundImage: `url(${classicBg})` }} /></div>}
      {children}
    </div>
  );
  if (!g || !g.w) return stage(null);
  const { k } = g;
  // Хозяин расставлял предметы по экрану. Сменил скин (у него фон ниже или выше) — предметы у него не сдвинулись,
  // поэтому берём сдвиг фона на момент снимка, а не у нынешнего скина.
  const oyU = data.saved && data.layout.oy != null ? data.layout.oy : g.oy / k;
  // Экран хозяина: декор по умолчанию и стартовый замок ставим по НЕМУ, а не по экрану гостя — иначе «съезжают».
  const own = ownerView(data); const kO = Math.max(own.w / BG_W, own.h / BG_H); const oxO = (own.w - BG_W * kO) / 2;
  // Классика с сезонной картинкой (зима/весна/осень): она лежит cover по ЦЕНТРУ, а снимок считает от верха.
  // У хозяина и гостя экраны разной высоты — картинка обрезана по-разному, предметы «уезжали» с площадок
  // (Дрон 15.12). Привязываем предметы к картинке: убираем срез хозяина, добавляем срез гостя.
  const poster = !bg && !!classicBg && data.skin === 'classic';
  const oy = oyU * k + (poster ? (g.h - BG_H * k) / 2 - ((own.h / kO - BG_H) / 2) * k : 0);
  const toUnits = (p, centered) => ({ x: (p.x - oxO) / kO, y: (centered ? p.y - p.w / 2 : p.y) / kO - oyU, w: p.w / kO });
  // игрок ещё не присылал раскладку: только замок по уровню города, как у новичка
  const cp = !data.saved && data.std ? toUnits(castlePlace(own.w, own.h, data.std.castle), true) : null;
  const items = data.saved ? data.layout.items : cp ? [{ t: 'c', id: String(data.std.castle), ...cp, h: cp.w }] : [];
  const place = (it, z) => {
    const w = it.w * k; const h = (it.h || it.w) * k;
    // предмет не уходит за край видимой картинки (у владельца экран мог быть выше)
    const fit = (c, half, max, from = 0) => (half * 2 >= max ? from + max / 2 : Math.min(from + max - half, Math.max(from + half, c)));
    return {
      left: fit(g.ox + it.x * k, w / 2, g.w), top: fit(oy + it.y * k, h / 2, g.h, lift), width: w, zIndex: z,
      transform: `translate(-50%, -50%)${it.r ? ` rotate(${it.r}deg)` : ''}${it.m ? ' scaleX(-1)' : ''}`,
    };
  };
  const moved = new Map(items.filter((i) => i.t === 'x').map((i) => [i.id, i]));
  const places = festivePlaces(own.w, own.h);
  const sc = data.layout.scene; const paths = data.layout.paths || [];
  const festive = decor.map((raw) => {
    if (moved.has(raw.id)) return null;                // убран или переставлен владельцем
    if (!places[raw.id]) return null;
    const it = toUnits(places[raw.id]);
    return <img key={raw.id} className="kv-item kv-item--festive" src={raw.url} alt="" draggable={false}
      style={{ left: g.ox + it.x * k, top: oy + it.y * k, width: it.w * k, transform: 'translate(-50%, -100%)', zIndex: 1 }}
      onError={(e) => { e.currentTarget.style.display = 'none'; }} />;
  });
  return stage(
    <div className="kv-scene">
      {paths.length > 0 && sc && (
        <svg className="kv-paths" style={{ top: oy + sc.y * k, height: sc.h * k }} width="100%">
          <defs><TilePattern id="kvTile" size={14} /></defs>
          <PathComposition paths={paths.map((line) => line.map(([x, y]) => ({ x: g.ox + x * k, y: (y - sc.y) * k })))} w={sc.w * k} patId="kvTile" viewH={sc.h * k} />
        </svg>
      )}
      {festive}
      {items.map((it, i) => {
        const key = `${it.t}${it.id}${i}`; const st = place(it, i + 2);
        if (it.t === 'c') return <Castle key={key} lvl={Number(it.id)} style={st} />;
        if (it.t === 'x') {
          const d = !it.h0 && decor.find((x) => x.id === it.id);
          return d ? <img key={key} className="kv-item kv-item--festive" src={d.url} alt="" draggable={false} style={st} /> : null;
        }
        if (!isImg(it.img)) return <span key={key} className="kv-item kv-item--emoji" style={{ ...st, fontSize: (it.h || it.w) * k }}>{it.img}</span>;
        return <SkinImg key={key} className={`kv-item kv-item--${it.t}`} src={it.img} alt="" draggable={false}
          style={it.t === 'b' ? { ...st, height: (it.h || it.w) * k } : st} />;
      })}
    </div>,
  );
}

const newKey = () => { try { return crypto.randomUUID(); } catch { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`; } };
const num = (v) => String(Math.floor((Number(v) || 0) * 100 + 1e-6) / 100);
function GiftSheet({ data, T, onClose, say, onSent }) {
  const gift = data.gift;
  const top = Math.min(gift.balance, gift.left);          // больше не хватит баланса или дневного предела
  const [n, setN] = useState(() => [...gift.presets].reverse().find((v) => v <= Math.min(top, 0.5)) ?? gift.presets[0]);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const pick = (v) => { setN(v); key.current = newKey(); };
  const send = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await giftKingdom(data.id, n, key.current);
      haptic('heavy'); onSent(r); say(T('giftOk', { n }), true); onClose();
    } catch (e) {
      const code = e?.data?.error;
      if (code) { key.current = newKey(); say(T(['day_limit', 'low_balance', 'house_money', 'blocked', 'gifts_off'].includes(code) ? `e_${code}` : 'giftErr')); }
      else say(T('giftNet'));                              // ответа нет: номер нажатия тот же, повтор безопасен
    } finally { setBusy(false); }
  };
  return (
    <div className="kv-sheet-wrap" onClick={onClose}>
      <div className="kv-sheet" role="dialog" aria-label={T('giftT')} onClick={(e) => e.stopPropagation()}>
        <div className="kv-sheet__t">{T('giftT')}</div>
        <div className="kv-sheet__who">{data.name}</div>
        {gift.can ? (
          <>
            <div className="kv-sheet__row">
              {gift.presets.map((v) => <button key={v} type="button" disabled={v > top} className={`kv-chip${v === n ? ' kv-chip--on' : ''}`} aria-pressed={v === n} onClick={() => pick(v)}>{v}</button>)}
            </div>
            <div className="kv-sheet__bal">{T('giftBal', { n: num(gift.balance) })}</div>
            <div className="kv-sheet__d">{gift.balance < gift.min ? T('e_low_balance') : T('giftD', { n: gift.dayMax })}</div>
            <button type="button" className="kv-btn kv-btn--gold" disabled={busy || n > top} onClick={send}>{T('giftBtn', { n })}</button>
          </>
        ) : <div className="kv-sheet__d">{T('giftNo')}</div>}
        <button type="button" className="kv-btn" onClick={onClose}>{T('back')}</button>
      </div>
    </div>
  );
}

export default function KingdomShowcase({ id, name, avatarUrl, classicBg, onClose, onChanged }) {
  const { lang } = useT();
  const T = kingdomText(lang);
  const { classes } = useSkin();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(false);
  const [gift, setGift] = useState(false);
  const [guide, setGuide] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const closeRef = useRef(onClose); closeRef.current = onClose;

  const load = useCallback(() => {
    let alive = true; setErr(false); setData(null);
    fetchKingdom(id).then((d) => {
      if (!alive) return;
      if (!d.hidden || d.me) setViewSkin(d.skin);
      setData(d);
    }).catch(() => { if (alive) setErr(true); });
    return () => { alive = false; };
  }, [id]);
  useEffect(() => load(), [load]);
  useEffect(() => {
    document.body.classList.add('kv-open');
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.classList.remove('kv-open'); window.removeEventListener('keydown', onKey); setViewSkin(null); };
  }, []);
  useEffect(() => { if (!note) return undefined; const t = setTimeout(() => setNote(''), 3500); return () => clearTimeout(t); }, [note]);

  const like = async () => {
    // лайк ставится навсегда, снять нельзя (Дрон 15.12)
    if (busy || !data || data.liked) return;
    const was = data; const on = true;
    setBusy(true); haptic('light');
    setData({ ...data, liked: on, likes: data.likes + 1 });
    try { const r = await likeKingdom(data.id, on); setData((d) => ({ ...d, liked: r.liked, likes: r.likes })); }
    catch { setData(was); setNote(T('e_any')); } finally { setBusy(false); }
  };
  const toggleHidden = async () => {
    if (busy || !data) return;
    setBusy(true);
    try { const r = await hideKingdom(!data.hidden); setData((d) => ({ ...d, hidden: r.hidden })); if (!r.hidden) setNote(T('nowShown')); }
    catch { setNote(T('e_any')); } finally { setBusy(false); }
  };

  const shown = data && (!data.hidden || data.me);
  const title = data?.name || name || '';
  const ava = data?.avatarUrl || avatarUrl;
  const hint = shown && (data.me && data.hidden ? T('isHidden') : !data.saved ? T(data.me ? 'stdMine' : 'std') : '');
  return createPortal(
    <div className="kv-root" role="dialog" aria-modal="true" aria-label={`${T('kingdom')} ${title}`}>
      <div className={`app kv-app ${data?.me ? 'kv-app--me' : ''} ${shown ? classes : ''}`}>
        {shown && <div className="kv-blur" aria-hidden="true" style={data.skin === 'classic' && classicBg ? { backgroundImage: `url(${classicBg})` } : undefined} />}
        {shown && <Frame data={data}><Scene data={data} classicBg={classicBg} /></Frame>}
        {!shown && (
          <div className="kv-state">
            {err ? <>{T('error')}<button type="button" className="kv-btn" onClick={load}>{T('retry')}</button></> : data ? T('hiddenT') : T('loading')}
          </div>
        )}
        <div className="kv-head">
          <button type="button" className="kv-round kv-back" onClick={onClose} aria-label={T('back')}><IcoBack /></button>
          <div className="kv-plate">
            {ava ? <img className="kv-ava" src={ava} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
            <div className="kv-plate__t"><small>{T('kingdom')}</small><b dir="auto">{title}</b></div>
          </div>
          {shown && data.me && (
            <div className="kv-head__me">
              <div className="kv-mini" role="img" aria-label={`${T('likes')}: ${data.likes}`}><IcoHeart on /><b>{data.likes}</b></div>
            </div>
          )}
        </div>
        {shown && data.me && (
          <div className="kv-sub">
            <button type="button" className={`kv-mini${data.hidden ? ' kv-mini--off' : ''}`} disabled={busy} onClick={toggleHidden}><IcoEye off={data.hidden} />{T(data.hidden ? 'show' : 'hide')}</button>
            <button type="button" className="kv-mini" onClick={() => setGuide(true)}>{T('how')}</button>
          </div>
        )}
        {hint && <div className="kv-hint">{hint}</div>}
        {shown && !data.me && (
          <div className="kv-foot">
              <>
                <button type="button" className={`kv-pill kv-pill--btn kv-like${data.liked ? ' kv-like--on' : ''}`} aria-pressed={data.liked} aria-label={T('like')} onClick={like}>
                  <IcoHeart on={data.liked} /><span>{T('like')}</span><b>{data.likes}</b>
                </button>
                {data.gift && <button type="button" className="kv-pill kv-pill--btn" onClick={() => setGift(true)}><IcoGift /><span>{T('gift')}</span></button>}
              </>
          </div>
        )}
        {guide && <GardenGuide onClose={() => setGuide(false)} />}
        {note && <div className="kv-note" role="status">{note}</div>}
        {gift && data?.gift && <GiftSheet data={data} T={T} onClose={() => setGift(false)} say={setNote}
          onSent={(r) => { setData((d) => ({ ...d, gift: { ...d.gift, balance: r.balance, left: r.left ?? d.gift.left } })); onChanged?.(); }} />}
      </div>
    </div>,
    document.body,
  );
}