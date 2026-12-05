import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const uiDir = path.join(__dirname, "ui");
const serverDir = path.join(__dirname, "server");
fs.mkdirSync(uiDir, { recursive: true });
fs.mkdirSync(serverDir, { recursive: true });

// 1. Bundle the MCP App UI into a single self-contained HTML file
const uiResult = await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "app.ts")],
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2022"],
  write: false,
});

const uiJs = uiResult.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
const template = fs.readFileSync(path.join(__dirname, "src", "template.html"), "utf8");
const finalHtml = template.replace("/* __APP_BUNDLE__ */", () => uiJs);
const htmlOut = path.join(uiDir, "app.html");
fs.writeFileSync(htmlOut, finalHtml, "utf8");
console.log(`Built ui/app.html (${(Buffer.byteLength(finalHtml) / 1024).toFixed(1)} KiB)`);

// 2. Bundle the MCP Server into a single self-contained ESM file
const serverOut = path.join(serverDir, "index.mjs");
await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "server.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: ["node20"],
  external: ["node:sqlite"],
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  outfile: serverOut,
});
const serverSize = fs.statSync(serverOut).size;
console.log(`Built server/index.mjs (${(serverSize / 1024).toFixed(1)} KiB)`);
