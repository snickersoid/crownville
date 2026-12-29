import fs from 'fs';
import path from 'path';
import { createRequire as __bsCr } from 'module';

const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://stage.crownville.online';
const GAME_API = process.env.GAME_API_INTERNAL || (WEBAPP_URL.replace(/\/$/, '') + '/api/game');
const ALLOWED_USERS = (process.env.ALLOWED_USERS || '').split(',').map(function(s) { return s.trim().toLowerCase(); }).filter(Boolean);

// ── Admin task intake (owner 2026-08-07: Oleg sends tasks to this bot) ──
// Owner + trusted partners can send text / voice (OGG→text) / photo as TASKS.
// Each is appended to a JSONL inbox on a persistent volume (read by the dev when
// working) and forwarded to the owner. Voice is transcribed via OpenAI Whisper
// if OPENAI_API_KEY is set; otherwise the .ogg is saved for manual review.
const TASK_ADMIN_IDS = (process.env.TASK_ADMIN_IDS || '<ADMIN_TG_ID>,<ADMIN_TG_ID>')
  .split(',').map(function(s) { return Number(s.trim()); }).filter(Boolean);
const OWNER_ID = Number(process.env.OWNER_ID || <ADMIN_TG_ID>);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const STT_MODEL = process.env.STT_MODEL || 'whisper-1';
const TASKS_DIR = process.env.TASKS_DIR || '/app/tasks';
try { fs.mkdirSync(TASKS_DIR, { recursive: true }); } catch (e) { /* ignore */ }
const TASKS_FILE = path.join(TASKS_DIR, 'admin-tasks.jsonl');
// Outbox: the dev drops result files here; the bot delivers them back to the
// requester's chat ("отписывал по результату в бота", owner 2026-08-07).
const OUTBOX_DIR = path.join(TASKS_DIR, 'outbox');
try { fs.mkdirSync(OUTBOX_DIR, { recursive: true }); } catch (e) { /* ignore */ }

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN env var is required');
  process.exit(1);
}

async function api(method, body = null) {
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, opts);
  const data = await res.json();
  if (!data.ok) {
    console.error('[tg-api] ' + method + ' failed:', data.description || JSON.stringify(data));
  }
  return data;
}

async function registerReferral(telegramId, referrerId) {
  try {
    const res = await fetch(GAME_API + '/set-referral', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telegram_id: String(telegramId), referred_by: String(referrerId), bot_secret: BOT_TOKEN }),
    });
    const data = await res.json();
    if (data.ok) {
      console.log('[ref] Registered: ' + telegramId + ' <- ' + referrerId);
      return data;
    } else {
      console.error('[ref] Failed:', data.error);
    }
  } catch (e) {
    console.error('[ref] Error:', e.message);
  }
  return null;
}

async function getAmbassadorLinks(referrerId) {
  try {
    const res = await fetch(GAME_API + '/ambassador-links?id=' + referrerId, {
      headers: { 'X-Bot-Secret': BOT_TOKEN },
    });
    const data = await res.json();
    if (data.ok && data.channelLink && data.chatLink) {
      return data;
    }
  } catch (e) { /* ignore */ }
  return null;
}

// Download a Telegram file by file_id → Buffer.
async function tgDownload(fileId) {
  const gf = await api('getFile', { file_id: fileId });
  if (!gf.ok) throw new Error('getFile failed');
  const url = 'https://api.telegram.org/file/bot' + BOT_TOKEN + '/' + gf.result.file_path;
  const res = await fetch(url);
  return Buffer.from(await res.arrayBuffer());
}

// Download a Telegram file and save it into the tasks dir; return the filename.
async function saveTgFile(fileId, prefix, extension) {
  const buf = await tgDownload(fileId);
  const fn = prefix + '-' + Date.now() + '.' + (extension || 'bin');
  try { fs.writeFileSync(path.join(TASKS_DIR, fn), buf); } catch (e) { /* ignore */ }
  return fn;
}

// Transcribe audio/video media → text via OpenAI Whisper (if key set). Whisper
// accepts ogg/mp3/m4a/wav/mp4/webm/mpeg, so voice notes, audio files, video and
// round video-notes all work.
async function transcribeMedia(buf, mime, name) {
  if (!OPENAI_API_KEY) return null;
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime || 'audio/ogg' }), name || 'audio.ogg');
  form.append('model', STT_MODEL);
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + OPENAI_API_KEY }, body: form,
  });
  const j = await r.json().catch(function() { return {}; });
  if (!r.ok) throw new Error((j.error && j.error.message) || ('STT ' + r.status));
  return String(j.text || '').trim();
}

// Human-readable origin of a forwarded message ("пересылка"), if any.
function forwardInfo(msg) {
  const fo = msg.forward_origin;
  if (fo) {
    if (fo.type === 'user' && fo.sender_user) return 'от ' + ((fo.sender_user.first_name || '') + (fo.sender_user.username ? ' @' + fo.sender_user.username : '')).trim();
    if (fo.type === 'hidden_user') return 'от ' + (fo.sender_user_name || 'скрытого пользователя');
    if (fo.type === 'channel' && fo.chat) return 'из канала ' + (fo.chat.title || fo.chat.username || '');
    if (fo.type === 'chat' && fo.sender_chat) return 'из чата ' + (fo.sender_chat.title || '');
    return 'переслано';
  }
  if (msg.forward_from) return 'от ' + ((msg.forward_from.first_name || '') + (msg.forward_from.username ? ' @' + msg.forward_from.username : '')).trim();
  if (msg.forward_from_chat) return 'из ' + (msg.forward_from_chat.title || msg.forward_from_chat.username || 'чата');
  return null;
}

const AUDIO_KINDS = ['voice', 'audio', 'video_note', 'video'];

// Record an admin task: append to the JSONL inbox, confirm to sender, notify owner.
async function captureTask(msg, kind, text, mediaFile, fwd) {
  const from = msg.from || {};
  const name = (from.first_name || '') + (from.last_name ? ' ' + from.last_name : '');
  const rec = {
    ts: new Date().toISOString(),
    fromId: from.id, fromName: name.trim(), username: from.username || '',
    kind: kind, text: text || '', media: mediaFile || null,
    forwarded: fwd || null, status: 'new',
  };
  try { fs.appendFileSync(TASKS_FILE, JSON.stringify(rec) + '\n'); }
  catch (e) { console.error('[task] write failed:', e.message); }

  await api('sendMessage', { chat_id: msg.chat.id, text: '✅ Задача принята, беру в работу. Отпишу по результату.' });

  if (from.id !== OWNER_ID) {
    const who = (name.trim() || String(from.id)) + (from.username ? ' (@' + from.username + ')' : '');
    await api('sendMessage', {
      chat_id: OWNER_ID,
      text: '📨 Новая задача от ' + who + (fwd ? ' (пересылка ' + fwd + ')' : '') + ':\n\n' + (text || '(' + kind + ')'),
      link_preview_options: { is_disabled: true },
    });
    try { await api('copyMessage', { chat_id: OWNER_ID, from_chat_id: msg.chat.id, message_id: msg.message_id }); } catch (e) { /* ignore */ }
  }
  console.log('[task] captured ' + kind + ' from ' + from.id + (fwd ? ' [fwd]' : '') + (text ? ': ' + text.slice(0, 80) : ''));
}

// Capture ANY message from an admin (owner + Oleg) as a task — text, caption,
// voice, audio, photo, document, video, round video-note, and forwards of any of
// these. Audio/video get transcribed via Whisper. Slash-commands pass through to
// the game menu; non-admins are ignored.
async function tryCaptureAdminTask(msg) {
  const uid = msg.from && msg.from.id;
  if (!uid || !TASK_ADMIN_IDS.includes(uid)) return false;
  if (msg.chat.type !== 'private') return false;
  // BOT-STATUS 11.12.2026: «Чек статус» (/status, «чек статус», «статус») — мгновенный ответ из файлов, до очереди и без нейросети. Модуль лежит в папке задач (bot-status.cjs).
  try {
    const __BS = __bsCr(import.meta.url)(path.join(TASKS_DIR, 'bot-status.cjs'));
    if (__BS.isStatusCmd(msg.text || msg.caption || '')) {
      await api('sendMessage', { chat_id: msg.chat.id, text: __BS.statusText({ tasksDir: TASKS_DIR, admins: TASK_ADMIN_IDS }) });
      return true;
    }
  } catch (e) { console.error('[bot-status]', e.message); }
  if (msg.text && msg.text.startsWith('/')) return false; // game commands pass through

  try {
    let text = String(msg.text || msg.caption || '').trim();
    const fwd = forwardInfo(msg);
    let kind = 'text';
    let mediaFile = null;
    let mime = 'audio/ogg';

    if (msg.voice)           { kind = 'voice';      mediaFile = await saveTgFile(msg.voice.file_id, 'voice', 'ogg'); mime = 'audio/ogg'; }
    else if (msg.audio)      { kind = 'audio';      mediaFile = await saveTgFile(msg.audio.file_id, 'audio', 'mp3'); mime = msg.audio.mime_type || 'audio/mpeg'; }
    else if (msg.video_note) { kind = 'video_note'; mediaFile = await saveTgFile(msg.video_note.file_id, 'circle', 'mp4'); mime = 'video/mp4'; }
    else if (msg.video)      { kind = 'video';      mediaFile = await saveTgFile(msg.video.file_id, 'video', 'mp4'); mime = msg.video.mime_type || 'video/mp4'; }
    else if (msg.photo)      { kind = 'photo';      mediaFile = await saveTgFile(msg.photo[msg.photo.length - 1].file_id, 'photo', 'jpg'); }
    else if (msg.document)   { kind = 'document';   mediaFile = await saveTgFile(msg.document.file_id, 'doc', (String(msg.document.file_name || '').split('.').pop() || 'bin')); }
    else if (!text)          { return false; } // sticker/location/etc — nothing usable

    // Transcribe audio-bearing media (voice/audio/circle/video) if the key is set.
    if (AUDIO_KINDS.includes(kind) && OPENAI_API_KEY && mediaFile) {
      await api('sendMessage', { chat_id: msg.chat.id, text: '🎧 Распознаю…' });
      try {
        const buf = fs.readFileSync(path.join(TASKS_DIR, mediaFile));
        const tr = await transcribeMedia(buf, mime, mediaFile);
        if (tr) text = (text ? text + '\n' : '') + tr;
      } catch (e) { console.error('[stt]', e.message); }
    }

    await captureTask(msg, kind, text, mediaFile, fwd);

    if (AUDIO_KINDS.includes(kind)) {
      const tail = text ? '📝 Расшифровка:\n' + text
        : (OPENAI_API_KEY ? '(не разобрал звук, файл сохранил)' : '(медиа сохранил; для авто-расшифровки нужен OPENAI_API_KEY)');
      await api('sendMessage', { chat_id: msg.chat.id, text: tail });
    }
    return true;
  } catch (e) {
    console.error('[task-intake]', e.message);
    try { await api('sendMessage', { chat_id: msg.chat.id, text: '⚠️ Не смог принять задачу: ' + e.message }); } catch (_) {}
    return true;
  }
}

// The autopilot emits CommonMark-ish markdown (**bold**, `code`, ```blocks```,
// ## headers, [text](url)). Telegram doesn't render that as-is, so convert it to
// the small HTML subset Telegram supports. Code spans are stashed first so their
// contents (which often contain *, _, backticks) aren't touched, then the rest is
// HTML-escaped. On any parse failure the caller falls back to plain text.
function mdToTgHtml(src) {
  let text = String(src == null ? '' : src);
  const codes = [];
  const stash = function (html) { codes.push(html); return '\x00' + (codes.length - 1) + '\x00'; };
  const esc = function (s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };

  // fenced ```code``` blocks, then inline `code` — protect their contents
  text = text.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, function (_, code) { return stash('<pre>' + esc(code.replace(/\n$/, '')) + '</pre>'); });
  text = text.replace(/`([^`\n]+)`/g, function (_, code) { return stash('<code>' + esc(code) + '</code>'); });

  text = esc(text);

  // "## Header" line -> bold line
  text = text.replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  // **bold** and __bold__
  text = text.replace(/\*\*([^\n]+?)\*\*/g, '<b>$1</b>');
  text = text.replace(/__([^\n]+?)__/g, '<b>$1</b>');
  // [text](https://url) -> link
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');

  text = text.replace(/\x00(\d+)\x00/g, function (_, i) { return codes[+i]; });
  return text;
}

// Outbox: deliver the dev's task results back to the requester. The dev drops a
// JSON file { chatId, text } into OUTBOX_DIR; we send it and delete the file.
async function pumpOutbox() {
  let files;
  try { files = fs.readdirSync(OUTBOX_DIR).filter(function(f) { return f.endsWith('.json'); }); }
  catch (e) { return; }
  for (const f of files) {
    const fp = path.join(OUTBOX_DIR, f);
    try {
      const rec = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (rec && rec.chatId && rec.text) {
        const raw = String(rec.text).slice(0, 4000);
        const r = await api('sendMessage', { chat_id: rec.chatId, text: mdToTgHtml(raw), parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
        if (!r || !r.ok) {
          // HTML entities were malformed — never drop the message, resend as plain text.
          await api('sendMessage', { chat_id: rec.chatId, text: raw, link_preview_options: { is_disabled: true } });
        }
        console.log('[outbox] sent result to ' + rec.chatId);
      }
      fs.unlinkSync(fp);
    } catch (e) { console.error('[outbox]', f, e.message); try { fs.unlinkSync(fp); } catch (_) {} }
  }
}

// START-ART 04.12 (Олег): /start с картинкой — подпись над ней, кнопки под ней. file_id берём из первой загрузки.
const startArtIds = {};
async function sendStartArt(chatId, art, caption, replyMarkup) {
  try {
    const fields = { chat_id: chatId, caption: caption.slice(0, 1024), show_caption_above_media: true, reply_markup: replyMarkup };
    let res;
    if (startArtIds[art]) {
      res = await api('sendPhoto', { ...fields, photo: startArtIds[art] });
    } else {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      const file = fs.readFileSync(new URL('./start-art/' + art + '.jpg', import.meta.url));
      fd.append('photo', new Blob([file], { type: 'image/jpeg' }), art + '.jpg');
      const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd, signal: AbortSignal.timeout(20000) });
      res = await r.json();
      if (!res.ok) console.error('[start-art] sendPhoto failed:', res.description);
    }
    if (res.ok) {
      const ph = res.result && res.result.photo;
      if (ph && ph.length) startArtIds[art] = ph[ph.length - 1].file_id;
      return true;
    }
    if (/file/i.test(res.description || '')) delete startArtIds[art];
  } catch (e) {
    console.error('[start-art]', e.message);
  }
  return false;
}

// TG-LINKS 29.12 (Олег): канал и чат под картинкой /start
const TG_LINKS = {"ru":["Канал","Чат"],"uk":["Канал","Чат"],"en":["Channel","Chat"],"es":["Canal","Chat"],"pt":["Canal","Chat"],"de":["Kanal","Chat"],"tr":["Kanal","Sohbet"],"id":["Kanal","Obrolan"],"vi":["Kênh","Trò chuyện"],"zh":["频道","聊天"],"ja":["チャンネル","チャット"],"ko":["채널","채팅"],"hi":["चैनल","चैट"],"ar":["القناة","الدردشة"]};
const tgLinks = (l) => { const x = TG_LINKS[l] || TG_LINKS.en; return [{ text: '📢 ' + x[0], url: 'https://t.me/hificrownville' }, { text: '💬 ' + x[1], url: 'https://t.me/chathificrownville' }]; };
// START-ART-14 04.12 (Олег): приветствие /start на 14 языках. be/kk и без кода — ru, прочие — en.
// [заголовок, обычный текст, текст приглашённому, «Канал», «Чат», вторая кнопка, главная кнопка (как на картинке)]
const START_TEXT = {
  ru: [null, null, null, null, null, '📖 Wiki', 'ИГРАТЬ / ПРОДОЛЖИТЬ'],
  en: ['👑 Welcome to Crownville!', 'Tap the button below to start building your village.', '🔗 A friend invited you — tap the button below to join the game!', 'Channel', 'Chat', '📖 Wiki', 'PLAY / CONTINUE'],
  uk: ['👑 Ласкаво просимо до Crownville!', 'Натисніть кнопку нижче або скористайтеся меню, щоб почати будувати своє село.', '🔗 Вас запросив друг — натисніть кнопку нижче, щоб приєднатися до гри!', 'Канал', 'Чат', '📖 Вікі', 'ГРАТИ / ПРОДОВЖИТИ'],
  es: ['👑 ¡Te damos la bienvenida a Crownville!', 'Pulsa el botón de abajo o usa el menú para empezar a construir tu aldea.', '🔗 Un amigo te ha invitado: ¡pulsa el botón de abajo para unirte al juego!', 'Canal', 'Chat', '📖 Wiki', 'JUGAR / CONTINUAR'],
  pt: ['👑 Boas-vindas ao Crownville!', 'Toque no botão abaixo ou use o menu para começar a construir sua aldeia.', '🔗 Um amigo convidou você — toque no botão abaixo para entrar no jogo!', 'Canal', 'Chat', '📖 Wiki', 'JOGAR / CONTINUAR'],
  de: ['👑 Willkommen in Crownville!', 'Tippe auf den Button unten oder nutze das Menü, um mit dem Bau deines Dorfes zu beginnen.', '🔗 Ein Freund hat dich eingeladen – tippe auf den Button unten, um ins Spiel einzusteigen!', 'Kanal', 'Chat', '📖 Wiki', 'SPIELEN / WEITER'],
  tr: ["👑 Crownville'e hoş geldin!", 'Köyünü kurmaya başlamak için aşağıdaki düğmeye dokun veya menüyü kullan.', '🔗 Bir arkadaşın seni davet etti — oyuna katılmak için aşağıdaki düğmeye dokun!', 'Kanal', 'Sohbet', '📖 Wiki', 'OYNA / DEVAM ET'],
  id: ['👑 Selamat datang di Crownville!', 'Ketuk tombol di bawah atau gunakan menu untuk mulai membangun desamu.', '🔗 Seorang teman mengundangmu — ketuk tombol di bawah untuk bergabung ke dalam game!', 'Saluran', 'Obrolan', '📖 Wiki', 'MAIN / LANJUTKAN'],
  vi: ['👑 Chào mừng bạn đến với Crownville!', 'Nhấn nút bên dưới hoặc dùng menu để bắt đầu xây dựng ngôi làng của bạn.', '🔗 Một người bạn đã mời bạn — nhấn nút bên dưới để tham gia trò chơi!', 'Kênh', 'Trò chuyện', '📖 Wiki', 'CHƠI / TIẾP TỤC'],
  zh: ['👑 欢迎来到 Crownville！', '点击下方按钮或使用菜单，开始建造你的村庄。', '🔗 好友邀请了你——点击下方按钮加入游戏！', '频道', '聊天群', '📖 游戏百科', '开始 / 继续游戏'],
  ja: ['👑 Crownville へようこそ！', '下のボタンをタップするかメニューを使って、村づくりを始めましょう。', '🔗 友達から招待されました。下のボタンをタップしてゲームに参加しましょう！', 'チャンネル', 'チャット', '📖 攻略Wiki', 'プレイ / 続ける'],
  ko: ['👑 Crownville에 오신 것을 환영합니다!', '아래 버튼을 누르거나 메뉴를 사용해 나만의 마을 건설을 시작하세요.', '🔗 친구가 초대했습니다 — 아래 버튼을 눌러 게임에 참여하세요!', '채널', '채팅', '📖 위키', '플레이 / 계속하기'],
  hi: ['👑 Crownville में आपका स्वागत है!', 'अपना गाँव बनाना शुरू करने के लिए नीचे दिए बटन पर टैप करें या मेनू का उपयोग करें।', '🔗 एक दोस्त ने आपको आमंत्रित किया है — खेल में शामिल होने के लिए नीचे दिए बटन पर टैप करें!', 'चैनल', 'चैट', '📖 विकी', 'खेलें / जारी रखें'],
  ar: ['👑 مرحبًا بك في Crownville!', 'اضغط على الزر بالأسفل أو استخدم القائمة لتبدأ ببناء قريتك.', '🔗 دعاك صديق — اضغط على الزر بالأسفل للانضمام إلى اللعبة!', 'القناة', 'الدردشة', '📖 ويكي', 'العب / تابع'],
};
function startLang(code) {
  const l = String(code || '').slice(0, 2).toLowerCase();
  if (!l || l === 'be' || l === 'kk') return 'ru';
  return Object.prototype.hasOwnProperty.call(START_TEXT, l) ? l : 'en';
}

// Тексты бота на языках игры (Олег 22.12.2026: «всё переводи на все языки»); прочие языки — en.
const BT = {
  ru: {"help": "фэнтэзийный строитель средневековой деревни.\n\nНажмите /start или кнопку меню «Играть» чтобы начать.|Канал|Чат", "wiki": "полный гайд по игре на 6 языках:", "myid": "Ваш Telegram ID", "noprofile": "Профиль не найден. Сначала запустите игру через /start", "play": "Играть", "refresh": "Обновить", "staterr": "Ошибка загрузки статистики. Попробуйте позже.", "refreshing": "Обновляю...", "err": "Ошибка", "title": "Ваша статистика", "days": "В игре: {0} дн.", "fin": "ФИНАНСЫ", "dep": "Пополнено", "tx": "транз.", "wd": "Выведено", "spent": "Потрачено", "ref": "Реф. бонус", "bal": "Баланс", "res": "РЕСУРСЫ", "min": "/мин", "bat": "БОИ", "total": "Всего", "won": "Побед", "lost": "Пораж", "rate": "Винрейт", "army": "АРМИЯ", "troops": "Войск", "power": "Сила", "city": "ГОРОД", "th": "Ратуша", "fort": "Крепость", "blds": "Зданий", "refs": "РЕФЕРАЛЫ", "invited": "Привлечено", "earned": "Заработано", "top": "Топ", "packs": "Паки", "c_start": "Запустить игру", "c_stats": "Моя статистика", "c_help": "Помощь", "c_wiki": "Wiki-гайд", "c_myid": "Мой Telegram ID"},
  en: {"help": "a fantasy medieval village builder.\n\nTap /start or the “Play” menu button to begin.|Channel|Chat", "wiki": "the full game guide in 6 languages:", "myid": "Your Telegram ID", "noprofile": "Profile not found. Start the game first with /start", "play": "Play", "refresh": "Refresh", "staterr": "Could not load your stats. Try again later.", "refreshing": "Refreshing...", "err": "Error", "title": "Your stats", "days": "In the game: {0} d", "fin": "FINANCES", "dep": "Deposited", "tx": "tx", "wd": "Withdrawn", "spent": "Spent", "ref": "Ref. bonus", "bal": "Balance", "res": "RESOURCES", "min": "/min", "bat": "BATTLES", "total": "Total", "won": "Won", "lost": "Lost", "rate": "Win rate", "army": "ARMY", "troops": "Troops", "power": "Power", "city": "CITY", "th": "Town Hall", "fort": "Fortress", "blds": "Buildings", "refs": "REFERRALS", "invited": "Invited", "earned": "Earned", "top": "Top", "packs": "Packs", "c_start": "Start the game", "c_stats": "My stats", "c_help": "Help", "c_wiki": "Wiki guide", "c_myid": "My Telegram ID"},
  uk: {"help": "фентезійний будівник середньовічного села.\n\nНатисни /start або кнопку меню «Грати», щоб почати.|Канал|Чат", "wiki": "повний гайд по грі 6 мовами:", "myid": "Твій Telegram ID", "noprofile": "Профіль не знайдено. Спочатку запусти гру через /start", "play": "Грати", "refresh": "Оновити", "staterr": "Не вдалося завантажити статистику. Спробуй пізніше.", "refreshing": "Оновлюю...", "err": "Помилка", "title": "Твоя статистика", "days": "У грі: {0} дн.", "fin": "ФІНАНСИ", "dep": "Поповнено", "tx": "транз.", "wd": "Виведено", "spent": "Витрачено", "ref": "Реф. бонус", "bal": "Баланс", "res": "РЕСУРСИ", "min": "/хв", "bat": "БОЇ", "total": "Усього", "won": "Перемог", "lost": "Поразок", "rate": "Вінрейт", "army": "АРМІЯ", "troops": "Військ", "power": "Сила", "city": "МІСТО", "th": "Ратуша", "fort": "Фортеця", "blds": "Будівель", "refs": "РЕФЕРАЛИ", "invited": "Запрошено", "earned": "Зароблено", "top": "Топ", "packs": "Паки", "c_start": "Запустити гру", "c_stats": "Моя статистика", "c_help": "Допомога", "c_wiki": "Wiki-гайд", "c_myid": "Мій Telegram ID"},
  tr: {"help": "fantastik bir orta çağ köyü kurma oyunu.\n\nBaşlamak için /start yaz veya menüdeki “Oyna” düğmesine dokun.|Kanal|Sohbet", "wiki": "6 dilde eksiksiz oyun rehberi:", "myid": "Telegram ID’n", "noprofile": "Profil bulunamadı. Önce /start ile oyunu başlat", "play": "Oyna", "refresh": "Yenile", "staterr": "İstatistikler yüklenemedi. Daha sonra tekrar dene.", "refreshing": "Yenileniyor...", "err": "Hata", "title": "İstatistiklerin", "days": "Oyunda: {0} gün", "fin": "FİNANS", "dep": "Yatırılan", "tx": "işlem", "wd": "Çekilen", "spent": "Harcanan", "ref": "Ref. bonusu", "bal": "Bakiye", "res": "KAYNAKLAR", "min": "/dk", "bat": "SAVAŞLAR", "total": "Toplam", "won": "Galibiyet", "lost": "Yenilgi", "rate": "Kazanma oranı", "army": "ORDU", "troops": "Asker", "power": "Güç", "city": "ŞEHİR", "th": "Belediye Binası", "fort": "Kale", "blds": "Bina", "refs": "REFERANSLAR", "invited": "Davet edilen", "earned": "Kazanılan", "top": "En iyiler", "packs": "Paketler", "c_start": "Oyunu başlat", "c_stats": "İstatistiklerim", "c_help": "Yardım", "c_wiki": "Wiki rehberi", "c_myid": "Telegram ID’m"},
  pt: {"help": "um construtor de vila medieval de fantasia.\n\nToque em /start ou no botão “Jogar” do menu para começar.|Canal|Chat", "wiki": "o guia completo do jogo em 6 idiomas:", "myid": "Seu Telegram ID", "noprofile": "Perfil não encontrado. Primeiro inicie o jogo com /start", "play": "Jogar", "refresh": "Atualizar", "staterr": "Não foi possível carregar as estatísticas. Tente mais tarde.", "refreshing": "Atualizando...", "err": "Erro", "title": "Suas estatísticas", "days": "No jogo: {0} d", "fin": "FINANÇAS", "dep": "Depositado", "tx": "trans.", "wd": "Sacado", "spent": "Gasto", "ref": "Bônus de ref.", "bal": "Saldo", "res": "RECURSOS", "min": "/min", "bat": "BATALHAS", "total": "Total", "won": "Vitórias", "lost": "Derrotas", "rate": "Taxa de vitória", "army": "EXÉRCITO", "troops": "Tropas", "power": "Poder", "city": "CIDADE", "th": "Prefeitura", "fort": "Fortaleza", "blds": "Construções", "refs": "INDICAÇÕES", "invited": "Convidados", "earned": "Ganho", "top": "Top", "packs": "Pacotes", "c_start": "Iniciar o jogo", "c_stats": "Minhas estatísticas", "c_help": "Ajuda", "c_wiki": "Guia Wiki", "c_myid": "Meu Telegram ID"},
  es: {"help": "un constructor de aldeas medievales de fantasía.\n\nToca /start o el botón “Jugar” del menú para empezar.|Canal|Chat", "wiki": "la guía completa del juego en 6 idiomas:", "myid": "Tu Telegram ID", "noprofile": "Perfil no encontrado. Primero inicia el juego con /start", "play": "Jugar", "refresh": "Actualizar", "staterr": "No se pudieron cargar las estadísticas. Inténtalo más tarde.", "refreshing": "Actualizando...", "err": "Error", "title": "Tus estadísticas", "days": "En el juego: {0} d", "fin": "FINANZAS", "dep": "Depositado", "tx": "trans.", "wd": "Retirado", "spent": "Gastado", "ref": "Bono de ref.", "bal": "Saldo", "res": "RECURSOS", "min": "/min", "bat": "BATALLAS", "total": "Total", "won": "Victorias", "lost": "Derrotas", "rate": "Tasa de victorias", "army": "EJÉRCITO", "troops": "Tropas", "power": "Poder", "city": "CIUDAD", "th": "Ayuntamiento", "fort": "Fortaleza", "blds": "Edificios", "refs": "REFERIDOS", "invited": "Invitados", "earned": "Ganado", "top": "Top", "packs": "Paquetes", "c_start": "Iniciar el juego", "c_stats": "Mis estadísticas", "c_help": "Ayuda", "c_wiki": "Guía Wiki", "c_myid": "Mi Telegram ID"},
  ar: {"help": "لعبة خيالية لبناء قرية من العصور الوسطى.\n\nاضغط /start أو زر «العب» في القائمة للبدء.|القناة|الدردشة", "wiki": "الدليل الكامل للعبة بـ 6 لغات:", "myid": "معرّف Telegram الخاص بك", "noprofile": "الملف غير موجود. ابدأ اللعبة أولًا عبر /start", "play": "العب", "refresh": "تحديث", "staterr": "تعذّر تحميل الإحصائيات. حاول لاحقًا.", "refreshing": "جارٍ التحديث...", "err": "خطأ", "title": "إحصائياتك", "days": "في اللعبة: {0} يوم", "fin": "المالية", "dep": "الإيداع", "tx": "معاملة", "wd": "السحب", "spent": "الإنفاق", "ref": "مكافأة الإحالة", "bal": "الرصيد", "res": "الموارد", "min": "/د", "bat": "المعارك", "total": "الإجمالي", "won": "انتصارات", "lost": "هزائم", "rate": "نسبة الفوز", "army": "الجيش", "troops": "القوات", "power": "القوة", "city": "المدينة", "th": "دار البلدية", "fort": "القلعة", "blds": "المباني", "refs": "الإحالات", "invited": "المدعوون", "earned": "الأرباح", "top": "الأفضل", "packs": "الحزم", "c_start": "تشغيل اللعبة", "c_stats": "إحصائياتي", "c_help": "مساعدة", "c_wiki": "دليل Wiki", "c_myid": "معرّف Telegram الخاص بي"},
};
function bt(code) { return BT[startLang(code)] || BT.en; }

let offset = 0;

async function handleUpdate(update) {
  if (update.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }

  var msg = update.message;
  if (!msg) return;

  // Admin task intake (owner + Oleg): voice/photo/non-command text captured as a
  // task before the normal game menu logic. Non-admins & slash-commands pass through.
  if (await tryCaptureAdminTask(msg)) return;

  if (!msg.text) return;

  var chatId = msg.chat.id;
  var userId = msg.from.id;
  var text = msg.text.trim();

  console.log('[' + new Date().toISOString() + '] user=' + userId + ' (' + (msg.from.username || 'no_username') + ') text="' + text + '"');

  if (ALLOWED_USERS.length > 0) {
    var tgUsername = (msg.from.username || '').toLowerCase();
    if (!ALLOWED_USERS.includes(tgUsername)) return;
  }

  var X = bt(msg.from && msg.from.language_code);
  if (text === '/start' || text.startsWith('/start ')) {
    var param = text.split(' ')[1] || '';
    var isRef = param.startsWith('ref_');

    if (isRef) {
      var referrerId = param.slice(4);
      if (String(referrerId) !== String(userId)) {
        await registerReferral(userId, referrerId);
      }
    }

    // 05.12 (Олег): привод в канал/чат по личным ссылкам амбассадоров отключён — из-за него споры «чей человек».
    // Всем показываем просто юзернеймы канала и чата.
    var channelUrl = '@hificrownville';
    var chatUrl = '@chathificrownville';

    if (isRef) {
      var ambLinks = null;   // отключено 05.12
      if (ambLinks) {
        channelUrl = ambLinks.channelLink;
        // 05.12 (Олег): личные ссылки амбассадоров на ЧАТ мертвы — @crownvillestatsbot потерял права админа в @chathificrownville,
        // Telegram отозвал его приглашения («срок истёк»). Пока права не вернут — чат по постоянному адресу.
        if (process.env.AMB_CHAT_LINKS === 'on') chatUrl = ambLinks.chatLink;
      }
    }

    var greeting = isRef
      ? '👑 Добро пожаловать в Crownville!\n\n🔗 Вас пригласил друг — нажмите кнопку ниже, чтобы присоединиться к игре!\n\n📢 Канал: ' + channelUrl + '\n💬 Чат: ' + chatUrl
      : '👑 Добро пожаловать в Crownville!\n\nНажмите кнопку ниже или используйте меню, чтобы начать строить свою деревню.\n\n📢 Канал: @hificrownville\n💬 Чат: @chathificrownville';

    // START-ART-14: русский текст — как был выше, остальные 13 языков из START_TEXT
    var sl = startLang(msg.from.language_code);
    var st = START_TEXT[sl];
    if (sl !== 'ru') {
      greeting = st[0] + '\n\n' + (isRef ? st[2] : st[1]) + '\n\n📢 ' + st[3] + ': ' + channelUrl + '\n💬 ' + st[4] + ': ' + chatUrl;
    }
    var startKb = {
      inline_keyboard: [
        [{ text: '▶️ ' + st[6], web_app: { url: WEBAPP_URL } }],
        [{ text: st[5], url: 'https://wiki.crownville.online' }],
        tgLinks(sl)
      ]
    };

    var startArt = (sl === 'ru' || sl === 'uk') ? 'ru' : 'en';   // START-ART: две картинки
    if (!(await sendStartArt(chatId, startArt, greeting, startKb))) {
      await api('sendMessage', {
        chat_id: chatId,
        text: greeting,
        link_preview_options: { is_disabled: true },
        reply_markup: startKb
      });
    }
  } else if (text === '/help') {
    await api('sendMessage', {
      chat_id: chatId,
      text: '👑 Crownville — ' + X.help.split('|')[0] + '\n\n📖 Wiki: wiki.crownville.online\n📢 ' + X.help.split('|')[1] + ': @hificrownville\n💬 ' + X.help.split('|')[2] + ': @chathificrownville',
      link_preview_options: { is_disabled: true }
    });
  } else if (text === '/wiki') {
    await api('sendMessage', {
      chat_id: chatId,
      text: '📖 Crownville Wiki — ' + X.wiki + '\n\nhttps://wiki.crownville.online',
      link_preview_options: { is_disabled: true }
    });
  } else if (text === '/myid') {
    await api('sendMessage', {
      chat_id: chatId,
      text: X.myid + ': ' + userId
    });
  } else if (text === '/stats' && msg.chat.type === 'private') {
    try {
      var statsRes = await fetch(GAME_API + '/player-stats?id=' + userId + '&bot_secret=' + BOT_TOKEN);
      var stats = await statsRes.json();
      if (!stats.ok) {
        await api('sendMessage', { chat_id: chatId, text: '❌ ' + X.noprofile });
        return;
      }
      await api('sendMessage', {
        chat_id: chatId,
        text: buildStatsText(stats, X),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🏰 ' + X.play, web_app: { url: WEBAPP_URL } }, { text: '🔄 ' + X.refresh, callback_data: 'refresh_stats' }],
            [{ text: '📖 Wiki', url: 'https://wiki.crownville.online' }],
          ]
        }
      });
    } catch (e) {
      console.error('[stats] Error:', e.message);
      await api('sendMessage', { chat_id: chatId, text: '❌ ' + X.staterr });
    }
  }
}

async function handleCallback(cb) {
  var chatId = cb.message?.chat?.id;
  var msgId = cb.message?.message_id;
  var userId = cb.from.id;
  var data = cb.data;
  var X = bt(cb.from.language_code);

  if (data === 'refresh_stats') {
    try {
      await api('answerCallbackQuery', { callback_query_id: cb.id, text: '🔄 ' + X.refreshing });
      var statsRes = await fetch(GAME_API + '/player-stats?id=' + userId + '&bot_secret=' + BOT_TOKEN);
      var stats = await statsRes.json();
      if (!stats.ok) return;

      var text = buildStatsText(stats, X);
      await api('editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        text: text,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🏰 ' + X.play, web_app: { url: WEBAPP_URL } }, { text: '🔄 ' + X.refresh, callback_data: 'refresh_stats' }],
            [{ text: '📖 Wiki', url: 'https://wiki.crownville.online' }],
          ]
        }
      });
    } catch (e) {
      console.error('[stats-refresh] Error:', e.message);
      await api('answerCallbackQuery', { callback_query_id: cb.id, text: '❌ ' + X.err });
    }
  } else {
    await api('answerCallbackQuery', { callback_query_id: cb.id });
  }
}

function buildStatsText(stats, X) {
  var f = stats.finance;
  var b = stats.battles;
  var r = stats.resources;
  var p = stats.production;
  var a = stats.army;
  var c = stats.city;
  var ref = stats.referrals;

  var lines = [];
  lines.push('📊 <b>' + X.title + ' — ' + esc(stats.name) + '</b>');
  lines.push('📅 ' + X.days.replace('{0}', stats.daysPlaying));
  lines.push('');
  lines.push('💰 <b>' + X.fin + ' (GRAM)</b>');
  lines.push('┌ 💳 ' + X.dep + ': <b>' + f.deposited.toFixed(2) + '</b> (' + f.depositCount + ' ' + X.tx + ')');
  lines.push('├ 📤 ' + X.wd + ': <b>' + f.withdrawn.toFixed(2) + '</b> (' + f.withdrawCount + ' ' + X.tx + ')');
  lines.push('├ 🛒 ' + X.spent + ': <b>' + f.spent.toFixed(2) + '</b>');
  lines.push('├ 🤝 ' + X.ref + ': <b>' + f.referralEarned.toFixed(2) + '</b>');
  lines.push('└ 💰 ' + X.bal + ': <b>' + f.balance.toFixed(2) + '</b>');
  lines.push('');
  lines.push('🏗️ <b>' + X.res + '</b>');
  lines.push('🪙 ' + fmtNum(r.gold) + '  🍖 ' + fmtNum(r.food) + '  🪵 ' + fmtNum(r.wood) + '  ⛏️ ' + fmtNum(r.ore));
  lines.push('📈 ' + X.min + ': 🪙' + p.gold + ' 🍖' + p.food + ' 🪵' + p.wood + ' ⛏️' + p.ore);
  lines.push('');
  lines.push('⚔️ <b>' + X.bat + '</b>');
  lines.push('🏟️ ' + X.total + ': <b>' + b.total + '</b> │ 🏆 ' + X.won + ': <b>' + b.won + '</b> │ 💀 ' + X.lost + ': <b>' + b.lost + '</b>');
  lines.push('📊 ' + X.rate + ': <b>' + b.winRate + '%</b>');
  lines.push('');
  lines.push('🛡️ <b>' + X.army + '</b>');
  lines.push('👥 ' + X.troops + ': <b>' + fmtNum(a.totalTroops) + '</b> │ ⚡ ' + X.power + ': <b>' + fmtNum(a.power) + '</b>');
  lines.push('');
  lines.push('🏰 <b>' + X.city + '</b>');
  lines.push('🏛️ ' + X.th + ': <b>' + c.thLevel + '</b> │ 🏰 ' + X.fort + ': <b>' + c.fortressLevel + '</b> │ 🏗️ ' + X.blds + ': <b>' + c.buildingCount + '</b>');

  if (ref.count > 0 || ref.tonEarned > 0) {
    lines.push('');
    lines.push('🤝 <b>' + X.refs + '</b>');
    lines.push('👥 ' + X.invited + ': <b>' + ref.count + '</b> │ 💰 ' + X.earned + ': <b>' + ref.tonEarned.toFixed(2) + ' GRAM</b>');
    if (ref.top && ref.top.length > 0) {
      lines.push('🔝 ' + X.top + ': ' + ref.top.map(function(t) { return esc(t.name) + ' (' + t.tons.toFixed(2) + ')'; }).join(', '));
    }
  }

  if (stats.packs && stats.packs.length > 0) {
    lines.push('');
    lines.push('🎁 ' + X.packs + ': ' + stats.packs.map(function(pk) { return esc(pk); }).join(', '));
  }

  return lines.join('\n');
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtNum(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(Math.floor(n));
}

async function registerCommands() {
  const list = (x) => [['start', '🏰 ' + x.c_start], ['stats', '📊 ' + x.c_stats], ['help', '❓ ' + x.c_help], ['wiki', '📖 ' + x.c_wiki], ['myid', '🆔 ' + x.c_myid]].map(([command, description]) => ({ command, description }));
  // Сбой связи с Telegram не должен ронять бота: по три попытки на язык.
  const sets = [{ commands: list(BT.en) }, ...Object.keys(BT).map((l) => ({ commands: list(BT[l]), language_code: l }))]; // по умолчанию — английский
  let done = 0;
  for (const body of sets) for (let n = 0; n < 3; n++) {
    try { if ((await api('setMyCommands', body)).ok) { done++; break; } } catch (e) { console.error('[bot] setMyCommands:', e.message); }
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log('[bot] Commands menu registered: ' + done + '/' + sets.length);
}

async function poll() {
  console.log('Crownville bot started. WebApp URL: ' + WEBAPP_URL + ' | API: ' + GAME_API);
  console.log('[bot] task intake: admins=[' + TASK_ADMIN_IDS.join(',') + '], voice=' + (OPENAI_API_KEY ? 'on' : 'off') + ', outbox on');
  registerCommands().catch(function (e) { console.error('[bot] commands:', e.message); });
  setInterval(function () { pumpOutbox().catch(function () {}); }, 8000);
  while (true) {
    try {
      var data = await api('getUpdates', { offset: offset, timeout: 30 });
      if (data.ok && data.result.length) {
        var updates = data.result;
        offset = updates[updates.length - 1].update_id + 1;

        var batch = updates.map(function(update) {
          return handleUpdate(update).catch(function(e) {
            console.error('Handle error:', e.message);
          });
        });
        await Promise.all(batch);
      }
    } catch (err) {
      console.error('Poll error:', err.message);
      await new Promise(function(r) { setTimeout(r, 3000); });
    }
  }
}

poll();
