// «Рубеж»: all screens over the 3D scene: loading, camp, HUD, hints, pause, results.
//
// const ui = createUI(root, {t, lang, onPlay(night,basilisk,{attPrice,basPrice}), onUpgrade(track,price), onFeed(meal), onTest({age}|{relic}), onBuy(item,price), onWear(item,on),
//   onExit(from), onPause(), onResume(), onLink(game), onSound(on)?, sound?})
//   from = 'camp' (close the mode) | 'battle' (left from the pause) | 'results' (back to the camp) | 'train' (from the results to the training)
// ui.setView(data)      merges: a full /view or any partial reply (upgrade, buy, finish) can be passed as is
// ui.portrait(age, url) picture of the Basilisk for the nest card; until then the card shows an egg
// ui.demo()             the card "this is a demo": by itself on the first entry, later by the mark near the title; onFull(url) opens the full game
// ui.howTo()            the sheet "How to play" (opens by itself once before the first battle)
// ui.updateHud({coins, clock, wave, waves, treeHp, treeMax, task, taskN, taskFill, taskCoin, sub, relic:{kind, f 0..1}})
//   clock: 'HH:MM' or minutes from config.clockMinutes(); wave: 1..waves (0 = before the first); task, sub: ready texts; taskN: '12/30'
// ui.showResult({win, night, result, reward, waiting, error})  call again with the reward when the server replies
// ui.hint('drag'|null); ui.tip(text|null, x, y) a bubble over a place; ui.say(text, x, y) the same for a moment; ui.marks([{x,y,a,cls}]); ui.boss(null|{name,hp});
// ui.ending('win'|'lose'|'') hides all but the clock; ui.offer(text, yes, no, fn); ui.banner(text | text key, kind, small line): a banner with a small line (a new threat) holds its place, the next one waits; ui.showPause(); ui.hidePause()
import { TRACKS, FREE_ATTEMPTS, PAID_ATTEMPTS } from './econ.js';
import { fullGameUrl } from './demo.js';
import { TRAIN, CITY, LOCATIONS, THREATS, TRAIN_WORTH, CITY_WORTH, HERO_WORTH } from './config.js';

const IMG = new URL('../img/', import.meta.url).href;
const CITY_ROWS = ['townhall', 'archers', 'infantry', 'forge', 'fortress', 'hero'];
const CITY_IMG = { hero: 'b-herohouse' };
const TRACK_IMG = { archers: 'b-archers', towers: 'towers', walls: 'shield', purse: 'gold', forge: 'b-forge' };
const TABS = [['play', 'swords'], ['city', 'castle'], ['train', 'army'], ['shop', 'gift'], ['top', 'cup']];
const LINKS = ['lands', 'basilisk', 'cards'];
const HANG = [2, 11, 16, 18, 16, 11, 2];                 // how low each bauble hangs on the garland
const TIPS = ['tip_recruit', 'tip_garrison', 'tip_walls', 'tip_treasury', 'tip_tree', 'tip_train'];
const HOW_KEY = 'rz_how_v1', DEMO_KEY = 'rz_isdemo_v1' + (fullGameUrl() ? '_full' : '');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pic = (n, cls = '') => `<img class="pic ${cls}" src="${IMG}${n}.webp" alt="" draggable="false" decoding="async">`;

// ---- small inline icons; gradients live in one hidden svg
const DEFS = `<svg class="rz-defs" aria-hidden="true"><defs>
<linearGradient id="rzG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c4"/><stop offset=".45" stop-color="#f2c04e"/><stop offset="1" stop-color="#a7641a"/></linearGradient>
<linearGradient id="rzR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2485a"/><stop offset="1" stop-color="#6d0c1c"/></linearGradient>
<linearGradient id="rzN" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a7fd0"/><stop offset="1" stop-color="#14234f"/></linearGradient>
<radialGradient id="rzC" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#fff6cf"/><stop offset=".5" stop-color="#f4bf43"/><stop offset="1" stop-color="#a86012"/></radialGradient>
<radialGradient id="rzS" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#ffe08a"/><stop offset="1" stop-color="#ff9d2e"/></radialGradient>
</defs></svg>`;
const svg = (body, cls = '', vb = '0 0 24 24') => `<svg class="ic ${cls}" viewBox="${vb}" aria-hidden="true">${body}</svg>`;
const STAR = 'M12 1.8l3 6.6 7.2.8-5.4 4.8 1.6 7.1L12 17.4l-6.4 3.7 1.6-7.1L1.800 9.200 9 8.400z';
const I = {
  star: (on) => svg(`<path d="${STAR}" fill="${on ? 'url(#rzG)' : 'rgba(8,14,26,.55)'}" stroke="${on ? '#7a4a10' : '#7f97b0'}" stroke-width="1.1" stroke-linejoin="round"/>`, on ? 'on' : 'off'),
  coin: () => svg('<circle cx="12" cy="12" r="10.6" fill="url(#rzC)" stroke="#7d470c" stroke-width="1.2"/><circle cx="12" cy="12" r="7.900" fill="none" stroke="#a8691c" stroke-width="1"/><path d="M7 15.500l-.8-6 3 2.200L12 7.800l2.800 3.900 3-2.200-.8 6z" fill="#a8641a"/>'),
  spark: () => svg('<path d="M12 .8c.9 6.200 4.200 9.800 11 11.200-6.800 1.400-10.100 5-11 11.200C11.100 17 7.800 13.400 1 12 7.800 10.600 11.100 7 12 .8z" fill="url(#rzS)" stroke="#b7600f" stroke-width=".8"/>'),
  lock: () => svg('<path d="M7.500 10V7.500a4.500 4.500 0 019 0V10" fill="none" stroke="#d8e6f2" stroke-width="2.200"/><rect x="5" y="10" width="14" height="11" rx="2.500" fill="url(#rzG)" stroke="#6d430f"/><path d="M12 14v3.500" stroke="#5a3408" stroke-width="2.200" stroke-linecap="round"/>'),
  cape: () => svg('<path d="M17 7c4 4 10 4 14 0l3 3c1 12 4 22 9 31-12 4-26 4-38 0 5-9 8-19 9-31z" fill="url(#rzN)" stroke="#e8c367" stroke-width="1.600" stroke-linejoin="round"/><path d="M19 12c-1 11-3 20-6 28M29 12c1 11 3 20 6 28M24 13v29" stroke="#0c1738" stroke-width="1.300" fill="none"/><circle cx="24" cy="9.500" r="3.200" fill="url(#rzC)" stroke="#7d470c"/><path d="M17 21l1.200 2.600 2.800.4-2 2 .5 2.800M31 27l1 2.200 2.300.3-1.600 1.600" stroke="#cfe6ff" stroke-width="1.100" fill="none"/>', '', '0 0 48 48'),
  fireworks: () => svg(`<g stroke="#f7c24c" stroke-width="2.600" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M24 14.500V5" transform="rotate(${a} 24 21)"/>`).join('')}${[22, 67, 112, 157, 202, 247, 292, 337].map((a) => `<path d="M24 13.500v-5" transform="rotate(${a} 24 21)" stroke="#ff7a5c"/>`).join('')}</g><circle cx="24" cy="21" r="3.600" fill="url(#rzS)"/><path d="M24 29c-1 5-2 9-5 14" stroke="#ffb547" stroke-width="1.800" stroke-dasharray="1.500 3" stroke-linecap="round" fill="none"/>`, '', '6 3 36 42'),
  garlands: () => svg('<path d="M3 12c8 16 34 16 42 0" fill="none" stroke="#2f6b3c" stroke-width="5.500" stroke-linecap="round"/><path d="M3 12c8 16 34 16 42 0" fill="none" stroke="#5fae62" stroke-width="2" stroke-dasharray="2 3"/><g stroke="#4a2a0a" stroke-width=".8"><circle cx="8" cy="22" r="4" fill="#e23f4b"/><circle cx="17" cy="28" r="4" fill="#ffc53d"/><circle cx="27" cy="29" r="4" fill="#4aa8ff"/><circle cx="37" cy="25" r="4" fill="#e23f4b"/></g><path d="M24 27l-7 12 6-2 1 6 1-6 6 2z" fill="url(#rzR)" stroke="#5c0a16" stroke-width=".8"/>', '', '0 0 48 48'),
  antlers: () => svg('<g fill="none" stroke="#5e3710" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 42C20 32 8 32 7 14M9 24L3 18M13 30c0-6 3-9 2-16"/><path d="M26 42c2-10 14-10 15-28M39 24l6-6M35 30c0-6-3-9-2-16"/></g><g fill="none" stroke="url(#rzG)" stroke-width="3.400" stroke-linecap="round" stroke-linejoin="round"><path d="M22 42C20 32 8 32 7 14M9 24L3 18M13 30c0-6 3-9 2-16"/><path d="M26 42c2-10 14-10 15-28M39 24l6-6M35 30c0-6-3-9-2-16"/></g>', '', '0 0 48 48'),
  trail: () => svg('<path d="M4 38c8 4 14-1 20-1s10 4 20-2" stroke="#ffb547" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" fill="none"/><g stroke="#7d470c" stroke-width="1.300"><circle cx="24" cy="21" r="12.500" fill="url(#rzC)"/><path d="M13 20h22M24 24v9" fill="none" stroke-width="2.600"/><circle cx="24" cy="24" r="2.800" fill="#5b3209"/><path d="M20 9.500a4 4 0 118 0" fill="none" stroke-width="2.600"/></g><path d="M17 14c1.500-2 3-2.600 5-3" stroke="#fffbe2" stroke-width="2" stroke-linecap="round" fill="none"/>', '', '0 0 48 48'),
  lance: () => svg('<path d="M5 43L36 12" stroke="#4a260c" stroke-width="5.500" stroke-linecap="round"/><path d="M5 43L36 12" stroke="#b8793a" stroke-width="2.600" stroke-linecap="round"/><path d="M25 21c6 1 9 7 15 7-2 3-2 5-1 9-7 0-9-7-15-7l-3-5z" fill="url(#rzR)" stroke="#f3c65b" stroke-width="1.300" stroke-linejoin="round"/><path d="M45 3l-4 13-9-9z" fill="#eef6fc" stroke="#4b6076" stroke-width="1.400" stroke-linejoin="round"/><path d="M45 3L36.500 11.500" stroke="#7f97b0" stroke-width="1.200"/><path d="M33 10l5 5" stroke="url(#rzG)" stroke-width="4" stroke-linecap="round"/>', '', '0 0 48 48'),
  hand: () => svg('<path d="M18 44c-6-5-9-11-12-16-1.500-3 2-5 4.500-2.500L15 30V9.500a3.500 3.500 0 017 0V23a3.400 3.400 0 016.500 1 3.400 3.400 0 016 1.500 3 3 0 015.500 2V35c0 5-3 8-4 11z" fill="#f7fbff" stroke="#27405c" stroke-width="2" stroke-linejoin="round"/>', '', '0 0 48 48'),
  play: () => svg('<path d="M7 4.500v15l13-7.500z" fill="currentColor"/>'),
  sword: () => svg('<path d="M43 3l-3 11-20 20-6-6L34 8z" fill="url(#rzG)" stroke="#6d430f" stroke-width="1.500" stroke-linejoin="round"/><path d="M40 6L17 31" stroke="#fffbe2" stroke-width="1.600"/><path d="M9 23l16 16" stroke="#6d430f" stroke-width="7" stroke-linecap="round"/><path d="M9 23l16 16" stroke="url(#rzG)" stroke-width="4" stroke-linecap="round"/><path d="M15 33L7 41" stroke="#7a0f1f" stroke-width="6" stroke-linecap="round"/><circle cx="6" cy="42" r="3.500" fill="url(#rzC)" stroke="#6d430f"/>', '', '0 0 48 48'),
  shield: () => svg('<path d="M24 3c6 4 11 5 17 5 1 18-4 29-17 37C11 37 6 26 7 8c6 0 11-1 17-5z" fill="#e6f0f8" stroke="#5d7490" stroke-width="2" stroke-linejoin="round"/><path d="M24 8c4 3 8 4 13 4 0 14-4 22-13 28z" fill="#a9c0d4"/><path d="M24 11v26M13 20h22" stroke="url(#rzG)" stroke-width="4" stroke-linecap="round"/>', '', '0 0 48 48'),
  arrow: () => svg('<path d="M18 5h12v18h10L24 43 8 23h10z" fill="#2fd046" stroke="#0a5a18" stroke-width="2" stroke-linejoin="round"/>', '', '0 0 48 48'),
  pad: () => svg('<path d="M5 15V5h10M33 5h10v10M43 33v10H33M15 43H5V33" fill="none" stroke="#fff" stroke-width="4"/><path d="M12 36V22l12-9 12 9v14z" fill="url(#rzG)" stroke="#6d430f" stroke-width="1.500"/><path d="M20 36v-9h8v9z" fill="#5a3408"/>', '', '0 0 48 48'),
};
// ---- threats of the evenings (config THREATS[n].icon)
const SKULL = (eye) => `<path d="M24 5C13 5 6 13 6 22c0 6 3 9 6 11v8h24v-8c3-2 6-5 6-11C42 13 35 5 24 5z" fill="#edf3f8" stroke="#2c3f55" stroke-width="2" stroke-linejoin="round"/><circle cx="16.500" cy="23" r="5" fill="#16202e"/><circle cx="31.500" cy="23" r="5" fill="#16202e"/><circle cx="16.500" cy="23" r="2.300" fill="${eye}"/><circle cx="31.500" cy="23" r="2.300" fill="${eye}"/><path d="M24 28l-2.500 5h5zM19 36v5M24 36v5M29 36v5" stroke="#2c3f55" stroke-width="1.600" fill="#2c3f55"/>`;
const TH = {
  horde: () => svg(`<g transform="translate(0 2) scale(.52)">${SKULL('#58e0ff')}</g><g transform="translate(23 2) scale(.52)">${SKULL('#58e0ff')}</g><g transform="translate(9 14) scale(.64)">${SKULL('#58e0ff')}</g>`, '', '0 0 48 48'),
  wolf: () => svg('<path d="M6 3l11 10h14L42 3l1 19-6 10-9 6-4 7-4-7-9-6-6-10z" fill="#8d7fb8" stroke="#261c40" stroke-width="2" stroke-linejoin="round"/><path d="M17 13l7 6 7-6-7 27z" fill="#cfc4ea"/><path d="M12 21l8 4-6 2zM36 21l-8 4 6 2z" fill="#ff4fd0" stroke="#261c40"/><path d="M20.500 36h7L24 41z" fill="#1a1230"/>', '', '0 0 48 48'),
  shield: () => svg('<g stroke="#26374b" stroke-width="1.800" stroke-linejoin="round"><path d="M9 10c4 0 7-1 9-3 2 2 5 3 8 3 0 14-3 21-8 26-6-5-9-12-9-26z" fill="#8ba4bb"/><path d="M23 12c4 0 7-1 9-3 2 2 5 3 9 3 0 15-3 23-9 29-6-6-9-14-9-29z" fill="#dbe7f1"/></g><path d="M32 16v18M26 23h12" stroke="#a3152a" stroke-width="3" stroke-linecap="round"/><path d="M2 14l9 5M1 24l9 1" stroke="#ffd27a" stroke-width="2.200" stroke-linecap="round"/>', '', '0 0 48 48'),
  skull: () => svg(`${SKULL('#d25cff')}<path d="M4 46c2-5 5-6 8-3M44 46c-2-5-5-6-8-3" stroke="#c04cff" stroke-width="3" fill="none" stroke-linecap="round"/>`, '', '0 0 48 48'),
  ram: () => svg('<path d="M3 18h25v13H3z" fill="#9a6236" stroke="#3a1f0a" stroke-width="2" stroke-linejoin="round"/><path d="M8 18v13M22 18v13" stroke="#e8c367" stroke-width="3"/><path d="M28 14h7l6 10-6 11h-7z" fill="#dbe7f1" stroke="#26374b" stroke-width="2" stroke-linejoin="round"/><path d="M43 10l3-5M45 24h3M43 38l3 5" stroke="#ffb547" stroke-width="3" stroke-linecap="round"/><path d="M10 31v7M21 31v7" stroke="#3a1f0a" stroke-width="3" stroke-linecap="round"/>', '', '0 0 48 48'),
  gates: () => svg('<path d="M13 43V20a11 11 0 0122 0v23z" fill="#9a6236" stroke="#3a1f0a" stroke-width="2"/><path d="M24 9v34M18.500 12v31M29.500 12v31" stroke="#5a3010" stroke-width="1.600"/><path d="M1 21h7v-5l8 9-8 9v-5H1zM47 21h-7v-5l-8 9 8 9v-5h7z" fill="#e2485a" stroke="#4d0814" stroke-width="1.600" stroke-linejoin="round"/>', '', '0 0 48 48'),
  crown: () => svg('<path d="M6 38L3 13l11 9L24 6l10 16 11-9-3 25z" fill="#8c2fd0" stroke="#f3c65b" stroke-width="2.200" stroke-linejoin="round"/><path d="M6 43h36" stroke="#f3c65b" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="28" r="4" fill="#ff9dff"/><circle cx="13" cy="31" r="2.400" fill="#ffe08a"/><circle cx="35" cy="31" r="2.400" fill="#ffe08a"/>', '', '0 0 48 48'),
};
const BAUBLE = ['#e5394c,#7a0f1f', '#f3bb3f,#8b5210', '#3f8fe8,#12356f', '#38b277,#0d4a37', '#b85ce0,#471768', '#f07a34,#7d2a0b', '#f4f8ff,#6f8fb5'];

export function createUI(root, o) {
  const t = o.t, lang = o.lang || 'ru', rtl = lang === 'ar';
  const cb = (n, ...a) => { try { return o[n] && o[n](...a); } catch (e) { console.error('[rubezh ui]', n, e); } };
  const full = new Intl.NumberFormat((rtl ? 'ar' : lang) + '-u-nu-latn', { maximumFractionDigits: 0 });
  const num = (n) => full.format(Math.floor(Number(n) || 0));
  const short = (n) => {
    n = Math.floor(Number(n) || 0);
    if (n < 100000) return num(n);
    const m = n >= 1e6, v = n / (m ? 1e6 : 1e3);
    return (v < 100 ? Math.floor(v * 10) / 10 : Math.floor(v)) + (m ? 'M' : 'K');
  };
  const dec = new Intl.NumberFormat((rtl ? 'ar' : lang) + '-u-nu-latn', { maximumFractionDigits: 1 });
  const pct = (v) => dec.format(v * 100);
  const faces = {}, shapes = {};                                      // age -> picture of the Basilisk

  let V = null, tab = 'play', night = 0, basilisk = false, mode = '', res = null, seenRes = 0;
  document.documentElement.lang = lang;
  document.getElementById('boot')?.remove();
  root.className = `rz lang-${lang}`;
  root.dir = rtl ? 'rtl' : 'ltr';
  root.innerHTML = `${DEFS}
    <section class="scr load" hidden><div class="load-in">${pic('tree', 'load-tree')}<h1 class="logo">${esc(t('title'))}</h1><p><b class="demo big">${esc(t('demo'))}</b></p>
      <div class="bar load-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><p class="load-t"></p></div></section>
    <section class="scr camp" hidden></section>
    <section class="scr hud" dir="ltr" hidden>
      <button class="rnd h-pause" data-a="pause" aria-label="${esc(t('pause'))}">${pic('pause')}</button>
      <div class="h-mid"><div class="h-clock"><b>18:00</b><span class="h-ticks"></span></div>
        <div class="h-tree" hidden>${pic('tree')}<span class="bar"><i></i></span></div></div>
      <div class="h-coins"><b>0</b>${I.coin()}</div><div class="h-relic" hidden></div>
      <div class="h-boss" hidden><b dir="auto"></b><span class="bar"><i></i></span></div>
      <div class="h-task" hidden><i class="h-fill"></i><span class="h-tt" dir="auto"></span><b class="h-tn"></b></div>
      <div class="h-sub" dir="auto" hidden></div><div class="h-tip" dir="auto" hidden></div><div class="h-marks"></div><div class="h-says"></div>
      <div class="h-banner" aria-live="polite"></div>
      <div class="h-hint" hidden></div>
    </section>
    <section class="scr pause" hidden></section>
    <section class="scr how" hidden></section>
    <section class="scr result" hidden></section>
    <section class="scr ask" hidden></section>
    <div class="toasts" aria-live="polite"></div>
    <div class="veil" hidden><span class="spin"></span><p dir="auto"></p></div>`;
  const $ = (s, r = root) => r.querySelector(s);
  const el = {
    load: $('.load'), loadBar: $('.load-bar'), loadFill: $('.load-bar i'), loadT: $('.load-t'), camp: $('.camp'), hud: $('.hud'),
    clock: $('.h-clock b'), ticks: $('.h-ticks'), coins: $('.h-coins b'), coinBox: $('.h-coins'), tree: $('.h-tree'), treeFill: $('.h-tree i'),
    task: $('.h-task'), taskT: $('.h-tt'), taskN: $('.h-tn'), taskFill: $('.h-fill'), banner: $('.h-banner'), hint: $('.h-hint'), sub: $('.h-sub'), tip: $('.h-tip'), marks: $('.h-marks'), says: $('.h-says'), boss: $('.h-boss'), bossN: $('.h-boss b'), bossF: $('.h-boss i'),
    relic: $('.h-relic'), how: $('.how'), pause: $('.pause'), result: $('.result'), ask: $('.ask'), toasts: $('.toasts'), veil: $('.veil'),
  };

  // Telegram fullscreen: keep clear of the phone notch and of Telegram's own buttons
  function insets() {
    let top = 0, bottom = 0;
    try {
      const w = window.parent.Telegram.WebApp, a = w.safeAreaInset || {}, b = w.contentSafeAreaInset || {};
      top = (a.top || 0) + (b.top || 0); bottom = (a.bottom || 0) + (b.bottom || 0);
    } catch { /* not in Telegram */ }
    root.style.setProperty('--st', top + 'px'); root.style.setProperty('--sb', bottom + 'px');
  }
  insets(); addEventListener('resize', insets); setTimeout(insets, 500);
  const TGE = ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged'], tgEvents = (on) => { try { const w = window.parent.Telegram.WebApp; for (const e of TGE) w[on ? 'onEvent' : 'offEvent'](e, insets); } catch { /* not in Telegram */ } };
  tgEvents(true); addEventListener('pagehide', () => tgEvents(false)); addEventListener('pageshow', (e) => { if (e.persisted) tgEvents(true); });

  function show(name) {
    mode = name;
    for (const k of ['load', 'camp', 'hud']) el[k].hidden = k !== name && !(k === 'hud' && name === 'result');
    el.result.hidden = name !== 'result'; el.pause.hidden = true; el.ask.hidden = true; el.how.hidden = true;
    root.dataset.mode = name;
  }

  // ---------- camp ----------
  const btn = (a, label, cls = '', extra = '') => `<button class="btn ${cls}" data-a="${a}" ${extra}>${label}</button>`;
  const panel = (body, cls = '') => `<div class="pn ${cls}">${body}</div>`;
  const head = (h, d) => `<div class="hd"><h2>${esc(h)}</h2>${d ? `<p>${esc(d)}</p>` : ''}</div>`;
  const stars = (n) => `<span class="stars" aria-label="${n}/3">${[1, 2, 3].map((i) => I.star(i <= n)).join('')}</span>`;

  function tryState() {
    const a = V.attempts || {};
    if (V.enabled === false) return { off: true, note: t('e_disabled') };
    if (a.free > 0) return { note: t('free_left', { n: a.free, m: FREE_ATTEMPTS }) };
    if (a.nextPrice == null) return { off: true, none: true, note: t('no_tries_d') };
    return { price: a.nextPrice, note: t('paid_left', { n: PAID_ATTEMPTS - (a.paidUsed || 0) }), poor: ((V.resources || {}).gold || 0) < a.nextPrice };
  }
  function playBtn(label, a = 'play', wait = false) {
    const s = tryState(); if (wait) return `<button class="cta" disabled><span class="spin s"></span></button><p class="cta-n">${esc(t('r_wait'))}</p>`;
    return `<button class="cta" data-a="${a}" ${s.off ? 'disabled' : ''}><span class="cta-l">${esc(s.none ? t('no_tries') : label)}</span>${basilisk && !s.off ? `<span class="cta-p">${pic('egg')}${num(bas().cost)}</span>` : ''}${s.price ? `<span class="cta-p ${s.poor ? 'poor' : ''}">${pic('gold')}${num(s.price)}</span>` : ''}</button><p class="cta-n">${esc(s.note)}</p>`;
  }

  // ---- nest, keepsake, threats
  const bas = () => V.basilisk || { hatched: false, age: 0, cost: 0, need: 0, mealsLeft: 0 };
  const few = (price) => price - (V.eggs || 0);
  const canCall = () => bas().hatched && few(bas().cost) <= 0;
  /** fn at once, or after a question when the eggs that heat the city in winter would be spent */
  function winter(price, fn) { const need = bas().need || 0; if (price > 0 && need > 0 && (V.eggs || 0) - price < need) ask(esc(t('winter_ask')), t('yes'), fn); else fn(); }
  function nestCard() {
    const b = bas();
    if (!b.hatched) return panel(`<div class="row">${pic('egg', 'n-f')}<span class="r-t"><b>${esc(t('nest'))}</b><small>${esc(t('nest_egg'))}</small></span></div>`, 'nest');
    if (!canCall()) basilisk = false;
    const grow = b.next != null, w = grow ? Math.min(100, Math.round((b.eaten - b.from) / (b.next - b.from) * 100)) : 100, m = few(b.cost), full = 3;
    return panel(`<div class="row"><span class="n-f a${b.age}">${faces[b.age] ? `<img src="${faces[b.age]}" alt="" draggable="false">` : pic('egg')}</span>
        <span class="r-t"><b>${esc(t('nest'))}: ${esc(t('age' + b.age))}</b><small>${esc(grow ? t('eaten', { n: num(b.eaten), m: num(b.next) }) : t('e_full'))}</small><span class="bar n-bar"><i style="width:${w}%"></i></span></span>${grow && shapes[b.age + 1] ? `<img class="n-next" src="${shapes[b.age + 1]}" alt="${esc(t('age' + (b.age + 1)))}" draggable="false">` : ''}</div>
      ${grow ? `<div class="n-meal">${b.mealsLeft > 0 ? btn('feed', `${esc(t('feed', { n: num(b.meal) }))}${pic('egg')}`, few(b.meal) > 0 ? 'steel' : 'gold') : `<span class="n-fed">${esc(t('fed_today'))}</span>`}<span class="meals" aria-label="${b.mealsLeft}/${full}">${Array.from({ length: full }, (_, i) => `<i class="${i < full - b.mealsLeft ? 'on' : ''}"></i>`).join('')}</span></div>` : ''}
      <button class="n-call ${basilisk ? 'on' : ''}" data-a="bas" role="switch" aria-checked="${basilisk}" ${m > 0 ? 'aria-disabled="true"' : ''}><span class="bas-t"><b>${esc(b.free ? t('fly_free') : t('fly', { n: num(b.cost) }))}${b.free ? '' : pic('egg')}</b><small class="${m > 0 ? 'warn' : 'have'}">${esc(m > 0 ? t('bas_few', { n: num(m) }) : t('bas_have', { n: num(V.eggs) }))}</small></span><span class="bas-r"><i class="sw"></i></span></button>
      <p class="n-d">${esc(t('fly_d'))}${grow && few(b.meal) > 0 ? ` ${esc(t('hunt', { n: b.hunt }))}` : ''}</p>
      ${b.need > 0 ? `<p class="n-w">${esc(t('winter', { n: num(b.need) }))}</p>` : ''}`, 'nest' + (basilisk ? ' on' : ''));
  }
  function keepCard() {
    const k = V.keepsake || { type: 'none' }, r = V.relic || { state: 'none' }, li = [];
    const face = (body) => `<span class="k-i">${body}</span>`, own = () => (r.kind === 'shield' ? I.shield() : I.sword());
    const photo = typeof r.url === 'string' && /^https:\/\//.test(r.url) ? `<img class="k-p" src="${esc(r.url)}" alt="" draggable="false" referrerpolicy="no-referrer">` : '';
    if (r.state !== 'none') {
      const on = r.state === 'on', name = r.kind ? t(`relic_${r.kind}_n`) : t('test_relic');
      li.push(`<div class="row">${face(own() + photo)}<span class="r-t"><b>${esc(name)}</b><small class="${on ? '' : 'warn'}">${esc(on ? t('relic_' + r.kind) : t(r.state === 'busy' ? 'relic_busy' : 'relic_off'))}</small></span></div>`);
    }
    if (k.type === 'skin') {
      const b = V.bonus || {}, on = ['lord', 'tower', 'wall', 'frost', 'coin'].filter((x) => b[x] > 0);
      li.push(`<div class="row">${face(pic('castle'))}<span class="r-t"><b>${esc(t('keep_skin'))}</b><small>${esc(on.map((x) => t('bn_' + x, { p: b[x] })).join(', '))}</small></span></div>`);
    }
    return panel(`<div class="k-h"><b>${esc(t('keep_h'))}</b><small>${esc(li.length ? t('keep_d') : t('keep_none'))}</small></div>${li.join('')}`, 'keepc');
  }
  function testCard() {
    if (!V.test) return ''; const a = bas().age, r = (V.relic || {}).kind || '', b = (k, v, s, on) => `<button class="${on ? 'on' : ''}" data-a="test" data-v="${v}" data-k="${k}">${esc(s)}</button>`;
    return panel(`<div class="tst"><b>${esc(t('test_h'))}</b><span>${esc(t('test_age'))}</span><div>${(V.test.ages || []).map((n) => b('age', n, n, n === a)).join('')}</div><span>${esc(t('test_relic'))}</span><div>${(V.test.relics || []).map((x) => b('relic', x, x ? t(`relic_${x}_n`) : t('test_none'), x === r)).join('')}</div></div>`, 'slim');
  }
  /** What is new on this evening, what answers it, and an honest word about the strength of the player. */
  const tie = (s) => s.replace(/: /g, ':\u00a0');       // a number never stays alone on the next line
  const needRow = (text, low, word) => (low ? `<button class="need low" data-a="goto" data-v="train"><span>${esc(text)}</span>${word}</button>` : `<p class="need"><span>${esc(text)}</span>${word}</p>`);
  function threatCard(n) {
    const T = THREATS[n], p = V.plan || {}, need = (p.need || [])[n - 1], word = (p.word || [])[n - 1];
    return `<div class="thr"><span class="th-i">${TH[T.icon]()}</span><div><b>${esc(t('evening', { n }))}. ${esc(t('th_' + T.id))}</b><small>${esc(t('th_' + T.id + '_d'))}</small></div></div>
      ${word ? needRow(need > 0 ? tie(t('need_lv', { n: dec.format(p.level || 0), m: dec.format(need) })) : '', need > (p.level || 0), `<b class="w-${word}">${esc(t('w_' + word))}</b>`) : ''}`;
  }

  function tabPlay() {
    const best = (V.night && V.night.best) || [], max = (V.night && V.night.max) || 1;
    const grit = V.grit > 0 && !V.test && night === max && !best[night - 1] ? V.grit : 0, rules = V.rules || {}, room = (V.gold || {}).room;
    const balls = HANG.map((y, i) => {
      const n = i + 1, lock = n > max, c = BAUBLE[i].split(',');
      return `<button class="ball ${lock ? 'lock' : ''} ${n === night ? 'sel' : ''}" style="--y:${y}px;--c1:${c[0]};--c2:${c[1]}" data-a="night" data-v="${n}" aria-label="${esc(t('evening', { n }))}" aria-pressed="${n === night}">
        <i class="cap"></i><span class="orb">${lock ? I.lock() : `<b>${n}</b>`}</span>${stars(best[i] || 0)}</button>`;
    }).join('');
    const td = V.today || {};
    return `${panel(`<div class="loc-img" style="background-image:url(${IMG}loc-ny.webp)"><h2>${esc(t('loc_ny'))}</h2></div>
        <p class="loc-d">${esc(t('loc_ny_d'))}</p>
        <div class="garl"><svg class="wire" viewBox="0 0 700 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 4Q350 62 700 4" fill="none" stroke="#1d3b22" stroke-width="7"/><path d="M0 4Q350 62 700 4" fill="none" stroke="#5e9c58" stroke-width="3" stroke-dasharray="4 7"/></svg>${balls}</div>
        ${threatCard(night)}${grit ? `<p class="grit">${esc(t('grit', { p: grit * ((rules.grit || {}).pct || 4) }))}${grit >= 2 && night > 1 ? ` ${esc(t('grit_back', { n: night - 1 }))}` : ''}</p>` : ''}`, 'loc')}
      ${nestCard()}${keepCard()}${testCard()}
      <p class="today">${esc(V.faucet === false ? t('gold_off') : t('gold_today', { n: num(td.gold), m: num(td.goldCap) }))}${V.faucet !== false && room != null ? `<br>${esc(t('gold_room', { n: num(room) }))}` : ''}</p>
      <h3 class="sub">${esc(t('next_locs'))}</h3>
      <div class="locs">${LOCATIONS.filter((l) => !l.open).map((l) => `<div class="lc" style="background-image:url(${IMG}loc-${l.id}.webp)">${I.lock()}<b>${esc(t('loc_' + l.id))}</b><small>${esc(t('soon'))}</small></div>`).join('')}</div>`;
  }

  // what a level is really worth in the battle: the first ones give the most
  function cityFx(k, l) {
    l = (k === 'hero' ? HERO_WORTH : CITY_WORTH)[l] || 0; const n = Math.min(5, (V.city || {})[k] || 0);
    if (k === 'townhall') return { p: pct(l * CITY.townhallTree) };
    if (k === 'archers') return { a: (n >= 1) + (n >= 3) + (n >= 5), p: pct(l * CITY.archersDmg) };
    if (k === 'infantry') return { p: pct(l * CITY.infantryKnight) };
    if (k === 'forge') return { p: pct(l * CITY.forgeCheap) };
    if (k === 'fortress') return { p: pct(l * CITY.fortressWall) };
    return { p: pct(l * CITY.heroLord) };
  }
  function tabCity() {
    const c = V.city || {};
    let low = null, lowV = 9;
    const rows = CITY_ROWS.map((k) => {
      const max = k === 'hero' ? 10 : 5, l = Math.min(max, c[k] || 0);
      if (l < max && l / max < lowV) { lowV = l / max; low = k; }
      return `<li class="row">${pic(CITY_IMG[k] || 'b-' + k, l ? 'r-i' : 'r-i dim')}<span class="r-t"><b>${esc(t('c_' + k))}</b><small>${esc(l ? t('ce_' + k, cityFx(k, l)) : t('city_none'))}</small>
        <span class="pips">${Array.from({ length: max }, (_, i) => `<i class="${i < l ? 'on' : ''}"></i>`).join('')}</span></span><span class="lv">${esc(t('level', { n: l }))}</span></li>`;
    }).join('');
    return panel(`${head(t('city_h'), t('city_d'))}<ul class="rows">${rows}</ul><p class="tipline">${esc(low ? t('city_tip', { b: t('c_' + low) }) : t('city_full'))}</p>`);
  }

  function trainFx(k, l) {
    l = TRAIN_WORTH[l] || 0; if (k === 'purse') return { a: Math.floor(l * TRAIN.purseCoins + 0.5), p: pct(l * TRAIN.purseGain) };
    if (k === 'forge') return { p: pct(l * TRAIN.forgeCheap) };
    return { p: pct(l * TRAIN[k]) };
  }
  function tabTrain() {
    const r = V.resources || {}, p = V.plan || {}, top = Math.min(7, (V.night && V.night.max) || 1), need = (p.need || [])[top - 1];
    return panel(`${head(t('train_h'), t('train_d'))}${need > 0 ? `<p class="need"><span>${esc(t('evening', { n: top }))}. ${esc(tie(t('need_lv', { n: dec.format(p.level || 0), m: dec.format(need) })))}</span></p>` : ''}<ul class="res4">${['gold', 'food', 'wood', 'ore'].map((k) => `<li aria-label="${esc(t(k))}">${pic(k)}${short(r[k])}</li>`).join('')}</ul>`, 'slim')
      + TRACKS.map((k) => {
        const l = (V.upgrades || {})[k] || 0, p = (V.prices || {})[k];
        const poor = p && Object.keys(p).some((x) => (r[x] || 0) < p[x]);
        const low = need > l;
        return panel(`<div class="row">${TRACK_IMG[k] ? pic(TRACK_IMG[k], 'r-i') : `<span class="r-i">${I.lance()}</span>`}<span class="r-t"><b>${esc(t('t_' + k))}</b>
            <small>${l ? esc(t('te_' + k, trainFx(k, l))) : ''}${p ? `${l ? '<br>' : ''}<em>${esc(t('level', { n: l + 1 }))}: ${esc(t('te_' + k, trainFx(k, l + 1)))}</em>` : ''}</small></span>
            <span class="lv${low ? ' low' : ''}">${l}<small>/10</small>${low ? `<em>${esc(t('need_n', { n: need }))}</em>` : ''}</span></div>
          <span class="pips wide">${Array.from({ length: 10 }, (_, i) => `<i class="${i < l ? 'on' : ''}"></i>`).join('')}</span>
          <div class="buyrow">${p ? `<ul class="cost">${['gold', 'food', 'wood', 'ore'].filter((x) => p[x] > 0).map((x) => `<li class="${(r[x] || 0) < p[x] ? 'poor' : ''}">${pic(x)}${short(p[x])}</li>`).join('')}</ul>${btn('up', esc(t('upgrade')), poor ? 'steel' : 'gold', `data-v="${k}"`)}` : `<p class="maxed">${esc(t('max'))}</p>`}</div>`, 'tr' + (low ? ' low' : ''));
      }).join('');
  }

  function tabShop() {
    const c = V.cosmetics || {}, own = c.owned || [], worn = c.worn || [], best = (V.night && V.night.best) || [];
    const three = best.filter((x) => x >= 3).length;
    return panel(`${head(t('shop_h'), t('shop_d'))}<p class="purse">${I.spark()}<b>${num(V.sparks)}</b> ${esc(t('sparks'))}</p>`, 'slim')
      + `<div class="shop">${Object.keys(c.prices || {}).map((k) => {
        const has = own.includes(k), on = worn.includes(k), poor = (V.sparks || 0) < c.prices[k];
        return panel(`<span class="s-i">${(I[k] || I.spark)()}</span><b>${esc(t('i_' + k))}</b><small>${esc(t('id_' + k))}</small>
          ${has ? btn('wear', esc(t(on ? 'unwear' : 'wear')), on ? 'steel' : 'red', `data-v="${k}" data-on="${on ? 0 : 1}"`) : btn('buy', `${I.spark()}${num(c.prices[k])}`, poor ? 'steel' : 'gold', `data-v="${k}"`)}`, 'it' + (on ? ' worn' : ''));
      }).join('')}
        ${panel(`<span class="s-i">${pic('tree')}</span><b>${esc(t('keeper'))}</b><small>${esc(t('keeper_d', { n: three, m: 7 }))}</small>`, 'it keep' + (V.keeper ? ' worn' : ''))}</div>`;
  }

  function tabTop() {
    const list = V.top || [], me = V.me || {}, mine = me.rank && me.rank > list.length;
    const row = (r, n, s, cls) => `<li class="${cls}"><i class="pl p${r}">${r}</i><span><bdi>${esc(n)}</bdi></span><b>${num(s)}</b></li>`;
    return panel(`${head(t('top_h'))}${list.length || mine ? `<ol class="top">${list.slice(0, 20).map((x, i) => row(i + 1, x.name, x.score, i + 1 === me.rank ? 'me' : '')).join('')}${mine ? row(me.rank, t('you'), me.score, 'me') : ''}</ol>` : `<p class="dimt">${esc(t('top_empty'))}</p>`}`)
      + panel(`<p class="mid0">${btn('how', esc(t('how_h')), 'gold')}</p>`, 'slim')
      + panel(world(), 'slim');
  }
  const world = () => `<div class="world"><small>${esc(t('world'))}</small><div>${LINKS.map((g) => `<button data-a="link" data-v="${g}">${pic('link-' + g)}<span>${esc(t('g_' + g))}</span></button>`).join('')}</div></div>`;

  let shell = false;
  function drawCamp(keep) {
    if (!V) return;
    const max = (V.night && V.night.max) || 1;
    if (!night || night > max) night = max;
    if (!shell) {
      shell = true;
      el.camp.innerHTML = `<div class="col"><header class="c-h"><button class="rnd" data-a="close" aria-label="${esc(t('close'))}">${pic('close')}</button>
          <div class="c-t"><h1 class="logo">${esc(t('title'))}</h1><button class="demo" data-a="demo">${esc(t('demo'))}</button></div><button class="rnd q" data-a="how" aria-label="${esc(t('how_h'))}">?</button></header><div class="wallet"></div>
        <main class="c-b"></main><footer class="c-play"></footer>
        <nav class="tabs">${TABS.map(([k, i]) => `<button data-a="tab" data-v="${k}">${pic(i)}<span>${esc(t('tab_' + k))}</span></button>`).join('')}</nav></div>`;
    }
    const body = $('.c-b', el.camp), y = body.scrollTop, lx = $('.locs', body)?.scrollLeft || 0;

    $('.wallet', el.camp).innerHTML = `<span aria-label="${esc(t('gold'))}">${pic('gold')}${short((V.resources || {}).gold)}</span><span aria-label="${esc(t('sparks'))}">${I.spark()}${short(V.sparks)}</span><span aria-label="${esc(t('eggs'))}">${pic('egg')}${short(V.eggs)}</span>`;
    body.innerHTML = { play: tabPlay, city: tabCity, train: tabTrain, shop: tabShop, top: tabTop }[tab]();
    body.scrollTop = keep ? y : 0;
    if (keep && lx) $('.locs', body).scrollLeft = lx;
    const foot = $('.c-play', el.camp);
    foot.hidden = tab !== 'play';
    if (tab === 'play') foot.innerHTML = playBtn(t('play'));
    el.camp.querySelectorAll('.tabs button').forEach((b) => { b.classList.toggle('on', b.dataset.v === tab); b.setAttribute('aria-current', b.dataset.v === tab ? 'page' : 'false'); });
  }

  // ---------- dialogs ----------
  let askYes = null, askNo = null;
  function ask(text, yes, fn, no = t('cancel'), noFn = null) {
    askYes = fn; askNo = noFn;
    el.ask.innerHTML = `<div class="dlg pn" role="alertdialog" aria-modal="true"><p>${text}</p><div class="two">${btn('no', esc(no), 'steel')}${btn('yes', esc(yes), 'gold')}</div></div>`;
    el.ask.hidden = false;
    $('[data-a=yes]', el.ask).focus({ preventScroll: true });
  }
  // ---------- this mode is a demo of a separate game ----------
  let demoMem = false;
  function demoCard() {
    demoMem = true; try { localStorage.setItem(DEMO_KEY, '1'); } catch { /* closed storage */ }
    askYes = askNo = null;
    el.ask.innerHTML = `<div class="dlg pn demo-c" tabindex="-1" role="dialog" aria-modal="true" aria-label="${esc(t('demo'))}"><h2 class="logo">${esc(t('title'))}</h2><p><b class="demo big">${esc(t('demo'))}</b></p><p>${esc(t('demo_d', { n: THREATS.length - 1 }))}</p>${btn('yes', esc(t('demo_go')), 'gold big')}${fullGameUrl() ? btn('full', esc(t('demo_full')), 'steel') : ''}</div>`;
    el.ask.hidden = false; $('.demo-c', el.ask).focus({ preventScroll: true });
  }
  const demoSeen = () => { try { return demoMem || !!localStorage.getItem(DEMO_KEY); } catch { return demoMem; } };
  const warned = new Set();
  function play(n, call = basilisk) {
    const s = tryState();
    if (s.off) return toast(s.none ? t('e_no_attempts') : s.note);
    if (s.poor) return toast(t('e_not_enough_gold'));
    if (!canCall()) call = false;
    if (!howSeen()) return howTo(() => play(n, call));      // the short rules come by themselves once, before the first battle
    const seen = { attPrice: V.attempts ? V.attempts.nextPrice : undefined, basPrice: bas().cost };      // these prices are shown now, only they may be taken, even when the camp is refreshed under the question
    const p = V.plan || {}, need = (p.need || [])[n - 1] || 0;
    if ((p.level || 0) < need && !warned.has(n)) {         // once for an evening: he may still go
      warned.add(n);
      return ask(esc(t('need_ask', { n: dec.format(p.level || 0), m: dec.format(need) })), t('to_train'), () => { if (mode === 'result') cb('onExit', 'train'); else ACT.tab('train'); }, t('need_go'), () => play(n, call));
    }
    const go = () => { night = n; cb('onPlay', n, call, seen); }, pay = () => { if (s.price) ask(esc(t('confirm_play', { n: num(s.price) })), t('play'), go); else go(); };
    if (call) winter(seen.basPrice, pay); else pay();
  }

  // ---------- how to play: three small parts ----------
  let howTab = 0, howNext = null, howMem = false;
  const howSeen = () => { try { return howMem || !!localStorage.getItem(HOW_KEY); } catch { return howMem; } };
  function howTo(next = null) {
    howNext = next; howTab = 0; howMem = true; try { localStorage.setItem(HOW_KEY, '1'); } catch { /* closed storage */ }
    el.how.hidden = false; drawHow(); $('[data-a=howok]', el.how).focus({ preventScroll: true });
  }
  function drawHow() {
    const r = V.rules || {}, at = r.attempts || {}, sp = r.sparks || {}, R = V.resources || {}, b = bas(), a = V.attempts || {}, inBattle = mode === 'hud', best = (V.night && V.night.best) || [];
    const line = (icon, text) => `<li><span class="w-i">${icon}</span><p>${esc(text)}</p></li>`;
    const have = (icon, n, price, from) => `<span class="${price != null && n < price ? 'poor' : ''}">${icon}<i>${price != null ? esc(t('have_n', { p: from ? t('from_n', { n: short(price) }) : short(price), n: short(n) })) : short(n)}</i></span>`;
    const low = (l) => { l = l.filter((x) => x > 0); return l.length ? Math.min(...l) : null; }, cos = V.cosmetics || {};
    const lvl = low(Object.values(V.prices || {}).map((x) => (x ? x.gold : 0))), item = low(Object.keys(cos.prices || {}).filter((k) => !(cos.owned || []).includes(k)).map((k) => cos.prices[k]));
    const face = b.hatched && faces[b.age] ? `<img class="pic w-face" src="${faces[b.age]}" alt="" draggable="false">` : pic('egg');
    const row = (icon, name, d, pay, go, off) => `<li><span class="w-i">${icon}</span><div><b>${esc(name)}</b><small>${esc(d)}</small><em>${pay}</em></div>${go && !inBattle ? btn('goto', esc(t('how_go')), off ? 'steel' : 'gold', `data-v="${go}"`) : ''}</li>`;
    const free = a.free > 0, tryP = a.nextPrice || at.first || 0;
    const part = [
      () => `<ul class="how-l">${line(pic('tree'), t('how_b1'))}${line(I.pad(), t('how_b2'))}${line(I.lance(), t('how_b3'))}${line(I.shield(), t('how_b4'))}${line(I.arrow(), t('how_b5'))}</ul>`,
      () => `<ul class="how-s">
        ${row(pic('army'), t('tab_train'), t('sp_train'), lvl === null ? esc(t('max')) : have(pic('gold'), R.gold || 0, lvl, true) + `<span>+${pic('food')}${pic('wood')}${pic('ore')}</span>`, 'train')}
        ${row(pic('swords'), t('sp_try_n'), t('sp_try', { n: at.free ?? FREE_ATTEMPTS, m: at.paid ?? PAID_ATTEMPTS }), a.nextPrice === null ? esc(t('no_tries')) : have(pic('gold'), R.gold || 0, tryP), 'play', free || a.nextPrice === null)}
        ${row(pic('egg'), t('sp_call_n'), b.hatched ? t('sp_call') : t('nest_egg'), b.free && b.hatched ? esc(t('fly_free').split(':').pop().trim()) : have(pic('egg'), V.eggs || 0, b.cost || b.call || 0), 'nest', !b.hatched)}
        ${b.next === null && b.hatched ? '' : row(face, t('sp_meal_n'), t('sp_meal'), have(pic('egg'), V.eggs || 0, b.meal || 0), 'nest', !b.hatched || !b.mealsLeft)}
        ${row(pic('gift'), t('tab_shop'), t('sp_shop'), have(I.spark(), V.sparks || 0, item, true), 'shop')}
        ${row(I.coin(), t('sp_coins_n'), t('sp_coins'), inBattle ? have(I.coin(), H.coins || 0) : '', '')}</ul>`,
      () => `<ul class="how-l">${line(I.spark(), t('get_sparks', { n: (sp.star || 0) + (sp.evening || 0), m: sp.lose || 0 }))}${line(pic('cup'), t('get_first', { n: sp.daily || 2, m: b.hunt || 0 }))}${line(I.star(true), t('get_clear', { n: sp.clear || 0 }))}
        ${V.faucet === false ? line(pic('gold'), t('gold_off')) : line(pic('gold'), t('get_gold', { n: num((V.today || {}).goldCap) })) + line(pic('gold'), t('get_gold2', { n: num((r.gold || {}).base), p: (r.gold || {}).share || 0 }))}
        ${line(pic('tree'), t('keeper_d', { n: best.filter((x) => x >= 3).length, m: 7 }))}</ul><p class="how-n">${esc(t('get_note'))}</p>`,
    ];
    el.how.innerHTML = `<div class="dlg pn how-b" role="dialog" aria-modal="true" aria-label="${esc(t('how_h'))}"><h2 class="logo">${esc(t('how_h'))}</h2>
      <div class="how-t" role="tablist">${['how_battle', 'how_spend', 'how_get'].map((k, i) => `<button role="tab" aria-selected="${i === howTab}" class="${i === howTab ? 'on' : ''}" data-a="howtab" data-v="${i}">${esc(t(k))}</button>`).join('')}</div>
      <div class="how-c">${part[howTab]()}</div>${btn('howok', esc(howNext ? t('play') : t('how_ok')), 'gold big')}</div>`;
  }

  function pauseBox() {
    el.pause.innerHTML = `<div class="dlg pn" role="dialog" aria-modal="true"><h2 class="logo">${esc(t('pause'))}</h2>${btn('resume', esc(t('resume')), 'gold big')}${btn('how', esc(t('how_h')), 'steel')}
      ${o.onSound ? `<button class="btn steel sound ${o.sound === false ? '' : 'on'}" data-a="sound" role="switch" aria-checked="${o.sound !== false}">${esc(t('sound'))}<i class="sw"></i></button>` : ''}
      ${btn('leave', esc(t('leave')), 'red')}<small>${esc(t('leave_d'))}</small></div>`;
    el.pause.hidden = false;
  }

  // ---------- results ----------
  function rewardRows() {
    const rw = res.reward;
    if (res.waiting && res.later) return `<p class="mid">${esc(t('sent_later'))}</p>`;
    if (res.waiting) return `<p class="dimt wait"><span class="spin s"></span>${esc(t('r_wait'))}</p>`;
    if (res.error) return `<p class="warn">${esc(t.err ? t.err(res.error) : t('e_generic'))}</p>${res.retry ? `<p class="mid">${btn('resend', esc(t('r_send')), 'gold')}</p>` : ''}`;
    if (!rw) return '';
    const li = [];
    if (rw.sparks > 0) li.push(`<li>${I.spark()}<span>${esc(t('sparks'))}</span><b><bdi>+${num(rw.sparks)}</bdi></b></li>`);
    if (rw.gold > 0) li.push(`<li>${pic('gold')}<span>${esc(t('gold'))}</span><b><bdi>+${num(rw.gold)}</bdi></b></li>`);
    if (rw.firstClear) li.push(`<li class="first">${I.star(true)}<span>${esc(t('r_first'))}</span></li>`);
    if (rw.hatched || rw.age) li.push(`<li class="first">${faces[rw.age || 1] ? `<img class="pic" src="${faces[rw.age || 1]}" alt="">` : pic('egg')}<span>${esc(rw.hatched ? t('nest_born') : t('bn_age', { a: t('age' + rw.age) }))}</span></li>`);
    if (rw.growth > 0 && !rw.hatched) li.push(`<li>${pic('egg')}<span>${esc(t('growth_got', { n: num(rw.growth) }))}</span></li>`);
    if (rw.grit > 0 && !res.win) li.push(`<li class="first">${pic('shield')}<span>${esc(t('grit_got', { p: rw.grit * (((V && V.rules) || {}).grit || { pct: 4 }).pct }))}</span></li>`);
    const closed = (rw.faucet ?? (V && V.faucet)) === false;
    const note = !res.win ? '' : closed ? 'gold_off' : rw.limited === 'payback' ? 'r_payback' : rw.limited ? 'r_limited' : rw.gold > 0 ? '' : 'r_goldcap';
    return `${li.length ? `<h3>${esc(t('r_rewards'))}</h3><ul class="rew">${li.join('')}</ul>` : ''}${note ? `<p class="dimt">${esc(t(note))}</p>` : ''}`;
  }
  /** One advice after a defeat and the button that helps most: [text, button html]. The text follows the reason of the defeat;
   *  the button is the training while it is below the needed level or can be paid for, else the call of the Basilisk. */
  function advise(r) {
    const a = r.advice, P = V && V.prices, R = (V && V.resources) || {}, can = (k) => P && P[k] && Object.keys(P[k]).every((x) => (R[x] || 0) >= P[k][x]);
    const p = (V && V.plan) || {}, need = (p.need || [])[(r.night || night) - 1] || 0, train = !!a && (((p.level || 0) < need) || can(a.track));
    const call = !train && V && !r.called && canCall() && !tryState().off;
    const text = !a || a.tip !== 'train' ? pickTip(r) : train || (P && P[a.track]) ? t('tip_weak', { b: t('t_' + a.track) }) : call ? t('tip_bas') : t('tip_again');
    return [text, train ? btn('train', esc(t('to_train')), 'gold') : call ? btn('call', `${esc(bas().free ? t('fly_free') : t('fly', { n: num(bas().cost) }))}${bas().free ? '' : pic('egg')}`, 'gold') : ''];
  }
  function pickTip(r) {
    const a = res.advice;                                // counted by the simulation when the battle was lost
    if (a) return t('tip_' + a.tip, { n: num(a.n) });
    if (r.questSteps != null) {                          // the first thing of the chain that was not done
      if (r.questSteps < 1) return t('tip_recruit');
      if (r.questSteps < 3) return t('tip_garrison');
      if (r.questSteps < 7) return t('tip_walls');
      if (r.questSteps < 8) return t('tip_treasury');
      if (r.questSteps < 12) return t(seenRes % 2 ? 'tip_tree' : 'tip_train');
    }
    return t(TIPS[seenRes % TIPS.length]);
  }
  function drawResult() {
    const r = res, st = r.win ? r.stars || 1 : 0, n = r.night || night;
    const stat = (k, v) => (v == null ? '' : `<li><span>${esc(t(k))}</span><b>${v}</b></li>`);
    const built = Array.isArray(r.built) ? r.built.length : typeof r.built === 'object' ? null : r.built;
    const can = r.win && n < 7 && !r.error, adv = r.win ? null : advise(r), why = !r.win && r.cause && t.has('cause_' + r.cause) ? 'cause_' + r.cause : 'lose_sub';
    el.result.className = `scr result ${r.win ? 'win' : 'lose'}`;
    el.result.innerHTML = `<div class="col r-c"><div class="r-top">${r.win ? `<div class="r-clock">00:00</div><div class="r-stars">${[1, 2, 3].map((i) => `<span style="--i:${i}">${I.star(i <= st)}</span>`).join('')}</div>` : pic('tree', 'dead')}
        <h1 class="logo">${esc(t(r.win ? 'win_sub' : 'lose'))}</h1><p class="${r.win ? '' : 'why'}">${esc(t(r.win ? 'win' : why))}</p>${!r.win && r.advice && r.advice.secLeft > 0 ? `<p class="r-left">${esc(t('r_left', { n: r.advice.secLeft }))}</p>` : ''}</div>
      ${panel(`<p class="r-n">${esc(t('evening', { n }))}</p><ul class="stats">${stat('r_kills', r.kills == null ? null : num(r.kills))}${r.giants > 0 ? stat('r_giants', num(r.giants)) : ''}${stat('r_built', built == null ? null : num(built))}${r.questSteps != null ? stat('r_quest', `<bdi>${r.questSteps}/${r.questTotal || 12}</bdi>`) : ''}${r.win && r.treeMax ? stat('r_tree', `<bdi>${Math.max(1, Math.round(r.treeHp / r.treeMax * 100))}%</bdi>`) : ''}${r.score ? stat('r_score', num(r.score)) : ''}</ul>
        ${adv ? `<div class="tipbox"><b>${esc(t('tip'))}</b> ${esc(adv[0])}${r.advice && r.advice.spare > 0 ? `<p class="spare">${esc(t('tip_spend', { n: num(r.advice.spare) }))}</p>` : ''}${adv[1] && !r.waiting ? `<p class="mid">${adv[1]}</p>` : ''}</div>` : ''}<div class="r-rw">${rewardRows()}</div>`)}
      <div class="r-b">${V && !(r.error && r.retry) && !(r.waiting && r.later) ? (can && !r.waiting ? `<button class="cta" data-a="next"><span class="cta-l">${esc(t('next'))}</span></button>` : playBtn(t('again'), 'again', !!r.waiting)) : ''}${btn('camp', esc(t('to_camp')), 'steel')}</div>${world()}</div>`;
  }

  // ---------- clicks ----------
  const ACT = {
    close: () => cb('onExit', 'camp'),
    tab: (v) => { tab = v; drawCamp(); },
    night: (v) => {
      const n = +v;
      if (n > ((V.night && V.night.max) || 1)) return toast(t('evening_locked', { n: n - 1 }));
      night = n; drawCamp(true);
    },
    bas: () => {
      const m = few(bas().cost);
      if (m > 0) return toast(t('bas_few', { n: num(m) }));
      basilisk = !basilisk; drawCamp(true);
    },
    feed: () => { const b = bas(), m = few(b.meal); if (m > 0) return toast(t('bas_few', { n: num(m) })); winter(b.meal, () => cb('onFeed', b.meal)); },
    test: (v, b) => cb('onTest', b.dataset.k === 'age' ? { age: +v } : { relic: v }),
    demo: () => demoCard(), full: () => cb('onFull', fullGameUrl()),
    how: () => howTo(), howtab: (v) => { howTab = +v; drawHow(); },
    howok: () => { el.how.hidden = true; const f = howNext; howNext = null; if (f) f(); },
    goto: (v) => { howNext = null; el.how.hidden = true; tab = v === 'nest' ? 'play' : v; drawCamp(); if (v === 'nest') $('.nest', el.camp)?.scrollIntoView({ block: 'center' }); },
    call: () => play(res.night || night, true),
    play: () => play(night), again: () => play(res.night || night), next: () => { night = (res.night || night) + 1; tab = 'play'; cb('onExit', 'results'); },      // first the camp: what is new on that evening and is he ready
    up: (v) => {
      const p = (V.prices || {})[v], r = V.resources || {};
      if (!p) return;
      const miss = Object.keys(p).find((k) => (r[k] || 0) < p[k]);
      if (miss) return toast(t(miss === 'gold' ? 'e_not_enough_gold' : 'e_not_enough_resources'));
      cb('onUpgrade', v, p.gold);
    },
    buy: (v) => {
      const p = V.cosmetics.prices[v];
      if ((V.sparks || 0) < p) return toast(t('e_not_enough_sparks'));
      ask(esc(t('confirm_buy', { b: t('i_' + v), n: num(p) + '~' })).replace('~', `\u00a0<span class="inl">${I.spark()}</span>`), t('buy'), () => cb('onBuy', v, p));
    },
    wear: (v, b) => cb('onWear', v, b.dataset.on === '1'),
    link: (v) => cb('onLink', v),
    yes: () => { el.ask.hidden = true; const f = askYes; askYes = askNo = null; f && f(); }, no: () => { el.ask.hidden = true; const f = askNo; askYes = askNo = null; f && f(); },
    pause: () => { cb('onPause'); pauseBox(); }, resume: () => { el.pause.hidden = true; cb('onResume'); },
    leave: (v, b) => { // the second tap within three seconds
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = t('leave_sure'); setTimeout(() => { if (b.isConnected) { b.classList.remove('sure'); b.textContent = t('leave'); } }, 3000); return; }
      el.pause.hidden = true; cb('onExit', 'battle');
    },
    resend: () => cb('onResend'), train: () => { cb('onExit', 'train'); },
    sound: () => { o.sound = o.sound === false; cb('onSound', o.sound); pauseBox(); },
    camp: () => cb('onExit', 'results'),
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled || !el.veil.hidden) return;
    ACT[b.dataset.a]?.(b.dataset.v, b);
  });

  // the picture of an NFT did not load: our own icon stays under it
  root.addEventListener('error', (e) => { if (e.target.classList && e.target.classList.contains('k-p')) e.target.remove(); }, true);

  // ---------- hud: writes to the DOM only when a value changes ----------
  let H = {};
  const diff = (k, v) => (H[k] === v ? false : ((H[k] = v), true));
  const hm = (c) => (typeof c === 'number' ? `${String(Math.floor(c / 60) % 24).padStart(2, '0')}:${String(Math.floor(c) % 60).padStart(2, '0')}` : String(c));
  function updateHud(s) {
    if (s.coins != null && diff('coins', s.coins | 0)) el.coins.textContent = s.coins | 0;
    if (s.clock != null && diff('clockRaw', s.clock)) { const c = hm(s.clock); if (diff('clock', c)) el.clock.textContent = c; }
    if (s.waves != null && diff('waves', s.waves)) { el.ticks.innerHTML = '<i></i>'.repeat(s.waves); H.wave = null; }
    if (s.wave != null && diff('wave', s.wave)) for (let i = 0; i < el.ticks.children.length; i++) el.ticks.children[i].className = i < s.wave - 1 ? 'done' : i === s.wave - 1 ? 'now' : '';
    if (s.treeMax) H.max = s.treeMax;
    if (s.treeHp != null && H.max) {
      const p = Math.max(0, Math.min(100, Math.ceil(s.treeHp / H.max * 100)));
      if (diff('tree', p)) { el.tree.hidden = p >= 100; el.hud.classList.toggle('hurt', p < 100); el.treeFill.style.width = p + '%'; el.tree.classList.toggle('low', p < 35); }
    }
    if (s.task !== undefined && diff('task', s.task || '')) {
      el.task.hidden = !s.task;
      const kind = String(s.task).replace(/\d+/g, ''), pop = diff('taskKind', kind); el.taskT.textContent = s.task;
      if (s.task && pop) { el.task.classList.remove('pop'); void el.task.offsetWidth; el.task.classList.add('pop'); }
    }
    if (s.taskN !== undefined && diff('taskN', (s.taskN || '') + (s.taskCoin ? 'c' : ''))) el.taskN.innerHTML = s.taskN ? `<bdi dir="ltr">${esc(s.taskN)}</bdi>${s.taskCoin ? I.coin() : ''}` : '';
    if (s.taskFill !== undefined && diff('fill', Math.round((s.taskFill || 0) * 100))) el.taskFill.style.transform = `scaleX(${H.fill / 100})`;
    if (s.relic !== undefined) { // the sword counts strikes, the shield counts the seconds until it is whole again
      const r = s.relic, k = r ? r.kind : ''; if (diff('relic', k)) { el.relic.hidden = !k; el.relic.innerHTML = k ? (k === 'shield' ? I.shield() : I.sword()) : ''; }
      if (k && diff('relicF', Math.round(r.f * 60))) { el.relic.style.setProperty('--f', H.relicF * 6 + 'deg'); el.relic.classList.toggle('full', H.relicF >= 60); }
    }
    if (s.sub !== undefined && diff('sub', s.sub || '')) { el.sub.hidden = !s.sub; el.sub.innerHTML = s.sub ? `<span>${esc(s.sub)}</span>${s.subCoin ? I.coin() : ''}` : ''; }
  }
  /** names of the king of the evening and his health over the task */
  function boss(b) {
    if (diff('boss', b ? b.name : '')) { el.boss.hidden = !b; el.hud.classList.toggle('boss', !!b); el.bossN.textContent = b ? b.name : ''; }
    if (b && diff('bossHp', Math.ceil(b.hp * 200))) el.bossF.style.width = b.hp * 100 + '%';
  }
  const pads = (x, y, w = 150) => [Math.max(w / 2 + 8, Math.min(innerWidth - w / 2 - 8, x)), Math.max(150, Math.min(innerHeight - 70, y))];
  function tip(text, x, y) {
    if (diff('tip', text || '')) { el.tip.hidden = !text; el.tip.textContent = text || ''; H.tipW = text ? el.tip.offsetWidth : 0; }
    if (text) { const [a, b] = pads(x, y, H.tipW); el.tip.style.transform = `translate(${a | 0}px,${b | 0}px) translate(-50%,-100%)`; }
  }
  function say(text, x, y) {
    if (!text) return; const d = document.createElement('div'), b = pads(x, y)[1]; d.className = 'h-say'; d.dir = 'auto'; d.innerHTML = `<span>${esc(text)}</span>`; d.style.top = b + 'px';
    el.says.replaceChildren(d); d.style.left = pads(x, y, d.offsetWidth)[0] + 'px'; setTimeout(() => d.remove(), 1700);
  }
  function marks(list) { // arrows at the edge of the screen: where the danger is
    const E = el.marks.children; while (E.length < list.length) el.marks.insertAdjacentHTML('beforeend', '<i><svg viewBox="0 0 40 40" aria-hidden="true"><g><circle cx="20" cy="20" r="13"/><path d="M38 20l-8-7v14z"/></g><path class="ex" d="M20 13v8M20 25.500v1"/></svg></i>');
    for (let i = 0; i < E.length; i++) { const m = list[i], c = m ? 'mk ' + m.cls : ''; if (E[i].className !== c) E[i].className = c; if (m) { E[i].style.transform = `translate(${m.x | 0}px,${m.y | 0}px)`; E[i].firstChild.firstChild.style.transform = `rotate(${m.a.toFixed(2)}rad)`; } }
  }
  function resetHud() {
    H = {}; clearTimeout(banTimer); banHold = false; banNext = null; el.banner.innerHTML = ''; hint(null); tip(null); boss(null); marks([]); el.says.innerHTML = ''; el.hud.dataset.end = '';
    updateHud({ coins: 0, clock: 1080, waves: 6, wave: 0, treeHp: 1, treeMax: 1, task: '', taskN: '', taskFill: 0, sub: '', relic: null });
  }

  let banTimer = 0, veilT = 0, banHold = false, banNext = null;
  /** With a small line it is a new threat: nothing pushes it away for 2.6 s, the last of the others is shown after it. */
  function banner(text, kind = '', small = '') {
    const w = (x) => (t.has && t.has(x) ? t(x) : x), s = w(text);
    if (banHold && !small && !el.hud.dataset.end) { banNext = s ? [s, kind] : null; return; }
    clearTimeout(banTimer); banHold = !!(s && small); if (!banHold) banNext = null;
    el.banner.innerHTML = s ? `<div class="ban ${kind}"><span dir="auto">${esc(s)}</span>${small ? `<small dir="auto">${esc(w(small))}</small>` : ''}</div>` : '';
    if (s) banTimer = setTimeout(() => { el.banner.innerHTML = ''; banHold = false; const n = banNext; banNext = null; if (n) banner(...n); }, 2600);
  }
  let hintId = null;
  function hint(id) {
    if (id === hintId) return;
    hintId = id || null;
    el.hint.hidden = !id;
    if (!id) return;
    const fine = id === 'drag' && matchMedia('(hover:hover) and (pointer:fine)').matches;
    const k = 'h_' + id + (fine ? '_kb' : '');
    el.hint.innerHTML = `${id === 'drag' ? `<span class="finger"><i></i>${I.hand()}</span>` : ''}<p dir="auto">${id === 'coins' ? I.coin() : ''}<span>${esc(t.has && t.has(k) ? t(k) : id)}</span></p>`;
  }

  function toast(text) {
    if (!text) return;
    if (el.toasts.children.length > 1) el.toasts.firstChild.remove();
    const d = document.createElement('div');
    d.className = 'toast'; d.dir = 'auto'; d.textContent = text;
    el.toasts.append(d);
    setTimeout(() => d.remove(), 2800);
  }

  return {
    setView(d) {
      if (!d) return;
      V = { ...V, ...d };
      if (mode === 'camp') drawCamp(true);
      else if (mode === 'result' && res) { drawResult(); el.result.classList.add('still'); }
    },
    showLoading(p) {
      if (mode !== 'load') show('load');
      const v = Math.max(0, Math.min(1, Number(p) || 0));
      el.loadFill.style.width = Math.round(v * 100) + '%';
      el.loadBar.setAttribute('aria-valuenow', Math.round(v * 100));
      const s = t(v < 0.4 ? 'loading' : v < 0.8 ? 'loading2' : 'loading3');
      if (el.loadT.textContent !== s) el.loadT.textContent = s;
    },
    showCamp(name) { if (name) tab = name; res = null; hint(null); show('camp'); drawCamp(); },
    showHud() { res = null; basilisk = false; insets(); resetHud(); show('hud'); },   // a call is for one battle: the next one is asked for anew
    portrait(age, url, next) { faces[age] = url; if (next) shapes[age + 1] = next; if (mode === 'camp' && tab === 'play' && el.ask.hidden) drawCamp(true); },
    howTo: () => howTo(),
    demo() { if (mode === 'camp' && V && V.enabled !== false && !demoSeen()) demoCard(); },
    updateHud, banner, hint, toast, tip, say, marks, boss,
    ending(k) { el.hud.dataset.end = k || ''; if (k) { hint(null); tip(null); boss(null); marks([]); } },
    offer(text, yes, no, fn) { ask(esc(text), yes, fn, no); },
    showPause() { if (mode === 'hud' && el.pause.hidden) pauseBox(); },
    hidePause() { el.pause.hidden = true; },
    showResult(r) {
      const again = mode === 'result' && res;
      if (!again) seenRes++;
      res = { ...(r.result || {}), ...r };
      delete res.result;
      hint(null);
      if (again) { drawResult(); el.result.classList.add('still'); $('.r-rw', el.result)?.classList.add('in'); return; }
      show('result'); drawResult(); el.result.scrollTop = 0;
    },
    /** the veil while the server answers; after two seconds it says what we wait for */
    busy(on) { el.veil.hidden = !on; clearTimeout(veilT); const p = $('p', el.veil); p.textContent = ''; if (on) veilT = setTimeout(() => { p.textContent = t('net_wait'); }, 2000); },
    get mode() { return mode; },
  };
}
