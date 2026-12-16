import { build as esbuild, transform as esbuildTransform } from "esbuild";
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, readFile, readdir, realpath, rm, watch, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildPieces } from "./scripts/pieces.mjs";

const thisFile = fileURLToPath(import.meta.url);
const defaultRoot = dirname(thisFile);

const rejectRemoteImports = {
  name: "reject-remote-imports",
  setup(build) {
    build.onResolve({ filter: /^(?:https?:)?\/\// }, ({ path }) => ({
      errors: [{ text: `Remote import is not allowed in a self-contained Roam extension: ${path}` }],
    }));
  },
};

// The glue mentions anydoc_wasm_bg.wasm via import.meta.url. That URL is never fetched:
// init() receives the hashed bytes. Leaving the file external keeps the 6.7 MB wasm out of extension.js.
const anydocWasmExternal = {
  name: "anydoc-wasm-external",
  setup(build) {
    build.onResolve({ filter: /anydoc_wasm_bg\.wasm$/ }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

// Roam Depot flavour: the in-browser OCR and anydoc modules are swapped for stubs that return null.
// The match is on the file name only, so anydoc-to-parse.js and assets/anydoc/* are untouched.
const depotSwaps = {
  name: "depot-swaps",
  setup(build) {
    build.onResolve({ filter: /\/(anydoc|device-ocr|clip-web|image-vectors|build-flavor|lexicon-cache|piece-loader)\.js$/ }, async (args) => {
      if (!args.importer) return undefined;
      const importer = args.importer.split("\\").join("/");
      if (!importer.includes("/src/") || importer.includes("/src/host/depot/")) return undefined;
      const name = args.path.slice(args.path.lastIndexOf("/") + 1);
      return build.resolve(`./${name}`, { kind: args.kind, resolveDir: resolve(build.initialOptions.absWorkingDir, "src/host/depot") });
    });
  },
};

export function artifactBanner(version) {
  return `/* Plexus Diagram v${version} | MIT | generated; edit src/ */`;
}

// Shared by the extension build and scripts/size-report.mjs. Callers add
// metafile: true; they do not copy this option list.
export function bundleBuildOptions({
  rootDirectory = defaultRoot,
  entryPoint = "src/extension.js",
  banner = "",
  metafile = false,
  depot = false,
} = {}) {
  return {
    absWorkingDir: resolve(rootDirectory),
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    outfile: "extension.js",
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    charset: "utf8",
    legalComments: "none",
    minify: true,
    sourcemap: false,
    treeShaking: true,
    logLevel: "silent",
    plugins: depot ? [rejectRemoteImports, anydocWasmExternal, depotSwaps] : [rejectRemoteImports, anydocWasmExternal],
    banner: banner ? { js: banner } : undefined,
    metafile: Boolean(metafile),
  };
}

// The extension itself: minified, with rarely used code split into pieces (scripts/pieces.mjs).
export async function renderBundle({ rootDirectory = defaultRoot, banner = "", metafilePath, depot = false } = {}) {
  const rawCss = await readCss(rootDirectory);
  const { code: css } = await esbuildTransform(rawCss, { loader: "css", minify: true, charset: "utf8", legalComments: "none", logLevel: "silent" });
  const options = bundleBuildOptions({ rootDirectory, banner, depot });
  let out;
  if (depot) {
    const result = await esbuild({ ...options, metafile: true });
    const file = result.outputFiles.find((entry) => entry.path.endsWith("extension.js"));
    if (!file) throw new Error("esbuild did not emit extension.js");
    out = { javascript: file.text, css, metafile: result.metafile };
  } else {
    out = await buildPieces({ root: await realpath(resolve(rootDirectory)), options, css });
  }
  if (metafilePath) {
    const target = resolve(metafilePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(out.metafile)}\n`, "utf8");
  }
  return out;
}

export async function bundleEntry({
  rootDirectory = defaultRoot,
  entryPoint = "src/extension.js",
  banner = "",
  metafilePath,
  depot = false,
} = {}) {
  if (entryPoint === "src/extension.js") return (await renderBundle({ rootDirectory, banner, metafilePath, depot })).javascript;
  const result = await esbuild(bundleBuildOptions({
    rootDirectory,
    entryPoint,
    banner,
    metafile: Boolean(metafilePath),
    depot,
  }));
  const output = result.outputFiles.find((file) => file.path.endsWith("extension.js"));
  if (!output) throw new Error("esbuild did not emit extension.js");
  if (metafilePath) {
    if (!result.metafile) throw new Error("esbuild did not emit a metafile");
    const target = resolve(metafilePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(result.metafile)}\n`, "utf8");
  }
  return output.text;
}

// lexicon.js and words-from-ctc.js are plain text helpers the parse engine shares (ocr-lines.js); they carry no models or runtime.
const DEPOT_SHARED_OCR = /^src\/model\/ocr\/(?:lexicon|words-from-ctc)\.js$/;
const DEPOT_FORBIDDEN = /^(?:src\/host\/(?:anydoc|device-ocr|ocr-web|ocr-web-worker|ocr-ort|clip-web|clip-web-worker|clip-ort|image-vectors)\.js|src\/model\/(?:ocr|clip)\/|assets\/(?:anydoc|clip)\/)/;
const DEPOT_FORBIDDEN_TEXT = ["plexus-diagram-vectors"];

// The Depot bundle must not carry the OCR or anydoc code. Checked on the real inputs: the
// changelog text is bundled too, so a string search of extension.js would hit its words.
export async function depotForbiddenInputs(rootDirectory = defaultRoot, entryPoint = "src/extension.js") {
  const result = await esbuild({ ...bundleBuildOptions({ rootDirectory, entryPoint, metafile: true, depot: true }) });
  return Object.keys(result.metafile.inputs).filter((path) => DEPOT_FORBIDDEN.test(path) && !DEPOT_SHARED_OCR.test(path));
}

// Roam Depot flags extensions that evaluate code at run time, so the Depot bundle must not.
const DEPOT_EVAL = ["new Function", "eval("];

// Served by Pages as /helper/install.sh. The source lives beside the helper it installs.
const HELPER_INSTALLER = "tools/parse-helper/install.sh";

export async function readCss(rootDirectory = defaultRoot) {
  const root = resolve(rootDirectory);
  const parts = [await readFile(resolve(root, "src/extension.css"), "utf8")];
  let names = [];
  try {
    names = await readdir(resolve(root, "src/css"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  for (const name of names.filter((n) => n.endsWith(".css")).sort()) {
    parts.push(await readFile(resolve(root, "src/css", name), "utf8"));
  }
  try {
    parts.push(await readFile(resolve(root, "src/vendor/margin/kit/kit.css"), "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return parts.join("\n");
}

export async function syncChangelogText(rootDirectory = defaultRoot, { write = true } = {}) {
  const root = resolve(rootDirectory);
  const text = await readFile(resolve(root, "CHANGELOG.md"), "utf8");
  const out = `// Generated from CHANGELOG.md. build.mjs rewrites this file.\nexport const changelogText = () => ${JSON.stringify(text)};\n`;
  if (write) {
    const path = resolve(root, "src/changelog-text.js");
    let prev = "";
    try { prev = await readFile(path, "utf8"); } catch { /* first build */ }
    if (prev !== out) await writeFile(path, out, "utf8");
  }
  return out;
}

// The OCR worker is fetched from Pages and started from a blob URL, so the extension carries its
// SHA-256. The worker bundle does not import this file, so the hash is not circular.
export async function bundleOcrWorker(rootDirectory = defaultRoot) {
  const result = await esbuild({
    absWorkingDir: resolve(rootDirectory),
    entryPoints: ["src/host/ocr-web-worker.js"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    outfile: "ocr-worker.js",
    minify: false,
    legalComments: "none",
    logLevel: "silent",
    plugins: [rejectRemoteImports],
  });
  const output = result.outputFiles.find((file) => file.path.endsWith("ocr-worker.js"));
  if (!output) throw new Error("esbuild did not emit ocr-worker.js");
  return output.text;
}

export function ocrWorkerAssetSource(text) {
  const bytes = Buffer.from(text, "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return `// Generated from src/host/ocr-web-worker.js. build.mjs rewrites this file.\nexport const OCR_WORKER = ${JSON.stringify({ file: "ocr-worker.js", sha256, bytes: bytes.length })};\n`;
}

const OCR_WORKER_ASSET = "src/model/ocr/worker-asset.js";

export async function syncOcrWorkerAsset(rootDirectory = defaultRoot, { write = true } = {}) {
  const text = await bundleOcrWorker(rootDirectory);
  const out = ocrWorkerAssetSource(text);
  if (write) {
    const path = resolve(rootDirectory, OCR_WORKER_ASSET);
    let prev = "";
    try { prev = await readFile(path, "utf8"); } catch { /* first build */ }
    if (prev !== out) await writeFile(path, out, "utf8");
  }
  return text;
}

// The CLIP worker is fetched from Pages and started from a blob URL, so the extension carries its
// SHA-256. The worker bundle does not import this file, so the hash is not circular.
export async function bundleClipWorker(rootDirectory = defaultRoot) {
  const result = await esbuild({
    absWorkingDir: resolve(rootDirectory),
    entryPoints: ["src/host/clip-web-worker.js"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    outfile: "clip-worker.js",
    minify: false,
    legalComments: "none",
    logLevel: "silent",
    plugins: [rejectRemoteImports],
  });
  const output = result.outputFiles.find((file) => file.path.endsWith("clip-worker.js"));
  if (!output) throw new Error("esbuild did not emit clip-worker.js");
  return output.text;
}

export function clipWorkerAssetSource(text) {
  const bytes = Buffer.from(text, "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return `// Generated from src/host/clip-web-worker.js. build.mjs rewrites this file.\nexport const CLIP_WORKER = ${JSON.stringify({ file: "clip-worker.js", sha256, bytes: bytes.length })};\n`;
}

const CLIP_WORKER_ASSET = "src/model/clip/worker-asset.js";

export async function syncClipWorkerAsset(rootDirectory = defaultRoot, { write = true } = {}) {
  const text = await bundleClipWorker(rootDirectory);
  const out = clipWorkerAssetSource(text);
  if (write) {
    const path = resolve(rootDirectory, CLIP_WORKER_ASSET);
    let prev = "";
    try { prev = await readFile(path, "utf8"); } catch { /* first build */ }
    if (prev !== out) await writeFile(path, out, "utf8");
  }
  return text;
}

export async function renderArtifacts(rootDirectory = defaultRoot, options = {}) {
  const write = options.write !== false;
  const changelogText = await syncChangelogText(rootDirectory, { write });
  const ocrWorker = await syncOcrWorkerAsset(rootDirectory, { write });
  const clipWorker = await syncClipWorkerAsset(rootDirectory, { write });
  const packageMetadata = JSON.parse(await readFile(resolve(rootDirectory, "package.json"), "utf8"));
  const banner = artifactBanner(packageMetadata.version);
  const forbidden = await depotForbiddenInputs(rootDirectory);
  if (forbidden.length) throw new Error(`Depot build still bundles:\n- ${forbidden.join("\n- ")}`);
  const pages = await renderBundle({ rootDirectory, banner, metafilePath: options.metafilePath });
  const depot = await renderBundle({ rootDirectory, banner, depot: true });
  const evaled = DEPOT_EVAL.filter((pattern) => depot.javascript.includes(pattern));
  if (evaled.length) throw new Error(`Depot build contains ${evaled.join(", ")}`);
  const leaked = DEPOT_FORBIDDEN_TEXT.filter((pattern) => depot.javascript.includes(pattern));
  if (leaked.length) throw new Error(`Depot build contains ${leaked.join(", ")}`);
  return {
    javascript: pages.javascript,
    depotJavascript: depot.javascript,
    css: pages.css,
    depotCss: depot.css,
    changelogText,
    ocrWorker,
    ocrWorkerAsset: ocrWorkerAssetSource(ocrWorker),
    clipWorker,
    clipWorkerAsset: clipWorkerAssetSource(clipWorker),
  };
}

export async function build(rootDirectory = defaultRoot, options = {}) {
  const { javascript, depotJavascript, css, depotCss, ocrWorker, clipWorker } = await renderArtifacts(rootDirectory, options);
  const deployDir = resolve(rootDirectory, "deploy");
  await Promise.all([
    writeFile(resolve(rootDirectory, "extension.js"), depotJavascript, "utf8"),
    writeFile(resolve(rootDirectory, "extension.css"), depotCss, "utf8"),
  ]);
  await rm(deployDir, { recursive: true, force: true });
  await mkdir(resolve(deployDir, "helper"), { recursive: true });
  await Promise.all([
    copyFile(resolve(rootDirectory, HELPER_INSTALLER), resolve(deployDir, "helper", "install.sh")),
    writeFile(resolve(deployDir, "extension.js"), javascript, "utf8"),
    writeFile(resolve(deployDir, "extension.css"), css, "utf8"),
    ...["README.md", "CHANGELOG.md", "LICENSE"].map((name) => (
      copyFile(resolve(rootDirectory, name), resolve(deployDir, name))
    )),
    writeFile(resolve(deployDir, ".nojekyll"), "", "utf8"),
  ]);
  await copyAnydocAssets(rootDirectory, deployDir);
  await publishOcrAssets(rootDirectory, deployDir, ocrWorker);
  await publishClipAssets(deployDir, clipWorker);
  // Source lives outside deploy/ because this function deletes deploy/ first.
  await cp(resolve(rootDirectory, "tools", "cloud-relay"), resolve(deployDir, "cloud-relay"), { recursive: true });
  process.stdout.write(`Built extension.js, extension.css, and ${deployDir}\n`);
}

// build() wipes deploy/. The Pages copy is rebuilt from assets/anydoc/, which is the committed source.
async function copyAnydocAssets(rootDirectory, deployDir) {
  const src = resolve(rootDirectory, "assets", "anydoc");
  let names;
  try {
    names = await readdir(src);
  } catch {
    throw new Error("assets/anydoc is missing");
  }
  const dest = resolve(deployDir, "assets", "anydoc");
  await mkdir(dest, { recursive: true });
  for (const name of names) {
    const from = resolve(src, name);
    await copyFile(from, resolve(dest, name));
  }
}

// Models live in assets/ so a rebuild can wipe deploy/ and copy them back. The worker bundle
// is emitted beside them; Pages serves deploy/ at the site root, so the URL is assets/ocr/….
async function publishOcrAssets(rootDirectory, deployDir, ocrWorker) {
  const assets = resolve(rootDirectory, "assets");
  try {
    await cp(assets, resolve(deployDir, "assets"), { recursive: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const outfile = resolve(deployDir, "assets/ocr/ocr-worker.js");
  await mkdir(dirname(outfile), { recursive: true });
  await writeFile(outfile, ocrWorker, "utf8");
}

async function publishClipAssets(deployDir, clipWorker) {
  const outfile = resolve(deployDir, "assets/clip/clip-worker.js");
  await mkdir(dirname(outfile), { recursive: true });
  await writeFile(outfile, clipWorker, "utf8");
}

export async function verifyGeneratedArtifacts(rootDirectory = defaultRoot) {
  const expected = await renderArtifacts(rootDirectory, { write: false });
  const comparisons = [
    ["extension.js", expected.depotJavascript],
    ["extension.css", expected.depotCss],
    ["deploy/extension.js", expected.javascript],
    ["deploy/extension.css", expected.css],
    ["deploy/README.md", await readFile(resolve(rootDirectory, "README.md"), "utf8")],
    ["deploy/CHANGELOG.md", await readFile(resolve(rootDirectory, "CHANGELOG.md"), "utf8")],
    ["deploy/LICENSE", await readFile(resolve(rootDirectory, "LICENSE"), "utf8")],
    ["deploy/helper/install.sh", await readFile(resolve(rootDirectory, HELPER_INSTALLER), "utf8")],
    ["deploy/.nojekyll", ""],
    ["src/changelog-text.js", expected.changelogText],
    ["src/model/ocr/worker-asset.js", expected.ocrWorkerAsset],
    ["src/model/clip/worker-asset.js", expected.clipWorkerAsset],
    ["deploy/assets/ocr/ocr-worker.js", expected.ocrWorker],
    ["deploy/assets/clip/clip-worker.js", expected.clipWorker],
  ];
  const drift = [];
  for (const [filename, expectedContent] of comparisons) {
    let actual;
    try {
      actual = await readFile(resolve(rootDirectory, filename), "utf8");
    } catch {
      drift.push(`${filename} is missing`);
      continue;
    }
    if (actual !== expectedContent) drift.push(`${filename} is stale`);
  }
  if (drift.length) throw new Error(`Generated artifact drift:\n- ${drift.join("\n- ")}`);
}

function metafilePathFromArgv(argv) {
  const index = argv.indexOf("--metafile");
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) throw new Error("--metafile needs an output path");
  return value;
}

async function main() {
  const options = { metafilePath: metafilePathFromArgv(process.argv) };
  await build(defaultRoot, options);
  if (!process.argv.includes("--watch")) return;
  process.stdout.write("Watching src/ for changes. Press Ctrl-C to stop.\n");
  const watcher = watch(resolve(defaultRoot, "src"), { recursive: true });
  let pending = Promise.resolve();
  for await (const event of watcher) {
    if (!event.filename || !/\.(?:js|css)$/.test(event.filename)) continue;
    pending = pending.then(() => build(defaultRoot, options), () => build(defaultRoot, options));
    await pending;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === thisFile) await main();
