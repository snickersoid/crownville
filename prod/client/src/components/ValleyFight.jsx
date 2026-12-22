// Настоящий PvP в «Битве за долину» (15.12.2026, Олег: «итог считает старый бой», месть платная, поиск — экран перед боем).
// Разведка, обидчики, месть, капча, купол и лимиты — старое окно BattleScreen. Бой уже начат /api/battle/start:
// сервер решил победителя, списал войска и посчитал добычу. Здесь бой ИГРАЕТСЯ в долине и доигрывается к этому итогу;
// по концу зовём onFinished → старый /complete и старый экран итогов.
import { trx, trResponse } from '../i18n/tx.js';
import { useEffect, useRef, useState } from 'react';

const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
function hdr() {
  const h = { 'Content-Type': 'application/json' };
  try { const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d; } catch { /* */ }
  return h;
}
const HARD_RATIO = 2.5; // во столько раз соперник сильнее → предупреждаем до боя (по прогонам: побед почти нет)
const num = (v) => Math.max(0, Math.floor(Number(v) || 0));

export default function ValleyFight({ battleData, targetId, onFinished, onLiveFinal, onNext, scout, attackInfo }) {
  const scoutRef = useRef(scout);
  scoutRef.current = scout;
  const atkRef = useRef(attackInfo);
  atkRef.current = attackInfo;
  const nextRef = useRef(onNext);
  nextRef.current = onNext;
  const liveRef = useRef(onLiveFinal);
  liveRef.current = onLiveFinal;
  const [ready, setReady] = useState(false);
  const doneRef = useRef(false);
  const finRef = useRef(onFinished);
  finRef.current = onFinished;

  useEffect(() => {
    let alive = true;
    if (battleData?.live && battleData.cfg) { // бой ведёт сервер: поле уже собрано, добавляем карточку соперника (FIELDWIN-2212)
      const c = battleData.cfg, sc = scoutRef.current || {}, ai = atkRef.current, lp = sc.lootPreview || {};
      window.__valleyCfg = {
        ...c, skipFoe: !!scoutRef.current,
        foe: {
          th: num(sc.thLevel), pow: num(c.defPow), myPow: num(c.atkPow), men: TYPES.reduce((s, t) => s + num(c.defTroops?.[t]), 0),
          canNext: !!nextRef.current, hard: Number(c.defPow) > Number(c.atkPow) * HARD_RATIO, shield: !!sc.shieldFrame,
          loot: scoutRef.current ? { gold: num(lp.gold), food: num(lp.food), wood: num(lp.wood), ore: num(lp.ore), tons: Number(lp.tons) || 0 } : null,
          atk: ai && !ai.unlimited ? { left: Math.max(0, num(ai.limit) - num(ai.used)), limit: num(ai.limit), tickets: num(ai.tickets) } : null,
        },
      };
      setReady(true); return () => { alive = false; };
    }
    const p = battleData?.player || {}, o = battleData?.opponent || {};
    const atkTroops = {}, defTroops = {};
    for (const t of TYPES) {
      atkTroops[t] = num(p.troops?.[t]);
      defTroops[t] = num(o.troops?.[t]) + num(o.garrison?.[t]);
    }
    // Бой пачками (Дрон 17.12): исход заранее не решён — сервер пересчитывает его по каждому выпущенному отряду.
    const wave = battleData?.wave ? { id: battleData.wave.id } : null;
    // Карточка соперника (Олег/Иван 18.12): что можно забрать, NFT-щит, сколько атак осталось.
    const sc = scoutRef.current || {}, ai = atkRef.current;
    const lp = sc.lootPreview || {};
    const loot = { gold: num(lp.gold), food: num(lp.food), wood: num(lp.wood), ore: num(lp.ore), tons: Number(lp.tons) || 0 };
    const atk = ai && !ai.unlimited ? { left: Math.max(0, num(ai.limit) - num(ai.used)), limit: num(ai.limit), tickets: num(ai.tickets) } : null;
    const base = {
      ok: true, real: true, mode: 'attack', fate: battleData?.winner === 'player' ? 'win' : 'loss', wave, sqA: battleData?.wave?.sq || undefined,
      enemyName: o.username || trx("Соперник"), atkTroops, defTroops,
      // Карточка «кого дали» + «Дальше» (Дрон 17.12).
      foe: { th: num(o.townhall?.level), pow: num(o.power), myPow: num(p.power), men: TYPES.reduce((s, t) => s + defTroops[t], 0), canNext: !!nextRef.current, vasilisk: !!o.vasilisk, loot, shield: !!sc.shieldFrame, atk },
      atkPow: Number(p.power) || 1, defPow: Number(o.power) || 1,
      fort: {}, castleLevel: 1, style: 'classic', atkStyle: 'classic', store: {}, atkRes: {}, defRes: {},
      // «Одинаковые функции перед матчем» (Дрон 19.12): карточка соперника уже показана в поиске,
      // в долине её не дублируем — бой открывается сразу. Для мести/осады (без карточки) карточка остаётся.
      skipFoe: !!scoutRef.current,
    };
    fetch('/api/td3/fight', { method: 'POST', headers: hdr(), cache: 'no-store', body: JSON.stringify({ targetId: targetId || battleData?.wave?.target || null }) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((x) => {
        if (!alive) return;
        window.__valleyCfg = x && x.ok ? { ...base, ...x, ...{ real: true, mode: 'attack', fate: base.fate, wave, sqA: base.sqA, foe: base.foe } } : base;
        setReady(true);
      });
    return () => { alive = false; };
  }, [battleData, targetId]);

  useEffect(() => {
    const finish = () => {
      if (doneRef.current) return; doneRef.current = true;
      if (battleData?.live) { liveRef.current && liveRef.current({ status: 409, body: { error: 'no_squads' } }); return; } // вышел до первого отряда или бой потерян — войска целы
      const w = battleData?.wave;
      if (!w) { finRef.current && finRef.current(); return; }
      // Бой пачками: итог считает сервер по выпущенным отрядам, ответ — как у живого боя.
      const ask = (n) => fetch('/api/battle/wave/finish', { method: 'POST', headers: hdr(), cache: 'no-store', body: JSON.stringify({ id: w.id }) })
        .then((r) => r.json().then(trResponse).then((body) => ({ status: r.status, body })))
        .catch((e) => (n < 2 ? new Promise((ok) => setTimeout(ok, 800 * (n + 1))).then(() => ask(n + 1)) : { status: 0, body: { error: e.message || 'network' } }));
      ask(0).then((final) => { liveRef.current && liveRef.current(final); });
    };
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || !ev.data || !ev.data.valley) return;
      if (ev.data.valley === 'result' && ev.data.live) { if (!doneRef.current) { doneRef.current = true; liveRef.current && liveRef.current(ev.data.final); } return; }
      if (ev.data.valley === 'result' || ev.data.valley === 'close') finish();
      // «Другой соперник» до первого отряда (Дрон 17.12): сессия без отрядов закрывается сервером без последствий.
      if (ev.data.valley === 'next' && !doneRef.current && nextRef.current) { doneRef.current = true; nextRef.current(); }
    };
    window.addEventListener('message', onMsg);
    return () => { window.removeEventListener('message', onMsg); try { delete window.__valleyCfg; } catch { /* */ } };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 6000, background: '#0d1117', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {ready
        ? <iframe title="valley" src="/valley/index.html" style={{ border: 0, width: '100%', height: '100%' }} />
        : <div style={{ color: '#f3ead6', fontSize: 18 }}>{trx("Армия выходит в долину…")}</div>}
    </div>
  );
}
