// Вывод игрового баланса в CROWN вместо GRAM (Олег 06.10.2026).
// Баланс игрока остаётся в GRAM (player.tons): пересчёт в CROWN делается один раз,
// в момент заявки, и фиксируется в ней (crownAmount, crownRate). Платим жетоном с
// того же выплатного кошелька. Включается WITHDRAW_CROWN_ENABLED=true; без флага
// вывод работает по-старому, в GRAM.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Address } from '@ton/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const WITHDRAW_CROWN_ENABLED = String(process.env.WITHDRAW_CROWN_ENABLED || '') === 'true';
// Реферальные выводы тоже в CROWN и с того же выплатного кошелька («всем из этого кошелька»).
export const WITHDRAW_CROWN_REFERRAL = String(process.env.WITHDRAW_CROWN_REFERRAL || 'true') === 'true';

// Обкатка: пока список задан, в CROWN выводят только эти id, остальные по-старому в GRAM.
// Пустой список = вывод в CROWN всем.
const CROWN_ALLOW = new Set(String(process.env.WITHDRAW_CROWN_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean));
export function crownWithdrawFor(telegramId) {
  return WITHDRAW_CROWN_ENABLED && (CROWN_ALLOW.size === 0 || CROWN_ALLOW.has(String(telegramId)));
}

const HUB = (process.env.CROWNPAY_HUB || 'https://test.crownville.online/cmapi').replace(/\/$/, '');
const CROWN_JETTON = process.env.CROWN_JETTON || 'EQAU00W6spteZHUV6UijgGkUXLT1ZP6E5NcDCYiUsGjtLzBs';
const RATE_WINDOW_SEC = Number(process.env.WITHDRAW_CROWN_RATE_WINDOW_SEC) || 3600; // окно среднего
const RATE_STALE_SEC = Number(process.env.WITHDRAW_CROWN_RATE_STALE_SEC) || 600;    // свежесть последнего замера
const RATE_MIN_SAMPLES = Number(process.env.WITHDRAW_CROWN_RATE_MIN_SAMPLES) || 5;
const RATE_FILE = path.join(__dirname, 'data/crown-payout-rate.json');

const nowSec = () => Math.floor(Date.now() / 1000);

// ── Курс: CROWN за 1 GRAM ────────────────────────────────────────────────────
// Пулы CROWN мелкие, мгновенный курс можно сдвинуть одной сделкой перед выводом.
// Поэтому берём МЕНЬШЕЕ из среднего за окно и текущего: сбил курс — получил по
// среднему, поднял — получил по текущему. Выгадать на манипуляции нельзя.
let samples = []; // [{ t, r }]
try {
  const saved = JSON.parse(fs.readFileSync(RATE_FILE, 'utf8'));
  if (Array.isArray(saved)) samples = saved.filter((s) => s && s.t > 0 && s.r > 0);
} catch { /* первый запуск */ }

function trimSamples() {
  const from = nowSec() - RATE_WINDOW_SEC;
  samples = samples.filter((s) => s.t >= from);
}

async function fetchSpotRate() {
  const r = await fetch(HUB + '/api/crownpay/rate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  const rate = Number(j && j.ok && j.crownPerGram);
  return rate > 0 ? rate : 0;
}

export async function sampleCrownRate() {
  try {
    const rate = await fetchSpotRate();
    if (!(rate > 0)) return;
    samples.push({ t: nowSec(), r: rate });
    trimSamples();
    try { fs.mkdirSync(path.dirname(RATE_FILE), { recursive: true }); fs.writeFileSync(RATE_FILE, JSON.stringify(samples)); } catch { /* файл курса не критичен */ }
  } catch (e) { console.warn('[crown-payout] курс не прочитан:', e.message); }
}

// Курс для выплаты или null, если ему нельзя верить (нет свежего замера, мало замеров).
export function crownPayoutRate() {
  trimSamples();
  if (samples.length < RATE_MIN_SAMPLES) return null;
  const last = samples[samples.length - 1];
  if (nowSec() - last.t > RATE_STALE_SEC) return null;
  const avg = samples.reduce((s, x) => s + x.r, 0) / samples.length;
  const spot = last.r;
  return { rate: Math.min(avg, spot), avg, spot, samples: samples.length };
}

// Вниз до сотых: копейки округления остаются на кошельке, а не уходят сверх.
export function gramToCrown(gram, rate) {
  const v = Math.floor(Number(gram) * Number(rate) * 100) / 100;
  return v > 0 ? v : 0;
}

let _sampler = null;
export function startCrownRateSampler() {
  if (!WITHDRAW_CROWN_ENABLED || _sampler) return;
  sampleCrownRate();
  _sampler = setInterval(sampleCrownRate, 60000);
  _sampler.unref?.();
  console.log('[crown-payout] вывод в CROWN включён, курс: меньшее из среднего за ' + Math.round(RATE_WINDOW_SEC / 60) + ' мин и текущего');
}

// ── Сверка с цепочкой ────────────────────────────────────────────────────────
// Комментарий перевода несёт номер заявки, по нему и сверяемся: сумма и адрес
// у двух заявок одного игрока могут совпасть, номер — нет.
export function crownComment(withdrawalId) {
  return `Crownville withdrawal #${withdrawalId}`;
}

// Исходящие переводы CROWN с кошелька. null = цепочка недоступна (НЕ «переводов нет»):
// вызывающий в этом случае ничего не досылает.
// TONRETRY 23.11.2026: ключ tonapi общий на сервер, при всплеске запросов tonapi отвечает
// 429 «rate limit: limit for tier». Раньше один 429 = «история CROWN недоступна» и
// доотправка выводов откладывалась бесконечно. Теперь 429/5xx/обрыв -> пауза с ростом
// (1,2,4,8,8 c + разброс) и повтор, до 6 попыток. Ответ не-ok после попыток -> как раньше null.
export async function tonapiFetchRetry(u, tries = 6) {
  const headers = process.env.TONAPI_KEY ? { Authorization: 'Bearer ' + process.env.TONAPI_KEY } : {};
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      last = await fetch(u, { headers, signal: AbortSignal.timeout(15000) });
      if (last.ok || (last.status !== 429 && last.status < 500)) return last;
    } catch (e) { last = null; }
    if (i < tries - 1) await new Promise((res) => setTimeout(res, Math.min(8000, 1000 * 2 ** i) + Math.floor(Math.random() * 500)));
  }
  return last;
}

export async function fetchCrownOutgoing(walletAddr, pages = 3) {
  let fromRaw;
  try { fromRaw = Address.parse(walletAddr).toRawString(); } catch { return null; }
  const out = [];
  let before = null;
  for (let i = 0; i < pages; i++) {
    let d;
    try {
      const u = `https://tonapi.io/v2/accounts/${encodeURIComponent(walletAddr)}/jettons/${CROWN_JETTON}/history?limit=100${before ? `&before_lt=${before}` : ''}`;
      const r = await tonapiFetchRetry(u);   // TONRETRY 23.11: 429 «limit for tier» -> пауза и повтор
      if (!r || !r.ok) return null;
      d = await r.json();
    } catch { return null; }
    const events = (d && d.events) || [];
    for (const ev of events) {
      before = ev.lt;
      for (const a of (ev.actions || [])) {
        const jt = a && a.type === 'JettonTransfer' && a.status === 'ok' ? a.JettonTransfer : null;
        if (!jt || !jt.sender || !jt.recipient) continue;
        try {
          if (Address.parse(jt.sender.address).toRawString() !== fromRaw) continue; // входящие (пополнение) не считаем
          out.push({
            dest: Address.parse(jt.recipient.address).toRawString(),
            amount: Number(jt.amount) / 1e9,
            comment: String(jt.comment || ''),
            utime: Number(ev.timestamp) || 0,
            key: `${ev.event_id}:${jt.recipient.address}:${jt.amount}`,
          });
        } catch { /* кривой адрес в событии */ }
      }
    }
    if (events.length < 100) break;
  }
  return out;
}

// Нашёлся ли в цепочке перевод именно по этой заявке.
export function findCrownPayment(out, w) {
  let dest = null;
  try { dest = Address.parse(w.toAddress).toRawString(); } catch { return null; }
  const want = Number(w.crownAmount) || 0;
  const mark = `#${w.id}`;
  return out.find((o) => o.dest === dest
    && Math.abs(o.amount - want) <= 0.01
    && new RegExp(`${mark}(?!\\d)`).test(o.comment)) || null;
}
