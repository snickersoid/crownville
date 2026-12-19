import { useState, useEffect } from 'react';
import { useT } from '../i18n/index.jsx';
import { computeSiegeTiming, fmtClock } from './siegeTiming';

// Страница «Осада — Баталия года» (задача Olegka 2026-09-16).
// Открывается кнопкой «Осада» с титульной ИЛИ баннером приближения Ходоков.
// До прихода Ходоков — описание события + живой обратный отсчёт (взят из раздела
// «Ходоки»). Кнопка просмотра битвы неактивна, пока осада не началась. Во время
// осады — «Смотреть битву», после — «Смотреть запись» (пропустил онлайн — глянь
// в записи; п.3 задачи).
export default function SiegePanel({ data, onClose, onWatchSiege }) {
  const { t } = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const { siege, walkersArriveMsLeft, hadSiege } = computeSiegeTiming(data, now);
  // Приватный предпросмотр исхода убран по просьбе владельца (Olegka 2026-09-17):
  // «убери для меня предпросмотр — я готов смотреть со всеми эту баталию». Теперь
  // владелец видит ровно то же, что и все: битву можно смотреть в осаду/в записи.
  // Olegka 2026-09-18 (text): «Сейчас просмотр повтора закрывается и идёт таймер до
  // 12.00 МСК» — ДО прихода Ходоков смотреть НЕЧЕГО: только обратный отсчёт. Кнопка
  // «Смотреть» появляется в момент прихода (siege) — тогда это ОДНА баталия для всех
  // (опоздавший видит продолжение, а не новую), а после — повтор.
  // Кнопка «Наблюдать за осадой» должна становиться активной РОВНО в момент, когда
  // отсчёт до 12:00 МСК истёк (Olegka 2026-09-18). Серверный флаг st.siege прилетает
  // только со следующим опросом /api/walkers/state (лаг в несколько секунд), поэтому
  // не ждём его: как только локальный таймер дошёл до нуля (arrived) — открываем
  // просмотр сразу. Битва детерминирована (общий сид), опоздавший видит ту же баталию.
  const arrived = walkersArriveMsLeft <= 0;
  const canWatch = siege || arrived || hadSiege;
  const watchLabel = (siege || arrived)
    ? t('siege.watchLive')
    : (hadSiege ? t('siege.watchReplay') : t('siege.watchLive'));

  return (
    <div className="siege-overlay" onClick={onClose}>
      <div className="siege-modal" onClick={(e) => e.stopPropagation()}>
        <button className="siege-close" onClick={onClose}>✕</button>

        <div className="siege-hero" style={{ backgroundImage: 'url(/assets/drakaris-amulet-prize.jpg)' }}>
          <div className="siege-hero__scrim" />
          <div className="siege-hero__badge">{t('siege.badge')}</div>
          <div className="siege-hero__title">{t('siege.title')}</div>
          <div className="siege-hero__sub">{t('siege.subtitle')}</div>
        </div>

        {(siege || arrived) ? (
          <div className="siege-cd siege-cd--now">
            <div className="siege-cd__lbl">{t('siege.nowLbl')}</div>
            <div className="siege-cd__val siege-cd__val--now">{t('siege.nowVal')}</div>
          </div>
        ) : (
          <div className="siege-cd">
            <div className="siege-cd__lbl">{t('siege.arriveLbl')}</div>
            <div className="siege-cd__val">{fmtClock(walkersArriveMsLeft)}</div>
          </div>
        )}

        <div className="siege-desc">{t('siege.desc')}</div>
        <div className="siege-remind">{t('siege.remind')}</div>

        <button
          className={`siege-watch-btn ${canWatch ? '' : 'is-disabled'}`}
          disabled={!canWatch}
          onClick={() => { if (canWatch && onWatchSiege) onWatchSiege(); }}
        >
          {canWatch ? watchLabel : t('siege.watchSoon')}
        </button>
        {!canWatch && <div className="siege-soon-note">{t('siege.soonNote')}</div>}
        {hadSiege && !siege && <div className="siege-soon-note">{t('siege.replayNote')}</div>}
      </div>
    </div>
  );
}
