// This mode inside Crownville 1.0 is a DEMO of the full game, which will be a separate Telegram app.
// The one value to change later: the address of the full game, for example 'https://t.me/<bot>'. While it is empty no link is shown anywhere.
// When it gets a value, the demo card shows itself once more to everyone, now with the button of the full game. Not a part of the fingerprint of the rules.
export const FULL_GAME_URL = '';
/** Only our kind of address: a Telegram link. */
export const fullGameUrl = (u = FULL_GAME_URL) => (/^https:\/\/t\.me\/[A-Za-z0-9_]{4,}(?:[/?][\w/?=&-]*)?$/.test(u) ? u : '');
