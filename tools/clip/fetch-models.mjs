#!/usr/bin/env node
// Download the pinned MobileCLIP S0 files into PXD_CLIP_MODELS (default ~/wo/pxd-images/models),
// verifying byte length and SHA-256 when pinned in src/model/clip/manifest.js.
// Not part of the extension bundle.

import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CLIP_FILES, ORT_ASYNCIFY_FILES, ORT_BASE, joinUrl } from "../../src/model/clip/manifest.js";

const thisFile = fileURLToPath(import.meta.url);

export function defaultModelsDir() {
  return resolve(process.env.PXD_CLIP_MODELS || resolve(homedir(), "wo/pxd-images/models"));
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function existingValid(path, spec) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size !== spec.bytes) return null;
    const buf = await readFile(path);
    const hash = sha256(buf);
    if (spec.sha256 && hash !== spec.sha256) return null;
    return { bytes: buf.length, sha256: hash, cached: true };
  } catch {
    return null;
  }
}

export async function fetchClipModels({ dir = defaultModelsDir(), verify = true, includeOrt = true, log = (s) => process.stdout.write(`${s}\n`) } = {}) {
  await mkdir(dir, { recursive: true });
  const results = {};
  const entries = [
    ...Object.entries(CLIP_FILES).map(([name, spec]) => [name, spec]),
    ...(includeOrt
      ? [
          ["ortAsyncifyMjs", { ...ORT_ASYNCIFY_FILES.wasmMjs, url: joinUrl(ORT_BASE, ORT_ASYNCIFY_FILES.wasmMjs.file) }],
          ["ortAsyncifyWasm", { ...ORT_ASYNCIFY_FILES.wasm, url: joinUrl(ORT_BASE, ORT_ASYNCIFY_FILES.wasm.file) }],
        ]
      : []),
  ];
  for (const [name, spec] of entries) {
    const outPath = resolve(dir, spec.file);
    const hit = await existingValid(outPath, spec);
    if (hit) {
      log(`[cached] ${name} (${spec.file}): ${hit.bytes} bytes  sha256=${hit.sha256}`);
      results[name] = { path: outPath, ...hit };
      continue;
    }
    log(`[fetch]  ${name} <- ${spec.url}`);
    const res = await fetch(spec.url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Failed to fetch ${spec.url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const hash = sha256(buf);
    if (verify && spec.bytes && buf.length !== spec.bytes) {
      throw new Error(`Byte length mismatch for ${spec.file}: got ${buf.length}, expected ${spec.bytes}`);
    }
    if (verify && spec.sha256 && hash !== spec.sha256) {
      throw new Error(`SHA-256 mismatch for ${spec.file}: got ${hash}, expected ${spec.sha256}`);
    }
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, buf);
    log(`[saved]  ${name} (${spec.file}): ${buf.length} bytes  sha256=${hash}`);
    results[name] = { path: outPath, bytes: buf.length, sha256: hash, cached: false };
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  const noVerify = process.argv.includes("--no-verify");
  await fetchClipModels({ verify: !noVerify });
}
