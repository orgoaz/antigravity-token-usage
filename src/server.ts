import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = "ui://token-usage/app.html";
const DEFAULT_HTML_PATH = path.resolve(__dirname, "..", "ui", "app.html");
const DEFAULT_APP_DATA_DIR = path.join(os.homedir(), ".gemini", "antigravity");

type RangeKey = "all" | "today" | "7d" | "30d";

interface ConvMeta {
  title: string;
  parentConversationId: string;
  agentName: string;
}

interface Bucket {
  calls: number;
  conversations: Set<string>;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  lastActivity: string;
}

function makeBucket(): Bucket {
  return {
    calls: 0,
    conversations: new Set(),
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    lastActivity: "",
  };
}

function addRecord(
  bucket: Bucket,
  convId: string,
  inputTokens: number,
  cacheReadTokens: number,
  outputTokens: number,
  createdAt: string
) {
  bucket.calls += 1;
  bucket.conversations.add(convId);
  bucket.inputTokens += inputTokens;
  bucket.cacheReadTokens += cacheReadTokens;
  bucket.outputTokens += outputTokens;
  if (createdAt && createdAt > bucket.lastActivity) {
    bucket.lastActivity = createdAt;
  }
}

function finalizeBucket(bucket: Bucket) {
  const totalInputTokens = bucket.inputTokens + bucket.cacheReadTokens;
  const totalTokens = totalInputTokens + bucket.outputTokens;
  const cacheHitPct =
    totalInputTokens > 0
      ? Math.round((bucket.cacheReadTokens / totalInputTokens) * 1000) / 10
      : 0;
  return {
    calls: bucket.calls,
    conversations: bucket.conversations.size,
    inputTokens: bucket.inputTokens,
    cacheReadTokens: bucket.cacheReadTokens,
    totalInputTokens,
    cacheHitPct,
    outputTokens: bucket.outputTokens,
    totalTokens,
  };
}

function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function rangeBounds(range: RangeKey): { since: string | null; until: string | null } {
  if (range === "all") return { since: null, until: null };
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "today") {
    const key = localDateKey(today);
    return { since: key, until: key };
  }
  const days = range === "7d" ? 7 : 30;
  const start = new Date(today);
  start.setDate(start.getDate() - (days - 1));
  return { since: localDateKey(start), until: localDateKey(today) };
}

async function loadConversationMetadata(appDataDir: string): Promise<Map<string, ConvMeta>> {
  const map = new Map<string, ConvMeta>();
  const dbPath = path.join(appDataDir, "conversation_summaries.db");
  if (!fs.existsSync(dbPath)) return map;
  try {
    const sqlite = await import("node:sqlite");
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const stmt = db.prepare(
        "SELECT conversation_id, title, parent_conversation_id, agent_name FROM conversation_summaries"
      );
      const rows = stmt.all() as Array<{
        conversation_id: string;
        title?: string;
        parent_conversation_id?: string;
        agent_name?: string;
      }>;
      for (const row of rows) {
        map.set(row.conversation_id, {
          title: row.title || "",
          parentConversationId: row.parent_conversation_id || "",
          agentName: row.agent_name || "",
        });
      }
    } finally {
      db.close();
    }
  } catch {
    // Metadata enrichment is optional; continue seamlessly if unavailable
  }
  return map;
}

async function computeTokenUsage(options: {
  range?: RangeKey;
  excludeSubagents?: boolean;
  appDataDir?: string;
}) {
  const range: RangeKey = options.range ?? "all";
  const excludeSubagents = Boolean(options.excludeSubagents);
  const appDataDir = options.appDataDir || process.env.ANTIGRAVITY_APP_DATA_DIR || DEFAULT_APP_DATA_DIR;
  const brainDir = path.join(appDataDir, "brain");

  const { since, until } = rangeBounds(range);
  const meta = await loadConversationMetadata(appDataDir);

  const byModel = new Map<string, Bucket>();
  const byDay = new Map<string, { date: string; model: string; bucket: Bucket }>();
  const byConv = new Map<string, { conversationId: string; model: string; bucket: Bucket }>();
  const overall = makeBucket();

  let transcriptsScanned = 0;
  let parseErrors = 0;

  if (fs.existsSync(brainDir)) {
    const entries = fs.readdirSync(brainDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const convId = entry.name;
      const info = meta.get(convId);
      if (excludeSubagents && info?.parentConversationId) continue;

      const transcriptPath = path.join(
        brainDir,
        convId,
        ".system_generated",
        "logs",
        "transcript.jsonl"
      );
      if (!fs.existsSync(transcriptPath)) continue;
      transcriptsScanned += 1;

      const raw = fs.readFileSync(transcriptPath, "utf8");
      const lines = raw.split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let rec: Record<string, unknown>;
        try {
          rec = JSON.parse(trimmed);
        } catch {
          parseErrors += 1;
          continue;
        }
        if (
          !("input_tokens" in rec) &&
          !("cache_read_tokens" in rec) &&
          !("output_tokens" in rec)
        ) {
          continue;
        }

        const createdAt = typeof rec.created_at === "string" ? rec.created_at : "";
        let dayKey = "unknown";
        if (createdAt) {
          const parsed = new Date(createdAt);
          if (!Number.isNaN(parsed.getTime())) {
            dayKey = localDateKey(parsed);
          }
        }
        if (since && (dayKey === "unknown" || dayKey < since)) continue;
        if (until && (dayKey === "unknown" || dayKey > until)) continue;

        const model =
          typeof rec.model === "string" && rec.model.trim() ? rec.model.trim() : "unknown";
        const inTok = Number(rec.input_tokens) || 0;
        const cacheTok = Number(rec.cache_read_tokens) || 0;
        const outTok = Number(rec.output_tokens) || 0;

        let mb = byModel.get(model);
        if (!mb) {
          mb = makeBucket();
          byModel.set(model, mb);
        }
        addRecord(mb, convId, inTok, cacheTok, outTok, createdAt);
        addRecord(overall, convId, inTok, cacheTok, outTok, createdAt);

        const dmKey = `${dayKey}\u0000${model}`;
        let dbEntry = byDay.get(dmKey);
        if (!dbEntry) {
          dbEntry = { date: dayKey, model, bucket: makeBucket() };
          byDay.set(dmKey, dbEntry);
        }
        addRecord(dbEntry.bucket, convId, inTok, cacheTok, outTok, createdAt);

        const cmKey = `${convId}\u0000${model}`;
        let cbEntry = byConv.get(cmKey);
        if (!cbEntry) {
          cbEntry = { conversationId: convId, model, bucket: makeBucket() };
          byConv.set(cmKey, cbEntry);
        }
        addRecord(cbEntry.bucket, convId, inTok, cacheTok, outTok, createdAt);
      }
    }
  }

  const total = finalizeBucket(overall);

  const byModelList = Array.from(byModel.entries())
    .map(([model, bucket]) => {
      const stats = finalizeBucket(bucket);
      const sharePct =
        total.totalTokens > 0
          ? Math.round((stats.totalTokens / total.totalTokens) * 1000) / 10
          : 0;
      return { model, ...stats, sharePct };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const byDayList = Array.from(byDay.values())
    .map(({ date, model, bucket }) => ({
      date,
      model,
      ...finalizeBucket(bucket),
    }))
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.totalTokens - a.totalTokens;
    });

  const byConversationList = Array.from(byConv.values())
    .map(({ conversationId, model, bucket }) => {
      const info = meta.get(conversationId);
      const parentId = info?.parentConversationId || "";
      const parentTitle = parentId ? meta.get(parentId)?.title || "" : "";
      const stats = finalizeBucket(bucket);
      return {
        conversationId,
        title: info?.title || "",
        parentConversationId: parentId,
        parentTitle,
        agentName: info?.agentName || "",
        model,
        calls: stats.calls,
        inputTokens: stats.inputTokens,
        cacheReadTokens: stats.cacheReadTokens,
        totalInputTokens: stats.totalInputTokens,
        cacheHitPct: stats.cacheHitPct,
        outputTokens: stats.outputTokens,
        totalTokens: stats.totalTokens,
        lastActivity: bucket.lastActivity,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, 100);

  return {
    generatedAt: new Date().toISOString(),
    filters: { range, since, until, excludeSubagents },
    transcriptsScanned,
    parseErrors,
    total,
    byModel: byModelList,
    byDay: byDayList,
    byConversation: byConversationList,
  };
}

function formatSummaryText(payload: Awaited<ReturnType<typeof computeTokenUsage>>): string {
  if (payload.byModel.length === 0) {
    return `No token usage found (range=${payload.filters.range}, transcripts scanned=${payload.transcriptsScanned}).`;
  }
  const lines = [
    `Token Usage by Model (range: ${payload.filters.range}, ${payload.transcriptsScanned} transcripts):`,
    "| Model | Calls | Uncached In | Cache Read | Cache Hit | Output | Total Tokens |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const m of payload.byModel) {
    lines.push(
      `| ${m.model} | ${m.calls.toLocaleString()} | ${m.inputTokens.toLocaleString()} | ${m.cacheReadTokens.toLocaleString()} | ${m.cacheHitPct.toFixed(1)}% | ${m.outputTokens.toLocaleString()} | ${m.totalTokens.toLocaleString()} |`
    );
  }
  const t = payload.total;
  lines.push(
    `| **Total** | **${t.calls.toLocaleString()}** | **${t.inputTokens.toLocaleString()}** | **${t.cacheReadTokens.toLocaleString()}** | **${t.cacheHitPct.toFixed(1)}%** | **${t.outputTokens.toLocaleString()}** | **${t.totalTokens.toLocaleString()}** |`
  );
  return lines.join("\n");
}

function readAppHtml(): string {
  const htmlPath = process.env.TOKEN_USAGE_APP_HTML || DEFAULT_HTML_PATH;
  return fs.readFileSync(htmlPath, "utf8");
}

const server = new McpServer({
  name: "token-usage",
  version: "1.0.0",
});

const queryInputSchema = {
  range: z
    .enum(["all", "today", "7d", "30d"])
    .optional()
    .describe("Time range filter: all (default), today, 7d, or 30d."),
  excludeSubagents: z
    .boolean()
    .optional()
    .describe("When true, exclude child/subagent conversations."),
};

registerAppTool(
  server,
  "open_token_usage",
  {
    title: "Token Usage",
    description:
      "Open the interactive Token Usage by Model dashboard in the Antigravity side pane or sidebar and summarize local token usage per model.",
    inputSchema: queryInputSchema,
    _meta: {
      ui: { resourceUri: APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Token Usage" },
          { type: "global", title: "Token Usage" },
        ],
      },
    },
  },
  async (args) => {
    const payload = await computeTokenUsage({
      range: args?.range,
      excludeSubagents: args?.excludeSubagents,
    });
    return {
      content: [{ type: "text", text: formatSummaryText(payload) }],
      structuredContent: payload,
    };
  }
);

registerAppTool(
  server,
  "get_token_usage",
  {
    title: "Refresh Token Usage Data",
    description: "App-only tool to refresh and filter local token usage metrics.",
    inputSchema: queryInputSchema,
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  async (args) => {
    const payload = await computeTokenUsage({
      range: args?.range,
      excludeSubagents: args?.excludeSubagents,
    });
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: payload,
    };
  }
);

registerAppResource(
  server,
  "Token Usage App",
  APP_URI,
  {
    description: "Interactive Antigravity panel showing token usage for each model.",
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  })
);

const transport = new StdioServerTransport();
await server.connect(transport);
