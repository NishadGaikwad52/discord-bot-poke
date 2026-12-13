import { DurableObject } from "cloudflare:workers";
import { INTENTS, shouldTrigger, type MessageEvent } from "./filter";
import type { Env } from "./types";

const GATEWAY_URL = "https://gateway.discord.gg/?v=10&encoding=json";
const TARGET_CHANNEL_ID = "1577031438895677520";
const MAX_STORED = 50;
const POKE_REQUEST_TIMEOUT_MS = 10_000;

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
      void this.onMessage(e.data as string).catch((error) => {
        console.error(JSON.stringify({ message: "Discord Gateway message handling failed", error: String(error) }));
      });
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
      console.log(JSON.stringify({ message: "Discord Gateway ready", bot_id: this.botId }));
      return;
    }
    if (type === "MESSAGE_CREATE") {
      if (data.channel_id !== TARGET_CHANNEL_ID) return;
      if (!shouldTrigger(data as MessageEvent, this.botId)) return;
      console.log(JSON.stringify({ message: "Discord mention accepted", message_id: data.id, channel_id: data.channel_id }));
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

  private async notifyPoke(m: MessageEvent): Promise<void> {
    const url = this.env.POKE_INGEST_URL?.trim();
    const token = this.env.POKE_INGEST_TOKEN?.trim();
    if (!url || !token) {
      console.error(JSON.stringify({
        message: "Poke ingest is not configured",
        has_url: Boolean(url),
        has_token: Boolean(token),
      }));
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), POKE_REQUEST_TIMEOUT_MS);
    try {
      const payload = {
        event: "discord_mention",
        message_id: String(m.id),
        channel_id: String(m.channel_id),
        content: String(m.content ?? ""),
        author: { username: String(m.author?.username ?? "unknown") },
      };
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const responseText = (await res.text()).slice(0, 500);
      if (!res.ok) {
        console.error(JSON.stringify({ message: "Poke ingest failed", status: res.status, response: responseText }));
        return;
      }
      console.log(JSON.stringify({ message: "Poke ingest delivered", message_id: m.id, status: res.status }));
    } catch (error) {
      console.error(JSON.stringify({ message: "Poke ingest request error", error: String(error) }));
    } finally {
      clearTimeout(timeout);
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
