// GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
export const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);

export interface MessageEvent {
  id: string;
  channel_id: string;
  guild_id?: string;
  content: string;
  timestamp: string;
  author: { id: string; username: string; bot?: boolean };
  mentions: { id: string }[];
}

/**
 * Triggers only on:
 *  - DMs (no guild_id), from humans
 *  - Guild messages that explicitly @mention the bot, from humans
 */
export function shouldTrigger(m: MessageEvent, botId: string): boolean {
  if (m.author.bot) return false;
  if (botId && m.author.id === botId) return false;
  if (!m.guild_id) return true;
  if (!botId) return false;

  return (
    m.mentions.some((u) => u.id === botId) ||
    m.content.includes(`<@${botId}>`) ||
    m.content.includes(`<@!${botId}>`)
  );
}
