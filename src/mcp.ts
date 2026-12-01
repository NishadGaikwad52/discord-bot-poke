import { discord } from "./discord";
import type { Env } from "./types";

const PROTOCOL_VERSION = "2025-03-26";
const SNOWFLAKE = /^\d{17,20}$/;

const TOOLS = [
  {
    name: "send_message",
    description: "Send a message to a Discord channel or DM channel.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Discord channel snowflake ID" },
        content: { type: "string", maxLength: 2000 },
      },
      required: ["channel_id", "content"],
    },
  },
  {
    name: "read_recent_messages",
    description: "Read recent messages from a channel, newest first.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
      required: ["channel_id"],
    },
  },
  {
    name: "get_channel_info",
    description: "Get metadata for a Discord channel.",
    inputSchema: {
      type: "object",
      properties: { channel_id: { type: "string" } },
      required: ["channel_id"],
    },
  },
  {
    name: "get_mentions",
    description: "Return recent messages that @mentioned the bot or DMed it.",
    inputSchema: { type: "object", properties: {} },
  },
];

class RpcError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: any;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }

  let msg: RpcRequest;
  try {
    msg = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }

  // Notifications carry no id and expect no response body.
  if (msg.id === undefined) return new Response(null, { status: 202 });

  try {
    const result = await dispatch(msg.method, msg.params ?? {}, env);
    return json({ jsonrpc: "2.0", id: msg.id, result });
  } catch (e) {
    const code = e instanceof RpcError ? e.code : -32000;
    const message = e instanceof Error ? e.message : "Unknown error";
    return json({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  }
}

async function dispatch(method: string, params: any, env: Env): Promise<unknown> {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "discord-bot-poke", version: "1.0.0" },
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: TOOLS };
    case "tools/call":
      return callTool(params.name, params.arguments ?? {}, env);
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

function requireChannelId(args: Record<string, unknown>): string {
  const id = args.channel_id;
  if (typeof id !== "string" || !SNOWFLAKE.test(id)) {
    throw new Error("channel_id must be a Discord snowflake (17–20 digits)");
  }
  return id;
}

async function callTool(name: string, args: Record<string, any>, env: Env) {
  try {
    let data: unknown;
    switch (name) {
      case "send_message": {
        const channelId = requireChannelId(args);
        const content = String(args.content ?? "");
        if (!content || content.length > 2000) throw new Error("content must be 1–2000 characters");
        data = await discord.sendMessage(env.DISCORD_BOT_TOKEN, channelId, content);
        break;
      }
      case "read_recent_messages": {
        const channelId = requireChannelId(args);
        const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 100);
        data = await discord.readMessages(env.DISCORD_BOT_TOKEN, channelId, limit);
        break;
      }
      case "get_channel_info": {
        const channelId = requireChannelId(args);
        data = await discord.getChannel(env.DISCORD_BOT_TOKEN, channelId);
        break;
      }
      case "get_mentions": {
        const stub = env.GATEWAY.get(env.GATEWAY.idFromName("main"));
        const res = await stub.fetch("https://gateway.internal/mentions");
        data = await res.json();
        break;
      }
      default:
        throw new RpcError(-32602, `Unknown tool: ${name}`);
    }
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  } catch (e) {
    if (e instanceof RpcError) throw e;
    const message = e instanceof Error ? e.message : "Tool failed";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}
