// «Загадка пещеры» — словесная загадка на каждом уровне спуска в шахту
// Василиска (STAGE, задачи Олега 2026-08-16 / 2026-08-17).
//
// Olegka: «убери задания с цифрами, сделай ТОЛЬКО загадки, но чтобы их было
// много — хотя бы 200 штук, и чтобы они крутились и часто не повторялись».
// 2026-08-17: «делаем 3 уровня шахты и если отвечаешь неверно — тратишь жизнь».
// Теперь загадка встречает рыцаря на КАЖДОМ спуске (3 уровня), а неверный ответ
// сжигает жизнь. Когда жизни кончились — Василиск настигает рыцаря (родитель
// завершает заход через сервер).
//
// Банк загадок (262 шт.) лежит в ../data/caveRiddles. Чтобы загадки «крутились и
// часто не повторялись», ведём в localStorage очередь уже показанных индексов и
// не берём их снова, пока не пройдём почти весь банк. Разгадка открывает
// следующий шаг (реальный вызов делает родитель по onSolve); о неверном ответе
// сообщаем родителю через onWrong (он списывает жизнь на сервере).
import { useState, useMemo, useEffect } from 'react';
import { CAVE_RIDDLES, caveRiddleIndicesForLevel } from '../data/caveRiddles';
import { useT } from '../i18n/index.jsx';

// Загадки на других языках (22.12.2026): те же номера, что в caveRiddles.js.
const RIDDLE_LOADERS = {
  en: () => import('../data/riddles/en.json'), uk: () => import('../data/riddles/uk.json'),
  tr: () => import('../data/riddles/tr.json'), pt: () => import('../data/riddles/pt.json'),
  es: () => import('../data/riddles/es.json'), ar: () => import('../data/riddles/ar.json'),
};

// Очередь показанных загадок ведём отдельно по каждому уровню сложности —
// иначе один общий список быстро «съел» бы маленькую корзину уровня.
const SEEN_KEY = 'cv_cave_riddles_seen_v2';

function loadSeen() {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (_) { return {}; }
}

function saveSeen(obj) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(obj)); } catch (_) { /* ignore */ }
}

// Выбираем случайную загадку СЛОЖНОСТИ уровня из ещё НЕ показанных недавно; если
// такие в корзине закончились — сбрасываем окно уровня и берём из всей корзины.
// Чем глубже уровень шахты (1→3), тем сложнее корзина (Olegka STAGE 2026-08-17).
function pickRiddleIndex(level) {
  const tier = caveRiddleIndicesForLevel(level); // индексы загадок нужной сложности
  if (!tier.length) return 0;
  // Не повторяем, пока не показали почти всю корзину этого уровня.
  const noRepeat = Math.max(0, tier.length - 4);
  const seenAll = loadSeen();
  const lvlKey = String(Math.max(1, Math.min(3, Math.floor(Number(level) || 1))));
  let seen = Array.isArray(seenAll[lvlKey]) ? seenAll[lvlKey] : [];
  let pool = tier.filter((i) => !seen.includes(i));
  if (pool.length === 0) { seen = []; pool = tier.slice(); }
  const idx = pool[Math.floor(Math.random() * pool.length)];
  seen.push(idx);
  seenAll[lvlKey] = seen.slice(-noRepeat);
  saveSeen(seenAll);
  return idx;
}

// Ряд сердечек-жизней рыцаря.
function Lives({ lives, startLives }) {
  const { t } = useT();
  const total = Math.max(lives, startLives || 3);
  return (
    <div className="cpz-lives" aria-label={t('cpz.livesAria', { lives })}>
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} className={`cpz-life ${i < lives ? 'is-alive' : 'is-lost'}`}>
          {i < lives ? '❤️' : '🖤'}
        </span>
      ))}
    </div>
  );
}

export default function CavePuzzle({
  stage = 'level', level, depthTo, lives = 3, startLives = 3,
  onSolve, onWrong, onCancel, busy,
}) {
  const { t, lang } = useT();
  // Индекс и сама загадка фиксируются на всё время показа (не меняются при
  // перерисовке) — берём из банка без недавних повторов.
  const lvl0 = level || depthTo || 1;
  const idx = useMemo(() => pickRiddleIndex(lvl0), [lvl0]);
  const [bank, setBank] = useState(null); // null — словарь загадок ещё грузится
  useEffect(() => {
    let alive = true;
    const load = RIDDLE_LOADERS[lang];
    if (!load) { setBank([]); return undefined; }
    setBank(null);
    load().then((m) => { if (alive) setBank(m.default || m); }).catch(() => { if (alive) setBank([]); });
    return () => { alive = false; };
  }, [lang]);
  const riddle = bank ? (bank[idx] || CAVE_RIDDLES[idx] || CAVE_RIDDLES[0]) : { q: '…', options: [], answer: -1 };
  const [picked, setPicked] = useState(null);
  const [wrongPicks, setWrongPicks] = useState([]); // индексы уже неверных вариантов
  const [solved, setSolved] = useState(false);

  const lvl = lvl0;
  const DIFF_LABEL = { 1: t('cpz.diff1'), 2: t('cpz.diff2'), 3: t('cpz.diff3') };
  const diff = DIFF_LABEL[Math.max(1, Math.min(3, lvl))] || '';
  const title = t('cpz.title', { lvl });
  const sub = t('cpz.sub', { diff });

  const choose = (i) => {
    if (solved || busy) return;
    if (wrongPicks.includes(i)) return; // уже помечен неверным — не тратим жизнь снова
    setPicked(i);
    if (i === riddle.answer) {
      setSolved(true);
    } else {
      setWrongPicks((w) => (w.includes(i) ? w : [...w, i]));
      onWrong?.(); // родитель спишет жизнь на сервере; при 0 — завершит заход
    }
  };

  const wrong = wrongPicks.length > 0 && !solved;

  return (
    <div className="cpz-overlay" onClick={(e) => e.stopPropagation()}>
      <div className={`cpz-card ${wrong && picked !== null ? 'cpz-card--shake' : ''}`}>
        <div className="cpz-rune">🔮</div>
        <div className="cpz-title">{title}</div>
        <div className="cpz-sub">{sub}</div>

        <Lives lives={lives} startLives={startLives} />

        <div className="cpz-q">{riddle.q}</div>

        <div className="cpz-opts">
          {riddle.options.map((opt, i) => {
            const isWrong = wrongPicks.includes(i);
            const cls = solved && i === riddle.answer ? 'is-correct'
              : (isWrong ? 'is-wrong' : '');
            return (
              <button
                key={i}
                className={`cpz-opt ${cls}`}
                onClick={() => choose(i)}
                disabled={solved || busy || isWrong}
              >
                {opt}
              </button>
            );
          })}
        </div>

        {wrong && (
          <div className="cpz-feedback cpz-feedback--wrong">
            {t('cpz.wrong', { lives })}
          </div>
        )}
        {solved && (
          <div className="cpz-feedback cpz-feedback--ok">{t('cpz.solved')}</div>
        )}

        <div className="cpz-actions">
          <button className="cpz-btn cpz-btn--ghost" onClick={onCancel} disabled={busy}>
            {t('cpz.stay')}
          </button>
          <button
            className="cpz-btn cpz-btn--go"
            onClick={onSolve}
            disabled={!solved || busy}
          >
            {t('cpz.descend')}
          </button>
        </div>
      </div>
    </div>
  );
}
