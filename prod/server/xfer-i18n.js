// Localized cross-game TON transfer notifications (Crownville <-> Basilisk).
// Bot messages use parse_mode HTML. Language from the player's Telegram language_code.
const L = {
  en: {
    sent: (a, n, f, to) => `✅ You sent <b>${a} GRAM</b> to ${to}. Credited there: <b>${n} GRAM</b> (fee ${f}%).`,
    recv: (n, from) => `💰 <b>+${n} GRAM</b> received from ${from} — added to your balance.`,
  },
  ru: {
    sent: (a, n, f, to) => `✅ Ты перевёл <b>${a} GRAM</b> в ${to}. Зачислено там: <b>${n} GRAM</b> (комиссия ${f}%).`,
    recv: (n, from) => `💰 <b>+${n} GRAM</b> пришло из ${from} — зачислено на баланс.`,
  },
  uk: {
    sent: (a, n, f, to) => `✅ Ти переказав <b>${a} GRAM</b> у ${to}. Зараховано там: <b>${n} GRAM</b> (комісія ${f}%).`,
    recv: (n, from) => `💰 <b>+${n} GRAM</b> надійшло з ${from} — зараховано на баланс.`,
  },
  es: {
    sent: (a, n, f, to) => `✅ Enviaste <b>${a} GRAM</b> a ${to}. Acreditado allí: <b>${n} GRAM</b> (comisión ${f}%).`,
    recv: (n, from) => `💰 <b>+${n} GRAM</b> recibidos de ${from} — añadidos a tu saldo.`,
  },
  pt: {
    sent: (a, n, f, to) => `✅ Você enviou <b>${a} GRAM</b> para ${to}. Creditado lá: <b>${n} GRAM</b> (taxa ${f}%).`,
    recv: (n, from) => `💰 <b>+${n} GRAM</b> recebidos de ${from} — adicionados ao seu saldo.`,
  },
  tr: {
    sent: (a, n, f, to) => `✅ ${to} oyununa <b>${a} GRAM</b> gönderdin. Orada yatan: <b>${n} GRAM</b> (komisyon %${f}).`,
    recv: (n, from) => `💰 ${from} oyunundan <b>+${n} GRAM</b> geldi — bakiyene eklendi.`,
  },
  ar: {
    sent: (a, n, f, to) => `✅ أرسلت <b>${a} GRAM</b> إلى ${to}. تم الإيداع هناك: <b>${n} GRAM</b> (عمولة ${f}%).`,
    recv: (n, from) => `💰 استلمت <b>+${n} GRAM</b> من ${from} — أُضيفت إلى رصيدك.`,
  },
};
function pick(lang) { return L[String(lang || '').split('-')[0].toLowerCase()] || L.en; }
export function xferSentMsg(lang, { amount, net, feePct, to }) {
  return pick(lang).sent(amount, net, Math.round((Number(feePct) || 0.01) * 100), to);
}
export function xferRecvMsg(lang, { net, from }) {
  return pick(lang).recv(net, from);
}
