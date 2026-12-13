import { handleMcp } from "./mcp";
import type { Env } from "./types";

export { DiscordGateway, DiscordGatewayV2 } from "./gateway";

const GATEWAY_ID = "main";

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") {
      if (!env.POKE_API_KEY?.trim() || !env.MCP_BEARER_TOKEN?.trim()) {
        return new Response("required binding unavailable", { status: 503 });
      }
      try {
        const stub = env.GATEWAY.get(env.GATEWAY.idFromName(GATEWAY_ID));
        await stub.fetch("https://gateway.internal/ensure");
        const status = await stub.fetch("https://gateway.internal/status");
        const state = await status.json() as { connected?: boolean; ready?: boolean };
        if (!state.connected || !state.ready) {
          return new Response("gateway not ready", { status: 503 });
        }
      } catch (error) {
        console.error(JSON.stringify({ message: "Gateway health check failed", error: String(error) }));
        return new Response("gateway unavailable", { status: 503 });
      }
      return new Response("ok");
    }

    if (url.pathname === "/mcp") {
      const auth = req.headers.get("Authorization") ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!env.MCP_BEARER_TOKEN || !timingSafeEqual(token, env.MCP_BEARER_TOKEN)) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { "WWW-Authenticate": "Bearer" },
        });
      }
      return handleMcp(req, env);
    }

    return new Response("Not found", { status: 404 });
  },

  // Keeps the Gateway connection alive and reconnects it after drops.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const stub = env.GATEWAY.get(env.GATEWAY.idFromName(GATEWAY_ID));
    ctx.waitUntil(
      stub.fetch("https://gateway.internal/ensure").catch((error) => {
        console.error(JSON.stringify({ message: "Discord Gateway ensure failed", error: String(error) }));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
