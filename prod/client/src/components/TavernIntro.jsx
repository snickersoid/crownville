// «Таверна» — сюжетная сценка-заставка перед походом в пещеру Василиска
// (STAGE, задача Олега 2026-08-17).
//
// Olegka: «Перед входом в пещеру сделай Таверну в анимации под стиль Crownville,
// куда приходит наш рыцарь и садится за стол. К нему подходит незнакомка,
// садится рядом и рассказывает, что знает, где в лесу есть пещера с сокровищами,
// но там живёт древнее чудовище; кто его одолеет — получит несметное богатство,
// а она, прекрасная незнакомка, убежит с этим бесстрашным воином».
//
// Реализация — клиентская кат-сцена: рыцарь входит слева и садится за стол,
// незнакомка подходит справа и подсаживается, затем реплики диалога печатаются
// по клику. В конце — кнопка «В путь! К пещере», которая запускает вход (onDone).
import { useState, useEffect } from 'react';
import { startTavernFlute, stopTavernFlute } from '../utils/questAudio';
import { useT } from '../i18n/index.jsx';

// Реплики диалога. speaker: 'narrator' | 'stranger' | 'knight'. Тексты — по ключам i18n.
const LINE_KEYS = [
  { speaker: 'narrator', key: 'line1' },
  { speaker: 'stranger', key: 'line2' },
  { speaker: 'stranger', key: 'line3' },
  { speaker: 'stranger', key: 'line4' },
  { speaker: 'stranger', key: 'line5' },
  { speaker: 'knight', key: 'line6' },
];

export default function TavernIntro({ onDone, onSkip }) {
  const { t } = useT();
  const LINES = LINE_KEYS.map((l) => ({ speaker: l.speaker, text: t('tvi.' + l.key) }));
  const SPEAKER_NAME = { narrator: '', stranger: t('tvi.strangerName'), knight: t('tvi.knightName') };
  const [seated, setSeated] = useState(false);   // персонажи сели за стол
  const [step, setStep] = useState(0);           // индекс текущей реплики
  const [typed, setTyped] = useState('');        // напечатанная часть реплики
  const [signDown, setSignDown] = useState(false); // вывеска сброшена → видны руны

  // Небольшая задержка, пока играет «вход и посадка» персонажей.
  useEffect(() => {
    const t = setTimeout(() => setSeated(true), 1600);
    return () => clearTimeout(t);
  }, []);

  // Средневековая флейта на время беседы в таверне. Играет независимо от тумблера
  // музыки (Olegka STAGE 2026-08-18), затихает при уходе из сцены.
  useEffect(() => {
    startTavernFlute();
    return () => stopTavernFlute();
  }, []);

  // Печатающийся текст текущей реплики.
  useEffect(() => {
    if (!seated) return;
    const full = LINES[step]?.text || '';
    setTyped('');
    let i = 0;
    const id = setInterval(() => {
      i += 1;
      setTyped(full.slice(0, i));
      if (i >= full.length) clearInterval(id);
    }, 18);
    return () => clearInterval(id);
  }, [seated, step]);

  const line = LINES[step] || LINES[LINES.length - 1];
  const fullyTyped = typed.length >= (line.text || '').length;
  const isLast = step >= LINES.length - 1;

  const advance = () => {
    if (!seated) return;
    if (!fullyTyped) { setTyped(line.text); return; } // домотать печать по клику
    if (!isLast) setStep((s) => s + 1);
  };

  return (
    <div className="tav-overlay" onClick={advance}>
      <div className="tav-scene">
        <img className="tav-bg" src="/tavern-bg.png" alt="" />
        {/* Древние руны, начертанные на камне за вывеской. Видны, когда вывеску
            сбрасывают тапом (задача Olegka 2026-08-19). */}
        <img
          className={`tav-runes ${signDown ? 'is-revealed' : ''}`}
          src="/tavern-runes.png"
          alt=""
          aria-hidden="true"
        />
        <div className="tav-vignette" />

        {/* Вывеска таверны, висит над камином (Olegka STAGE 2026-08-17).
            Тап по вывеске сбрасывает её — за ней открываются древние руны. */}
        <div
          className={`tav-signboard ${signDown ? 'is-fallen' : ''}`}
          role="button"
          title={t('tvi.signboardHint')}
          onClick={(e) => { e.stopPropagation(); if (!signDown) setSignDown(true); }}
        >
          <span className="tav-signboard__chain tav-signboard__chain--l" />
          <span className="tav-signboard__chain tav-signboard__chain--r" />
          <span className="tav-signboard__plate">{t('tvi.signboardPlate')}</span>
        </div>

        {/* Стол и персонажи */}
        <div className={`tav-stage ${seated ? 'is-seated' : ''}`}>
          <img className={`tav-char tav-char--knight ${seated ? 'is-seated' : ''}`} src="/tavern-knight.png" alt={t('tvi.knightName')} />
          <div className="tav-table" />
          <img className={`tav-char tav-char--stranger ${seated ? 'is-seated' : ''}`} src="/tavern-stranger.png" alt={t('tvi.strangerName')} />
        </div>

        {/* Кнопка «пропустить» */}
        <button className="tav-skip" onClick={(e) => { e.stopPropagation(); onSkip ? onSkip() : onDone?.(); }}>
          {t('tvi.skip')}
        </button>

        {/* Диалоговое окно */}
        {seated && (
          <div className={`tav-dialog tav-dialog--${line.speaker}`} onClick={(e) => e.stopPropagation()}>
            {SPEAKER_NAME[line.speaker] && (
              <div className="tav-speaker">
                {line.speaker === 'stranger' ? '🌹 ' : '🛡️ '}{SPEAKER_NAME[line.speaker]}
              </div>
            )}
            <div className="tav-text">{typed}<span className="tav-caret">▌</span></div>

            <div className="tav-dialog__foot">
              {isLast && fullyTyped ? (
                <button className="tav-go" onClick={onDone}>{t('tvi.go')}</button>
              ) : (
                <button className="tav-next" onClick={advance}>
                  {fullyTyped ? t('tvi.next') : '…'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
