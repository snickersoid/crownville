import { trx } from '../i18n/tx.js';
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
      <button type="button" style={stepBtn} disabled={hi < 1 || cur === hi} onClick={() => onChange(hi)}>{trx("Макс")}</button>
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
    if (!window.confirm(trx("Отправить {0} 🌟 в Basilisk? Там их можно продать на рынке за CROWN или отправить в Crown Miner.", [sn]))) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await sendGoldenEggsToBasilisk(sn);
      setSt((prev) => ({ ...prev, ...d, miner: prev?.miner || null }));
      setMsg(d.pending ? d.error : trx("✅ {0} 🌟 отправлено в Basilisk — продать можно на рынке, вкладка «🌟 Золотые»", [d.sent]));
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
    if (!window.confirm(trx("Отправить {0} 🌟 в Crown Miner? Вернуть обратно нельзя.", [sn]))) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await sendGoldenEggsToMiner(sn);
      setSt((prev) => ({ ...prev, ...d, miner: d.miner || prev?.miner || null }));
      setMsg(d.pending ? d.error : trx("✅ {0} 🌟 отправлено в Crown Miner", [d.sent]));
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
    if (!window.confirm(trx("Переработать {0} 🥚 и {1} 🪙 в {2} золот. яйцо?", [fmt(n * costEggs), fmt(n * costGold), n]))) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await convertGoldenEggs(n);
      setSt(d);
      setMsg(trx("+{0} 🌟 Золотое яйцо", [d.converted]));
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
      <div className="crafting-panel__inline-header">{trx("🌟 Золотые яйца")}</div>
      <div className="hydra-forge">
        <div className="hydra-forge__intro">{trx("Переработка яиц:")}{' '}<b>{trx("1 Золотое яйцо")}</b> = <b>{fmt(costEggs)} 🥚</b> + <b>{fmt(costGold)} 🪙</b>
        </div>
        {err && <div className="crafting-panel__error">{err}</div>}
        {st && (
          <>
            <div className="hydra-forge__chance-row"><span>{trx("🌟 Золотых яиц")}</span><b>{fmt(st.goldenEggs)}</b></div>
            <div className="hydra-forge__chance-row"><span>{trx("🥚 Яиц")}</span><b>{fmt(st.basiliskEggs)}</b></div>
            <div className="hydra-forge__chance-row"><span>{trx("🪙 Золота")}</span><b>{fmt(st.gold)}</b></div>
            {st.craftPerDay != null && (
              <div className="hydra-forge__chance-row"><span>{trx("🔬 Сегодня осталось (лаборатория ур. {0})", [st.labLevel])}</span><b>{trx("{0} из {1}", [fmt(st.craftLeft), fmt(st.craftPerDay)])}</b></div>
            )}
            <div className="hydra-forge__chance-row">
              <span>{trx("Количество (макс. {0})", [maxCount])}</span>
              <EggStepper value={count} max={maxCount} onChange={setCount} />
            </div>
          </>
        )}
        <button type="button" className="hydra-forge__mint" disabled={!canDo} onClick={doConvert}>
          {busy ? '⏳' : trx("Переработать: {0} 🥚 + {1} 🪙", [fmt(n * costEggs), fmt(n * costGold)])}
        </button>
        {st && maxCount < 1 && <div className="hydra-forge__mint-hint">{st.craftLeft === 0 ? trx("Сегодня уже готово: лимит {0} в сутки", [st.craftPerDay]) : trx("Не хватает яиц или золота")}</div>}
        {Array.isArray(st?.craftByLab) && st.labLevel < st.craftByLab.length - 1 && (
          <div className="hydra-forge__mint-hint">{trx("Лаборатория ур. {0} даст {1} 🌟 в сутки, ур. {2} — {3}", [st.labLevel + 1, st.craftByLab[st.labLevel + 1], st.craftByLab.length - 1, st.craftByLab[st.craftByLab.length - 1]])}</div>
        )}

        <div className="hydra-forge__intro" style={{ marginTop: 14 }}>
          ⛏ <b>{trx("Корм для бура в Crown Miner.")}</b>{' '}{trx("Каждые игровые сутки (с 22:30 МСК) бур съедает рацион золотых яиц, без корма добыча падает вдвое. Или отправь их в")}{' '}<b>Basilisk</b>{' '}{trx("и продай на рынке за CROWN.")}</div>
        {st?.miner && !st.miner.noPlayer && (
          <div className="hydra-forge__chance-row">
            <span>{trx("В Crown Miner")}</span>
            <b>{trx("{0} 🌟 · рацион {1}/сут · {2}", [fmt(st.miner.goldEggs), fmt(st.miner.ration), st.miner.active ? (st.miner.fed ? trx("накормлен") : trx("голодный ×0,5")) : trx("корм ещё не нужен")])}</b>
          </div>
        )}
        {st?.miner?.noPlayer && <div className="hydra-forge__mint-hint">{trx("Сначала зайди в Crown Miner (@CrownMinerBot) — у тебя там ещё нет шахты.")}</div>}
        {st?.pendingToMiner > 0 && <div className="hydra-forge__mint-hint">{trx("В пути в Crown Miner: {0} 🌟", [fmt(st.pendingToMiner)])}</div>}
        {st && (
          <div className="hydra-forge__chance-row">
            <span>{trx("Отправить (есть {0})", [fmt(st.goldenEggs)])}</span>
            <EggStepper value={sendCount} max={st.goldenEggs} onChange={setSendCount} />
          </div>
        )}
        <button type="button" className="hydra-forge__mint" disabled={!canSend} onClick={doSend}>
          {busy ? '⏳' : trx("Отправить в Crown Miner: {0} 🌟", [fmt(sn)])}
        </button>
        {st && !st.minerEnabled && <div className="hydra-forge__mint-hint">{trx("Отправка в Crown Miner временно недоступна")}</div>}
        <button type="button" className="hydra-forge__mint" style={{ marginTop: 8 }} disabled={!canSendBsk} onClick={doSendBsk}>
          {busy ? '⏳' : trx("Отправить в Basilisk (продать): {0} 🌟", [fmt(sn)])}
        </button>
        {st?.pendingToBsk > 0 && <div className="hydra-forge__mint-hint">{trx("В пути в Basilisk: {0} 🌟", [fmt(st.pendingToBsk)])}</div>}
        {msg && <div className="hydra-forge__mint-hint">{msg}</div>}
      </div>
    </div>
  );
}
