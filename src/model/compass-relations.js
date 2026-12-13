// Visual Thinking gap 3: one relation vocabulary. Roam Compass (window.RoamCompass) names the relations a graph uses;
// the arrow label editors offer them. Compass can load, unload or change its settings after Plexus, so it is read on
// every call and never cached. Absent, off or throwing: [] and nothing extra renders.

// Compass's role order (roam-compass src/model/neighborhood.js ROLES).
const ROLE_ORDER = ["parent", "child", "friend", "challenger", "previous", "next"];
const ROLE_LABELS = Object.freeze({
  parent: "Parent",
  child: "Child",
  friend: "Friend",
  challenger: "Challenger",
  previous: "Previous",
  next: "Next",
});
export const PAIRS_GROUP = "Pairs";
export const COMPASS_SUGGEST_MAX = 24;

// A relation name Compass could write as an attribute: never BT_attr, never "::", brackets or a line break
// (roam-plexus isWritableRelation).
export function isRelationName(name) {
  if (typeof name !== "string") return false;
  const clean = name.trim();
  return Boolean(clean) && clean.length <= 80 && !/^BT_attr/i.test(clean) && !clean.includes("::") && !/[[\]\n\r]/.test(clean);
}

function groupLabel(role) {
  return ROLE_LABELS[role] || String(role || "").replace(/^./, (c) => c.toUpperCase());
}

// [{ id, label, group }] from an ontology { roles: { role: [names] }, pairs: [[a, b]], hidden: [names] }: each name
// once (case folded), in Compass's role order, then pair names no role holds. Hidden names are left out.
export function relationsFromOntology(ontology) {
  if (!ontology || typeof ontology !== "object") return [];
  const roles = ontology.roles && typeof ontology.roles === "object" ? ontology.roles : {};
  const hidden = new Set((Array.isArray(ontology.hidden) ? ontology.hidden : []).map((n) => String(n ?? "").trim().toLowerCase()));
  const seen = new Set();
  const out = [];
  const add = (name, group) => {
    if (!isRelationName(name)) return;
    const id = name.trim();
    const key = id.toLowerCase();
    if (seen.has(key) || hidden.has(key)) return;
    seen.add(key);
    out.push({ id, label: id, group });
  };
  const named = Object.keys(roles);
  const ordered = [...ROLE_ORDER.filter((r) => named.includes(r)), ...named.filter((r) => !ROLE_ORDER.includes(r))];
  for (const role of ordered) {
    const list = Array.isArray(roles[role]) ? roles[role] : [];
    for (const name of list) add(name, groupLabel(role));
  }
  for (const pair of Array.isArray(ontology.pairs) ? ontology.pairs : []) {
    for (const name of Array.isArray(pair) ? pair : []) add(name, PAIRS_GROUP);
  }
  return out;
}

// Reads window.RoamCompass now. No RoamCompass: no call at all. isAvailable() must say true before ontology() runs.
export function readCompassRelations(win = globalThis.window) {
  let api = null;
  try { api = win?.RoamCompass; } catch { api = null; }
  if (!api || typeof api !== "object" && typeof api !== "function") return [];
  try {
    if (typeof api.isAvailable !== "function" || api.isAvailable() !== true) return [];
  } catch {
    return [];
  }
  if (typeof api.ontology !== "function") return [];
  let ontology = null;
  try { ontology = api.ontology(); } catch { ontology = null; }
  return relationsFromOntology(ontology);
}

// Suggestions as the user types: names that start with the text first, then names that contain it, each in Compass's
// order. An exact match (case folded) is left out: the field already says it. Empty text keeps the whole list.
export function filterCompassRelations(list, query, { max = COMPASS_SUGGEST_MAX } = {}) {
  const rows = Array.isArray(list) ? list.filter((r) => r && typeof r.id === "string") : [];
  const q = String(query ?? "").trim().toLowerCase();
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : COMPASS_SUGGEST_MAX;
  if (!q) return rows.slice(0, cap);
  const starts = [];
  const contains = [];
  for (const r of rows) {
    const name = r.id.toLowerCase();
    if (name === q) continue;
    if (name.startsWith(q)) starts.push(r);
    else if (name.includes(q) || String(r.group || "").toLowerCase().startsWith(q)) contains.push(r);
  }
  return [...starts, ...contains].slice(0, cap);
}

// Rows grouped for the strip: [{ group, rows }] in first-seen order.
export function groupCompassRelations(list) {
  const groups = [];
  const at = new Map();
  for (const r of Array.isArray(list) ? list : []) {
    const name = String(r?.group || "");
    let g = at.get(name);
    if (!g) {
      g = { group: name, rows: [] };
      at.set(name, g);
      groups.push(g);
    }
    g.rows.push(r);
  }
  return groups;
}
