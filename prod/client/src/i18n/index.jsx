import { createContext, useContext, useState, useCallback, useMemo, useEffect, useRef } from 'react';
// perf 2026-12-02: в стартовом бандле только ru (язык по умолчанию) и en
// (общий фолбэк в t()). Остальные языки — отдельными чанками по требованию;
// пока чанк грузится, t() отдаёт английский фолбэк (как для любого
// непереведённого ключа), после загрузки провайдер перерисовывается.
import { loadTrx, setTrxLang, trxReady } from './tx.js'; // строки из кода и ответы сервера (22.12.2026)
import ru from './ru';
import en from './en';

const LOADERS = {
  uk: () => import('./uk'),
  tr: () => import('./tr'),
  pt: () => import('./pt'),
  es: () => import('./es'),
  ar: () => import('./ar'),
};

const LANGS = {
  en: { name: 'English', flag: '🇬🇧', data: en },
  ru: { name: 'Русский', flag: '🇷🇺', data: ru },
  uk: { name: 'Українська', flag: '🇺🇦', data: null },
  tr: { name: 'Türkçe', flag: '🇹🇷', data: null },
  pt: { name: 'Português', flag: '🇧🇷', data: null },
  es: { name: 'Español', flag: '🇪🇸', data: null },
  ar: { name: 'العربية', flag: '🇸🇦', data: null },
};

const loading = {};
const RETRY_PAUSES_MS = [1000, 3000, 6000]; // повторы при сбое загрузки чанка
const CHUNK_TIMEOUT_MS = 15000; // import() сам по таймауту не отклоняется

// Тот же механизм, что importWithRecovery в App.jsx (импортировать его нельзя —
// App.jsx импортирует i18n, был бы цикл): после всех повторов, вероятно, устаревший
// хэш чанка после выкладки — один тихий reload; guard в sessionStorage (тот же
// ключ) не даёт зациклить перезагрузку.
function reloadForStaleChunk() {
  try {
    const KEY = 'cv_chunk_reload_at';
    const last = +(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last > 20000) {
      sessionStorage.setItem(KEY, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch { /* sessionStorage недоступен — остаёмся на фолбэке */ }
  return false;
}

function importLangChunk(code, attempt = 0) {
  return Promise.race([
    LOADERS[code](),
    new Promise((_, rej) => setTimeout(() => rej(new Error('cv-chunk-timeout')), CHUNK_TIMEOUT_MS)),
  ]).catch((err) => {
    if (attempt < RETRY_PAUSES_MS.length) {
      return new Promise((res) => setTimeout(res, RETRY_PAUSES_MS[attempt]))
        .then(() => importLangChunk(code, attempt + 1));
    }
    if (reloadForStaleChunk()) return new Promise(() => {}); // страница перезагружается
    throw err;
  });
}

// Загрузить словарь языка (кэшируется; после неудачи всех повторов — новая
// попытка при следующем вызове, а пока t() отдаёт английский фолбэк).
function loadLang(code) {
  const extra = LANGS[code] ? loadTrx(code) : null;
  if (!LANGS[code] || LANGS[code].data || !LOADERS[code]) return extra || Promise.resolve();
  if (!loading[code]) {
    loading[code] = importLangChunk(code)
      .then((m) => { LANGS[code].data = m.default || m; })
      .catch(() => { delete loading[code]; });
  }
  return Promise.all([loading[code], extra]);
}

// RTL включаем только когда словарь арабского уже загружен — иначе английский
// фолбэк показался бы в зеркальной вёрстке.
function applyDocLang(code) {
  const ready = !!LANGS[code]?.data;
  document.documentElement.dir = code === 'ar' && ready ? 'rtl' : 'ltr';
  document.documentElement.lang = code;
}

export const LANG_LIST = Object.entries(LANGS).map(([code, v]) => ({ code, ...v }));

const TG_LANG_MAP = {
  en: 'en', ru: 'ru', uk: 'uk', ua: 'uk',
  tr: 'tr', pt: 'pt', 'pt-br': 'pt',
  es: 'es', ar: 'ar', be: 'ru', kk: 'ru',
};

function detectLang() {
  try {
    const saved = localStorage.getItem('cv_lang');
    if (saved && LANGS[saved]) return saved;
  } catch {}
  try {
    const tgLang = window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code?.toLowerCase();
    if (tgLang) {
      // Russian-primary game (owner 2026-08-16 "многое не переведено"): many CIS
      // players — including the owner — run Telegram in English, so an 'en' locale
      // is ambiguous and is defaulted to Russian rather than showing the English UI.
      // Genuinely regional locales (uk/tr/pt/es/ar) are still auto-selected, and
      // anyone can switch language explicitly via the in-app selector (Town Hall).
      let cand = null;
      if (LANGS[tgLang]) cand = tgLang;
      else if (TG_LANG_MAP[tgLang]) cand = TG_LANG_MAP[tgLang];
      else {
        const prefix = tgLang.split('-')[0];
        if (LANGS[prefix]) cand = prefix;
        else if (TG_LANG_MAP[prefix]) cand = TG_LANG_MAP[prefix];
      }
      if (cand && cand !== 'en') return cand;
    }
  } catch {}
  return 'ru'; // owner 2026-08-05/16: Russian-primary game — default to RU when no explicit/English language (was 'en')
}

function get(obj, path) {
  if (typeof path !== 'string') return undefined;
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

function interpolate(str, vars) {
  if (!vars) return str;
  // Support both {var} and i18next-style {{var}} in the same pass. Prior
  // versions only handled {var}, so translations written with {{count}} /
  // {{level}} rendered literal double braces on screen (Філіппос
  // 2026-04-23 "Выбрано: {{count}}/5: 3/5").
  return str
    .replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] != null ? vars[key] : `{{${key}}}`))
    .replace(/\{(\w+)\}/g, (_, key) => (vars[key] != null ? vars[key] : `{${key}}`));
}

// Начать грузить словарь стартового языка сразу при загрузке модуля,
// не дожидаясь первого рендера провайдера.
try { const start = detectLang(); setTrxLang(start); loadLang(start); } catch {}

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(detectLang);
  // Счётчик загруженных словарей: меняется после догрузки чанка языка,
  // чтобы t() пересоздался и UI перерисовался уже на нужном языке.
  const [dictTick, setDictTick] = useState(0);
  const wantLangRef = useRef(lang);

  // Был ли словарь текущего языка на момент рендера (t() этого рендера).
  const hasDict = !!LANGS[lang]?.data && trxReady(lang);
  setTrxLang(lang); // trx() и ответы сервера — на языке этого рендера

  useEffect(() => {
    if (hasDict) return undefined;
    // Словарь мог догрузиться между рендером и эффектом — тогда перерисовать сразу.
    if (LANGS[lang]?.data && trxReady(lang)) { setDictTick((n) => n + 1); return undefined; }
    let alive = true;
    loadLang(lang).then(() => { if (alive && LANGS[lang]?.data) setDictTick((n) => n + 1); });
    return () => { alive = false; };
  }, [lang, hasDict]);

  const setLang = useCallback((code) => {
    if (!LANGS[code]) return;
    wantLangRef.current = code;
    try { localStorage.setItem('cv_lang', code); } catch {}
    // Ручная смена языка: переключаемся, когда словарь уже загружен
    // (обычно доли секунды), чтобы не мигать английским фолбэком.
    loadLang(code).then(() => {
      if (wantLangRef.current !== code) return; // успели выбрать другой язык
      setLangState(code);
      applyDocLang(code);
    });
  }, []);

  const t = useCallback((key, vars) => {
    // Fall through active lang → English → the vars.defaultValue hint
    // (i18next-style API is used in many components) → the raw key.
    // Without defaultValue support callers that relied on it rendered the
    // raw dotted path (e.g. "hero.artifacts.tab.inventory") in the UI.
    const val =
      get(LANGS[lang]?.data, key)
      ?? get(LANGS.en.data, key)
      ?? (vars && typeof vars.defaultValue === 'string' ? vars.defaultValue : undefined)
      ?? key;
    return typeof val === 'string' ? interpolate(val, vars) : val;
  }, [lang, dictTick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    applyDocLang(lang); // rtl для ar — только после загрузки словаря
  }, [lang, hasDict, dictTick]);

  const ctx = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <I18nContext.Provider value={ctx}>{children}</I18nContext.Provider>;
}

export function useT() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useT must be inside I18nProvider');
  return ctx;
}

export default LANGS;
