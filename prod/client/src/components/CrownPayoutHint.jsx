import { useEffect, useState } from 'react';
import { getWithdrawQuote } from '../api';
import { useT } from '../i18n/index.jsx';

// Вывод идёт в токене CROWN (владелец 07.10.2026: игрок должен заранее и явно видеть,
// что получит CROWN и сколько). Сумму и курс считает сервер (/wallet/withdraw-quote),
// тем же правилом, что и при создании заявки. Если сервер отвечает, что вывод в GRAM,
// подсказка не показывается.
const TXT = {
  ru: { title: 'Вывод идёт в токене CROWN', get: 'Вы получите ≈ {n} CROWN', rate: 'Курс: 1 GRAM = {r} CROWN', norate: 'Курс CROWN сейчас недоступен, попробуйте через несколько минут' },
  en: { title: 'Withdrawals are paid in the CROWN token', get: 'You will receive ≈ {n} CROWN', rate: 'Rate: 1 GRAM = {r} CROWN', norate: 'CROWN rate is unavailable right now, try again in a few minutes' },
  uk: { title: 'Виведення йде в токені CROWN', get: 'Ви отримаєте ≈ {n} CROWN', rate: 'Курс: 1 GRAM = {r} CROWN', norate: 'Курс CROWN зараз недоступний, спробуйте за кілька хвилин' },
  tr: { title: 'Çekimler CROWN tokeni ile ödenir', get: 'Alacağınız tutar ≈ {n} CROWN', rate: 'Kur: 1 GRAM = {r} CROWN', norate: 'CROWN kuru şu anda alınamıyor, birkaç dakika sonra tekrar deneyin' },
  pt: { title: 'Os saques são pagos no token CROWN', get: 'Você receberá ≈ {n} CROWN', rate: 'Taxa: 1 GRAM = {r} CROWN', norate: 'A taxa do CROWN está indisponível agora, tente novamente em alguns minutos' },
  es: { title: 'Los retiros se pagan en el token CROWN', get: 'Recibirás ≈ {n} CROWN', rate: 'Tipo de cambio: 1 GRAM = {r} CROWN', norate: 'El tipo de cambio de CROWN no está disponible ahora, inténtalo en unos minutos' },
  ar: { title: 'يتم دفع السحوبات بعملة CROWN', get: 'ستحصل على ≈ {n} CROWN', rate: 'السعر: 1 GRAM = {r} CROWN', norate: 'سعر CROWN غير متاح الآن، حاول مرة أخرى بعد بضع دقائق' },
};

const fmt = (v, digits) => Number(v).toLocaleString('en-US', { maximumFractionDigits: digits }).replace(/,/g, ' ');

export default function CrownPayoutHint({ amount, type = 'player' }) {
  const { lang } = useT();
  const [quote, setQuote] = useState(null);
  const amt = parseFloat(amount);
  const hasAmount = amt > 0;

  useEffect(() => {
    let alive = true;
    // Без суммы спрашиваем курс на 1 GRAM сверх комиссии, чтобы показать его ещё до ввода.
    const timer = setTimeout(() => {
      getWithdrawQuote(hasAmount ? amt : 2, type)
        .then((q) => { if (alive) setQuote(q); })
        .catch(() => { /* подсказка не критична: без ответа просто не показываем */ });
    }, 400);
    return () => { alive = false; clearTimeout(timer); };
  }, [amt, hasAmount, type]);

  if (!quote || quote.currency !== 'crown') return null;
  const tx = TXT[lang] || TXT.en;
  const style = { fontSize: 12, lineHeight: 1.35, margin: '6px 0', color: '#ffd166' };
  if (!quote.ok) return <p style={style}>{tx.title}. {tx.norate}.</p>;
  return (
    <p style={style}>
      <b>{tx.title}.</b>{' '}
      {hasAmount && quote.crownAmount > 0 && <>{tx.get.replace('{n}', fmt(quote.crownAmount, 2))}. </>}
      {tx.rate.replace('{r}', fmt(quote.crownRate, 2))}
    </p>
  );
}
