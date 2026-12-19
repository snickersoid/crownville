import { useSkin, skinAsset, onSkinImgError } from '../skins';

export function isImageUrl(icon) {
  // Guard: icon may be a number/object from malformed data — .startsWith would
  // throw and crash the whole React tree (black screen). Only strings are URLs.
  return typeof icon === 'string' && (icon.startsWith('/uploads/') || icon.startsWith('/assets/') || icon.startsWith('http'));
}

export default function GameIcon({ icon, size = 32, className = '' }) {
  // Скин (STAGE 2026-12-02): картинка берётся через skinAsset — подмена по карте
  // скина, при ошибке загрузки откат на оригинал.
  useSkin();
  if (isImageUrl(icon)) {
    return (
      <img
        src={skinAsset(icon)}
        data-skin-orig={icon}
        onError={onSkinImgError}
        alt=""
        className={`game-icon ${className}`}
        style={{
          width: size,
          height: size,
          verticalAlign: 'middle',
          display: 'inline-block',
        }}
      />
    );
  }
  return <span className={className} style={{ fontSize: size * 0.75, verticalAlign: 'middle' }}>{icon || '❓'}</span>;
}
