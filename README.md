# discord-bot-poke

Discord Gateway bot on Cloudflare Workers (Durable Object) with an MCP endpoint for Poke.

## Setup

```powershell
npm install
wrangler login
wrangler secret put DISCORD_BOT_TOKEN
wrangler secret put MCP_BEARER_TOKEN
```

Generate the MCP token:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Deploy

```powershell
npm run typecheck
npm run deploy
```

Then open `https://discord-bot-poke.<your-subdomain>.workers.dev/health`. The cron starts the Gateway within a minute. You can also trigger it immediately from the Cloudflare dashboard.

## Poke

- URL: `https://discord-bot-poke.<your-subdomain>.workers.dev/mcp`
- Header: `Authorization: Bearer <MCP_BEARER_TOKEN>`

## Discord

- Message Content Intent enabled
- Bot invited with `bot` scope and View Channels, Send Messages, Read Message History, Embed Links
