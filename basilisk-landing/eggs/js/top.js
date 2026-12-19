/*  EGGS-TOP (Олег 01.12.2026) — рейтинг игроков мини-игры.
 *  EGGS-REC (Олег 01.12): главное — рекордсмены «кто больше за одну игру».
 *  Кнопка с кубком под логотипом → окно поверх корпуса: вкладки «Рекорд дня» / «Рекорд» (лучшая партия) / «Всего»,
 *  топ-50, своё место внизу.
 *  Данные — GET app.basilisk…/api/eggsgame/top?scope=day|best|all (вход тем же initData, что и у Bank).
 *  Тексты — на 8 языках приложения Basilisk (ru en es zh fr de ko ar), язык — из Telegram (language_code).
 *  Пока окно открыто, идущая партия стоит на паузе. Без призов.
 */
(function (global) {
  'use strict';

  const API = 'https://app.basilisk.test.crownville.online/api/eggsgame/top';

  const T = {
    ru: { btn: 'рейтинг', title: 'Рекордсмены', day: 'Рекорд дня', best: 'Рекорд', all: 'Всего', you: 'Ты', place: 'место',
      topDay: 'Больше всех за одну игру · сегодня (МСК)', topBest: 'Больше всех за одну игру · за всё время', recEmpty: 'Рекордов пока нет — сыграй первым!',
      notIn: 'Тебя пока нет в рейтинге — поймай яйцо!', empty: 'Пока никто не поймал ни одного яйца', loading: 'Загрузка…',
      error: 'Нет связи. Попробуй ещё раз', retry: 'Ещё раз', login: 'Рейтинг виден, когда игра открыта из Basilisk',
      player: 'Игрок', close: 'Закрыть', topAll: 'Всего поймано в игре · за всё время', players: 'игроков' },
    en: { btn: 'ranking', title: 'Record holders', day: 'Today’s best', best: 'Record', all: 'Total', you: 'You', place: 'place',
      topDay: 'Most eggs in one game · today (Moscow time)', topBest: 'Most eggs in one game · all time', recEmpty: 'No records yet — be the first to play!',
      notIn: 'You are not ranked yet — catch an egg!', empty: 'Nobody has caught an egg yet', loading: 'Loading…',
      error: 'No connection. Try again', retry: 'Retry', login: 'The leaderboard is shown when the game is opened from Basilisk',
      player: 'Player', close: 'Close', topAll: 'Total eggs caught in the game · all time', players: 'players' },
    es: { btn: 'ranking', title: 'Plusmarquistas', day: 'Récord de hoy', best: 'Récord', all: 'Total', you: 'Tú', place: 'puesto',
      topDay: 'Más huevos en una partida · hoy (hora de Moscú)', topBest: 'Más huevos en una partida · de siempre', recEmpty: 'Aún no hay récords: ¡juega el primero!',
      notIn: 'Aún no estás en la clasificación: ¡atrapa un huevo!', empty: 'Nadie ha atrapado un huevo todavía', loading: 'Cargando…',
      error: 'Sin conexión. Inténtalo de nuevo', retry: 'Reintentar', login: 'La clasificación se ve al abrir el juego desde Basilisk',
      player: 'Jugador', close: 'Cerrar', topAll: 'Huevos atrapados en total · de siempre', players: 'jugadores' },
    zh: { btn: '排行榜', title: '纪录保持者', day: '今日纪录', best: '纪录', all: '总数', you: '你', place: '名',
      topDay: '单局接蛋最多 · 今天（莫斯科时间）', topBest: '单局接蛋最多 · 全部时间', recEmpty: '还没有纪录——快来第一个挑战！',
      notIn: '你还没有上榜——快去接一个蛋吧！', empty: '还没有人接到蛋', loading: '加载中…',
      error: '网络连接失败，请重试', retry: '重试', login: '从 Basilisk 打开游戏后可查看排行榜',
      player: '玩家', close: '关闭', topAll: '游戏中累计接蛋 · 全部时间', players: '名玩家' },
    fr: { btn: 'classement', title: 'Recordmen', day: 'Record du jour', best: 'Record', all: 'Total', you: 'Toi', place: 'place',
      topDay: 'Le plus d’œufs en une partie · aujourd’hui (heure de Moscou)', topBest: 'Le plus d’œufs en une partie · depuis toujours', recEmpty: 'Pas encore de record — joue le premier !',
      notIn: 'Tu n’es pas encore classé — attrape un œuf !', empty: 'Personne n’a encore attrapé d’œuf', loading: 'Chargement…',
      error: 'Pas de connexion. Réessaie', retry: 'Réessayer', login: 'Le classement s’affiche quand le jeu est ouvert depuis Basilisk',
      player: 'Joueur', close: 'Fermer', topAll: 'Œufs attrapés au total · depuis toujours', players: 'joueurs' },
    de: { btn: 'Rangliste', title: 'Rekordhalter', day: 'Tagesrekord', best: 'Rekord', all: 'Gesamt', you: 'Du', place: 'Platz',
      topDay: 'Die meisten Eier in einem Spiel · heute (Moskauer Zeit)', topBest: 'Die meisten Eier in einem Spiel · aller Zeiten', recEmpty: 'Noch keine Rekorde — spiel als Erster!',
      notIn: 'Du bist noch nicht in der Rangliste — fang ein Ei!', empty: 'Noch hat niemand ein Ei gefangen', loading: 'Wird geladen…',
      error: 'Keine Verbindung. Versuch es noch einmal', retry: 'Nochmal', login: 'Die Rangliste ist sichtbar, wenn das Spiel aus Basilisk geöffnet wird',
      player: 'Spieler', close: 'Schließen', topAll: 'Insgesamt im Spiel gefangen', players: 'Spieler' },
    ko: { btn: '랭킹', title: '기록 보유자', day: '오늘의 기록', best: '최고 기록', all: '전체', you: '나', place: '위',
      topDay: '한 판에 가장 많이 받은 알 · 오늘 (모스크바 시간)', topBest: '한 판에 가장 많이 받은 알 · 전체 기간', recEmpty: '아직 기록이 없어요 — 첫 기록을 세워 보세요!',
      notIn: '아직 랭킹에 없어요 — 알을 받아 보세요!', empty: '아직 아무도 알을 받지 못했어요', loading: '불러오는 중…',
      error: '연결이 없어요. 다시 시도하세요', retry: '다시 시도', login: 'Basilisk에서 게임을 열면 랭킹이 보여요',
      player: '플레이어', close: '닫기', topAll: '게임에서 받은 알 합계 · 전체 기간', players: '명' },
    ar: { btn: 'الترتيب', title: 'أصحاب الأرقام القياسية', day: 'رقم اليوم', best: 'الرقم القياسي', all: 'المجموع', you: 'أنت', place: 'المركز',
      topDay: 'أكثر بيض في لعبة واحدة · اليوم (بتوقيت موسكو)', topBest: 'أكثر بيض في لعبة واحدة · كل الأوقات', recEmpty: 'لا أرقام قياسية بعد — كن أول من يلعب!',
      notIn: 'لست في الترتيب بعد — التقط بيضة!', empty: 'لم يلتقط أحد بيضة بعد', loading: 'جارٍ التحميل…',
      error: 'لا يوجد اتصال. حاول مرة أخرى', retry: 'أعد المحاولة', login: 'يظهر الترتيب عند فتح اللعبة من Basilisk',
      player: 'لاعب', close: 'إغلاق', topAll: 'مجموع البيض الملتقط في اللعبة · كل الأوقات', players: 'لاعب' },
  };

  function initData() { return (global.Bank && global.Bank.initData) || ''; }
  function langCode() {
    let code = '';
    try {
      const tgw = global.Telegram && global.Telegram.WebApp;
      code = (tgw && tgw.initDataUnsafe && tgw.initDataUnsafe.user && tgw.initDataUnsafe.user.language_code) || '';
      if (!code && initData()) code = (JSON.parse(new URLSearchParams(initData()).get('user') || '{}').language_code) || '';
    } catch (e) { /* */ }
    try { const q = new URLSearchParams(location.search).get('lang'); if (q) code = q; } catch (e) { /* */ }
    code = String(code || '').toLowerCase().slice(0, 2);
    if (T[code]) return code;
    if (/^(uk|be|kk|uz|ky|tg|hy|az)$/.test(code)) return 'ru';
    return code ? 'en' : 'ru';
  }
  let L = 'ru';
  const t = (k) => (T[L] && T[L][k]) || T.ru[k];
  const fmt = (n) => { try { return Number(n).toLocaleString(L === 'ar' ? 'ar' : L); } catch (e) { return String(n); } };

  const CUP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3Zm0 4H6v1a2 2 0 0 0 1 1.7V7Zm10 0v2.7A2 2 0 0 0 18 8V7h-1Z" fill="currentColor"/></svg>';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let panel = null, list = null, foot = null, sub = null, scope = 'day', reqNo = 0, wasPlaying = false;

  function build() {
    L = langCode();
    // кнопка под логотипом
    const logo = document.querySelector('.logo');
    const btn = document.createElement('button');
    btn.className = 'rank-btn'; btn.id = 'btn-top'; btn.type = 'button';
    btn.setAttribute('aria-label', t('title'));
    btn.innerHTML = '<i>' + CUP + '</i><span>' + esc(t('btn')) + '</span>';
    (logo || document.body).appendChild(btn);
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('click', open);

    panel = document.createElement('div');
    panel.className = 'rank-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true');
    if (L === 'ar') panel.dir = 'rtl';
    panel.innerHTML =
      '<div class="rank-card">' +
        '<header><b>' + CUP + esc(t('title')) + '</b><button type="button" class="rank-x" aria-label="' + esc(t('close')) + '">✕</button></header>' +
        '<nav><button type="button" data-scope="day">' + esc(t('day')) + '</button><button type="button" data-scope="best">' + esc(t('best')) + '</button><button type="button" data-scope="all">' + esc(t('all')) + '</button></nav>' +
        '<p class="rank-sub"></p>' +
        '<ol class="rank-list"></ol>' +
        '<footer class="rank-me"></footer>' +
      '</div>';
    document.body.appendChild(panel);
    list = panel.querySelector('.rank-list'); foot = panel.querySelector('.rank-me'); sub = panel.querySelector('.rank-sub');
    panel.querySelector('.rank-x').addEventListener('click', close);
    panel.addEventListener('click', (e) => { if (e.target === panel) close(); });
    panel.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => { scope = b.dataset.scope; load(); }));
    // общий запрет прокрутки в main.js глушит touchmove на document — список прокручивается сам
    list.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true });
    // кнопки корпуса не должны срабатывать сквозь окно
    ['pointerdown', 'keydown'].forEach((ev) => panel.addEventListener(ev, (e) => e.stopPropagation()));
    document.addEventListener('keydown', (e) => { if (!panel.hidden && e.code === 'Escape') { e.stopImmediatePropagation(); close(); } }, true);
  }

  function open() {
    const G = global.Game;
    wasPlaying = !!(G && G.state && (G.state.mode === 'play' || G.state.mode === 'start'));
    if (wasPlaying) G.timeButton();   // пауза партии
    panel.hidden = false;
    load();
  }
  function close() { panel.hidden = true; }

  // рекорды: score — все яйца за одну партию (как очки на экране), g — сколько из них золотых; «Всего»: n зелёных, g золотых
  const num = (r) => (r.score != null ? r.score : r.n);
  const cells = (r) =>
    '<span class="eg"><img src="assets/egg.webp" alt="">' + fmt(num(r)) + '</span>' +
    '<span class="eg gd">' + (r.g ? '<img src="assets/egg_gold.webp" alt="">' + fmt(r.g) : '') + '</span>';
  function row(r, me) {
    const name = r.name ? esc(r.name) : esc(t('player'));
    return '<li class="' + (me ? 'me' : '') + (r.rank <= 3 ? ' p' + r.rank : '') + '">' +
      '<span class="rk">' + r.rank + '</span>' +
      '<span class="nm">' + (me ? '<em>' + esc(t('you')) + '</em> · ' : '') + name + '</span>' +
      cells(r) +
    '</li>';
  }
  const subOf = () => t(scope === 'all' ? 'topAll' : scope === 'best' ? 'topBest' : 'topDay');

  async function load() {
    panel.querySelectorAll('[data-scope]').forEach((b) => b.classList.toggle('on', b.dataset.scope === scope));
    sub.textContent = subOf();
    foot.innerHTML = '';
    if (!initData()) { list.innerHTML = '<li class="msg">' + esc(t('login')) + '</li>'; return; }
    const my = ++reqNo;
    list.innerHTML = '<li class="msg">' + esc(t('loading')) + '</li>';
    try {
      const r = await fetch(API + '?scope=' + scope, { headers: { 'X-Telegram-Init-Data': initData() } });
      const j = await r.json();
      if (my !== reqNo) return;
      if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || r.status);
      sub.textContent = subOf() + ' · ' + fmt(j.total || 0) + ' ' + t('players');
      list.innerHTML = (j.top && j.top.length) ? j.top.map((x) => row(x, !!x.me)).join('')
        : '<li class="msg">' + esc(t(scope === 'all' ? 'empty' : 'recEmpty')) + '</li>';
      list.scrollTop = 0;
      foot.innerHTML = j.me
        ? '<span class="rk">' + j.me.rank + '</span><span class="nm"><em>' + esc(t('you')) + '</em> · ' + esc(t('place')) + ' ' + j.me.rank + '</span>' +
          cells(j.me)
        : '<span class="nm wide">' + esc(t('notIn')) + '</span>';
    } catch (e) {
      if (my !== reqNo) return;
      list.innerHTML = '<li class="msg">' + esc(t('error')) + ' <button type="button" class="rank-retry">' + esc(t('retry')) + '</button></li>';
      const b = list.querySelector('.rank-retry'); if (b) b.addEventListener('click', load);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  global.EggsTop = { open, close, T };
})(window);
