// LAMP50-3112: фонд = половина потраченных CROWN.
// LAMPFUND-1912: подраздел «Лампа джина» в разделе «Король» (Олег 19.12.2026). Данные: GET /api/lamp-fund/state (server/routes/lamp-fund.js).
import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useT } from '../i18n';

const TX = {
  ru: {
    title: 'Лампа джина', sub: 'NFT «Стамбул»', lamps: 'ламп', open: 'Подробнее', close: 'Свернуть',
    intro: "Лампа Аладдина исполняет желания: джинн делит между владельцами 10 ламп «Стамбул» половину CROWN, потраченных в Royal Tap.",
    total: 'Покупки в Royal Tap', pool: "Фонд ламп", day: 'За 24 ч', accrued: 'Уже начислено лампам',
    seats: 'Места ламп', place: 'Место', share: 'Доля', free: 'свободно', you: 'ты', est: '≈ из всех покупок', got: 'начислено',
    rulesT: 'Как это работает',
    rules: [
      "Лампу можно сминтить, только когда у тебя есть все 6 NFT скинов.",
      "Половина потраченных в Royal Tap CROWN (с покупок за GRAM - половина дохода платформы) идёт в фонд ламп: 60% — трём первым лампам (50/30/20), 40% — остальным поровну.",
      "Раздача раз в неделю, в понедельник 00:00 МСК, в CROWN.",
      "Доля несобранной лампы копится и достанется тому, кто её соберёт. Без полного набора NFT лампа на паузе.",
    ],
    note: 'Остальные тапальщики тоже не забыты: возможно, Royal Tap станет токеном лояльности экосистемы, возможны ресурсы в Кроунвиле 1.0 и 2.0. Это пока не решено.',
    weekT: "Эта неделя", payIn: "раздача через", d: "д", h: "ч", pend: "копилка", pausedL: "пауза: нет полного набора", weekS: "на этой неделе", waitL: "ждёт хозяина", pendAll: "В копилках",
    supportL: "Выкуп и сжигание CROWN", platformL: "Доход платформы", devL: "на развитие",
    feedT: "Свежие поступления в фонд", justNow: "только что", mi: " мин",
    upd: 'обновляется онлайн', err: 'Не удалось загрузить',
  },
  en: {
    title: "Genie's Lamp", sub: 'NFT "Istanbul"', lamps: 'lamps', open: 'Details', close: 'Collapse',
    intro: "Aladdin's lamp grants wishes: the genie shares half of the CROWN spent in Royal Tap among the owners of the 10 Istanbul lamps.",
    total: 'Royal Tap purchases', pool: "Lamp fund", day: 'Last 24h', accrued: 'Already credited to lamps',
    seats: 'Lamp seats', place: 'Place', share: 'Share', free: 'free', you: 'you', est: '≈ of all purchases', got: 'credited',
    rulesT: 'How it works',
    rules: [
      "You can mint a lamp only when you hold all 6 skin NFTs.",
      "Half of the CROWN spent in Royal Tap (for GRAM purchases, half of the platform's income) goes to the lamp fund: 60% to the first three lamps (50/30/20), 40% shared equally by the rest.",
      "Payout once a week, Monday 00:00 Moscow time, in CROWN.",
      "An uncollected lamp's share is saved for whoever collects it. Without the full NFT set a lamp is paused.",
    ],
    note: 'Other tappers are not forgotten: Royal Tap may become the ecosystem loyalty token, and there may be resources in Crownville 1.0 and 2.0. Not decided yet.',
    weekT: "This week", payIn: "payout in", d: "d", h: "h", pend: "piggy bank", pausedL: "paused: no full set", weekS: "this week", waitL: "waiting for owner", pendAll: "In piggy banks",
    supportL: "CROWN buyback & burn", platformL: "Platform income", devL: "development",
    feedT: "Latest additions to the fund", justNow: "just now", mi: " min",
    upd: 'live', err: 'Failed to load',
  },
  uk: {
    title: 'Лампа джина', sub: 'NFT «Стамбул»', lamps: 'ламп', open: 'Докладніше', close: 'Згорнути',
    intro: "Лампа Аладдіна виконує бажання: джин ділить між власниками 10 ламп «Стамбул» половину CROWN, витрачених у Royal Tap.",
    total: 'Покупки в Royal Tap', pool: "Фонд ламп", day: 'За 24 год', accrued: 'Вже нараховано лампам',
    seats: 'Місця ламп', place: 'Місце', share: 'Частка', free: 'вільно', you: 'ти', est: '≈ з усіх покупок', got: 'нараховано',
    rulesT: 'Як це працює',
    rules: [
      "Лампу можна змінтити, лише коли в тебе є всі 6 NFT скинів.",
      "Половина витрачених у Royal Tap CROWN (з покупок за GRAM - половина доходу платформи) іде у фонд ламп: 60% — трьом першим лампам (50/30/20), 40% — решті порівну.",
      "Роздача раз на тиждень, у понеділок 00:00 за Москвою, у CROWN.",
      "Частка незібраної лампи копиться і дістанеться тому, хто її збере. Без повного набору NFT лампа на паузі.",
    ],
    note: 'Інших тапальників теж не забуто: можливо, Royal Tap стане токеном лояльності екосистеми, можливі ресурси в Кроунвілі 1.0 і 2.0. Це ще не вирішено.',
    weekT: "Цей тиждень", payIn: "роздача через", d: "д", h: "г", pend: "скарбничка", pausedL: "пауза: немає повного набору", weekS: "цього тижня", waitL: "чекає власника", pendAll: "У скарбничках",
    supportL: "Викуп і спалювання CROWN", platformL: "Дохід платформи", devL: "на розвиток",
    feedT: "Свіжі надходження у фонд", justNow: "щойно", mi: " хв",
    upd: 'оновлюється онлайн', err: 'Не вдалося завантажити',
  },
  es: {
    title: 'Lámpara del genio', sub: 'NFT «Estambul»', lamps: 'lámparas', open: 'Detalles', close: 'Ocultar',
    intro: "La lámpara de Aladino concede deseos: el genio reparte la mitad de los CROWN gastados en Royal Tap entre los dueños de las 10 lámparas Estambul.",
    total: 'Compras en Royal Tap', pool: "Fondo de lámparas", day: 'Últimas 24 h', accrued: 'Ya acreditado a lámparas',
    seats: 'Puestos', place: 'Puesto', share: 'Parte', free: 'libre', you: 'tú', est: '≈ de todas las compras', got: 'acreditado',
    rulesT: 'Cómo funciona',
    rules: [
      "Solo puedes mintear una lámpara cuando tienes los 6 NFT de skins.",
      "La mitad de los CROWN gastados en Royal Tap (en compras con GRAM, la mitad de los ingresos de la plataforma) va al fondo: 60% a las tres primeras lámparas (50/30/20), 40% a partes iguales entre el resto.",
      "Reparto una vez por semana, lunes 00:00 (hora de Moscú), en CROWN.",
      "La parte de una lámpara sin dueño se guarda para quien la reúna. Sin el set completo de NFT la lámpara queda en pausa.",
    ],
    note: 'Los demás jugadores no quedan olvidados: Royal Tap podría convertirse en token de fidelidad del ecosistema, y podría haber recursos en Crownville 1.0 y 2.0. Aún no está decidido.',
    weekT: "Esta semana", payIn: "reparto en", d: "d", h: "h", pend: "hucha", pausedL: "pausa: set incompleto", weekS: "esta semana", waitL: "espera dueño", pendAll: "En huchas",
    supportL: "Recompra y quema de CROWN", platformL: "Ingresos de la plataforma", devL: "desarrollo",
    feedT: "Últimos aportes al fondo", justNow: "ahora", mi: " min",
    upd: 'en vivo', err: 'No se pudo cargar',
  },
  pt: {
    title: 'Lâmpada do gênio', sub: 'NFT «Istambul»', lamps: 'lâmpadas', open: 'Detalhes', close: 'Recolher',
    intro: "A lâmpada de Aladim realiza desejos: o gênio divide metade dos CROWN gastos no Royal Tap entre os donos das 10 lâmpadas Istambul.",
    total: 'Compras no Royal Tap', pool: "Fundo das lâmpadas", day: 'Últimas 24 h', accrued: 'Já creditado às lâmpadas',
    seats: 'Lugares', place: 'Lugar', share: 'Parte', free: 'livre', you: 'você', est: '≈ de todas as compras', got: 'creditado',
    rulesT: 'Como funciona',
    rules: [
      "Você só pode mintar uma lâmpada quando tiver os 6 NFTs de skins.",
      "Metade dos CROWN gastos no Royal Tap (nas compras com GRAM, metade da receita da plataforma) vai para o fundo: 60% para as três primeiras lâmpadas (50/30/20), 40% igualmente entre as demais.",
      "Distribuição uma vez por semana, segunda 00:00 (horário de Moscou), em CROWN.",
      "A parte de uma lâmpada sem dono fica guardada para quem a reunir. Sem o conjunto completo de NFTs a lâmpada fica em pausa.",
    ],
    note: 'Os outros jogadores não foram esquecidos: o Royal Tap pode virar token de fidelidade do ecossistema, e pode haver recursos no Crownville 1.0 e 2.0. Ainda não está decidido.',
    weekT: "Esta semana", payIn: "distribuição em", d: "d", h: "h", pend: "cofrinho", pausedL: "pausa: conjunto incompleto", weekS: "esta semana", waitL: "aguarda dono", pendAll: "Nos cofrinhos",
    supportL: "Recompra e queima de CROWN", platformL: "Receita da plataforma", devL: "desenvolvimento",
    feedT: "Últimas entradas no fundo", justNow: "agora", mi: " min",
    upd: 'ao vivo', err: 'Falha ao carregar',
  },
  tr: {
    title: 'Cin Lambası', sub: 'NFT «İstanbul»', lamps: 'lamba', open: 'Ayrıntılar', close: 'Kapat',
    intro: "Alaaddin'in lambası dilek gerçekleştirir: cin, Royal Tap'te harcanan CROWN'un yarısını 10 İstanbul lambasının sahipleri arasında paylaştırır.",
    total: 'Royal Tap alımları', pool: "Lamba fonu", day: 'Son 24 saat', accrued: 'Lambalara yazılan',
    seats: 'Lamba yerleri', place: 'Sıra', share: 'Pay', free: 'boş', you: 'sen', est: '≈ tüm alımlardan', got: 'yazıldı',
    rulesT: 'Nasıl çalışır',
    rules: [
      "Lambayı ancak 6 skin NFT'sinin hepsine sahipken mint edebilirsin.",
      "Royal Tap'te harcanan CROWN'un yarısı (GRAM alımlarında platform gelirinin yarısı) lamba fonuna gider: %60 ilk üç lambaya (50/30/20), %40 diğerlerine eşit.",
      "Dağıtım haftada bir, pazartesi 00:00 (Moskova saati), CROWN ile.",
      "Toplanmamış lambanın payı birikir ve onu toplayana kalır. Tam NFT seti yoksa lamba duraklatılır.",
    ],
    note: 'Diğer oyuncular da unutulmadı: Royal Tap ekosistemin sadakat token\'ı olabilir, Crownville 1.0 ve 2.0\'da kaynaklar olabilir. Henüz karar verilmedi.',
    weekT: "Bu hafta", payIn: "dağıtıma", d: "g", h: "s", pend: "kumbara", pausedL: "duraklatıldı: set eksik", weekS: "bu hafta", waitL: "sahibini bekliyor", pendAll: "Kumbaralarda",
    supportL: "CROWN geri alım ve yakım", platformL: "Platform geliri", devL: "geliştirme",
    feedT: "Fona son eklenenler", justNow: "az önce", mi: " dk",
    upd: 'canlı', err: 'Yüklenemedi',
  },
  ar: {
    title: 'مصباح الجني', sub: 'NFT «إسطنبول»', lamps: 'مصابيح', open: 'التفاصيل', close: 'إخفاء',
    intro: "مصباح علاء الدين يحقق الأمنيات: يقسم الجني نصف عملات CROWN المنفقة في Royal Tap بين مالكي مصابيح إسطنبول العشرة.",
    total: 'مشتريات Royal Tap', pool: "صندوق المصابيح", day: 'آخر 24 ساعة', accrued: 'المقيّد للمصابيح',
    seats: 'مقاعد المصابيح', place: 'المركز', share: 'الحصة', free: 'شاغر', you: 'أنت', est: '≈ من كل المشتريات', got: 'مقيّد',
    rulesT: 'كيف يعمل',
    rules: [
      "لا يمكنك سكّ المصباح إلا عندما تملك كل الـ NFT الستة للسكنات.",
      "نصف عملات CROWN المنفقة في Royal Tap (وفي مشتريات GRAM نصف دخل المنصة) يذهب إلى صندوق المصابيح: 60% لأول ثلاثة مصابيح (50/30/20) و40% بالتساوي للبقية.",
      "التوزيع مرة في الأسبوع، الاثنين 00:00 بتوقيت موسكو، بـ CROWN.",
      "حصة المصباح غير المجموع تُدّخر لمن يجمعه. بدون مجموعة NFT كاملة يتوقف المصباح.",
    ],
    note: 'لم ننسَ بقية اللاعبين: قد يصبح Royal Tap رمز ولاء للمنظومة، وقد تكون هناك موارد في Crownville 1.0 و2.0. لم يُحسم ذلك بعد.',
    weekT: "هذا الأسبوع", payIn: "التوزيع بعد", d: "ي", h: "س", pend: "حصّالة", pausedL: "متوقف: مجموعة ناقصة", weekS: "هذا الأسبوع", waitL: "بانتظار مالك", pendAll: "في الحصّالات",
    supportL: "إعادة شراء وحرق CROWN", platformL: "دخل المنصة", devL: "للتطوير",
    feedT: "آخر ما دخل الصندوق", justNow: "الآن", mi: " د",
    upd: 'مباشر', err: 'تعذّر التحميل',
  },
};

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU');
const ago = (at, now, L) => { const s = Math.max(0, Math.floor((Number(now || Date.now()) - Number(at)) / 1000)); if (s < 60) return L.justNow;
  const m = Math.floor(s / 60); if (m < 60) return `${m}${L.mi}`; const h = Math.floor(m / 60); return h < 24 ? `${h}${L.h}` : `${Math.floor(h / 24)}${L.d}`; };
// плавная докрутка числа к новому значению (1,5 с)
function useRolling(target) {
  const [v, setV] = useState(target);
  const from = useRef(null); // первое значение показываем сразу, докручиваем только прибавку
  useEffect(() => {
    const a = from.current, b = Number(target) || 0;
    if (a == null || !b || Math.abs(b - a) < 0.5) { setV(b); from.current = b || null; return undefined; }
    let raf = 0; const t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / 1500), e = 1 - Math.pow(1 - k, 3), x = a + (b - a) * e; setV(x); from.current = x; if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}
const left = (at, L) => { const m = Math.max(0, Math.floor((Number(at) - Date.now()) / 60000)); const dd = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60); return dd ? `${dd}${L.d} ${hh}${L.h}` : `${hh}${L.h} ${m % 60}m`; };

export default function LampFund() {
  const ctx = useT();
  const lang = String(ctx.lang || ctx.locale || ctx.language || 'ru').slice(0, 2);
  // LAMPBADGE-1912: при первом заходе блок развёрнут, чтобы игрок сразу увидел лампу; дальше свёрнут
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('cv.lamp.opened1912') !== '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('cv.lamp.opened1912', '1'); } catch { /* приватный режим */ } }, []);
  const [d, setD] = useState(null);
  const [err, setErr] = useState(false);

  const load = useCallback(() => {
    const initData = window.Telegram?.WebApp?.initData || '';
    fetch('/api/lamp-fund/state', { headers: { 'x-telegram-init-data': initData } })
      .then((r) => r.json()).then((j) => { if (j && j.ok) { setD(j); setErr(false); } else setErr(true); })
      .catch(() => setErr(true));
  }, []);
  const L = TX[lang] || TX.en;
  // фонд растёт на глазах: обновление раз в 30 мин (Олег 19.12) и сразу при каждом открытии блока; число плавно
  // докручивается, прирост с прошлого раза вспыхивает «+N»
  useEffect(() => { load(); const id = setInterval(load, 30 * 60000); return () => clearInterval(id); }, [load, open]);
  const pool = useRolling(d ? d.pool : 0);
  const [bump, setBump] = useState(0);
  const prevPool = useRef(null);
  useEffect(() => {
    if (!d) return undefined;
    const p = prevPool.current; prevPool.current = d.pool;
    if (p != null && d.pool - p >= 0.5) { setBump(d.pool - p); const t = setTimeout(() => setBump(0), 4000); return () => clearTimeout(t); }
    return undefined;
  }, [d]);
  const bumpBadge = bump > 0 && <span style={{ marginInlineStart: 6, padding: '1px 6px', borderRadius: 10, background: 'rgba(129,199,132,0.25)', color: '#a5d6a7', fontSize: 11, fontWeight: 700, animation: 'lfPop 0.6s ease-out' }}>+{fmt(bump)}</span>;

  // ART-1912: оформление артом из Flow (тёплая рамка, плашки, медали, копилка) — /assets/king/*
  const A = (n) => `/assets/king/${n}.webp`;
  const gold = '#ffd77a';
  const cream = '#f2e4c4';
  const ts = '0 1px 2px #000, 0 0 6px rgba(0,0,0,0.65)';
  const box = { margin: '12px 0', borderStyle: 'solid', borderWidth: 14, borderColor: 'transparent', borderImage: `url(${A('frame-w')}) 32 / 14px round`,
    background: 'radial-gradient(ellipse at 50% 25%, #4d2212 0%, #2c1009 55%, #1a0805 100%)', backgroundClip: 'padding-box', padding: '10px 10px', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.55))' };
  const plaque = (v, h) => ({ borderStyle: 'solid', borderWidth: `${v}px ${h}px`, borderColor: 'transparent', borderImage: `url(${A('plaque-w')}) 22 82 fill / ${v}px ${h}px stretch` });
  const plain = { borderRadius: 8, background: 'linear-gradient(90deg, rgba(0,0,0,0.38), rgba(70,30,12,0.38))', borderTop: '1px solid rgba(255,205,120,0.30)', borderBottom: '1px solid rgba(255,205,120,0.18)', padding: '4px 8px' };
  const stat = { flex: 1, minWidth: 0, textAlign: 'center', ...plaque(7, 26), padding: '5px 4px 1px' };
  const nf = (x, dg) => Number(x).toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: dg });
  const pctTxt = (p) => (Math.abs(p - Math.round(p)) < 0.005 ? nf(Math.round(p), 0) : nf(p, 1)) + (lang === 'en' ? '%' : ' %');
  const [rulesOpen, setRulesOpen] = useState(false);
  const foldBtn = (isOpen) => (
    <div style={{ position: 'relative', width: 30, height: 30, flex: '0 0 30px' }} aria-label={isOpen ? L.close : L.open}>
      <img src={A('medal-n')} alt="" style={{ width: 30, height: 30, display: 'block' }} />
      <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: gold, fontSize: 12, textShadow: ts, }}>{isOpen ? '▲' : '▼'}</span>
    </div>
  );
  const medal = (s) => {
    const src = s.place <= 3 ? A('medal-' + s.place) : A('medal-n');
    const col = s.place === 1 ? '#5a3a00' : s.place === 2 ? '#2f3540' : s.place === 3 ? '#4a2410' : gold;
    return (
      <div style={{ position: 'relative', width: 30, height: 30, flex: '0 0 30px' }}>
        <img src={src} alt="" style={{ width: 30, height: 30, display: 'block' }} />
        <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingBottom: s.place <= 3 ? 3 : 0, fontWeight: 900, fontSize: 13, color: col, textShadow: s.place <= 3 ? '0 1px 0 rgba(255,255,255,0.5)' : ts }}>{s.place}</span>
      </div>
    );
  };

  return (
    <div style={box} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div onClick={() => setOpen((v) => !v)} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
        <img src={A('lamp-emblem')} alt="" style={{ width: 50, height: 50, flex: '0 0 50px', filter: 'drop-shadow(0 0 6px rgba(255,190,60,0.6))' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: gold, fontWeight: 800, fontSize: 17, textShadow: ts }}>{L.title}</div>
          <div style={{ fontSize: 12.5, color: cream, display: 'flex', alignItems: 'center', gap: 4, textShadow: ts }}>
            {!d ? (err ? L.err : '…') : open
              ? <>{L.lamps} {d.minted}/{d.seatsTotal}</>
              : <><img src={A('coins')} alt="" style={{ width: 14, height: 18 }} /><b style={{ color: '#ffe08a' }}>{fmt(pool)}</b> CROWN{bumpBadge} · {L.lamps} {d.minted}/{d.seatsTotal}</>}
          </div>
        </div>
        {foldBtn(open)}
      </div>

      {open && d && (
        <div style={{ marginTop: 10 }}>
          {d.demo && <div style={{ marginBottom: 6, fontSize: 10, color: '#ffab91', textAlign: 'center' }}>{trx("STAGE · заглушка")}</div>}
          <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
            <div style={stat}><div style={{ fontSize: 10, color: '#e8d3a8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{L.total}</div><div style={{ color: '#fff', fontWeight: 800, fontSize: 16, textShadow: ts }}>{fmt(d.total)}</div></div>
            <div style={stat}><div style={{ fontSize: 10, color: '#e8d3a8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{L.pool}</div>
              <div style={{ color: gold, fontWeight: 900, fontSize: 18, textShadow: bump ? '0 0 10px #ffd54f, 0 1px 2px #000' : ts, transition: 'text-shadow 0.4s' }}>{fmt(pool)}</div></div>
          </div>
          <div style={{ fontSize: 11.5, color: cream, textAlign: 'center', marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, textShadow: ts }}>
            <img src={A('hourglass')} alt="" style={{ width: 12, height: 20 }} /> CROWN · {L.payIn} {left(d.nextPayout, L)}
          </div>
          <style>{'@keyframes lfPop{0%{transform:scale(1.25);opacity:.4}100%{transform:scale(1);opacity:1}}'}</style>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {d.seats.map((s) => (
              <div key={s.place} style={{ ...(s.place <= 3 ? { ...plaque(5, 21), padding: '1px 6px' } : plain), display: 'flex', alignItems: 'center', gap: 8, fontSize: 13,
                opacity: s.paused ? 0.85 : 1, filter: s.mine ? 'drop-shadow(0 0 6px rgba(255,215,106,0.9))' : 'none' }}>
                {medal(s)}
                <div style={{ width: 46, color: '#ffe08a', fontWeight: 800, textShadow: ts }}>{pctTxt(s.pct)}</div>
                <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textShadow: ts }}>
                  <span style={{ color: s.filled ? '#fff' : '#cdb994', fontWeight: s.filled ? 700 : 500 }}>{s.filled ? <>{s.name}{s.mine ? ` (${L.you})` : ''}</> : L.free}</span>
                  {s.paused && <div style={{ fontSize: 10, color: '#ffbf73', lineHeight: 1.1 }}>{L.pausedL}</div>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 800, color: s.active ? '#a6ef9e' : s.paused ? '#ffc27a' : '#f1dfb2', textShadow: ts }}>
                  {!s.active && <img src={A(s.paused ? 'hourglass' : 'jar')} alt="" style={{ width: s.paused ? 12 : 20, height: 20 }} />}
                  {s.active ? fmt(s.accrued) : fmt(s.pending + s.week)}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '4px 14px', marginTop: 8, fontSize: 11, color: '#e8d6b0', textShadow: ts }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><img src={A('jar')} alt="" style={{ width: 16, height: 16 }} />{L.pend} · {L.waitL}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><img src={A('hourglass')} alt="" style={{ width: 10, height: 16 }} />{String(L.pausedL).split(':')[0]}</span>
          </div>

          <div style={{ marginTop: 10, fontSize: 12, color: cream, lineHeight: 1.45, textAlign: 'center', textShadow: ts }}>
            <div>{L.rules[1]}</div>
            <div style={{ marginTop: 2 }}>{L.rules[2]}</div>
          </div>
          <div onClick={() => setRulesOpen((v) => !v)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8, cursor: 'pointer', color: gold, fontSize: 12, fontWeight: 700, textShadow: ts }}>
            <img src={A('scroll')} alt="" style={{ width: 28, height: 20 }} />{L.rulesT} {rulesOpen ? '▲' : '▼'}
          </div>
          {rulesOpen && (
            <div style={{ marginTop: 6, fontSize: 11.5, color: '#eadcbc', lineHeight: 1.45, textShadow: ts }}>
              {L.rules.map((r, i) => <div key={i} style={{ marginBottom: 4 }}>• {r}</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
