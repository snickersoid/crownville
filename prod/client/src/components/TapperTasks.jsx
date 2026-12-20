// Задания Royal Tap (12.12.2026): очки за простые шаги. Сервер: server/tapper-tasks.js (все проверки там).
// Отдельным файлом, чтобы не толкаться с правками TapperModal.jsx. Кнопки «Задания» стоят поверх
// (position:absolute) — существующие кнопки тапалки не сдвигаются.
import { useEffect, useRef, useState } from 'react';
import { useTonConnectUI, useTonAddress } from '@tonconnect/ui-react';
import { saveWalletAddress } from '../api';
import './tapper-tasks.css';

const TXT = {
  ru: {
    btn: 'Задания', h: 'Задания', sub: 'Простые шаги — очки за каждый. Начните с первого.',
    go: 'Перейти', sub1: 'Подписаться', join: 'Вступить', check: 'Проверить', claim: 'Забрать', connect: 'Подключить кошелёк',
    openNg: 'Открыть NoobGems', bind: 'Подтвердить кошелёк', done: 'Выполнено', got: '+{n} очков', allDone: 'Все задания выполнены 👑',
    t: { wallet: 'Подключить кошелёк', nft: 'Заминтить первую NFT', ch_crownville: 'Подписаться на канал Кроунвиля', ch_ingrid: 'Подписаться на канал Ингрид и Эрика', chat_ingrid: 'Вступить в чат Ингрид и Эрика', crowncards: 'Заглянуть в CrownCards', crownville2: 'Заглянуть в Кроунвиль 2.0', touchheart: 'Зайти в Touch My Heart', vidik: 'Зайти в CROWN Видик' },
    d: { wallet: 'Нет кошелька? Нажмите «Подключить» и выберите Wallet в Telegram или Tonkeeper — кошелёк создаётся за минуту.', nft: '1. Заминтите любую NFT на NoobGems или NFT скина Royal Tap (Бусты → Скины → нажмите на свой скин). 2. Подтвердите здесь кошелёк, которым платили. 3. Нажмите «Проверить».', member: 'Подпишитесь на канал, посмотрите пост и поставьте реакцию, затем вернитесь и нажмите «Проверить».', link: 'Откройте приложение, подождите, пока оно загрузится, и вернитесь сюда: награда придёт сама.', yt: 'Подпишитесь на канал и вернитесь сюда: награда придёт сама.' },
    e: { already: 'Награда уже получена', no_wallet: 'Кошелёк ещё не подключён', not_member: 'Пока не видим вас — вступите и проверьте ещё раз', bind_wallet: 'Сначала нажмите «Подтвердить кошелёк» и подпишите в открывшемся окне (это бесплатно), потом «Проверить».', no_mint: 'На вашем кошельке пока нет заминченной NFT. Заминтите NFT скина Royal Tap (Бусты → Скины → нажмите на свой скин) или любую NFT на NoobGems этим же кошельком, затем нажмите «Проверить».', checked: 'Проверяли кошелёк {w}', not_started: 'Сначала нажмите «Перейти»', not_opened: 'Пока не видим, что вы открыли приложение. Откройте его, дождитесь загрузки и вернитесь сюда.', unavailable: 'Сервис сейчас не отвечает, попробуйте через минуту', season_over: 'Сезон завершён', err: 'Не получилось, попробуйте ещё раз' },
  },
  en: {
    btn: 'Tasks', h: 'Tasks', sub: 'Simple steps, points for each. Start with the first one.',
    go: 'Open', sub1: 'Subscribe', join: 'Join', check: 'Check', claim: 'Claim', connect: 'Connect wallet',
    openNg: 'Open NoobGems', bind: 'Confirm wallet', done: 'Done', got: '+{n} points', allDone: 'All tasks done 👑',
    t: { wallet: 'Connect a wallet', nft: 'Mint your first NFT', ch_crownville: 'Subscribe to the Crownville channel', ch_ingrid: 'Subscribe to the Ingrid & Eric channel', chat_ingrid: 'Join the Ingrid & Eric chat', crowncards: 'Visit CrownCards', crownville2: 'Visit Crownville 2.0', touchheart: 'Open Touch My Heart', vidik: 'Open CROWN Vidik' },
    d: { wallet: 'No wallet? Tap “Connect” and pick Wallet in Telegram or Tonkeeper — a wallet is created in a minute.', nft: '1. Mint any NFT on NoobGems or a Royal Tap skin NFT (Boosts → Skins → tap your skin). 2. Confirm here the wallet you paid with. 3. Tap “Check”.', member: 'Subscribe to the channel, watch the post and react to it, then come back and tap “Check”.', link: 'Open the app, wait until it loads and come back here: the reward arrives by itself.', yt: 'Subscribe to the channel and come back here: the reward arrives by itself.' },
    e: { already: 'Reward already claimed', no_wallet: 'Wallet is not connected yet', not_member: 'We do not see you there yet — join and check again', bind_wallet: 'First tap “Confirm wallet” and sign in the window that opens (free), then tap “Check”.', no_mint: 'No minted NFT on your wallet yet. Mint a Royal Tap skin NFT (Boosts → Skins → tap your skin) or any NFT on NoobGems with this same wallet, then tap “Check”.', checked: 'Checked wallet {w}', not_started: 'Tap “Open” first', not_opened: 'We do not see that you opened the app yet. Open it, wait until it loads and come back here.', unavailable: 'The service is not answering right now, try again in a minute', season_over: 'The season is over', err: 'Something went wrong, try again' },
  },
  uk: {
    btn: 'Завдання', h: 'Завдання', sub: 'Прості кроки — очки за кожен. Почніть з першого.',
    go: 'Перейти', sub1: 'Підписатися', join: 'Приєднатися', check: 'Перевірити', claim: 'Забрати', connect: 'Підключити гаманець',
    openNg: 'Відкрити NoobGems', bind: 'Підтвердити гаманець', done: 'Виконано', got: '+{n} очок', allDone: 'Усі завдання виконано 👑',
    t: { wallet: 'Підключити гаманець', nft: 'Замінтити першу NFT', ch_crownville: 'Підписатися на канал Кроунвіля', ch_ingrid: 'Підписатися на канал Інгрід та Еріка', chat_ingrid: 'Приєднатися до чату Інгрід та Еріка', crowncards: 'Зазирнути в CrownCards', crownville2: 'Зазирнути в Кроунвіль 2.0', touchheart: 'Зайти в Touch My Heart', vidik: 'Зайти в CROWN Відік' },
    d: { wallet: 'Немає гаманця? Натисніть «Підключити» та оберіть Wallet у Telegram або Tonkeeper — гаманець створюється за хвилину.', nft: '1. Замінть будь-яку NFT на NoobGems або NFT скіна Royal Tap (Підсилення → Скіни → натисніть на свій скін). 2. Підтвердьте тут гаманець, яким платили. 3. Натисніть «Перевірити».', member: 'Підпишіться на канал, перегляньте пост і поставте реакцію, потім поверніться та натисніть «Перевірити».', link: 'Відкрийте застосунок, дочекайтеся завантаження та поверніться сюди: нагорода прийде сама.', yt: 'Підпишіться на канал і поверніться сюди: нагорода прийде сама.' },
    e: { already: 'Нагороду вже отримано', no_wallet: 'Гаманець ще не підключено', not_member: 'Поки не бачимо вас — приєднайтеся та перевірте ще раз', bind_wallet: 'Спочатку натисніть «Підтвердити гаманець» і підпишіть у вікні, що відкриється (це безкоштовно), потім «Перевірити».', no_mint: 'На вашому гаманці поки немає замінченої NFT. Замінть NFT скіна Royal Tap (Підсилення → Скіни → натисніть на свій скін) або будь-яку NFT на NoobGems цим самим гаманцем, потім натисніть «Перевірити».', checked: 'Перевіряли гаманець {w}', not_started: 'Спочатку натисніть «Перейти»', not_opened: 'Поки не бачимо, що ви відкрили застосунок. Відкрийте його, дочекайтеся завантаження та поверніться сюди.', unavailable: 'Сервіс зараз не відповідає, спробуйте за хвилину', season_over: 'Сезон завершено', err: 'Не вийшло, спробуйте ще раз' },
  },
  es: {
    btn: 'Tareas', h: 'Tareas', sub: 'Pasos sencillos, puntos por cada uno. Empieza por el primero.',
    go: 'Abrir', sub1: 'Suscribirse', join: 'Unirse', check: 'Comprobar', claim: 'Recibir', connect: 'Conectar billetera',
    openNg: 'Abrir NoobGems', bind: 'Confirmar billetera', done: 'Hecho', got: '+{n} puntos', allDone: 'Todas las tareas hechas 👑',
    t: { wallet: 'Conectar una billetera', nft: 'Acuñar tu primer NFT', ch_crownville: 'Suscribirse al canal de Crownville', ch_ingrid: 'Suscribirse al canal de Ingrid y Eric', chat_ingrid: 'Unirse al chat de Ingrid y Eric', crowncards: 'Visitar CrownCards', crownville2: 'Visitar Crownville 2.0', touchheart: 'Entrar en Touch My Heart', vidik: 'Entrar en CROWN Vidik' },
    d: { wallet: '¿Sin billetera? Pulsa «Conectar» y elige Wallet en Telegram o Tonkeeper: se crea en un minuto.', nft: '1. Acuña cualquier NFT en NoobGems o un NFT de skin de Royal Tap (Mejoras → Skins → pulsa tu skin). 2. Confirma aquí la billetera con la que pagaste. 3. Pulsa «Comprobar».', member: 'Suscríbete al canal, mira el post y reacciona, luego vuelve y pulsa «Comprobar».', link: 'Abre la aplicación, espera a que cargue y vuelve aquí: el premio llega solo.', yt: 'Suscríbete al canal y vuelve aquí: el premio llega solo.' },
    e: { already: 'Premio ya recibido', no_wallet: 'La billetera aún no está conectada', not_member: 'Todavía no te vemos: únete y comprueba otra vez', bind_wallet: 'Primero pulsa «Confirmar billetera» y firma en la ventana que se abre (gratis); después pulsa «Comprobar».', no_mint: 'Tu billetera aún no tiene ningún NFT acuñado. Acuña un NFT de skin de Royal Tap (Mejoras → Skins → pulsa tu skin) o cualquier NFT en NoobGems con esta misma billetera y pulsa «Comprobar».', checked: 'Billetera comprobada {w}', not_started: 'Primero pulsa «Abrir»', not_opened: 'Todavía no vemos que hayas abierto la aplicación. Ábrela, espera a que cargue y vuelve aquí.', unavailable: 'El servicio no responde ahora, inténtalo en un minuto', season_over: 'La temporada terminó', err: 'No salió, inténtalo de nuevo' },
  },
  pt: {
    btn: 'Tarefas', h: 'Tarefas', sub: 'Passos simples, pontos em cada um. Comece pelo primeiro.',
    go: 'Abrir', sub1: 'Inscrever-se', join: 'Entrar', check: 'Verificar', claim: 'Receber', connect: 'Conectar carteira',
    openNg: 'Abrir NoobGems', bind: 'Confirmar carteira', done: 'Feito', got: '+{n} pontos', allDone: 'Todas as tarefas feitas 👑',
    t: { wallet: 'Conectar uma carteira', nft: 'Cunhar seu primeiro NFT', ch_crownville: 'Inscrever-se no canal do Crownville', ch_ingrid: 'Inscrever-se no canal de Ingrid e Eric', chat_ingrid: 'Entrar no chat de Ingrid e Eric', crowncards: 'Visitar CrownCards', crownville2: 'Visitar Crownville 2.0', touchheart: 'Entrar no Touch My Heart', vidik: 'Entrar no CROWN Vidik' },
    d: { wallet: 'Sem carteira? Toque em “Conectar” e escolha Wallet no Telegram ou Tonkeeper — ela é criada em um minuto.', nft: '1. Cunhe qualquer NFT no NoobGems ou um NFT de skin do Royal Tap (Reforços → Skins → toque na sua skin). 2. Confirme aqui a carteira com que pagou. 3. Toque em “Verificar”.', member: 'Inscreva-se no canal, veja o post e reaja, depois volte e toque em “Verificar”.', link: 'Abra o app, espere carregar e volte aqui: o prêmio chega sozinho.', yt: 'Inscreva-se no canal e volte aqui: o prêmio chega sozinho.' },
    e: { already: 'Prêmio já recebido', no_wallet: 'A carteira ainda não está conectada', not_member: 'Ainda não vemos você — entre e verifique de novo', bind_wallet: 'Primeiro toque em “Confirmar carteira” e assine na janela que abrir (grátis); depois toque em “Verificar”.', no_mint: 'Sua carteira ainda não tem NFT cunhado. Cunhe um NFT de skin do Royal Tap (Reforços → Skins → toque na sua skin) ou qualquer NFT no NoobGems com esta mesma carteira e toque em “Verificar”.', checked: 'Carteira verificada {w}', not_started: 'Primeiro toque em “Abrir”', not_opened: 'Ainda não vemos que você abriu o app. Abra, espere carregar e volte aqui.', unavailable: 'O serviço não responde agora, tente em um minuto', season_over: 'A temporada acabou', err: 'Não deu certo, tente de novo' },
  },
  tr: {
    btn: 'Görevler', h: 'Görevler', sub: 'Basit adımlar, her biri puan getirir. İlkinden başlayın.',
    go: 'Aç', sub1: 'Abone ol', join: 'Katıl', check: 'Kontrol et', claim: 'Al', connect: 'Cüzdan bağla',
    openNg: 'NoobGems’i aç', bind: 'Cüzdanı onayla', done: 'Tamamlandı', got: '+{n} puan', allDone: 'Tüm görevler tamam 👑',
    t: { wallet: 'Cüzdan bağla', nft: 'İlk NFT’ni bas', ch_crownville: 'Crownville kanalına abone ol', ch_ingrid: 'Ingrid ve Eric kanalına abone ol', chat_ingrid: 'Ingrid ve Eric sohbetine katıl', crowncards: 'CrownCards’a uğra', crownville2: 'Crownville 2.0’a uğra', touchheart: 'Touch My Heart’a gir', vidik: 'CROWN Vidik’e gir' },
    d: { wallet: 'Cüzdanınız yok mu? “Cüzdan bağla”ya basın ve Telegram’daki Wallet’ı veya Tonkeeper’ı seçin — bir dakikada açılır.', nft: '1. NoobGems’te herhangi bir NFT veya Royal Tap görünüm NFT’si basın (Güçlendirme → Görünümler → görünümünüze dokunun). 2. Ödeme yaptığınız cüzdanı burada onaylayın. 3. “Kontrol et”e basın.', member: 'Kanala abone olun, gönderiyi izleyin ve tepki verin, sonra geri dönün ve “Kontrol et”e basın.', link: 'Uygulamayı açın, yüklenmesini bekleyin ve buraya dönün: ödül kendiliğinden gelir.', yt: 'Kanala abone olun ve buraya dönün: ödül kendiliğinden gelir.' },
    e: { already: 'Ödül zaten alındı', no_wallet: 'Cüzdan henüz bağlı değil', not_member: 'Sizi henüz göremiyoruz — katılıp tekrar deneyin', bind_wallet: 'Önce “Cüzdanı onayla”ya basıp açılan pencerede imzalayın (ücretsiz), sonra “Kontrol et”e basın.', no_mint: 'Cüzdanınızda henüz basılmış bir NFT yok. Aynı cüzdanla bir Royal Tap görünüm NFT’si (Güçlendirme → Görünümler → görünümünüze dokunun) veya NoobGems’te herhangi bir NFT basın, sonra “Kontrol et”e basın.', checked: 'Kontrol edilen cüzdan {w}', not_started: 'Önce “Aç”a basın', not_opened: 'Uygulamayı açtığınızı henüz görmüyoruz. Açın, yüklenmesini bekleyin ve buraya dönün.', unavailable: 'Servis şu an yanıt vermiyor, bir dakika sonra deneyin', season_over: 'Sezon bitti', err: 'Olmadı, tekrar deneyin' },
  },
  ar: {
    btn: 'المهام', h: 'المهام', sub: 'خطوات بسيطة ولكل خطوة نقاط. ابدأ بالأولى.',
    go: 'افتح', sub1: 'اشترك', join: 'انضم', check: 'تحقّق', claim: 'استلم', connect: 'اربط المحفظة',
    openNg: 'افتح NoobGems', bind: 'أكّد المحفظة', done: 'تم', got: '+{n} نقطة', allDone: 'أنجزت كل المهام 👑',
    t: { wallet: 'اربط محفظة', nft: 'اسكّ أول NFT لك', ch_crownville: 'اشترك في قناة Crownville', ch_ingrid: 'اشترك في قناة إنغريد وإيريك', chat_ingrid: 'انضم إلى دردشة إنغريد وإيريك', crowncards: 'زر CrownCards', crownville2: 'زر Crownville 2.0', touchheart: 'ادخل Touch My Heart', vidik: 'ادخل CROWN Vidik' },
    d: { wallet: 'ليست لديك محفظة؟ اضغط «اربط المحفظة» واختر Wallet في تيليغرام أو Tonkeeper — تُنشأ خلال دقيقة.', nft: '1. اسكّ أي NFT على NoobGems أو NFT مظهر Royal Tap (التعزيزات ← المظاهر ← اضغط على مظهرك). 2. أكّد هنا المحفظة التي دفعت منها. 3. اضغط «تحقّق».', member: 'اشترك في القناة وشاهد المنشور وضع تفاعلًا، ثم عد واضغط «تحقّق».', link: 'افتح التطبيق وانتظر حتى يُحمَّل ثم عد إلى هنا: تصل المكافأة تلقائيًا.', yt: 'اشترك في القناة ثم عد إلى هنا: تصل المكافأة تلقائيًا.' },
    e: { already: 'استلمت المكافأة من قبل', no_wallet: 'المحفظة غير مربوطة بعد', not_member: 'لا نراك هناك بعد — انضم ثم تحقّق مجددًا', bind_wallet: 'اضغط أولًا «أكّد المحفظة» ووقّع في النافذة التي تُفتح (مجانًا) ثم اضغط «تحقّق».', no_mint: 'لا يوجد NFT مسكوك على محفظتك بعد. اسكّ NFT مظهر Royal Tap (التعزيزات ← المظاهر ← اضغط على مظهرك) أو أي NFT على NoobGems بالمحفظة نفسها ثم اضغط «تحقّق».', checked: 'المحفظة التي فُحصت {w}', not_started: 'اضغط «افتح» أولًا', not_opened: 'لا نرى أنك فتحت التطبيق بعد. افتحه وانتظر حتى يُحمَّل ثم عد إلى هنا.', unavailable: 'الخدمة لا تستجيب الآن، حاول بعد دقيقة', season_over: 'انتهى الموسم', err: 'لم ينجح الأمر، حاول مجددًا' },
  },
};
// 14.12: задания «Смотреть видео» (Олег): [кнопка, описание, «ещё рано»]
const VID = {
  "ru": [
    "Смотреть",
    "Хотите минтить NFT — смотрите видео. Посмотрите ролик и вернитесь сюда: награда придёт сама.",
    "Досмотрите видео, награда придёт через несколько секунд"
  ],
  "en": [
    "Watch",
    "Want to mint NFTs? Watch the videos. Watch this one and come back here: the reward arrives by itself.",
    "Keep watching, the reward arrives in a few seconds"
  ],
  "uk": [
    "Дивитися",
    "Хочете мінтити NFT — дивіться відео. Подивіться ролик і поверніться сюди: нагорода прийде сама.",
    "Додивіться відео, нагорода прийде за кілька секунд"
  ],
  "es": [
    "Ver",
    "¿Quieres acuñar NFT? Mira los vídeos. Mira este y vuelve aquí: el premio llega solo.",
    "Sigue mirando, el premio llega en unos segundos"
  ],
  "pt": [
    "Assistir",
    "Quer cunhar NFT? Assista aos vídeos. Veja este e volte aqui: o prêmio chega sozinho.",
    "Continue assistindo, o prêmio chega em alguns segundos"
  ],
  "tr": [
    "İzle",
    "NFT basmak ister misiniz? Videoları izleyin. Bunu izleyip buraya dönün: ödül kendiliğinden gelir.",
    "İzlemeye devam edin, ödül birkaç saniye içinde gelir"
  ],
  "ar": [
    "شاهد",
    "تريد سكّ NFT؟ شاهد الفيديوهات. شاهد هذا الفيديو ثم عد إلى هنا: تصل المكافأة تلقائيًا.",
    "أكمل المشاهدة، تصل المكافأة خلال ثوانٍ"
  ]
};
export const tasksTxt = (lang) => TXT[lang] || TXT.en;
const ICON = { touchheart: '💗', vidik: '🎬', wallet: '👛', nft: '💎', ch_crownville: '📣', ch_ingrid: '📣', chat_ingrid: '💬', crowncards: '🃏', crownville2: '🏰' };
const num = (n) => Number(n).toLocaleString('ru-RU');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openUrl(url) {
  const tg = window.Telegram?.WebApp;
  if (tg && tg.initData) {
    if (/^https:\/\/t\.me\//.test(url) && tg.openTelegramLink) { tg.openTelegramLink(url); return; }
    if (tg.openLink) { tg.openLink(url); return; }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// Кнопка «Задания» с числом невыполненных — поверх панели/шапки, место других кнопок не занимает.
export function TasksButton({ data, lang, onClick, className = '' }) {
  // Кнопка «Задания» — единственный вход в раздел: не прячем её, даже если список временно пуст (13.12: жалоба, что кнопка «пропала» после выдачи наград).
  if (!data || !data.ok) return null;
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const left = tasks.filter((t) => !t.done).length;
  return (
    <button type="button" className={`tpt-btn ${className}`} onClick={onClick}>
      <span aria-hidden="true">🎁</span> {tasksTxt(lang).btn}{left > 0 && <b>{left}</b>}
    </button>
  );
}

export default function TapperTasks({ data, reload, lang, api, flush, applyServer, say, haptic }) {
  const T = tasksTxt(lang);
  const V = VID[lang] || VID.en;
  const [tonConnectUI] = useTonConnectUI();
  const address = useTonAddress();
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(null);
  const dataRef = useRef(null); dataRef.current = data;
  const busyRef = useRef(null);
  const [note, setNote] = useState(null); // ответ проверки остаётся в карточке задания, а не только во всплывашке
  const wantWallet = useRef(false);
  const watch = useRef(0); // до какого момента опрашиваем, вернулся ли игрок из приложения
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    document.body.classList.add('tpt-open'); // окно TON Connect поверх листа тапалки
    reload().then(() => auto.current && auto.current());
    const onVis = () => { if (document.visibilityState === 'visible') reload().then(() => auto.current && auto.current()); };
    const poll = setInterval(() => { if (Date.now() < watch.current && auto.current) { reload().then(() => auto.current()); } }, 6000);
    document.addEventListener('visibilitychange', onVis);
    return () => { alive.current = false; clearInterval(poll); document.body.classList.remove('tpt-open'); document.removeEventListener('visibilitychange', onVis); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const auto = useRef(null);
  auto.current = async () => { // тихая проверка всего, что можно засчитать без кнопки: приложения после «Перейти» и NFT
    const d = dataRef.current;
    if (!d || !d.ok || busyRef.current) return;
    for (const t of d.tasks) {
      if (t.done || !alive.current) continue;
      if (((t.type === 'app' || t.type === 'video') && t.started) || (t.type === 'noobgems' && d.hasWallet)) {
        const r = await claim(t.id, true);
        if (r === 'ok') return;
      }
    }
  };
  const showNote = (el) => { if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  const claim = async (id, quiet) => {
    if (!quiet) setBusy(id);
    busyRef.current = id;
    if (!quiet) setNote(null);
    try {
      await flush();
      const j = await api('/tasks/claim', { id });
      if (j && j.ok !== false && j.taskDone) {
        applyServer(j); haptic('heavy'); say(T.got.replace('{n}', num(j.taskReward)), 'gold'); setOpenId(null);
        await reload();
        return 'ok';
      }
      const code = (j && j.error) || 'err';
      if (code === 'already') await reload();
      if (!quiet) {
        const text = (code === 'too_fast' ? V[2] : T.e[code] || T.e.err) + (j && j.wallet ? ` ${T.e.checked.replace('{w}', j.wallet)}.` : '');
        setNote({ id, text }); // ответ прямо в карточке: всплывашка длинный текст закрывала бы кнопки
        haptic('medium');
      }
      return code;
    } catch { if (!quiet) setNote({ id, text: T.e.err }); return 'err'; }
    finally { busyRef.current = null; if (alive.current) setBusy(null); }
  };
  // кошелёк пишется в игру не мгновенно — несколько попыток
  const claimWallet = async (addr) => {
    if (addr) await saveWalletAddress(addr).catch(() => {});
    for (let i = 0; i < 4; i++) {
      const r = await claim('wallet', i < 3);
      if (r !== 'no_wallet' || !alive.current) return;
      await sleep(2500);
    }
  };
  useEffect(() => {
    if (!address || !wantWallet.current) return;
    wantWallet.current = false;
    claimWallet(address);
  }, [address]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = () => {
    haptic('medium');
    wantWallet.current = true;
    try { window.__cvExplicitConnectAt = Date.now(); } catch { /* */ }
    tonConnectUI.openModal();
  };
  // Подтверждение кошелька подписью — та же страница /nft-mint/?bind=1, что и для NFT скинов.
  const goBind = async () => {
    let ticket = '';
    try {
      const h = { 'Content-Type': 'application/json' }; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
      const j = await fetch('/api/nft-mint/ticket', { method: 'POST', headers: h, cache: 'no-store', body: JSON.stringify({ bind: true }) }).then((r) => r.json());
      if (j && j.ok) ticket = j.ticket;
    } catch { /* ниже сообщение */ }
    if (!ticket) { setNote({ id: 'nft', text: T.e.unavailable }); return; }
    openUrl(`${window.location.origin}/nft-mint/?bind=1&from=tasks&lang=${lang === 'ru' || lang === 'uk' ? 'ru' : 'en'}&t=${encodeURIComponent(ticket)}`);
  };
  const go = async (t) => {
    haptic('medium');
    const j = await api('/tasks/go', { id: t.id }).catch(() => null);
    openUrl(t.url);
    if (!j || j.ok === false) return;
    await reload();
    if (t.type === 'app' || t.type === 'video') { watch.current = Date.now() + 180000; return; } // дальше опрос ниже: награда придёт сама
    await sleep(5500);
    if (alive.current) claim(t.id, true);
  };

  if (!data) return <main className="tp-main tp-scroll"><div className="tp-loading">✦</div></main>;
  if (data.ok === false) return <main className="tp-main tp-scroll"><div className="tp-hint tp-hint--c">{T.e.err}</div></main>;
  const tasks = data.tasks;
  const next = tasks.find((t) => !t.done);
  const current = openId && tasks.some((t) => t.id === openId && !t.done) ? openId : next && next.id;
  const title = (t) => (t.title && (t.title[lang] || t.title.en || t.title.ru)) || T.t[t.id] || t.id;
  const Btn = ({ gold, onClick, children, id }) => (
    <button type="button" className={`tp-btn ${gold ? 'tp-btn--gold' : ''}`} disabled={!!busy} onClick={onClick}>{busy && busy === id ? '…' : children}</button>
  );
  return (
    <main className="tp-main tp-scroll tpt" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <h3 className="tp-h">{T.h}</h3>
      <div className="tp-hint tp-hint--c">{next ? T.sub : T.allDone}</div>
      <ol className="tpt-list">
        {tasks.map((t, i) => (
          <li key={t.id} className={`tpt-item ${t.done ? 'tpt-item--done' : ''} ${t.id === current ? 'tpt-item--on' : ''}`}>
            <button type="button" className="tpt-row" disabled={t.done} onClick={() => { setOpenId(t.id); setNote(null); }}>
              <span className="tpt-n">{t.done ? '✓' : i + 1}</span>
              <span className="tpt-name"><span aria-hidden="true">{ICON[t.id] || (t.type === 'video' ? '🎬' : '⭐')}</span> {title(t)}</span>
              <span className="tpt-rew">{t.done ? T.done : `+${num(t.reward)}`}</span>
            </button>
            {t.id === current && (
              <div className="tpt-body">
                <small>{t.type === 'video' ? V[1] : T.d[t.id === 'wallet' || t.id === 'nft' ? t.id : /youtube\.com/.test(t.url || '') ? 'yt' : t.type === 'link' || t.type === 'app' ? 'link' : 'member']}</small>
                <div className="tp-btns">
                  {t.type === 'wallet' && (data.hasWallet || address
                    ? <Btn gold id={t.id} onClick={() => claimWallet(data.hasWallet ? null : address)}>{T.claim}</Btn>
                    : <Btn gold onClick={connect}>{T.connect}</Btn>)}
                  {t.type === 'noobgems' && (
                    <>
                      <Btn onClick={() => { haptic('medium'); openUrl(t.url); }}>{T.openNg}</Btn>
                      <Btn onClick={() => { haptic('medium'); goBind(); }}>{T.bind}</Btn>
                      <Btn gold id={t.id} onClick={() => claim(t.id)}>{T.check}</Btn>
                    </>
                  )}
                  {t.type === 'member' && (
                    <>
                      <Btn onClick={() => { haptic('medium'); openUrl(t.url); }}>{t.id.startsWith('chat') ? T.join : T.sub1}</Btn>
                      <Btn gold id={t.id} onClick={() => claim(t.id)}>{T.check}</Btn>
                    </>
                  )}
                  {(t.type === 'link' || t.type === 'app' || t.type === 'video') && (
                    <>
                      <Btn gold={!t.started} onClick={() => go(t)}>{t.type === 'video' ? V[0] : T.go}</Btn>
                      {t.started && <Btn gold id={t.id} onClick={() => claim(t.id)}>{T.claim}</Btn>}
                    </>
                  )}
                </div>
                {note && note.id === t.id && <div className="tpt-note" role="alert" ref={showNote}>{note.text}</div>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
