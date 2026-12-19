// «Печать стражей рун» — головоломка на память, встающая ПОСЛЕ словесной загадки
// на пути к спящему Василиску (задача Олега 2026-09-11: «усложнить вход в пещеру,
// вставим головоломку после загадок»).
//
// Древняя печать вспыхивает узором рун; рыцарь должен повторить порядок вспышек.
// Чем глубже уровень шахты (1→3), тем длиннее узор. Ошибка НЕ жжёт жизнь (жизни
// тратит только неверная загадка на сервере) — печать просто сбрасывается и
// показывается заново, так что вход становится дольше и труднее, но честно.
// Разгадка открывает кнопку спуска (реальный спуск делает родитель по onSolve).
import { useState, useMemo, useEffect, useRef } from 'react';
import { useT } from '../i18n/index.jsx';

// Набор рун печати (Старший Футарк) — визуально «древние», хорошо различимы.
// Olegka 2026-09-14 «усложни печать Рун»: расширен с 5 до 7 рун — больше вариантов
// на выбор, узор труднее запомнить и угадать.
const RUNES = ['ᚨ', 'ᚱ', 'ᛞ', 'ᛟ', 'ᚷ', 'ᚹ', 'ᛉ'];

// Длина узора растёт с глубиной шахты. Olegka 2026-09-14 «усложни печать Рун»:
// узор удлинён — ур.1 → 4, ур.2 → 6, ур.3 → 8 вспышек (было 3/4/5).
function makeSeq(level) {
  const lvl = Math.max(1, Math.min(3, Math.floor(Number(level) || 1)));
  const len = Math.min(9, 2 + lvl * 2);
  const s = [];
  for (let i = 0; i < len; i++) s.push(Math.floor(Math.random() * RUNES.length));
  return s;
}

export default function CaveRuneLock({ level = 1, onSolve, onWrong, onCancel, busy }) {
  const { t } = useT();
  // Узор фиксируется на всё время показа печати (не пересобирается при перерисовке).
  const seq = useMemo(() => makeSeq(level), [level]);
  const [phase, setPhase] = useState('watch'); // watch | input | solved
  const [flashIdx, setFlashIdx] = useState(-1); // подсвеченная руна во время показа/тапа
  const [inputLen, setInputLen] = useState(0);  // сколько верных рун уже повторено
  const [shake, setShake] = useState(false);
  const [round, setRound] = useState(0);        // счётчик перепоказов узора (при ошибке)
  const timers = useRef([]);

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  // Фаза наблюдения: проигрываем последовательность вспышек, затем разрешаем ввод.
  useEffect(() => {
    if (phase !== 'watch') return undefined;
    clearTimers();
    setFlashIdx(-1);
    setInputLen(0);
    // Olegka 2026-09-14 «усложни печать Рун»: вспышки короче и быстрее — узор
    // мелькает живее, запомнить длинную последовательность сложнее.
    let tAcc = 450; // короткая пауза перед первой вспышкой
    seq.forEach((rune) => {
      timers.current.push(setTimeout(() => setFlashIdx(rune), tAcc));
      timers.current.push(setTimeout(() => setFlashIdx(-1), tAcc + 340));
      tAcc += 520;
    });
    timers.current.push(setTimeout(() => setPhase('input'), tAcc + 120));
    return clearTimers;
  }, [phase, round, seq]);

  // Чистим таймеры при размонтировании.
  useEffect(() => clearTimers, []);

  const tap = (i) => {
    if (phase !== 'input' || busy) return;
    if (i === seq[inputLen]) {
      // Верная руна — короткая подсветка и шаг вперёд.
      setFlashIdx(i);
      timers.current.push(setTimeout(() => setFlashIdx(-1), 170));
      const next = inputLen + 1;
      if (next >= seq.length) setPhase('solved');
      else setInputLen(next);
    } else {
      // Ошибка — печать сбрасывается и показывает узор заново (жизнь НЕ теряется,
      // но «прохождение» Василиска падает на 10% — Olegka 2026-09-11).
      onWrong?.();
      setShake(true);
      setPhase('reset');
      timers.current.push(setTimeout(() => setShake(false), 360));
      timers.current.push(setTimeout(() => { setRound((r) => r + 1); setPhase('watch'); }, 460));
    }
  };

  const lvl = Math.max(1, Math.min(3, Math.floor(Number(level) || 1)));
  const title = t('crl.title', { lvl });
  const hint = phase === 'solved' ? t('crl.solved')
    : phase === 'reset' ? t('crl.wrong')
    : phase === 'watch' ? t('crl.watch')
    : t('crl.input', { done: inputLen, total: seq.length });

  return (
    <div className="cpz-overlay" onClick={(e) => e.stopPropagation()}>
      <div className={`cpz-card ${shake ? 'cpz-card--shake' : ''}`}>
        <div className="cpz-rune">🔷</div>
        <div className="cpz-title">{title}</div>
        <div className="cpz-sub">{t('crl.sub')}</div>

        <div className="crl-pad">
          {RUNES.map((r, i) => (
            <button
              key={i}
              className={`crl-rune ${flashIdx === i ? 'is-lit' : ''}`}
              onClick={() => tap(i)}
              disabled={phase !== 'input' || busy}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="crl-dots" aria-hidden="true">
          {seq.map((_, i) => (
            <span key={i} className={`crl-dot ${i < inputLen ? 'is-done' : ''}`} />
          ))}
        </div>

        <div className={`cpz-feedback ${phase === 'solved' ? 'cpz-feedback--ok' : (phase === 'reset' ? 'cpz-feedback--wrong' : '')}`}>
          {hint}
        </div>

        <div className="cpz-actions">
          <button className="cpz-btn cpz-btn--ghost" onClick={onCancel} disabled={busy}>
            {t('crl.stay')}
          </button>
          <button
            className="cpz-btn cpz-btn--go"
            onClick={onSolve}
            disabled={phase !== 'solved' || busy}
          >
            {t('crl.descend')}
          </button>
        </div>
      </div>
    </div>
  );
}
