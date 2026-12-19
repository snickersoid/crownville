import { useEffect, useState } from 'react';
import { getGoldenEggs, convertGoldenEggs, sendGoldenEggsToMiner, sendGoldenEggsToBasilisk } from '../api';

// Лаборатория: переработка обычных яиц в Золотые яйца (Дрон 2026-10-16).
// 1 Золотое яйцо = 1000 яиц + 10 000 золота (Олег 17.10.2026). Крафт HydraNFT остался только в Кузнеце.
// Золотые яйца отправляются в Crown Miner — корм для бура (Олег 17.10.2026).
const fmt = (n) => Math.floor(Number(n) || 0).toLocaleString('ru-RU');

// «−» / поле / «+» с шагом 1 и кнопка «Макс» (Дрон 27.10.2026).
const stepBtn = { minWidth: 32, height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.08)', color: 'inherit', fontWeight: 700, cursor: 'pointer' };
function EggStepper({ value, max, onChange }) {
  const cur = Math.max(1, Math.floor(Number(value) || 1));
  const hi = Math.max(1, Math.floor(max || 0));
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <button type="button" style={stepBtn} disabled={cur <= 1} onClick={() => onChange(Math.max(1, Math.min(hi, cur - 1)))}>−</button>
      <input
        type="number"
        min={1}
        max={hi}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: 64, textAlign: 'center' }}
      />
      <button type="button" style={stepBtn} disabled={cur >= hi} onClick={() => onChange(Math.min(hi, cur + 1))}>+</button>
      <button type="button" style={stepBtn} disabled={hi < 1 || cur === hi} onClick={() => onChange(hi)}>Макс</button>
    </span>
  );
}

export default function GoldenEggLab({ onReload }) {
  const [st, setSt] = useState(null);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    getGoldenEggs().then(setSt).catch((e) => setErr(e?.data?.error || e?.message || 'Failed'));
  }, []);

  const costEggs = st?.costEggs || 1000;
  const costGold = st?.costGold || 10000;
  const maxCount = st ? Math.max(0, Math.min(Math.floor(st.basiliskEggs / costEggs), Math.floor(st.gold / costGold), st.craftLeft ?? Infinity)) : 0;
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const canDo = !!st && n <= maxCount && !busy;
  const [sendCount, setSendCount] = useState(1);
  const sn = Math.max(1, Math.floor(Number(sendCount) || 1));
  const canSend = !!st && st.minerEnabled && sn <= Math.floor(st.goldenEggs || 0) && !busy;
  const canSendBsk = !!st && st.bskEnabled && sn <= Math.floor(st.goldenEggs || 0) && !busy;

  const doSendBsk = async () => {
    if (!canSendBsk) return;
    if (!window.confirm(`Отправить ${sn} 🌟 в Basilisk? Там их можно продать на рынке за CROWN или отправить в Crown Miner.`)) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await sendGoldenEggsToBasilisk(sn);
      setSt((prev) => ({ ...prev, ...d, miner: prev?.miner || null }));
      setMsg(d.pending ? d.error : `✅ ${d.sent} 🌟 отправлено в Basilisk — продать можно на рынке, вкладка «🌟 Золотые»`);
      setSendCount(1);
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
      if (e?.data && e.data.goldenEggs != null) setSt((prev) => ({ ...prev, goldenEggs: e.data.goldenEggs }));
    } finally {
      setBusy(false);
    }
  };

  const doSend = async () => {
    if (!canSend) return;
    if (!window.confirm(`Отправить ${sn} 🌟 в Crown Miner? Вернуть обратно нельзя.`)) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await sendGoldenEggsToMiner(sn);
      setSt((prev) => ({ ...prev, ...d, miner: d.miner || prev?.miner || null }));
      setMsg(d.pending ? d.error : `✅ ${d.sent} 🌟 отправлено в Crown Miner`);
      setSendCount(1);
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
      if (e?.data && e.data.goldenEggs != null) setSt((prev) => ({ ...prev, goldenEggs: e.data.goldenEggs }));
    } finally {
      setBusy(false);
    }
  };

  const doConvert = async () => {
    if (!canDo) return;
    if (!window.confirm(`Переработать ${fmt(n * costEggs)} 🥚 и ${fmt(n * costGold)} 🪙 в ${n} золот. яйцо?`)) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await convertGoldenEggs(n);
      setSt(d);
      setMsg(`+${d.converted} 🌟 Золотое яйцо`);
      setCount(1);
      if (onReload) { try { onReload(); } catch { /* ignore */ } }
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crafting-panel crafting-panel--inline">
      <div className="crafting-panel__inline-header">🌟 Золотые яйца</div>
      <div className="hydra-forge">
        <div className="hydra-forge__intro">
          Переработка яиц: <b>1 Золотое яйцо</b> = <b>{fmt(costEggs)} 🥚</b> + <b>{fmt(costGold)} 🪙</b>
        </div>
        {err && <div className="crafting-panel__error">{err}</div>}
        {st && (
          <>
            <div className="hydra-forge__chance-row"><span>🌟 Золотых яиц</span><b>{fmt(st.goldenEggs)}</b></div>
            <div className="hydra-forge__chance-row"><span>🥚 Яиц</span><b>{fmt(st.basiliskEggs)}</b></div>
            <div className="hydra-forge__chance-row"><span>🪙 Золота</span><b>{fmt(st.gold)}</b></div>
            <div className="hydra-forge__chance-row">
              <span>Количество (макс. {maxCount})</span>
              <EggStepper value={count} max={maxCount} onChange={setCount} />
            </div>
          </>
        )}
        <button type="button" className="hydra-forge__mint" disabled={!canDo} onClick={doConvert}>
          {busy ? '⏳' : `Переработать: ${fmt(n * costEggs)} 🥚 + ${fmt(n * costGold)} 🪙`}
        </button>
        {st && maxCount < 1 && <div className="hydra-forge__mint-hint">{st.craftLeft === 0 ? `Сегодня уже готово: лимит ${st.craftPerDay} в сутки` : 'Не хватает яиц или золота'}</div>}

        <div className="hydra-forge__intro" style={{ marginTop: 14 }}>
          ⛏ <b>Корм для бура в Crown Miner.</b> Каждые игровые сутки (с 22:30 МСК) бур съедает рацион золотых яиц, без корма добыча падает вдвое. Или отправь их в <b>Basilisk</b> и продай на рынке за CROWN.
        </div>
        {st?.miner && !st.miner.noPlayer && (
          <div className="hydra-forge__chance-row">
            <span>В Crown Miner</span>
            <b>{fmt(st.miner.goldEggs)} 🌟 · рацион {fmt(st.miner.ration)}/сут · {st.miner.active ? (st.miner.fed ? 'накормлен' : 'голодный ×0,5') : 'корм ещё не нужен'}</b>
          </div>
        )}
        {st?.miner?.noPlayer && <div className="hydra-forge__mint-hint">Сначала зайди в Crown Miner (@CrownMinerBot) — у тебя там ещё нет шахты.</div>}
        {st?.pendingToMiner > 0 && <div className="hydra-forge__mint-hint">В пути в Crown Miner: {fmt(st.pendingToMiner)} 🌟</div>}
        {st && (
          <div className="hydra-forge__chance-row">
            <span>Отправить (есть {fmt(st.goldenEggs)})</span>
            <EggStepper value={sendCount} max={st.goldenEggs} onChange={setSendCount} />
          </div>
        )}
        <button type="button" className="hydra-forge__mint" disabled={!canSend} onClick={doSend}>
          {busy ? '⏳' : `Отправить в Crown Miner: ${fmt(sn)} 🌟`}
        </button>
        {st && !st.minerEnabled && <div className="hydra-forge__mint-hint">Отправка в Crown Miner временно недоступна</div>}
        <button type="button" className="hydra-forge__mint" style={{ marginTop: 8 }} disabled={!canSendBsk} onClick={doSendBsk}>
          {busy ? '⏳' : `Отправить в Basilisk (продать): ${fmt(sn)} 🌟`}
        </button>
        {st?.pendingToBsk > 0 && <div className="hydra-forge__mint-hint">В пути в Basilisk: {fmt(st.pendingToBsk)} 🌟</div>}
        {msg && <div className="hydra-forge__mint-hint">{msg}</div>}
      </div>
    </div>
  );
}
