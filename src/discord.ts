const API = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://github.com/NishadGaikwad52/discord-bot-poke, 1.0.0)";

export class DiscordError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    throw new DiscordError(res.status, `Discord ${method} ${path} failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export const discord = {
  sendMessage: (token: string, channelId: string, content: string) =>
    call<unknown>(token, "POST", `/channels/${channelId}/messages`, { content }),

  readMessages: (token: string, channelId: string, limit: number) =>
    call<unknown[]>(token, "GET", `/channels/${channelId}/messages?limit=${limit}`),

  getChannel: (token: string, channelId: string) =>
    call<unknown>(token, "GET", `/channels/${channelId}`),
};
