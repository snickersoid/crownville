/**
 * Lightweight anti-autoclicker captcha for battle attacks.
 *
 * Threat model (from player reports 2026-06): players run *screen autoclickers*
 * that tap the "Attack" button thousands of times a day, dogpiling everyone the
 * moment a shield drops. A simple challenge whose correct button lives at a
 * RANDOM position each time defeats fixed-coordinate autoclickers while costing
 * a legit player one quick tap every ~12 battles.
 *
 * State is in-memory on purpose (cheap, self-healing). After a restart everyone
 * just solves one captcha on their next attack.
 */

const CAPTCHA_ENABLED = process.env.CAPTCHA_ENABLED !== 'false';
// A solved captcha grants a pass valid for PASS_SEC OR PASS_ATTACKS, whichever
// runs out first. Tunable via env without redeploy.
const PASS_SEC = Number(process.env.CAPTCHA_PASS_SEC) || 480; // 8 min
const PASS_ATTACKS = Number(process.env.CAPTCHA_PASS_ATTACKS) || 12;
const CHALLENGE_TTL_SEC = 120;
const PVP_CAPTCHA_BAN_SEC = Number(process.env.PVP_CAPTCHA_BAN_SEC) || 720; // 12 min

// Universal emoji icons
const ICONS = {
  sword: '⚔️',
  shield: '🛡️',
  bow: '🏹',
  horse: '🐎',
  castle: '🏰',
  crown: '👑',
  coin: '💰',
  fire: '🔥',
  star: '⭐',
  axe: '🪓',
  gem: '💎',
  helmet: '🪖',
};
const KEYS = Object.keys(ICONS);

const challenges = new Map(); // token -> { answer (emoji), expiresAt }
const passes = new Map();     // telegramId -> { until, attacksLeft }
const captchaBans = new Map(); // telegramId -> banUntil (unix sec)

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function randomToken() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pruneChallenges() {
  const now = nowSec();
  for (const [token, c] of challenges) {
    if (c.expiresAt <= now) challenges.delete(token);
  }
}

export function captchaEnabled() {
  return CAPTCHA_ENABLED;
}

/** Seconds remaining on a PvP ban triggered by a wrong captcha (0 = ok). */
export function getCaptchaBanRemaining(telegramId) {
  const until = captchaBans.get(String(telegramId)) || 0;
  const rem = until - nowSec();
  return rem > 0 ? rem : 0;
}

function applyCaptchaWrongBan(telegramId) {
  captchaBans.set(String(telegramId), nowSec() + PVP_CAPTCHA_BAN_SEC);
}

/** True if the player may attack right now without solving a new captcha. */
export function hasValidPass(telegramId) {
  if (!CAPTCHA_ENABLED) return true;
  const p = passes.get(String(telegramId));
  return !!p && p.until > nowSec() && p.attacksLeft > 0;
}

/** Spend one attack from the player's current pass. */
export function consumePass(telegramId) {
  if (!CAPTCHA_ENABLED) return;
  const p = passes.get(String(telegramId));
  if (!p) return;
  p.attacksLeft -= 1;
  if (p.attacksLeft <= 0) passes.delete(String(telegramId));
}

/** Build a fresh challenge: pick a target icon + 4 shuffled options. */
export function newChallenge() {
  pruneChallenges();
  const picks = shuffle(KEYS).slice(0, 4);
  const targetKey = picks[Math.floor(Math.random() * picks.length)];
  const answer = ICONS[targetKey];
  const token = randomToken();
  challenges.set(token, { answer, expiresAt: nowSec() + CHALLENGE_TTL_SEC });
  return {
    token,
    targetKey,
    options: shuffle(picks.map((k) => ICONS[k])),
  };
}

/**
 * Validate a solved challenge. On success grants a pass and returns
 * { ok: true }. On failure returns { ok: false } (caller issues a new one).
 */
export function solveChallenge(telegramId, token, answer) {
  if (!CAPTCHA_ENABLED) return { ok: true };
  const c = challenges.get(String(token || ''));
  if (!c || c.expiresAt <= nowSec()) return { ok: false, reason: 'expired' };
  challenges.delete(String(token));
  if (String(answer) !== String(c.answer)) {
    applyCaptchaWrongBan(telegramId);
    return { ok: false, reason: 'wrong', banSec: PVP_CAPTCHA_BAN_SEC };
  }
  passes.set(String(telegramId), {
    until: nowSec() + PASS_SEC,
    attacksLeft: PASS_ATTACKS,
  });
  return { ok: true };
}

export const CAPTCHA_CONFIG = { PASS_SEC, PASS_ATTACKS };
