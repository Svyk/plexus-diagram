// Function-level report of one Chrome trace with a CPU profile.
//   node tools/live/stress/functions.mjs <trace.json.gz> [--fn name] [--top 40] [--all] [--long 40] [--plexus-url <url>] [--json]
// --fn names a function (substring) and prints the heaviest full stacks through it, in long tasks (--long ms, default 40) or
// in every sample with --all. Without --plexus-url the Plexus script is found by the function names it is known for.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyseFunctions, formatFunctions } from "./lib/trace-functions.mjs";

export function parseArgs(argv) {
  const a = { file: null, fn: null, top: 40, all: false, longMs: 40, plexusUrl: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--all") a.all = true;
    else if (t === "--json") a.json = true;
    else if (t === "--fn" || t === "--top" || t === "--long" || t === "--plexus-url") {
      const v = argv[++i];
      if (v == null) throw new Error(`${t} needs a value`);
      if (t === "--fn") a.fn = v; else if (t === "--top") a.top = Math.max(1, Number(v) || 40); else if (t === "--long") a.longMs = Number(v) || 40; else a.plexusUrl = v;
    } else if (t.startsWith("--")) throw new Error(`unknown flag ${t}`);
    else if (!a.file) a.file = t;
    else throw new Error(`unexpected argument ${t}`);
  }
  if (!a.file) throw new Error("usage: functions.mjs <trace.json.gz> [--fn name] [--top 40] [--all] [--long 40] [--plexus-url <url>] [--json]");
  return a;
}

export async function main(argv) {
  let a;
  try { a = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const res = await analyseFunctions(a.file, { top: a.top, fn: a.fn, scope: a.all ? "all" : "long", longMs: a.longMs, plexusUrl: a.plexusUrl });
  console.log(a.json ? JSON.stringify(res, null, 1) : formatFunctions(res, { top: a.top }));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error((e && e.stack) || e); process.exit(1); });
}
