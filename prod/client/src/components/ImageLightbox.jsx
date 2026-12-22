import { trx } from '../i18n/tx.js';
import { useEffect } from 'react';

// Полноэкранный просмотр картинки предмета / скина / NFT (Olegka 2026-08-30):
// тап по картинке в складе «NFTart» разворачивает её крупно, чтобы рассмотреть.
// Картинка масштабируется под экран; GIF-скины продолжают анимироваться сами.
export default function ImageLightbox({ src, alt = '', caption = '', onClose }) {
  useEffect(() => {
    if (!src) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [src, onClose]);

  if (!src) return null;
  return (
    <div className="img-lightbox" onClick={onClose}>
      <button className="img-lightbox__close" onClick={onClose} aria-label={trx("Закрыть")}>✕</button>
      <img
        className="img-lightbox__img"
        src={src}
        alt={alt}
        draggable="false"
        onClick={(e) => e.stopPropagation()}
      />
      {caption && <div className="img-lightbox__caption" onClick={(e) => e.stopPropagation()}>{caption}</div>}
    </div>
  );
}
