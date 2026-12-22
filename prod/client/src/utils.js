import { trx } from './i18n/tx.js';
export function formatNumber(n) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    const val = n / 1_000_000;
    return val % 1 === 0 ? `${val}M` : `${val.toFixed(1)}M`;
  }
  if (abs >= 1000) {
    const val = n / 1000;
    return val % 1 === 0 ? `${val}k` : `${val.toFixed(1)}k`;
  }
  if (abs > 0 && abs < 1) {
    return abs < 0.01 ? n.toFixed(3) : n.toFixed(2);
  }
  return String(Math.floor(n));
}

export function timeAgo(ts) {
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 60) return trx("только что");
  if (diff < 3600) return trx("{0} мин назад", [Math.floor(diff / 60)]);
  if (diff < 86400) return trx("{0} ч назад", [Math.floor(diff / 3600)]);
  return trx("{0} д назад", [Math.floor(diff / 86400)]);
}

export function formatTime(seconds, t) {
  if (seconds <= 0) return `0${t?.('common.sec') ?? 's'}`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const su = t?.('common.sec') ?? 's';
  const mu = t?.('common.min') ?? 'm';
  const hu = t?.('common.hour') ?? 'h';
  if (h > 0) return `${h}${hu} ${m}${mu}`;
  if (m > 0) return `${m}${mu} ${s}${su}`;
  return `${s}${su}`;
}
