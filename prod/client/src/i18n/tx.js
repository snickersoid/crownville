// Перевод строк, которые раньше были зашиты в коде или приходят готовым текстом с
// сервера (Олег 22.12.2026: «всё переводи на все языки»). Ключ = исходный текст.
// Словари: ./rx/<язык>.json. Новый текст в коде: trx('Русский текст {0}', [x]) и
// строка во ВСЕХ rx/*.json (проверка: node tools/i18n-check.cjs).
import { createElement, Fragment } from 'react';

const LOADERS = {
  ru: () => import('./rx/ru.json'), // ответы сервера, написанные по-английски
  en: () => import('./rx/en.json'),
  uk: () => import('./rx/uk.json'),
  tr: () => import('./rx/tr.json'),
  pt: () => import('./rx/pt.json'),
  es: () => import('./rx/es.json'),
  ar: () => import('./rx/ar.json'),
};
const D = {};
const pending = {};
let cur = 'ru';

export function setTrxLang(code) { if (LOADERS[code]) cur = code; }
export function trxReady(code) { return !!D[code]; }
export function loadTrx(code) {
  if (D[code] || !LOADERS[code]) return Promise.resolve();
  if (!pending[code]) {
    pending[code] = LOADERS[code]()
      .then((m) => { D[code] = m.default || m; })
      .catch(() => { delete pending[code]; });
  }
  return pending[code];
}

const val = (a) => (a == null || a === false || a === true ? '' : a);

function fill(str, args) {
  if (!args) return str;
  const parts = str.split(/\{(\d+)\}/);
  let node = false;
  const out = parts.map((p, i) => {
    if (i % 2 === 0) return p;
    const a = val(args[+p]);
    if (typeof a === 'object') node = true;
    return a;
  });
  return node ? createElement(Fragment, null, ...out) : out.join('');
}

// Язык для дат («31 января» / «31 de enero»); в арабском — обычные цифры.
export function dloc() { return { uk: 'uk-UA', ar: 'ar-u-nu-latn', pt: 'pt-BR' }[cur] || cur; }

export function trx(src, args) {
  const d = D[cur];
  return fill((d && d[src]) || src, args);
}

// ── Готовые тексты сервера ──
const tplCache = {};
function templates(code) {
  if (tplCache[code]) return tplCache[code];
  if (!D[code]) return [];
  const list = [];
  for (const k in D[code]) {
    if (!/\{\d+\}/.test(k)) continue;
    const lit = k.replace(/\{\d+\}/g, '');
    if ((lit.match(/\p{L}/gu) || []).length < 2) continue;
    const any = k.includes('\n') ? '([\\s\\S]*?)' : '([^\\n]*?)';
    const order = [];
    const re = k.split(/\{(\d+)\}/).map((p, i) => {
      if (i % 2) { order.push(+p); return any; }
      return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    list.push({ re: new RegExp('^' + re + '$'), order, to: D[code][k], n: lit.length });
  }
  list.sort((a, b) => b.n - a.n);
  tplCache[code] = list;
  return list;
}

const memo = new Map();
export function trServer(s, deep = 0) {
  if (typeof s !== 'string' || !s || s.length > 3000) return s;
  const d = D[cur];
  if (!d) return s;
  if (d[s]) return d[s];
  const mk = cur + '|' + s;
  if (memo.has(mk)) return memo.get(mk);
  let out = s;
  let hit = false;
  for (const t of templates(cur)) {
    const m = t.re.exec(s);
    if (!m) continue;
    const args = [];
    t.order.forEach((n, i) => { args[n] = deep < 2 ? trServer(m[i + 1], deep + 1) : m[i + 1]; });
    out = fill(t.to, args);
    hit = true;
    break;
  }
  if (!hit && s.includes('\n')) out = s.split('\n').map((l) => trServer(l, deep + 1)).join('\n');
  if (memo.size > 3000) memo.clear();
  memo.set(mk, out);
  return out;
}

const CYR = /[А-Яа-яЁё]/;
// Поля с текстом самих игроков (имена, чат, описания кланов) не трогаем.
const USER_KEYS = /^(username|user_?name|first_?name|last_?name|nick(name)?|player_?name|seller_?name|buyer_?name|holder_?name|owner_?name|lord|clan(_?name)?|tag|from_?name|to_?name|sender_?name|target_?name|opponent_?name|attacker_?name|defender_?name|referrer_?name|text|chat|bio|avatar|address|url)$/i;
const MSG_KEYS = /^(error|message|msg|reason|hint)$/;

export function trData(x, key = '', depth = 0) {
  if (typeof x === 'string') {
    if (x === 'King of Crownville') return trx(x);
    if (CYR.test(x)) return USER_KEYS.test(key) && !(key === 'text' && D[cur] && D[cur][x]) ? x : trServer(x);
    return MSG_KEYS.test(key) ? trServer(x) : x;
  }
  if (!x || typeof x !== 'object' || depth > 12) return x;
  if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { const v = x[i]; if (v && (typeof v === 'object' || typeof v === 'string')) x[i] = trData(v, key, depth + 1); } return x; }
  for (const k in x) { const v = x[k]; if (v && (typeof v === 'object' || typeof v === 'string')) { const r = trData(v, k, depth + 1); if (r !== v) x[k] = r; } }
  return x;
}

// Ответ сервера → перевод. Словарь ждём не дольше 3 с, чтобы не задержать игру.
export async function trResponse(data) {
  if (!D[cur]) await Promise.race([loadTrx(cur), new Promise((r) => setTimeout(r, 3000))]);
  try { return trData(data); } catch { return data; }
}
