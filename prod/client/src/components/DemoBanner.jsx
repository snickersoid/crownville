import { useState, useCallback, useEffect } from 'react';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import { beginCell, Address } from '@ton/core';
import { useT } from '../i18n';
import { getGameWalletAddress, saveWalletAddress } from '../api';

function getTelegramId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); } catch { return ''; }
}

// Sticky "you are in demo mode" banner. Pinned to the top of the game shell
// while `state.isDemo === true`. Click → TonConnect → 2 GRAM with comment
// `pack_starter_<telegramId>`, which the server picks up in deposit.js,
// runs applyPack('starter') and clears player.demo, after which a soft
// reload swaps the banner out and unlocks gated buttons across the UI.
const HOWTO_SEEN_KEY = 'crownville:demo:howto-seen';

export default function DemoBanner({ onActivated, telegramId }) {
  const { t } = useT();
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const [gameWalletAddr, setGameWalletAddr] = useState(null);
  const [status, setStatus] = useState(null);
  // Auto-open the "how to activate" modal on the first render in demo mode.
  // Testers in Telegram kept asking "where do I send 2 GRAM??" because they
  // didn't realise the banner button is a 1-tap TonConnect prompt — so we
  // walk them through the 3 steps explicitly the first time, and let them
  // re-open via the small "?" hint button later.
  const [howtoOpen, setHowtoOpen] = useState(() => {
    try { return !localStorage.getItem(HOWTO_SEEN_KEY); } catch { return true; }
  });
  const closeHowto = () => {
    setHowtoOpen(false);
    try { localStorage.setItem(HOWTO_SEEN_KEY, '1'); } catch { /* ignore */ }
  };

  const connected = !!wallet;
  const price = 2;

  useEffect(() => {
    getGameWalletAddress().then(d => setGameWalletAddr(d.address)).catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const addr = wallet?.account?.address;
      if (!addr) return;
      const friendly = Address.parse(addr).toString({ bounceable: false });
      saveWalletAddress(friendly).catch(() => {});
    } catch { /* ignore */ }
  }, [wallet]);

  const handlePay = useCallback(async () => {
    if (!connected) { (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal()); return; }
    if (!gameWalletAddr) return;
    const tid = telegramId || getTelegramId();
    if (!tid) return;

    setStatus('sending');
    try {
      const nano = BigInt(Math.round(price * 1e9)).toString();
      const comment = `Crownville: starter pack · pack_starter_${tid}`;
      const body = beginCell().storeUint(0, 32).storeStringTail(comment).endCell();
      const payload = body.toBoc().toString('base64');

      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{ address: gameWalletAddr, amount: nano, payload }],
      });
      setStatus('pending');
      // Activation is asynchronous: deposit.js polls GRAM every 30s, applies
      // the starter pack, and flips player.demo → false. We just trigger
      // periodic reloads — the parent unmounts DemoBanner the moment the
      // server returns isDemo=false, which automatically clears the interval.
      let tries = 0;
      const iv = setInterval(() => {
        tries++;
        try { onActivated?.(); } catch { /* ignore */ }
        if (tries >= 24) { clearInterval(iv); setStatus(null); }
      }, 8000);
    } catch (e) {
      console.error('[demo] activation failed', e);
      setStatus(null);
    }
  }, [connected, gameWalletAddr, tonConnectUI, telegramId, onActivated]);

  const label = status === 'sending'
    ? t('demo.banner.sending', { defaultValue: 'Подтвердите в кошельке…' })
    : status === 'pending'
      ? t('demo.banner.pending', { defaultValue: 'Ждём подтверждения сети…' })
      : t('demo.banner.button', { defaultValue: 'Активировать за 2 GRAM' });

  const arrow = !status ? <span className="demo-banner__arrow" aria-hidden="true">👉</span> : null;

  return (
    <>
      <div className="demo-banner" role="status">
        <div className="demo-banner__body">
          <span className="demo-banner__icon">🎮</span>
          <span className="demo-banner__text">
            {t('demo.banner.text', { defaultValue: 'Демо-режим: рынок, клан, торговля и вывод GRAM отключены до активации.' })}
          </span>
          <button
            type="button"
            className="demo-banner__hint"
            onClick={() => setHowtoOpen(true)}
            title={t('demo.howto.help', { defaultValue: 'Как активировать?' })}
            aria-label={t('demo.howto.help', { defaultValue: 'Как активировать?' })}
          >
            ?
          </button>
        </div>
        {arrow}
        <button
          type="button"
          className={`demo-banner__cta ${!status ? 'demo-banner__cta--pulse' : ''}`}
          onClick={handlePay}
          disabled={status === 'sending'}
        >
          {label}
        </button>
      </div>

      {howtoOpen && (
        <div className="demo-howto-overlay" onClick={closeHowto} role="dialog" aria-modal="true">
          <div className="demo-howto" onClick={e => e.stopPropagation()}>
            <button type="button" className="demo-howto__close" onClick={closeHowto} aria-label={t('demox.close')}>×</button>
            <div className="demo-howto__title">
              {t('demo.howto.title', { defaultValue: 'Как активировать аккаунт за 2 GRAM' })}
            </div>
            <ol className="demo-howto__steps">
              <li>
                <span className="demo-howto__num">1</span>
                <span>{t('demo.howto.step1', { defaultValue: 'Нажмите оранжевую кнопку «Активировать за 2 GRAM» в баннере сверху.' })}</span>
              </li>
              <li>
                <span className="demo-howto__num">2</span>
                <span>{t('demo.howto.step2', { defaultValue: 'Подключите GRAM-кошелёк (Tonkeeper, MyTonWallet и др.) и подтвердите перевод 2 GRAM в нём.' })}</span>
              </li>
              <li>
                <span className="demo-howto__num">3</span>
                <span>{t('demo.howto.step3', { defaultValue: 'Через 30–60 секунд аккаунт активируется автоматически — баннер исчезнет, откроются рынок, клан, вывод и PvP.' })}</span>
              </li>
            </ol>
            <div className="demo-howto__note">
              {t('demo.howto.note', { defaultValue: 'Никуда отдельно «вносить» GRAM не нужно — кнопка сама откроет ваш кошелёк и подставит адрес и сумму.' })}
            </div>
            <button type="button" className="demo-howto__cta" onClick={() => { closeHowto(); handlePay(); }}>
              {t('demo.howto.go', { defaultValue: 'Понятно, активировать' })}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
