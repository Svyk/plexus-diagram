// Ceilings for the FAST-1 node harness. A write may only lower a number.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const BUDGET_KEYS = [
  "dataCallsPerOpen",
  "rendersSelect",
  "rendersDrag",
  "rendersType",
  "domMutationsSelect",
  "domMutationsDrag",
  "domMutationsType",
  "listenersPerBoard",
  "layoutReadsPerPanFrame",
];

export const SIZES = ["40", "300"];

// Atlas (docs/spec-plexus-atlas.md section 2). Counts are per moment; times are script milliseconds.
export const ATLAS = "atlas";
export const ATLAS_BUDGET_KEYS = [
  "idleTimers",
  "idleRaf",
  "idleWatches",
  "idleReads",
  "idleObservers",
  "idleListeners",
  "openPrewarmedScriptMs",
  "openColdScriptMs",
  "openReadsBeforePaint",
  "openTaskMs",
  "readSliceMs",
  "panFrameScriptMs",
  "panLayoutReads",
  "panRoamReads",
  "searchKeyMs",
  "levelEnterScriptMs",
  "levelEnterReadsBeforePaint",
  "levelUpScriptMs",
  "levelBackScriptMs",
  "openWrites",
  "unloadNodes",
  "unloadListeners",
];

const keysOf = (row) => (row === ATLAS ? ATLAS_BUDGET_KEYS : BUDGET_KEYS);

export const BUDGETS_PATH = join(dirname(fileURLToPath(import.meta.url)), "perf-budgets.json");

const finite = (value) => typeof value === "number" && Number.isFinite(value);

export function readBudgets(file = BUDGETS_PATH) {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  for (const size of SIZES) {
    const row = parsed?.[size];
    if (!row || typeof row !== "object") throw new Error(`perf budget missing size: ${size}`);
    for (const key of BUDGET_KEYS) {
      if (!finite(row[key])) throw new Error(`perf budget missing ceiling: ${size}.${key}`);
    }
  }
  const atlas = parsed?.[ATLAS];
  if (!atlas || typeof atlas !== "object") throw new Error("perf budget missing size: atlas");
  for (const key of ATLAS_BUDGET_KEYS) {
    if (!finite(atlas[key])) throw new Error(`perf budget missing ceiling: atlas.${key}`);
  }
  return parsed;
}

// Throws when any measured count is above its ceiling. The node test asserts that throw.
export function checkCeilings(counts, ceilings = readBudgets()) {
  const over = [];
  for (const size of SIZES) {
    for (const key of BUDGET_KEYS) {
      const value = counts?.[size]?.[key];
      const limit = ceilings?.[size]?.[key];
      if (!finite(value) || !finite(limit) || value > limit) over.push(`${size}.${key} ${value} > ${limit}`);
    }
  }
  if (over.length) throw new Error(`perf budget over ceiling: ${over.join(", ")}`);
}

// The Atlas row: every measured key must be at or under its ceiling. Keys not measured are not checked (the node
// tests measure the counts; the live scenario measures the times).
export function checkAtlasCeilings(measured, ceilings = readBudgets()) {
  const over = [];
  for (const key of Object.keys(measured || {})) {
    if (!ATLAS_BUDGET_KEYS.includes(key)) throw new Error(`perf budget unknown key: atlas.${key}`);
    const value = measured[key];
    const limit = ceilings?.[ATLAS]?.[key];
    if (!finite(value) || !finite(limit) || value > limit) over.push(`atlas.${key} ${value} > ${limit}`);
  }
  if (over.length) throw new Error(`perf budget over ceiling: ${over.join(", ")}`);
}

// Writes a key only when the new count is strictly smaller. Any raise throws first, so the file stays put.
export function lowerCeilings(next, file = BUDGETS_PATH) {
  const current = readBudgets(file);
  const draft = structuredClone(current);
  const raises = [];
  const drops = [];
  for (const size of Object.keys(next || {})) {
    if (!SIZES.includes(size) && size !== ATLAS) throw new Error(`perf budget unknown size: ${size}`);
    const row = next[size];
    if (!row || typeof row !== "object") throw new Error(`perf budget bad row: ${size}`);
    for (const key of Object.keys(row)) {
      if (!keysOf(size).includes(key)) throw new Error(`perf budget unknown key: ${size}.${key}`);
      const value = row[key];
      if (!finite(value)) throw new Error(`perf budget non-finite: ${size}.${key}`);
      const prev = draft[size][key];
      if (!finite(prev)) throw new Error(`perf budget missing ceiling: ${size}.${key}`);
      if (value > prev) raises.push(`${size}.${key} ${prev} -> ${value}`);
      else if (value < prev) drops.push({ size, key, value });
    }
  }
  if (raises.length) throw new Error(`perf budget refuses to raise: ${raises.join(", ")}`);
  if (!drops.length) return { changed: false, budgets: current };
  for (const drop of drops) draft[drop.size][drop.key] = drop.value;
  writeFileSync(file, `${JSON.stringify(draft, null, 2)}\n`);
  return { changed: true, budgets: draft };
}
