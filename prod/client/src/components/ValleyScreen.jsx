// «Битва за долину» (15.12.2026, Олег): PvP-режим — штурм и оборона, вид на долину. ПРОД с 15.12.2026.
// Сам бой — отдельная страница /valley/index.html (canvas) во весь экран; сюда приходят настоящие данные
// сторон с /api/td3. Тест стейджа: без потерь, добычи и рейтинга.
// 15.12 вечер (Олег): открывается прямо с кнопок 🏹 (штурм) и 🏰 (оборона) на главном экране вместо старых
// режимов Дрона; внутри боя можно переключиться «Штурм ↔ Оборона» и взять другого соперника.
import { trx, trResponse } from '../i18n/tx.js';
import { useEffect, useRef, useState } from 'react';

function hdr() {
  const h = { 'Content-Type': 'application/json' };
  try { const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d; } catch { /* */ }
  return h;
}
async function api(path, body) {
  const r = await fetch('/api/td3' + path, { method: body ? 'POST' : 'GET', headers: hdr(), cache: 'no-store', body: body ? JSON.stringify(body) : undefined });
  const j = await trResponse(await r.json().catch(() => null));
  if (!r.ok) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`);
  return j;
}
// Живая оборона (17.12): вход в идущий бой как защитник.
async function liveJoin(id) {
  const r = await fetch('/api/td3live/join', { method: 'POST', headers: hdr(), cache: 'no-store', body: JSON.stringify({ id }) });
  const j = await trResponse(await r.json().catch(() => null));
  if (!r.ok) throw new Error((j && j.error) || `HTTP ${r.status}`);
  return j;
}
const ERR = {
  get live_gone() { return trx("Бой уже закончился"); },
  get td_disabled() { return trx("Битва за долину временно закрыта"); }, get td_not_allowed() { return trx("Режим пока закрыт"); },
  get no_targets() { return trx("Нет соперников для штурма"); }, get target_not_found() { return trx("Соперник не найден"); },
};

export default function ValleyScreen({ target, mode: mode0 = 'attack', onClose, onAttack, liveId }) {
  const [mode, setMode] = useState(mode0 === 'defense' ? 'defense' : 'attack');
  const [nonce, setNonce] = useState(0);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState('');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const attackRef = useRef(onAttack); // из обороны «Перейти в штурм» → настоящий PvP (окно боя в режиме долины)
  attackRef.current = onAttack;
  const targetRef = useRef(target?.id || null);

  useEffect(() => {
    let alive = true;
    setReady(false); setErr('');
    (liveId ? liveJoin(liveId) : mode === 'defense' ? api('/view') : api('/start', { targetId: targetRef.current, next: nonce > 0 }))
      .then((cfg) => { if (!alive) return; if (cfg.targetId) targetRef.current = cfg.targetId; window.__valleyCfg = cfg; setReady(true); })
      .catch((e) => { if (alive) setErr(ERR[e.message] || String(e.message || e)); });
    return () => { alive = false; };
  }, [mode, nonce]);

  useEffect(() => {
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || !ev.data || !ev.data.valley) return;
      const m = ev.data.valley;
      if (m === 'close') closeRef.current && closeRef.current();
      else if (m === 'result') api('/finish', ev.data).catch(() => {});
      else if (m === 'switch') { if (attackRef.current) attackRef.current(); else setMode((x) => (x === 'attack' ? 'defense' : 'attack')); }
      else if (m === 'next') { targetRef.current = null; setMode('attack'); setNonce((n) => n + 1); }
    };
    window.addEventListener('message', onMsg);
    return () => { window.removeEventListener('message', onMsg); try { delete window.__valleyCfg; } catch { /* */ } };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 5000, background: '#0d1117', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {ready
        ? <iframe key={mode + ':' + nonce} title="valley" src="/valley/index.html" style={{ border: 0, width: '100%', height: '100%' }} />
        : <div style={{ color: '#f3ead6', textAlign: 'center', padding: 24 }}>
            <div style={{ fontSize: 18, marginBottom: 16 }}>{err ? `⚠ ${err}` : trx("Загрузка…")}</div>
            <button onClick={onClose} style={{ padding: '10px 28px', borderRadius: 12, border: '1px solid #c9a24a', background: '#2a2116', color: '#f3ead6', fontSize: 16 }}>{err ? 'OK' : trx("Закрыть")}</button>
          </div>}
    </div>
  );
}
