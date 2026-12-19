import db from './db.js';

const STATS_BOT_TOKEN = process.env.STATS_BOT_TOKEN || '';
const CHANNEL_CHAT_ID = process.env.AMB_CHANNEL_ID || '-1002075584176';
const GROUP_CHAT_ID = process.env.AMB_GROUP_ID || '-1002196179399';

async function tgApi(method, params) {
  if (!STATS_BOT_TOKEN) throw new Error('STATS_BOT_TOKEN not set');
  const res = await fetch(`https://api.telegram.org/bot${STATS_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`TG API ${method}: ${data.description}`);
  return data.result;
}

export async function createAmbassadorLinks(playerId) {
  const player = db.getPlayer(playerId);
  if (!player || !player.ambassador) return null;

  if (player.ambassadorChannelLink && player.ambassadorChatLink) {
    return {
      channelLink: player.ambassadorChannelLink,
      chatLink: player.ambassadorChatLink,
    };
  }

  const name = (player.username || playerId).slice(0, 20);

  try {
    const updates = {};

    if (!player.ambassadorChannelLink) {
      const ch = await tgApi('createChatInviteLink', {
        chat_id: CHANNEL_CHAT_ID,
        name: `amb_${playerId}_ch`,
        creates_join_request: false,
      });
      updates.ambassadorChannelLink = ch.invite_link;
    }

    if (!player.ambassadorChatLink) {
      const gr = await tgApi('createChatInviteLink', {
        chat_id: GROUP_CHAT_ID,
        name: `amb_${playerId}_gr`,
        creates_join_request: false,
      });
      updates.ambassadorChatLink = gr.invite_link;
    }

    if (Object.keys(updates).length > 0) {
      db.updatePlayer(playerId, updates);
      console.log(`[amb-links] Created for ${name} (${playerId}):`, updates);
    }

    return {
      channelLink: updates.ambassadorChannelLink || player.ambassadorChannelLink,
      chatLink: updates.ambassadorChatLink || player.ambassadorChatLink,
    };
  } catch (e) {
    console.error(`[amb-links] Failed for ${playerId}:`, e.message);
    return null;
  }
}

export async function generateAllAmbassadorLinks() {
  if (!STATS_BOT_TOKEN) {
    console.log('[amb-links] STATS_BOT_TOKEN not set, skipping link generation');
    return;
  }

  const players = db.getAllPlayers().filter(p =>
    p.ambassador && !p.id?.startsWith('npc_') && !p.id?.startsWith('bot_')
  );

  const needLinks = players.filter(p => !p.ambassadorChannelLink || !p.ambassadorChatLink);
  if (needLinks.length === 0) {
    console.log(`[amb-links] All ${players.length} ambassadors already have links`);
    return;
  }

  console.log(`[amb-links] Generating links for ${needLinks.length}/${players.length} ambassadors...`);

  let created = 0;
  for (const p of needLinks) {
    try {
      await createAmbassadorLinks(p.id);
      created++;
      await new Promise(r => setTimeout(r, 2000));
    } catch (e) {
      console.error(`[amb-links] Error for ${p.id}:`, e.message);
      if (e.message.includes('Too Many Requests')) {
        const wait = parseInt(e.message.match(/retry after (\d+)/)?.[1] || '30', 10);
        console.log(`[amb-links] Rate limited, waiting ${wait + 5}s...`);
        await new Promise(r => setTimeout(r, (wait + 5) * 1000));
        try {
          await createAmbassadorLinks(p.id);
          created++;
        } catch (e2) {
          console.error(`[amb-links] Retry failed for ${p.id}:`, e2.message);
        }
      }
    }
  }

  console.log(`[amb-links] Done: ${created} ambassadors got links`);
}

export function getAmbassadorLinks(playerId) {
  const player = db.getPlayer(playerId);
  if (!player) return null;
  if (player.ambassadorChannelLink && player.ambassadorChatLink) {
    return {
      channelLink: player.ambassadorChannelLink,
      chatLink: player.ambassadorChatLink,
    };
  }
  return null;
}
