// Рисованные иконки вместо системных эмодзи (задача Олега, 2026-10-13).
//
// Эмодзи в игре тысячи (JSX, i18n, тексты с сервера), поэтому подмена сделана
// одним слоем поверх DOM: MutationObserver находит текстовые узлы с эмодзи и
// показывает рядом <cv-emj> с тем же текстом, где эмодзи заменены на <img>.
//
// ВАЖНО для React: сам текстовый узел React'а НИКОГДА не удаляется и не
// переносится — он остаётся на месте (с пустым значением), а <cv-emj> вставляется
// сразу после него. React может обновлять/удалять свой узел как обычно; мы
// ловим это и перестраиваем/убираем <cv-emj>.
//
// Аварийный выключатель: localStorage.cv_emoji_off = '1' (или ?emoji=off).
import { EMOJI_KEYS, EMOJI_ALIASES } from './emojiList';
import { skinAsset, SKIN_EVENT } from './skins';

const BASE = '/assets/emoji/';
const WRAP_TAG = 'cv-emj';
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TITLE', 'NOSCRIPT', 'CODE', 'PRE']);
const XHTML = 'http://www.w3.org/1999/xhtml';

const strip = (s) => s.replace(/[️\u{1F3FB}-\u{1F3FF}]/gu, '');
const fileOf = (e) => Array.from(e).map((c) => c.codePointAt(0).toString(16)).join('-');

const FILES = new Map();
for (const k of EMOJI_KEYS) FILES.set(k, fileOf(k));
for (const [from, to] of Object.entries(EMOJI_ALIASES)) FILES.set(strip(from), fileOf(to));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALT = [...FILES.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');
const TAIL = '[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]*';
const RX_TEST = new RegExp(`(?:${ALT})`, 'u');
const RX_SPLIT = new RegExp(`((?:${ALT})${TAIL})`, 'gu');

// React-узел → { wrap, text }: что мы показали вместо него и его настоящий текст.
const state = new WeakMap();
let observer = null;
let errors = 0;

function skipParent(el) {
  if (!el || el.nodeType !== 1) return true;
  if (el.namespaceURI !== XHTML) return true; // svg/math
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.isContentEditable) return true;
  if (el.closest(`${WRAP_TAG},[data-no-emoji-img]`)) return true;
  return false;
}

const isSolidText = (n) => !!n && n.nodeType === 3 && n.nodeValue.trim() !== '' && !state.has(n);

function makeImg(emoji, file) {
  const img = document.createElement('img');
  img.className = 'cv-emj-img';
  img.alt = emoji;
  img.draggable = false;
  img.decoding = 'async';
  // Скин (STAGE 2026-12-02): путь эмодзи-картинки идёт через skinAsset; оригинал
  // держим в data-skin-orig, чтобы перекрашивать при смене скина и откатываться.
  const orig = `${BASE}${file}.webp`;
  img.setAttribute('data-skin-orig', orig);
  img.src = skinAsset(orig);
  // Картинка скина не загрузилась → оригинал; оригинал не загрузился → эмодзи.
  img.onerror = () => {
    try {
      if (img.getAttribute('src') !== orig) { img.src = orig; return; }
      img.replaceWith(document.createTextNode(emoji));
    } catch { /* ignore */ }
  };
  return img;
}

// Смена скина: перекрасить уже показанные эмодзи-картинки.
function reskinAll() {
  try {
    document.querySelectorAll('img.cv-emj-img[data-skin-orig]').forEach((img) => {
      const next = skinAsset(img.getAttribute('data-skin-orig'));
      if (img.getAttribute('src') !== next) img.src = next;
    });
  } catch { /* ignore */ }
}

function drop(node, restore) {
  const st = state.get(node);
  if (!st) return;
  state.delete(node);
  st.wrap.remove();
  if (restore) node.nodeValue = st.text;
}

function processText(node) {
  if (state.has(node)) return;
  const parent = node.parentNode;
  const text = node.nodeValue;
  if (!parent || !text || !RX_TEST.test(text) || skipParent(parent)) return;
  // В flex/grid соседние текстовые узлы образуют один анонимный элемент; обёртка
  // разбила бы его на два (появился бы gap/перенос) — такие места не трогаем.
  if (isSolidText(node.previousSibling) || isSolidText(node.nextSibling)) {
    const d = getComputedStyle(parent).display;
    if (d.includes('flex') || d.includes('grid')) return;
  }
  const wrap = document.createElement(WRAP_TAG);
  for (const part of text.split(RX_SPLIT)) {
    if (!part) continue;
    const file = FILES.get(strip(part));
    wrap.appendChild(file ? makeImg(part, file) : document.createTextNode(part));
  }
  parent.insertBefore(wrap, node.nextSibling);
  state.set(node, { wrap, text });
  node.nodeValue = '';
}

function scan(root) {
  if (root.nodeType === 3) { processText(root); return; }
  if (root.nodeType !== 1 || !root.isConnected) return;
  if (root.tagName === 'CV-EMJ' || root.classList.contains('cv-emj-img')) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeValue && !state.has(n) && RX_TEST.test(n.nodeValue)) found.push(n);
  }
  for (const n of found) processText(n);
}

function onMutations(records) {
  const changed = new Set(); // React поменял текст узла
  const removed = new Set(); // React убрал/перенёс наш узел
  const added = [];
  for (const r of records) {
    if (r.type === 'characterData') {
      if (r.target.nodeType === 3) changed.add(r.target);
    } else {
      for (const n of r.removedNodes) if (state.has(n)) removed.add(n);
      for (const n of r.addedNodes) added.push(n);
    }
  }
  for (const n of changed) {
    drop(n, false); // в узле уже актуальный текст от React
    if (n.isConnected) processText(n);
  }
  for (const n of removed) {
    if (changed.has(n)) continue;
    drop(n, true);
    if (n.isConnected) processText(n);
  }
  for (const n of added) if (n.isConnected) scan(n);
}

function guarded(fn) {
  try {
    fn();
  } catch (e) {
    errors += 1;
    if (errors >= 3 && observer) { observer.disconnect(); observer = null; }
    try { console.warn('[emoji-img]', e); } catch { /* ignore */ }
  } finally {
    // Собственные правки DOM нам не интересны.
    if (observer) observer.takeRecords();
  }
}

export function startEmojiImages() {
  try {
    if (typeof MutationObserver === 'undefined' || observer) return;
    if (localStorage.getItem('cv_emoji_off') === '1') return;
    if (/[?&]emoji=off\b/.test(window.location.search)) return;
  } catch { /* localStorage недоступен — работаем */ }
  observer = new MutationObserver((records) => guarded(() => onMutations(records)));
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  guarded(() => scan(document.body));
  try { window.addEventListener(SKIN_EVENT, reskinAll); } catch { /* ignore */ }
  // Прогреваем самые частые иконки, чтобы не мигали при первом показе.
  try {
    for (const k of EMOJI_KEYS.slice(0, 40)) { const i = new Image(); i.src = `${BASE}${fileOf(k)}.webp`; }
  } catch { /* ignore */ }
}
