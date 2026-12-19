// SVCWALLET-1212 (12.12.2026, слово владельца): служебные кошельки (выплатные, приёмные, казны, пулы)
// игроку привязывать нельзя, в любой форме адреса. Иначе выплата уходит сама себе и возвращается депозитом,
// а служебные переводы зачисляются игроку. Список — как в Crown Miner (коммит fac4e5c) + кошельки Кроунвиля.
import { Address } from '@ton/core';
import { getGameWalletAddress } from './wallet.js';

const SERVICE_WALLETS = [
  // список Crown Miner (19)
  'UQCyPhZRNcSAYmA6878A_m258FQVzX2EFjJ7oPq05S3dSuaw',
  'UQDRqWWcmPCveFBZdBV0UAAHIx5K-hS225NA6lCuOt5XYoeq',
  'UQCm64Tq_kcEMmoHlbbennKbDueDtFwhoe6DZrZG0Dzy65ge',
  'UQAtBJzZAXuOQfUKbuClcx2Ko0TLJSRjvGrpeMYXQsFXrmnC',
  '0:<HEX_REDACTED>',
  '0:<HEX_REDACTED>',
  'EQDa4VOnTYlLvDJ0gZjNYm5PXfSmmtL6Vs6A_CZEtXCNICq_',
  'UQC6fzZmdacSXuBOV0B1FpOaip1KutKXm0mYURHAykx8gz8Q',
  '0:<HEX_REDACTED>',
  '0:<HEX_REDACTED>',
  '0:<HEX_REDACTED>',
  '0:<HEX_REDACTED>',
  'UQBYjrRw7IZxriB9GUeVQHmiFnI1vyT_jAA9N6rjZsC-VeNs',
  'UQBOWX8MPeT6VzrpBnznj1RSn1G11kGlxsD2hCRGtDllChiA',
  'UQCe9sVnMsFgyXF3EikEaCXeQ0EJtAS1347e2R54fzZPUQOR',
  'UQD4DR1P1N0jB_TY2_StwHs7VNyTdlq6uBtuRHZmZ0QcAx-h',
  'UQDszrEa-bP6fjXYXJVIy4PU0t_ySETGishmwSrnfiTzMB-L',
  'UQAN5xAoiY-F10wlWsYSx9PF7HMoHWqHoLtnY_46M50KCB_-',
  'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c',
  // приёмные кошельки Royal Tap (минт NFT) и Crown Cards, ключи на 89 (12.12)
  'UQDbNXnaLYR10GZdN-cidQ_oG8jj1Cg0X1VRumLrob7NzUvv',
  'UQAj6dKXVrfaAZJSe3XB4Oi0wOvFQyOj7BYLhCWpjrSC0nsl',
  // жетон CROWN и пул DeDust
  'EQAU00W6spteZHUV6UijgGkUXLT1ZP6E5NcDCYiUsGjtLzBs',
  'EQByE9rKDNG3GDrd23Gu0CzxZPVRrQCslYkG1w7smYSLqcGM',
  // кошельки сплиттера Кроунвиля
  'UQBSXCrHESNd_zk9vIGbhsunoFepd0dzzhOs1Y0uOi5VWov4',
  'UQDRqWWcmPCveFBZdBV0UAAHIx5K-hS229NA6lCuOt5XYOeq',
  'UQBK4ep5VZlaZpPftjUo3zuGSusDeCL0k6ZJWdn5lIUeRSc2',
  'UQDx7siRIdhwa5CCSemXcllLcoU6kblV7Z8tG_hXpB-F9QnW',
];

export const SERVICE_WALLET_MESSAGE = 'Это служебный кошелёк проекта, его привязать нельзя. Подключите свой личный кошелёк. / This is a project service wallet and cannot be linked. Connect your personal wallet.';

const rawAddr = (x) => { try { return Address.parse(String(x).trim()).toRawString(); } catch (_) { return ''; } };
const FIXED = new Set(SERVICE_WALLETS.map(rawAddr).filter(Boolean));

export function isServiceWallet(address) {
  const k = rawAddr(address || '');
  if (!k) return false;
  if (FIXED.has(k)) return true;
  // кошелёк игры и адреса из настроек окружения
  return [getGameWalletAddress(), process.env.CROWN_JETTON, process.env.CROWN_POOL, process.env.KING_TREASURY_ADDRESS]
    .some((x) => x && rawAddr(x) === k);
}
