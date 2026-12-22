// Личные сообщения бота на языке игрока (Олег 22.12.2026: «всё переводи на все языки»).
// Исходный текст — русский, переводы — ./i18n-msg/<язык>.json (ключ = русский текст с {0}).
import { readFileSync } from 'fs';

const D = {};
for (const l of ['en', 'uk', 'tr', 'pt', 'es', 'ar']) {
  try { D[l] = JSON.parse(readFileSync(new URL(`./i18n-msg/${l}.json`, import.meta.url), 'utf8')); } catch (e) { console.warn('[tr-msg]', l, e.message); D[l] = {}; }
}
const tpl = {};
function templates(l) {
  if (tpl[l]) return tpl[l];
  const list = [];
  for (const k in D[l]) {
    if (!/\{\d+\}/.test(k)) continue;
    const lit = k.replace(/\{\d+\}/g, '');
    if ((lit.match(/\p{L}/gu) || []).length < 2) continue;
    const any = k.includes('\n') ? '([\\s\\S]*?)' : '([^\\n]*?)';
    const order = [];
    const re = k.split(/\{(\d+)\}/).map((p, i) => { if (i % 2) { order.push(+p); return any; } return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('');
    list.push({ re: new RegExp(`^${re}$`), order, to: D[l][k], n: lit.length });
  }
  return (tpl[l] = list.sort((a, b) => b.n - a.n));
}
export function trMsg(s, l, deep = 0) {
  if (!D[l] || typeof s !== 'string' || !/[А-Яа-яЁё]/.test(s)) return s;
  const core = s.trim();
  if (D[l][core]) return s.replace(core, () => D[l][core]);
  for (const t of templates(l)) {
    const m = t.re.exec(core);
    if (!m) continue;
    const a = [];
    t.order.forEach((n, i) => { a[n] = deep < 2 ? trMsg(m[i + 1], l, deep + 1) : m[i + 1]; });
    const r = t.to.replace(/\{(\d+)\}/g, (_, n) => a[+n] ?? '');
    return s.replace(core, () => r);
  }
  return s.includes('\n') ? s.split('\n').map((x) => trMsg(x, l, deep + 1)).join('\n') : s;
}
// Язык игрока. Telegram на английском при кириллице в нике = русский (как в broadcastAll).
export function msgLang(p) {
  const l = String((p && p.languageCode) || 'ru').split('-')[0].toLowerCase();
  if (['ru', 'be', 'kk', 'ky', 'tg', 'uz'].includes(l)) return 'ru';
  if (D[l] && l !== 'en') return l;
  return /[а-яё]/i.test((p && p.username) || '') ? 'ru' : 'en';
}
