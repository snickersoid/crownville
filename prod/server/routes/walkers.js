// server/routes/walkers.js — API «Ходоки» + «Амулет Дракариса» (STAGE).
//
//   GET  /api/walkers/state                 — сезон, Стена, Ходоки, статус Амулета
//   POST /api/walkers/wall/contribute       { food, wood, ore } — ресурсы в Стену
//   POST /api/walkers/drakaris/claim        — возглавить сбор на Амулет
//   POST /api/walkers/drakaris/contribute   { gold } — скинуться золотом в пул
//   POST /api/walkers/drakaris/summon       — призвать Гидру Дракариса
//
// Все ответы возвращают свежий getWalkersClientState, чтобы клиент мог обновить
// панель без отдельного запроса.

import { Router } from 'express';
import * as walkers from '../walkers.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

const ERR_HTTP = {
  walkers_disabled: [403, 'Событие «Ходоки» отключено'],
  player_not_found: [404, 'Игрок не найден'],
  bad_amount: [400, 'Некорректная сумма'],
  not_enough_gold: [400, 'Недостаточно золота'],
  not_enough_resources: [400, 'Недостаточно ресурсов'],
  no_unemployed: [400, 'Нет свободных жителей — построй/заселили дома или сними людей с работ'],
  labor_daily_cap: [429, 'На сегодня лимит отправки людей на стройку исчерпан — приходи завтра'],
  labor_lifetime_cap: [429, 'Дом уже оплатил тебе наём работников максимальное число раз — больше нельзя'],
  recruitment_closed: [409, 'Набор работников на стройку закрыт — нехватки нет, все трудоустроены. Откроется снова после несчастного случая на производстве.'],
  already_claimed: [409, 'Сбор уже возглавил другой игрок'],
  already_summoned: [409, 'Гидра уже призвана'],
  already_purchased: [409, 'Амулет уже выкуплен'],
  no_owner: [409, 'Сначала кто-то должен возглавить сбор'],
  not_purchased: [400, 'Амулет ещё не выкуплен'],
  not_owner: [403, 'Призвать Гидру может только владелец Амулета'],
  not_winter: [400, 'Призывать Гидру можно только во время осады Ходоков (зимой)'],
  candidacy_closed: [409, 'Окно выдвижения кандидатов закрыто (3 дня в начале Весны)'],
  voting_not_started: [409, 'Голосование ещё не началось'],
  voting_closed: [409, 'Голосование завершено'],
  already_voted: [409, 'Ты уже проголосовал — голос одноразовый, изменить нельзя'],
  no_such_candidate: [404, 'Такого кандидата нет'],
  guard_inactive: [409, 'Василиск сейчас не охраняет (иммунитет неактивен)'],
  not_guard_holder: [403, 'Распоряжаться Василиском может только его текущий держатель'],
  target_not_found: [404, 'Игрок-получатель не найден'],
  not_treasurer: [403, 'Распоряжаться казной Амулета может только избранный держатель казны'],
  not_enough_treasury: [400, 'В казне недостаточно золота'],
  not_enough_bank: [400, 'В банке казны недостаточно золота'],
  bad_target: [400, 'Не указан игрок-получатель'],
  self_target: [400, 'Нельзя выдать кредит самому себе'],
  request_not_found: [404, 'Предложение кредита не найдено или уже обработано'],
  loan_too_big: [400, 'Слишком большой заём — превышен лимит на один кредит из казны'],
  not_siege: [409, 'Осада ещё не началась (или уже завершилась) — бросить войско можно только во время боя с Ходоками'],
  already_reinforced: [409, 'Ты уже бросил своё войско в этой осаде'],
  no_troops: [400, 'Нет войск, чтобы бросить в бой'],
  no_staff: [403, 'Нужен Посох Генерала Ходока (свой или взятый в аренду)'],
  not_hunt_day: [409, 'Сегодня не твой день охоты на Василиска — жди свой день на этой неделе'],
  hunt_used: [409, 'Свой шанс на этой неделе ты уже использовал'],
  amulet_taken: [409, 'Амулет Дракариса сейчас у другого игрока — у Василиска его нет'],
  not_leader_staff_holder: [403, 'Одолжить Посох может только его держатель'],
};

function fail(res, result) {
  const [code, msg] = ERR_HTTP[result.error] || [400, result.error || 'Ошибка'];
  return res.status(code).json({ ...result, error: msg, code: result.error });
}

router.get('/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  res.json(walkers.getWalkersClientState(tid));
});

router.post('/wall/contribute', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.contributeWall(tid, req.body || {});
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Отправить безработных на стройку Стены (Корона платит золото из казны).
router.post('/wall/labor', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.contributeLabor(tid, req.body && req.body.workers);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

router.post('/drakaris/claim', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.claimDrakaris(tid, req.body && req.body.name);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

router.post('/drakaris/contribute', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.contributeDrakaris(tid, req.body && req.body.gold);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

router.post('/drakaris/summon', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.summonDrakaris(tid);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Выдвинуться в держатели казны (окно 3 дня в начале Весны).
router.post('/drakaris/candidate', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.applyLeaderCandidate(tid, req.body && req.body.name);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Проголосовать за кандидата в держатели казны.
router.post('/drakaris/vote', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.voteLeader(tid, req.body && req.body.candidateId);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Передать Василиска другому игроку (навсегда до сброса).
router.post('/drakaris/guard/transfer', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.transferGuard(tid, req.body && req.body.toId);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Сдать Василиска в аренду на N часов.
router.post('/drakaris/guard/rent', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.rentGuard(tid, req.body && req.body.toId, req.body && req.body.hours);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Докинуть войско в бой во время осады → случайное списание юнитов + игровой ТОН.
router.post('/siege/reinforce', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.reinforceSiege(tid);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// ── Казна Амулета: баннер «что держатель сделал сегодня» для титульной ────────
router.get('/treasury/banner', (req, res) => {
  res.json(walkers.getTreasuryBanner());
});

// Казна → банк (под заниженный %). Только держатель казны.
router.post('/treasury/bank-deposit', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.treasuryDepositBank(tid, req.body && req.body.amount);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Банк казны → казна (забрать вклад обратно). Только держатель казны.
router.post('/treasury/bank-withdraw', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.treasuryWithdrawBank(tid, req.body && req.body.amount);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Казна → кредит игроку (возврат под заниженный %). Только держатель казны.
router.post('/treasury/lend', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.treasuryLend(tid, req.body && req.body.toId, req.body && req.body.amount);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Заёмщик принимает/отклоняет предложенный кредит из казны (явное согласие).
router.post('/treasury/loan-respond', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.treasuryRespondLoan(tid, req.body && req.body.requestId, !!(req.body && req.body.accept));
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Заёмщик гасит кредит казны ДОСРОЧНО (полностью или частично) из своего голда.
router.post('/treasury/loan-repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.treasuryRepayLoan(tid, req.body && req.body.loanId, req.body && req.body.amount);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Посох Предводителя Ходоков (2 место оброка): заморозить чужой замок + вынести
// 50% его склада грабежа. 1 раз в сутки; кроме целей под охраной Василиска.
router.post('/leader-staff/strike', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.leaderStaffStrike(tid, req.body && req.body.targetId);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Василиск Александрина (круглый год): заморозить Василиска и с шансом 2% выиграть
// его Амулет Дракариса. Один шанс в неделю, только в случайный день недели игрока.
router.post('/basilisk/hunt', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.attemptBasiliskHunt(tid);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

// Одолжить свой Посох другому игроку (арендатор получает шанс охоты на N дней).
router.post('/leader-staff/lend', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = walkers.lendWalkerStaff(tid, req.body && req.body.toId, req.body && req.body.days);
  if (result.error) return fail(res, result);
  res.json({ ...result, state: walkers.getWalkersClientState(tid) });
});

export default router;
