import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

// Create an isolated fixture app-data directory
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-token-usage-test-"));
const convDir = path.join(tmpDir, "brain", "conv-fixture-001", ".system_generated", "logs");
fs.mkdirSync(convDir, { recursive: true });

const nowIso = new Date().toISOString();
const fixtureLines = [
  JSON.stringify({
    step_index: 1,
    type: "PLANNER_RESPONSE",
    created_at: nowIso,
    model: "model-alpha",
    input_tokens: 1000,
    cache_read_tokens: 0,
    output_tokens: 200,
  }),
  JSON.stringify({
    step_index: 2,
    type: "PLANNER_RESPONSE",
    created_at: nowIso,
    model: "model-alpha",
    input_tokens: 500,
    cache_read_tokens: 1000,
    output_tokens: 300,
  }),
  JSON.stringify({
    step_index: 3,
    type: "PLANNER_RESPONSE",
    created_at: "2020-01-01T12:00:00Z",
    model: "model-beta",
    input_tokens: 400,
    cache_read_tokens: 600,
    output_tokens: 100,
  }),
];
fs.writeFileSync(path.join(convDir, "transcript.jsonl"), fixtureLines.join("\n") + "\n", "utf8");

const child = spawn(process.execPath, [path.join(rootDir, "server", "index.mjs")], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, ANTIGRAVITY_APP_DATA_DIR: tmpDir },
});

let stderr = "";
child.stderr.on("data", (d) => {
  stderr += d.toString();
});

const pending = new Map();
let buf = "";
child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

function rpc(id, method, params = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 8000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

function notify(method, params = {}) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

try {
  const init = await rpc(1, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "1.0.0" },
  });
  assert.ok(init.result?.capabilities?.tools, "server must declare tools capability");
  assert.ok(init.result?.capabilities?.resources, "server must declare resources capability");
  notify("notifications/initialized");

  const toolsResp = await rpc(2, "tools/list");
  const tools = toolsResp.result?.tools || [];
  const openTool = tools.find((t) => t.name === "open_token_usage");
  const refreshTool = tools.find((t) => t.name === "get_token_usage");
  assert.ok(openTool, "open_token_usage must be registered");
  assert.ok(refreshTool, "get_token_usage must be registered");
  assert.equal(openTool._meta?.ui?.resourceUri, "ui://token-usage/app.html");
  assert.deepEqual(refreshTool._meta?.ui?.visibility, ["app"]);
  const entrypoints = openTool._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
  assert.equal(entrypoints.length, 2, "must expose aux_pane and global entrypoints");

  const resRead = await rpc(3, "resources/read", { uri: "ui://token-usage/app.html" });
  const item = resRead.result?.contents?.[0];
  assert.equal(item?.mimeType, "text/html;profile=mcp-app");
  assert.ok(item?.text && item.text.length > 1000, "bundled HTML must be non-empty");

  const allResp = await rpc(4, "tools/call", { name: "open_token_usage", arguments: {} });
  const sc = allResp.result?.structuredContent;
  assert.equal(sc.total.calls, 3);
  assert.equal(sc.total.inputTokens, 1900);
  assert.equal(sc.total.cacheReadTokens, 1600);
  assert.equal(sc.total.outputTokens, 600);
  assert.equal(sc.total.totalTokens, 4100);
  assert.equal(sc.byModel.length, 2);
  assert.equal(sc.byModel[0].model, "model-alpha");

  const todayResp = await rpc(5, "tools/call", {
    name: "get_token_usage",
    arguments: { range: "today" },
  });
  assert.equal(todayResp.result?.structuredContent?.total?.calls, 2);
  assert.equal(todayResp.result?.structuredContent?.byModel?.length, 1);

  assert.equal(stderr.trim(), "", `Unexpected stderr: ${stderr}`);
  console.log("All MCP smoke tests passed.");
} finally {
  child.kill();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
