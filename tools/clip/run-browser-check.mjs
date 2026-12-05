#!/usr/bin/env node
// Serves tools/clip/browser-check.html and runs it in headless Chrome with real CDN + Hugging Face downloads.
// Usage:
//   node tools/clip/run-browser-check.mjs [--serve-only] [--compare] [--text-webgpu] [--vision-wasm] [--profile <dir>]

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const thisFile = fileURLToPath(import.meta.url);
const repoRoot = resolve(dirname(thisFile), "../..");
const fixturesDir = resolve(process.env.PXD_CLIP_FIXTURES || resolve(homedir(), "wo/pxd-images/fixtures"));

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

function findChrome() {
  for (const p of CHROME_PATHS) if (existsSync(p)) return p;
  return null;
}

function readArg(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
}

const serveOnly = process.argv.includes("--serve-only");
const compare = process.argv.includes("--compare");
const textWebGpu = process.argv.includes("--text-webgpu");
const visionWasm = process.argv.includes("--vision-wasm");
const explicitProfile = readArg("--profile");
const explicitPort = Number(readArg("--port") || 0);

let resolveResult = null;
const resultPromise = new Promise((r) => { resolveResult = r; });

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/result") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      resolveResult(body);
      return;
    }

    let filePath = null;
    if (url.pathname === "/" || url.pathname === "/browser-check.html") {
      filePath = resolve(repoRoot, "tools/clip/browser-check.html");
    } else if (url.pathname.startsWith("/fixtures/")) {
      const name = url.pathname.slice("/fixtures/".length);
      if (name.includes("..") || name.includes("/")) { res.writeHead(400); res.end(); return; }
      filePath = resolve(fixturesDir, name);
    } else if (url.pathname.startsWith("/src/") || url.pathname.startsWith("/deploy/")) {
      const candidate = resolve(repoRoot, url.pathname.slice(1));
      if (!candidate.startsWith(repoRoot + "/")) { res.writeHead(403); res.end(); return; }
      filePath = candidate;
    }

    if (!filePath || !existsSync(filePath)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const buf = await readFile(filePath);
    res.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
    res.end(buf);
  } catch (error) {
    res.writeHead(500);
    res.end(String(error));
  }
});

await new Promise((r) => server.listen(explicitPort, "127.0.0.1", r));
const { port } = server.address();
const query = new URLSearchParams();
if (compare) query.set("compare", "1");
if (textWebGpu) query.set("textWebGpu", "1");
if (visionWasm) query.set("visionWebGpu", "0");
const qs = query.toString() ? `?${query}` : "";
const targetUrl = `http://127.0.0.1:${port}/${qs}`;

if (serveOnly) {
  process.stdout.write(`Serving browser check at ${targetUrl}\nPress Ctrl-C to stop.\n`);
  await new Promise(() => {});
}

const chrome = findChrome();
if (!chrome) {
  server.close();
  process.stderr.write("Chrome not found. Run with --serve-only and open the printed URL in Chrome.\n");
  process.exit(2);
}

const tempProfile = explicitProfile ? null : await mkdtemp(resolve(tmpdir(), "pxd-clip-chrome-"));
const profileDir = explicitProfile || tempProfile;

const chromeArgs = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--enable-unsafe-webgpu",
  ...(process.platform === "darwin" ? ["--use-gl=angle", "--use-angle=metal"] : []),
  `--user-data-dir=${profileDir}`,
  targetUrl,
];

const child = spawn(chrome, chromeArgs, { stdio: ["ignore", "pipe", "pipe"] });

let stderrBuf = "";
child.stderr.on("data", (d) => { stderrBuf += d.toString("utf8"); });

const timeout = setTimeout(() => {
  resolveResult({ ok: false, error: `Timed out after 180s waiting for browser-check.html\n${stderrBuf.slice(-1500)}` });
}, 180_000);

const result = await resultPromise;
clearTimeout(timeout);
const exitPromise = new Promise((r) => child.once("close", r));
try { child.kill("SIGTERM"); } catch { /* ignore */ }
await Promise.race([exitPromise, new Promise((r) => setTimeout(r, 3000))]);
server.close();
if (tempProfile) {
  try { await rm(tempProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
}

process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (!result?.ok) process.exit(1);
