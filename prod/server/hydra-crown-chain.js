// Минт HydraNFT за CROWN (владелец, 19.10.2026): цепочечная часть.
// Игрок переводит жетон CROWN со своего кошелька прямо на ВЫПЛАТНЫЙ кошелёк Crownville
// (из него игра платит выводы в CROWN) с комментарием-счётом HCV-xxxxxxxx. Здесь:
//   • цена в CROWN по курсу (crown-payout.js: выборки курса хаба раз в минуту);
//   • адрес жетон-кошелька игрока и его остаток CROWN (tonapi);
//   • тело перевода жетона (TEP-74) для TON Connect;
//   • входящие CROWN на выплатный кошелёк (tonapi, история жетона).
// Сам кошелёк здесь ничего не подписывает и не отправляет.
import { Address, beginCell, toNano } from '@ton/core';
import { crownPayoutRate } from './crown-payout.js';

export const CROWN_JETTON = process.env.CROWN_JETTON || 'EQAU00W6spteZHUV6UijgGkUXLT1ZP6E5NcDCYiUsGjtLzBs';
// Выплатный кошелёк Crownville. Берётся из wallet.js (тот же, с которого идут выводы),
// запасной вариант — известный адрес «Payouts».
export const PAYOUTS_FALLBACK = 'UQBYjrRw7IZxriB9GUeVQHmiFnI1vyT_jAA9N6rjZsC-VeNs';
const TONAPI = 'https://tonapi.io';
const HDR = () => (process.env.TONAPI_KEY ? { Authorization: 'Bearer ' + process.env.TONAPI_KEY } : {});
// TON на газ перевода жетона, который игрок прикладывает к сообщению; сдача возвращается ему.
export const JETTON_MSG_TON = '0.06';
const FORWARD_TON = '0.01'; // чтобы до выплатного кошелька дошло уведомление с комментарием

export const raw = (a) => { try { return Address.parse(String(a)).toRawString(); } catch { return ''; } };
export const friendly = (a) => { try { return Address.parse(String(a)).toString({ urlSafe: true, bounceable: false }); } catch { return ''; } };

// Цена в CROWN за `gram` GRAM. Курс — CROWN за 1 GRAM. Берём БОЛЬШЕЕ из среднего за час и
// текущего: если кто-то подвинет пул, чтобы CROWN подешевели в счёте, заплатит по среднему.
// null — курсу сейчас нельзя верить (нет свежих выборок), счёт не выставляем.
export function crownPriceFor(gram) {
  const r = crownPayoutRate();
  if (!r || !(r.spot > 0) || !(r.avg > 0)) return null;
  const rate = Math.max(r.avg, r.spot);
  const crown = Math.ceil(Number(gram) * rate);
  if (!(crown >= 1)) return null;
  return { crown, rate: +rate.toFixed(4), spot: +r.spot.toFixed(4), avg: +r.avg.toFixed(4) };
}

// Жетон-кошелёк CROWN игрока и его остаток. { jw, balance } | { jw:null } если CROWN нет. Бросает при сбое сети.
export async function playerCrownWallet(owner) {
  // Ретрай при временных сбоях tonapi (429/5xx/таймаут). Чтение баланса — идемпотентно,
  // повтор безопасен. Ключ TONAPI_KEY берётся в HDR() из env. 12.11.2026.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`${TONAPI}/v2/accounts/${encodeURIComponent(owner)}/jettons/${CROWN_JETTON}`,
        { headers: HDR(), signal: AbortSignal.timeout(10000) });
      if (r.status === 404) return { jw: null, balance: 0 };
      if ((r.status === 429 || r.status >= 500) && attempt < 2) {
        lastErr = new Error('tonapi ' + r.status);
        await new Promise((s) => setTimeout(s, 400 * (attempt + 1)));
        continue;
      }
      if (!r.ok) throw new Error('tonapi ' + r.status);
      const d = await r.json();
      const jwAddr = d && d.wallet_address && d.wallet_address.address;
      if (!jwAddr) return { jw: null, balance: 0 };
      return { jw: Address.parse(jwAddr), balance: Number(d.balance || 0) / 1e9 };
    } catch (e) {
      lastErr = e;
      if (attempt < 2) { await new Promise((s) => setTimeout(s, 400 * (attempt + 1))); continue; }
    }
  }
  throw lastErr || new Error('tonapi failed');
}

// Тело перевода жетона: amount CROWN → dest, сдача газа → responseTo, комментарий memo.
export function jettonTransferPayload({ crown, dest, responseTo, memo, queryId }) {
  return beginCell()
    .storeUint(0xf8a7ea5, 32).storeUint(BigInt(queryId || Date.now()), 64)
    .storeCoins(toNano(String(crown)))
    .storeAddress(Address.parse(dest))
    .storeAddress(Address.parse(responseTo))
    .storeMaybeRef(null)
    .storeCoins(toNano(FORWARD_TON))
    .storeMaybeRef(beginCell().storeUint(0, 32).storeStringTail(String(memo)).endCell())
    .endCell().toBoc().toString('base64');
}

// Входящие CROWN на кошелёк `wallet` не старше sinceUtime. null = цепочка недоступна
// (НЕ «ничего не пришло»): вызывающий в этом случае ничего не решает.
export async function fetchCrownIncoming(wallet, sinceUtime, pages = 4) {
  const me = raw(wallet);
  if (!me) return null;
  const out = [];
  let before = null;
  for (let i = 0; i < pages; i++) {
    let d;
    try {
      const u = `${TONAPI}/v2/accounts/${encodeURIComponent(wallet)}/jettons/${CROWN_JETTON}/history?limit=100${before ? `&before_lt=${before}` : ''}`;
      // Ретрай при временных сбоях tonapi (429/5xx/таймаут) перед тем как вернуть null
      // (null = «цепочка недоступна», вызывающий ничего не решает). Чтение истории — безопасно повторять.
      let r = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          r = await fetch(u, { headers: HDR(), signal: AbortSignal.timeout(15000) });
          if ((r.status === 429 || r.status >= 500) && attempt < 2) { await new Promise((s) => setTimeout(s, 500 * (attempt + 1))); continue; }
          break;
        } catch (e) { r = null; if (attempt < 2) { await new Promise((s) => setTimeout(s, 500 * (attempt + 1))); continue; } break; }
      }
      if (!r || !r.ok) return null;
      d = await r.json();
    } catch { return null; }
    const events = (d && d.events) || [];
    let oldest = Infinity;
    for (const ev of events) {
      before = ev.lt;
      oldest = Math.min(oldest, Number(ev.timestamp) || 0);
      if (ev.in_progress) continue;
      for (const a of (ev.actions || [])) {
        const jt = a && a.type === 'JettonTransfer' && a.status === 'ok' ? a.JettonTransfer : null;
        if (!jt || !jt.sender || !jt.recipient) continue;
        if (raw(jt.recipient.address) !== me || raw(jt.sender.address) === me) continue; // только входящие
        out.push({
          eventId: String(ev.event_id),
          from: raw(jt.sender.address),
          amount: Number(jt.amount) / 1e9,
          comment: String(jt.comment || '').trim(),
          utime: Number(ev.timestamp) || 0,
        });
      }
    }
    if (events.length < 100 || oldest < sinceUtime) break;
  }
  return out;
}
