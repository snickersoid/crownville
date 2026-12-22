// «Битва за долину» на языке игрока (Олег 22.12.2026: «всё переводи на все языки»).
// Сам бой (index.html) написан русскими строками; здесь они переводятся на лету: холст (fillText) и карточки (innerHTML).
// Словари: i18n/<язык>.js → window.VL = {'русский текст с {0}': 'перевод'}. Новый текст в бою = новая строка во всех словарях.
(function () {
  var l = '';
  try { l = localStorage.getItem('cv_lang') || ''; } catch (e) { /* приватный режим */ }
  if (!l) { try { l = parent.Telegram.WebApp.initDataUnsafe.user.language_code || ''; } catch (e) { /* не в Telegram */ } }
  l = String(l || 'ru').slice(0, 2).toLowerCase();
  if (l === 'ru' || l === 'be' || l === 'kk') return;
  if (['en', 'uk', 'tr', 'pt', 'es', 'ar'].indexOf(l) < 0) l = 'en';
  document.documentElement.lang = l;
  document.write('<script src="i18n/' + l + '.js?v=1"><\/script><style>p,h1,h2,td,.chip,button{unicode-bidi:plaintext}</style>');
  var CYR = /[А-Яа-яЁё]/, tpl = null, low = null, cache = {}, size = 0;
  function build() {
    tpl = []; low = {};
    var D = window.VL || {};
    Object.keys(D).forEach(function (k) {
      low[k.toLowerCase()] = D[k];
      if (!/\{\d\}/.test(k)) return;
      var ord = [], lit = k.replace(/\{\d\}/g, '');
      var re = k.split(/\{(\d)\}/).map(function (p, i) { if (i % 2) { ord.push(+p); return '([\\s\\S]*?)'; } return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('');
      tpl.push({ re: new RegExp('^' + re + '$'), ord: ord, to: D[k], n: lit.length });
    });
    tpl.sort(function (a, b) { return b.n - a.n; });
  }
  function one(s, deep) {
    if (!CYR.test(s)) return s;
    var D = window.VL || {}, c = s.trim();
    if (D[c]) return s.replace(c, function () { return D[c]; });
    if (!tpl) build();
    if (low[c.toLowerCase()] && c === c.toLowerCase()) return s.replace(c, function () { return low[c].toLowerCase(); });
    if (deep > 0) { var sp = [' · ', ', ']; for (var q = 0; q < 2; q++) if (c.indexOf(sp[q]) > 0) return s.split(sp[q]).map(function (x) { return one(x, deep); }).join(sp[q]); }
    for (var i = 0; i < tpl.length; i++) {
      var t = tpl[i], m = t.re.exec(c);
      if (!m) continue;
      var a = []; t.ord.forEach(function (n, j) { a[n] = deep < 3 ? one(m[j + 1], deep + 1) : m[j + 1]; });
      var r = t.to.replace(/\{(\d)\}/g, function (_, n) { return a[n] == null ? '' : a[n]; });
      return s.replace(c, function () { return r; });
    }
    return s;
  }
  function VT(s) {
    s = String(s);
    if (!CYR.test(s)) return s;
    if (cache[s] !== undefined) return cache[s];
    if (++size > 3000) { cache = {}; size = 0; }
    return (cache[s] = one(s, 0));
  }
  window.VT = VT;
  // карточки: переводим содержимое каждого абзаца, кнопки, ячейки целиком (вместе с <b>)
  function VH(h) {
    h = String(h);
    if (!CYR.test(h)) return h;
    var whole = VT(h);
    if (whole !== h && !CYR.test(whole)) return whole;
    return h.replace(/(<(p|h1|h2|td|button|span)\b[^>]*>)([\s\S]*?)(<\/\2>)/g, function (_, a, tag, x, z) { return a + VT(x) + z; });
  }
  var ih = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(Element.prototype, 'innerHTML', { configurable: true, enumerable: true, get: ih.get, set: function (v) { ih.set.call(this, VH(v)); } });
  var tc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  Object.defineProperty(Node.prototype, 'textContent', { configurable: true, enumerable: true, get: tc.get, set: function (v) { tc.set.call(this, v == null ? v : VT(v)); } });
  // холст: перевод длиннее исходного чуть сжимается по ширине, чтобы не вылезать из кнопок
  var C = CanvasRenderingContext2D.prototype, meas = C.measureText;
  C.measureText = function (s) { return meas.call(this, VT(s)); };
  ['fillText', 'strokeText'].forEach(function (f) {
    var o = C[f];
    C[f] = function (s, x, y, w) {
      var t = VT(s);
      if (t === String(s)) return w === undefined ? o.call(this, s, x, y) : o.call(this, s, x, y, w);
      if (w === undefined) w = Math.max(meas.call(this, String(s)).width * 1.12, 34);
      return o.call(this, t, x, y, w);
    };
  });
  document.addEventListener('DOMContentLoaded', function () {
    document.title = VT(document.title);
    document.querySelectorAll('h1,p,button').forEach(function (e) { if (CYR.test(e.textContent)) ih.set.call(e, VT(ih.get.call(e))); if (e.title) e.title = VT(e.title); });
  });
})();
