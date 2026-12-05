# Token Usage — Antigravity Plugin

An interactive [Google Antigravity](https://antigravity.google) MCP App plugin that displays your local token usage and prompt-cache efficiency across every model directly in the Antigravity side pane (`+` menu → **Token Usage**) and full-page left sidebar (**Token Usage**).

## Features

- **Per-model stacked bars**: Compare **Cache Read**, **Uncached Input**, and **Output** tokens across every model dynamically discovered in your transcripts.
- **KPI overview cards**: Total Tokens, Cache Hit Rate, Model Calls, and Output Tokens at a glance.
- **Interactive panel controls**: Filter by **All Time**, **Today**, **7d**, or **30d**, include/exclude child **Subagents**, click a model bar to filter breakdowns, and **Refresh** live without sending a chat message.
- **Detailed views**: Sortable **Models** table, **Conversations** breakdown (enriched with conversation titles and subagent badges), and **Daily** breakdown.
- **Native theming**: Automatically syncs with Antigravity's light and dark themes via MCP Apps host style variables.
- **Bundled `/token-usage` skill**: Ask the agent for your token usage or run `/token-usage` to open the panel and summarize results in chat.

## Installation

### Via Antigravity CLI

```bash
agy plugin install https://github.com/orgoaz/antigravity-token-usage
```

### Manual Installation

Clone this repository into your global Antigravity plugins directory:

```bash
git clone https://github.com/orgoaz/antigravity-token-usage ~/.gemini/config/plugins/token-usage
```

Antigravity discovers plugins in `~/.gemini/config/plugins/` automatically (no restart required).

## Opening the Panel

- **Side pane**: Click **`+`** in the Antigravity side pane and select **Token Usage**.
- **Left sidebar**: Open **Token Usage** from the left sidebar for a full-page dashboard.
- **From chat**: Ask *"Open the Token Usage panel"* or invoke `/token-usage`.

## Privacy & Security

- **100% local & read-only**: Reads only your local Antigravity transcripts (`~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`) and, when available on Node 22.5+, opens `~/.gemini/antigravity/conversation_summaries.db` in read-only mode to display conversation titles.
- **Zero network requests**: Makes no outbound HTTP/WebSocket calls and runs the UI inside Antigravity's default `default-src 'none'` sandboxed iframe CSP.
- **Zero external runtime dependencies**: `server/index.mjs` and `ui/app.html` are prebuilt self-contained bundles — only Node.js (v20+, v22.5+ recommended for conversation titles) is required.

## Building from Source & Testing

```bash
npm install
npm run build
npm test
```

- `npm run build` rebuilds `ui/app.html` (from `src/app.ts` + `src/template.html`) and `server/index.mjs` (from `src/server.ts`) using `esbuild`.
- `npm test` runs `test/smoke.mjs`, an end-to-end stdio MCP test against isolated fixture transcripts.

## License

[MIT](./LICENSE)
