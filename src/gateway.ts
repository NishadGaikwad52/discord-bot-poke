import { DurableObject } from "cloudflare:workers";
import { INTENTS, shouldTrigger, type MessageEvent } from "./filter";
import type { Env } from "./types";

const GATEWAY_URL = "https://gateway.discord.gg/?v=10&encoding=json";
const POKE_INBOUND_API_URL = "https://poke.com/api/v1/inbound/api-message";
const MAX_STORED = 50;

// Gateway opcodes
const OP_DISPATCH = 0;
const OP_HEARTBEAT = 1;
const OP_IDENTIFY = 2;
const OP_RECONNECT = 7;
const OP_INVALID_SESSION = 9;
const OP_HELLO = 10;
const OP_HEARTBEAT_ACK = 11;

export class DiscordGateway extends DurableObject<Env> {
  private ws: WebSocket | null = null;
  private botId = "";
  private seq: number | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/ensure") {
      await this.ensureConnected();
      return new Response("ok");
    }

    if (pathname === "/mentions") {
      const list = (await this.ctx.storage.get<MessageEvent[]>("mentions")) ?? [];
      return Response.json(list);
    }

    return new Response("Not found", { status: 404 });
  }

  private async ensureConnected(): Promise<void> {
    if (this.ws) return;

    const res = await fetch(GATEWAY_URL, { headers: { Upgrade: "websocket" } });
    const ws = res.webSocket;
    if (!ws) throw new Error("Gateway WebSocket upgrade failed");

    ws.accept();
    this.ws = ws;
    ws.addEventListener("message", (e) => {
      void this.onMessage(e.data as string);
    });
    ws.addEventListener("close", () => this.cleanup());
    ws.addEventListener("error", () => this.cleanup());
  }

  private async onMessage(raw: string): Promise<void> {
    const payload = JSON.parse(raw);
    if (typeof payload.s === "number") this.seq = payload.s;

    switch (payload.op) {
      case OP_HELLO:
        this.startHeartbeat(payload.d.heartbeat_interval);
        this.identify();
        break;
      case OP_HEARTBEAT:
        this.send({ op: OP_HEARTBEAT, d: this.seq });
        break;
      case OP_HEARTBEAT_ACK:
        break;
      case OP_RECONNECT:
      case OP_INVALID_SESSION:
        this.ws?.close(4000, "reconnect requested");
        break;
      case OP_DISPATCH:
        await this.onDispatch(payload.t, payload.d);
        break;
    }
  }

  private async onDispatch(type: string, data: any): Promise<void> {
    if (type === "READY") {
      this.botId = data.user.id;
      return;
    }
    if (type === "MESSAGE_CREATE") {
      if (!shouldTrigger(data as MessageEvent, this.botId)) return;
      await this.record(data as MessageEvent);
    }
  }

  private async record(m: MessageEvent): Promise<void> {
    const list = (await this.ctx.storage.get<MessageEvent[]>("mentions")) ?? [];
    if (list.some((x) => x.id === m.id)) return;
    list.push(m);
    if (list.length > MAX_STORED) list.splice(0, list.length - MAX_STORED);
    await this.ctx.storage.put("mentions", list);
    await this.notifyPoke(m);
  }

  private buildMessage(m: MessageEvent): string {
    const author = m.author?.global_name ?? m.author?.username ?? "unknown";
    return [
      "You are receiving a Discord mention. Cipher represents Nishad on Discord, so reply on his behalf.",
      "Answer the message directly by calling the discord-bot MCP send_message tool with the channel_id below.",
      "",
      `channel_id: ${m.channel_id}`,
      `guild_id: ${m.guild_id ?? "none"}`,
      `message_id: ${m.id}`,
      `author: ${author} (id: ${m.author?.id ?? "unknown"})`,
      `timestamp: ${m.timestamp}`,
      `message: ${m.content}`,
    ].join("\n");
  }

  private async notifyPoke(m: MessageEvent): Promise<void> {
    const apiKey = this.env.POKE_API_KEY;
    const legacyUrl = this.env.POKE_INGEST_URL;

    if (apiKey) {
      try {
        const res = await fetch(POKE_INBOUND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ message: this.buildMessage(m) }),
        });
        if (!res.ok) console.error("Poke inbound API failed", res.status);
      } catch (e) {
        console.error("Poke inbound API error", e);
      }
      return;
    }

    // Legacy fallback: used only when POKE_API_KEY is not configured.
    if (!legacyUrl) return;
    try {
      const res = await fetch(legacyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.env.POKE_INGEST_TOKEN ? { Authorization: `Bearer ${this.env.POKE_INGEST_TOKEN}` } : {}),
        },
        body: JSON.stringify({
          event: "discord_mention",
          message_id: m.id,
          channel_id: m.channel_id,
          guild_id: m.guild_id ?? null,
          content: m.content,
          author: m.author,
          timestamp: m.timestamp,
        }),
      });
      if (!res.ok) console.error("Poke ingest failed", res.status);
    } catch (e) {
      console.error("Poke ingest error", e);
    }
  }

  private identify(): void {
    this.send({
      op: OP_IDENTIFY,
      d: {
        token: this.env.DISCORD_BOT_TOKEN,
        intents: INTENTS,
        properties: { os: "cloudflare", browser: "discord-bot-poke", device: "discord-bot-poke" },
      },
    });
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => this.send({ op: OP_HEARTBEAT, d: this.seq }), intervalMs);
  }

  private send(obj: unknown): void {
    this.ws?.send(JSON.stringify(obj));
  }

  private cleanup(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.ws = null;
    this.seq = null;
  }
}
