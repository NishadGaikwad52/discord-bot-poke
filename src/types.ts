export interface Env {
  GATEWAY: DurableObjectNamespace;
  DISCORD_BOT_TOKEN: string;
  MCP_BEARER_TOKEN: string;
  POKE_API_KEY?: string;
  /** @deprecated Legacy ingest fallback, used only when POKE_API_KEY is unset. */
  POKE_INGEST_URL?: string;
  /** @deprecated Legacy ingest fallback, used only when POKE_API_KEY is unset. */
  POKE_INGEST_TOKEN?: string;
}
