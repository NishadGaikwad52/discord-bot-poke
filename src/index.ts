import { handleMcp } from "./mcp";
import type { Env } from "./types";

export { DiscordGateway } from "./gateway";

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
    ctx.waitUntil(stub.fetch("https://gateway.internal/ensure"));
  },
} satisfies ExportedHandler<Env>;
