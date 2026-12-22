import { trx } from '../i18n/tx.js';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { getHydraForge, withdrawFromHydra, returnBasiliskUnit, mintHydraNFT, mintHydraStart, mintHydraFinish, mintHydraPaid, mintHydraCrownStart, mintHydraCrownCancel, logClientError } from '../api';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import GameIcon, { isImageUrl } from './GameIcon';

const RARITY_COLOR = {
  common: '#b0b6bd', uncommon: '#5ad663', rare: '#5aa8ff',
  epic: '#c07cff', legendary: '#ffa83a',
};
function rarityColor(r) { return RARITY_COLOR[r] || '#ffa83a'; }

const HYDRA_SLOTS = 10;

// Oleg 2026-08-09: MINT HydraNFT включён ТОЛЬКО для владельца (видео крафта/минта).
// Финальный статус приходит с сервера (forge.mintEnabled — per-user). Локальный
// флаг оставлен как страховочный дефолт — тоже false.
const MINT_ENABLED = false;

/**
 * Мастерская → HydraNFT crafting station.
 *
 * Oleg 2026-08-09: the Forge/Laboratory recipe tabs were retired — the
 * Workshop now only hosts the HydraNFT forge. The player fills 10 slots
 * with LEGENDARY artifacts (transferred from the Hero → artifact warehouse)
 * plus 1 Basilisk unit slot; when everything is loaded a MINT rolls a
 * guaranteed HydraNFT whose gradation follows the majority legendary kind.
 *
 * This iteration ships only the transfer plumbing (legendary hero → forge
 * and back). The MINT roll + Basilisk-unit intake come later, so the MINT
 * button stays inert.
 *
 * Renders as a floating modal (default) or inline inside BuildPanel
 * (`inline=true`) — fixed-position modals render unreliably inside the
 * Telegram WebView, so the building screen embeds it inline.
 */
const BASILISK_RETURN_FEE = 10000;

// Ответ сервера (hydraState) → состояние кузни. mintCrown — минт за CROWN (19.10.2026),
// pending — идущий минт: пока он есть, сервер не даёт менять кузню.
function forgeFrom(d) {
  return {
    slots: d.slots || [], maxSlots: d.maxSlots || HYDRA_SLOTS, basilisk: d.basilisk || null,
    mintGramFee: d.mintGramFee ?? null, mintEnabled: d.mintEnabled, mintCap: d.mintCap ?? 1200,
    mintCount: d.mintCount, mintRemaining: d.mintRemaining,
    mintCrown: d.mintCrown || null, pending: d.pendingMint || null,
  };
}
const fmtCrown = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU');

export default function CraftingPanel({
  open = true,
  onClose,
  inline = false,
  onOpenHeroes,
  onReload,
}) {
  const { t } = useT();
  const [forge, setForge] = useState({ slots: [], maxSlots: HYDRA_SLOTS, basilisk: null, mintGramFee: null, mintCap: 1200, mintRemaining: null });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paidPending, setPaidPending] = useState(false);   // оплата отправлена, ждём минт — второй раз платить нельзя
  const [err, setErr] = useState(null);

  const [tonConnectUI] = useTonConnectUI();
  const tonWallet = useTonWallet();

  const load = () => {
    setLoading(true);
    return getHydraForge()
      .then((d) => { setForge(forgeFrom(d)); setPaidPending(!!(d.pendingMint && d.pendingMint.paid)); setErr(null); })
      .catch((e) => setErr(e?.data?.error || e?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!inline && !open) return;
    load();
    // The hero warehouse fires this after a legendary is transferred in —
    // pull the fresh slot list so the forge updates without a manual reopen.
    const onChange = () => { load(); };
    window.addEventListener('hero-inventory-changed', onChange);
    return () => window.removeEventListener('hero-inventory-changed', onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inline]);

  const artName = (slot) => {
    const key = `artifactNames.${slot.kind}`;
    const tr = t(key);
    return tr && tr !== key ? tr : (slot.name || slot.kind);
  };

  // Live gradation chance: HydraNFT rolls the kind proportional to how many
  // of that legendary sit in the slots (8 rings / 10 filled → 80% ring).
  const chances = useMemo(() => {
    const filled = forge.slots.length;
    if (!filled) return [];
    const byKind = {};
    for (const s of forge.slots) {
      if (!byKind[s.kind]) byKind[s.kind] = { kind: s.kind, name: artName(s), rarity: s.rarity, count: 0 };
      byKind[s.kind].count += 1;
    }
    return Object.values(byKind)
      .map((g) => ({ ...g, pct: Math.round((g.count / filled) * 100) }))
      .sort((a, b) => b.count - a.count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forge.slots, t]);

  const doWithdraw = async (instanceId) => {
    if (busy) return;
    setBusy(true);
    try {
      const d = await withdrawFromHydra(instanceId);
      setForge(forgeFrom(d));
      setErr(null);
      // Let the hero warehouse know the artifact is back in inventory.
      try { window.dispatchEvent(new CustomEvent('hero-inventory-changed', { detail: { reason: 'hydra-withdraw' } })); } catch { /* ignore */ }
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const doReturnBasilisk = async () => {
    if (busy) return;
    if (!window.confirm(t('craftx.hydraReturnConfirm', { fee: BASILISK_RETURN_FEE }))) return;
    setBusy(true);
    try {
      const d = await returnBasiliskUnit();
      setForge(forgeFrom(d));
      setErr(null);
      // Списалось золото — обновим основное состояние игры (баланс золота).
      if (onReload) { try { onReload(); } catch { /* ignore */ } }
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const doMint = async () => {
    if (busy) return;
    // On-chain paid HydraNFT mint (feature-flagged server-side by mintEnabledFor).
    if (!tonWallet) {
      try { await tonConnectUI.openModal(); } catch { /* ignore */ }
      window.alert(trx("Сначала подключи GRAM-кошелёк (кнопка «Кошелёк» вверху), потом жми MINT."));
      return;
    }
    if (!window.confirm(trx("Выковать HydraNFT? Оплата 5 GRAM. Будут СОЖЖЕНЫ 10 легендарных артефактов и юнит Basilisk. NFT придёт на твой GRAM-кошелёк и в склад героя на 100% силе."))) return;
    setBusy(true);
    setErr(null);
    try {
      const st = await mintHydraStart();
      if (!st || !st.address) throw new Error((st && st.error) || 'start_failed');
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 600,
        messages: [{ address: st.address, amount: String(st.amountNano), payload: st.payloadB64 }],
      });
      // Платёж ушёл — фиксируем на сервере, чтобы повторный минт стал невозможен.
      setPaidPending(true);
      try { await mintHydraPaid(st.memo); } catch { /* сервер всё равно узнает при finish */ }
      let minted = null;
      for (let i = 0; i < 36; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        try { const d = await mintHydraFinish(st.memo); if (d && d.minted) { minted = d; break; } } catch { /* keep polling */ }
      }
      if (!minted) {
        // Кнопку НЕ разблокируем: деньги уже отправлены, второй платёж не нужен.
        setErr(trx("Оплата отправлена, но сеть ещё подтверждает. Платить второй раз НЕ НУЖНО — NFT придёт сам, загляни в кузню через несколько минут."));
        return;
      }
      setPaidPending(false);
      setForge(forgeFrom(minted));
      try { window.dispatchEvent(new CustomEvent('hero-inventory-changed', { detail: { reason: 'hydra-mint' } })); } catch { /* ignore */ }
      if (onReload) { try { onReload(); } catch { /* ignore */ } }
      window.alert(trx("🐉 HydraNFT заминчен ончейн и добавлен в склад героя на 100%!"));
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  // Минт за CROWN (19.10.2026): перевод жетона CROWN с кошелька игрока на выплатный
  // кошелёк игры по счёту HCV-…; NFT выдаёт сервер, клиент только ждёт.
  const doMintCrown = async () => {
    if (busy) return;
    const wallet = tonWallet && tonWallet.account && tonWallet.account.address;
    if (!wallet) {
      try { await tonConnectUI.openModal(); } catch { /* ignore */ }
      window.alert(t('craftx.hydraCrownNeedWallet'));
      return;
    }
    const mc = forge.mintCrown;
    if (!mc || !mc.crown) return;
    if (!window.confirm(t('craftx.hydraCrownConfirm', { crown: fmtCrown(mc.crown) }))) return;
    setBusy(true);
    setErr(null);
    let st = null;
    try {
      st = await mintHydraCrownStart(wallet);
      if (!st || !st.to) throw new Error((st && st.error) || 'start_failed');
      try {
        await tonConnectUI.sendTransaction({
          validUntil: Math.floor(Date.now() / 1000) + 600,
          messages: [{ address: st.to, amount: String(st.amountNano), payload: st.payloadB64 }],
        });
      } catch (e) {
        // Отказ/ошибка в кошельке при оплате CROWN: шлём маячок (ctx=mint_crown_send), потом
        // закрываем счёт и освобождаем кузню.
        try { logClientError({ context: 'mint_crown_send', targetId: (st && st.memo) || '', message: (e && (e.message || String(e))) || 'unknown', stack: (e && e.stack) || '' }); } catch { /* best-effort */ }
        try { const d = await mintHydraCrownCancel(st.memo); if (d && d.slots) setForge(forgeFrom(d)); } catch { /* счёт закроется сам через 30 мин */ }
        setErr(t('craftx.hydraCrownCancelled'));
        return;
      }
      setPaidPending(true);
      try { await mintHydraPaid(st.memo); } catch { /* сервер всё равно увидит перевод */ }
      let fin = null;
      for (let i = 0; i < 48; i++) {   // до 4 минут
        await new Promise((r) => setTimeout(r, 5000));
        try {
          const d = await mintHydraFinish(st.memo);
          if (d && (d.minted || d.status === 'refunded')) { fin = d; break; }
        } catch { /* keep polling */ }
      }
      if (!fin) { setErr(t('craftx.hydraCrownSlow')); return; }
      setPaidPending(false);
      setForge(forgeFrom(fin));
      if (fin.status === 'refunded') {
        setErr(t('craftx.hydraCrownRefunded', { gram: fin.refundGram, reason: fin.reason || '' }));
        if (onReload) { try { onReload(); } catch { /* ignore */ } }
        return;
      }
      try { window.dispatchEvent(new CustomEvent('hero-inventory-changed', { detail: { reason: 'hydra-mint' } })); } catch { /* ignore */ }
      if (onReload) { try { onReload(); } catch { /* ignore */ } }
      window.alert(t('craftx.hydraCrownDone'));
    } catch (e) {
      setErr(e?.data?.error || e?.message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  if (!inline && !open) return null;

  const filled = forge.slots.length;
  const maxSlots = forge.maxSlots || HYDRA_SLOTS;
  const canMint = filled >= maxSlots && !!forge.basilisk;

  const body = (
    <div className="hydra-forge">
      <div className="hydra-forge__intro">
        {t('craftx.hydraIntro')}
      </div>

      {/* Обратный счётчик коллекции HydraNFT: сколько осталось сминтить из общего лимита */}
      {Number.isFinite(forge.mintRemaining) && (
        <div className="hydra-forge__counter">
          <span className="hydra-forge__counter-label">{t('craftx.hydraLeftLabel')}</span>
          <span className="hydra-forge__counter-val">
            <b>{forge.mintRemaining}</b>
            <span className="hydra-forge__counter-total"> / {forge.mintCap || 1200}</span>
          </span>
        </div>
      )}

      {err && <div className="crafting-panel__error">{err}</div>}

      {/* 10 legendary artifact slots */}
      <div className="hydra-forge__section-title">
        {t('craftx.hydraLegendarySlots')}
        <span className="hydra-forge__count"> {filled}/{maxSlots}</span>
      </div>
      <div className="hydra-forge__slots">
        {Array.from({ length: maxSlots }).map((_, i) => {
          const slot = forge.slots[i];
          if (slot) {
            const color = rarityColor(slot.rarity);
            return (
              <div
                key={slot.instanceId}
                className="hydra-slot hydra-slot--filled"
                style={{ borderColor: color, boxShadow: `inset 0 0 8px ${color}55` }}
                title={artName(slot)}
                onClick={() => !busy && doWithdraw(slot.instanceId)}
              >
                <div className="hydra-slot__icon">
                  {isImageUrl(slot.icon) ? <GameIcon icon={slot.icon} size={40} /> : (slot.icon || '❖')}
                </div>
                <button
                  type="button"
                  className="hydra-slot__remove"
                  title={t('craftx.hydraWithdraw')}
                  onClick={(e) => { e.stopPropagation(); if (!busy) doWithdraw(slot.instanceId); }}
                >✕</button>
              </div>
            );
          }
          return (
            <div key={`empty-${i}`} className="hydra-slot hydra-slot--empty" title={t('craftx.hydraEmptyHint')}>
              <div className="hydra-slot__plus">+</div>
            </div>
          );
        })}
      </div>

      {/* Basilisk unit slot — заполняется при трансфере юнита из Basilisk */}
      <div className="hydra-forge__section-title">
        {t('craftx.hydraBasiliskSlot')}
      </div>
      <div className="hydra-forge__basilisk">
        {forge.basilisk ? (
          <div
            className="hydra-slot hydra-slot--basilisk hydra-slot--filled"
            style={{ borderColor: '#ffa83a', boxShadow: 'inset 0 0 8px #ffa83a55' }}
            title={forge.basilisk.name || 'Basilisk Lega1'}
          >
            <img
              className="hydra-slot__basilisk-img"
              src="/assets/basilisk-lega1.png"
              alt="Basilisk Lega1"
              draggable="false"
            />
          </div>
        ) : (
          <div className="hydra-slot hydra-slot--basilisk hydra-slot--empty" title="Basilisk Lega1">
            <div className="hydra-slot__plus">🐉</div>
          </div>
        )}
        <div className="hydra-forge__basilisk-note">
          {forge.basilisk
            ? (forge.basilisk.name || 'Basilisk Lega1')
            : `Basilisk Lega1 · ${t('craftx.hydraSoon')}`}
        </div>
        {forge.basilisk && (
          <button
            type="button"
            className="hydra-forge__basilisk-return"
            disabled={busy}
            onClick={doReturnBasilisk}
          >
            {t('craftx.hydraReturnBtn', { fee: BASILISK_RETURN_FEE })}
          </button>
        )}
      </div>

      {/* Live gradation chances */}
      {chances.length > 0 && (
        <div className="hydra-forge__chances">
          <div className="hydra-forge__section-title">
            {t('craftx.hydraChanceTitle')}
          </div>
          {chances.map((c) => (
            <div key={c.kind} className="hydra-forge__chance-row">
              <span style={{ color: rarityColor(c.rarity) }}>● {c.name} ×{c.count}</span>
              <b>{c.pct}%</b>
            </div>
          ))}
        </div>
      )}

      {/* MINT — активна, когда заполнены все 10 слотов и слот Basilisk */}
      <button
        type="button"
        className="hydra-forge__mint"
        disabled={!(MINT_ENABLED || forge.mintEnabled) || !canMint || busy || paidPending}
        onClick={doMint}
        title={paidPending
          ? trx("Оплата уже отправлена — дождись завершения минта")
          : (canMint ? t('craftx.hydraMintReady') : t('craftx.hydraMintLocked'))}
      >
        {paidPending
          ? trx("⏳ Оплата отправлена — ждём NFT")
          : !(MINT_ENABLED || forge.mintEnabled)
          ? t('craftx.hydraMintDisabled')
          : (forge.mintGramFee ? t('craftx.hydraMintFee', { fee: forge.mintGramFee }) : 'MINT HydraNFT')}
      </button>
      {/* MINT за CROWN — рядом с «5 GRAM»; видна только тем, кому сервер вернул mintCrown */}
      {forge.mintCrown && forge.mintCrown.enabled && !paidPending && (
        <button
          type="button"
          className="hydra-forge__mint hydra-forge__mint--crown"
          style={{ marginTop: 8, background: 'linear-gradient(180deg,#f2c94c,#c9971a)', color: '#2a1d00', borderColor: '#f2c94c' }}
          disabled={!(MINT_ENABLED || forge.mintEnabled) || !canMint || busy || !forge.mintCrown.crown}
          onClick={doMintCrown}
          title={canMint ? t('craftx.hydraMintReady') : t('craftx.hydraMintLocked')}
        >
          {forge.mintCrown.crown
            ? t('craftx.hydraMintCrown', { crown: fmtCrown(forge.mintCrown.crown) })
            : t('craftx.hydraCrownRateNA')}
        </button>
      )}
      {forge.pending && !paidPending && (
        <div className="hydra-forge__mint-hint">{t('craftx.hydraForgeLocked')}</div>
      )}
      {!canMint && (
        <div className="hydra-forge__mint-hint">
          {t('craftx.hydraMintHint')}
        </div>
      )}

      {onOpenHeroes && (
        <button type="button" className="hydra-forge__heroes-cta" onClick={onOpenHeroes}>
          {t('craftx.openHeroes')}
        </button>
      )}

      {loading && <div className="crafting-panel__empty">{t('craftx.loading')}</div>}
    </div>
  );

  if (inline) {
    return (
      <div className="crafting-panel crafting-panel--inline">
        <div className="crafting-panel__inline-header">HydraNFT</div>
        {body}
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal crafting-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal__header">
          <div className="modal__title">HydraNFT</div>
          <button className="modal__close" onClick={onClose}>✕</button>
        </div>
        {body}
      </div>
    </div>
  );
}
