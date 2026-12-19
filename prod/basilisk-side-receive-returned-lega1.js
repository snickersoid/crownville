// ─────────────────────────────────────────────────────────────────────────────
// Basilisk-СТОРОНА: приёмка юнита «Basilisk Lega1» ОБРАТНО из Crownville.
// (Oleg 2026-08-09). Этот файл НЕ подключается сервером Crownville — это готовая
// структура, которую нужно ЗАДЕПЛОИТЬ на стороне Basilisk (отдельный сервис).
//
// Как это работает (полный round-trip юнита):
//   1) Basilisk → Crownville: юнит кладётся в слот Кузни HydraNFT игрока
//      (Crownville: POST /api/internal/grant-basilisk-unit → hydraForge.basilisk).
//   2) Crownville → Basilisk (ЭТОТ файл): игрок жмёт «Вернуть в Basilisk» в слоте,
//      Crownville за 10000 золота доставляет юнит обратно СЮДА. Crownville шлёт:
//        POST {BASILISK_TRACK_URL}/api/internal/grant-basilisk-unit
//        Заголовок: X-Event-Secret: <EVENT_BRIDGE_SECRET>
//        Тело: { telegramId, grantId, kind, name, rarity, source:"crownville_return" }
//      Crownville чистит слот и списывает золото ТОЛЬКО при HTTP 2xx отсюда —
//      поэтому этот приёмник ОБЯЗАН быть идемпотентным по grantId и отвечать 2xx
//      на повтор (replay), иначе один юнит может кредитоваться дважды или потеряться.
//
// Контракт (симметричен приёмнику Crownville internal-basilisk.js:grantBasiliskUnitHandler):
//   Auth        : общий секрет EVENT_BRIDGE_SECRET в X-Event-Secret (timing-safe).
//   Идемпотент. : grantId; повтор → { ok:true, replay:true, unit } (тот же юнит).
//   Алиасы полей: telegramId ← tgId|crownvilleId|userId; grantId ← transferId|mintRequestId.
//   Ответы      : 200 { ok:true, unit } | 400 missing_fields | 403 forbidden
//                 | 404 player_not_found | 409 already_owns_lega1 (если 1 юнит на игрока).
//
// Интеграция: реализуй 3 адаптера под БД Basilisk (ПОМЕЧЕНО TODO ниже) и смонтируй
// роутер: app.post('/api/internal/grant-basilisk-unit', receiveReturnedLega1Router).
// Секрет ДОЛЖЕН совпадать с EVENT_BRIDGE_SECRET Crownville.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const express = require('express');
const crypto = require('crypto');

const router = express.Router();

const SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';

function timingSafeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch (_) { return false; }
}

// ── АДАПТЕРЫ ПОД БД BASILISK — реализуй под свой storage ──────────────────────
// Реестр принятых возвратов: grantId -> { telegramId, unit, at }. Нужен для
// идемпотентности (повторный grantId не должен кредитовать юнит второй раз).
// TODO(basilisk): заменить на чтение/запись из своей БД (например settings/kv).
async function loadReturnReceipts() {
  // return await db.getSetting('crownvilleUnitReturnsIn') || {};
  throw new Error('loadReturnReceipts not implemented — wire to Basilisk storage');
}
async function saveReturnReceipts(receipts) {
  // await db.setSetting('crownvilleUnitReturnsIn', receipts);
  throw new Error('saveReturnReceipts not implemented — wire to Basilisk storage');
}
// Зачислить юнит игроку в Basilisk. Верни true при успехе, false если игрока нет.
// Здесь же реши правило владения (1 юнит на игрока?) — верни 'occupied' если занято.
// TODO(basilisk): заменить на свою логику инвентаря юнитов.
async function creditReturnedUnit(telegramId, unit) {
  // const player = await db.getPlayer(telegramId);
  // if (!player) return 'not_found';
  // if (player.legaUnit) return 'occupied';        // если 1 юнит на игрока
  // player.legaUnit = unit; await db.savePlayer(player);
  // return true;
  throw new Error('creditReturnedUnit not implemented — wire to Basilisk inventory');
}
// ─────────────────────────────────────────────────────────────────────────────

// POST /api/internal/grant-basilisk-unit
router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    const telegramId = b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.userId;
    const grantId = b.grantId ?? b.transferId ?? b.mintRequestId;
    if (!telegramId || !grantId) {
      return res.status(400).json({ ok: false, error: 'missing_fields' });
    }
    if (!SECRET || !timingSafeEq(req.headers['x-event-secret'], SECRET)) {
      return res.status(403).json({ ok: false, error: 'forbidden' });
    }

    const receipts = await loadReturnReceipts();
    const prior = receipts[String(grantId)];
    if (prior) return res.json({ ok: true, replay: true, unit: prior.unit });

    const unit = {
      kind: String(b.kind || b.unit || b.lega || 'basilisk_lega1'),
      name: String(b.name || b.title || 'Basilisk Lega1'),
      rarity: String(b.rarity || 'legendary'),
      source: 'crownville_return',
      grantId: String(grantId),
      at: Math.floor(Date.now() / 1000),
    };

    const result = await creditReturnedUnit(String(telegramId), unit);
    if (result === 'not_found') return res.status(404).json({ ok: false, error: 'player_not_found' });
    if (result === 'occupied') return res.status(409).json({ ok: false, error: 'already_owns_lega1' });
    if (result !== true) return res.status(500).json({ ok: false, error: 'credit_failed' });

    receipts[String(grantId)] = { telegramId: String(telegramId), unit, at: unit.at };
    await saveReturnReceipts(receipts);

    console.log(`[lega1-return-in] ${unit.kind} (${unit.name}) ← Crownville → ${telegramId} grant=${grantId}`);
    res.json({ ok: true, unit });
  } catch (e) {
    console.error('[lega1-return-in] error:', e && e.message);
    // 5xx → Crownville НЕ чистит слот и НЕ списывает золото (юнит не потерян),
    // игрок повторит позже с тем же grantId (идемпотентно).
    res.status(503).json({ ok: false, error: 'temporarily_unavailable' });
  }
});

module.exports = router;
