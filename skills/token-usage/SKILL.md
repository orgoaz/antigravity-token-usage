---
name: token-usage
description: >-
  Open the interactive Token Usage dashboard and report local Antigravity token
  usage broken down by model (uncached input, cache reads, cache hit rate,
  output, and total tokens). Use when the user asks about their token usage,
  model consumption, or cache efficiency.
---

# Token Usage

Use the `open_token_usage` MCP tool provided by this plugin to inspect local Antigravity token usage across all models and open the interactive dashboard in the side pane.

## Parameters

- `range`: `"all"` (default), `"today"`, `"7d"`, or `"30d"`
- `excludeSubagents`: `true` to omit child/subagent runs, `false` (default) to include them

## Steps

1. Call `open_token_usage` with the requested `range` and `excludeSubagents` options (or `{}` for all-time usage).
2. Summarize the returned per-model table concisely for the user, noting that they can filter by date range, toggle subagents, sort columns, and refresh live directly inside the **Token Usage** side pane.
