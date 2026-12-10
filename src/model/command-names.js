// Every label Plexus Diagram registers with Roam (command palette, slash menu, block context menu) starts with this
// one prefix. Roam keeps one palette entry per label and the roam-plexus extension registers "Plexus: Commands…" and
// "Plexus: Mind map", so a label of ours that read "Plexus: …" was replaced and removed under us (three entries
// with both extensions loaded, one of them dead). Nothing of ours may equal a label of roam-plexus.
export const COMMAND_PREFIX = "Plexus Diagram: ";
// Labels before 3.57: kept so stored names written under them still read.
export const OLD_COMMAND_PREFIX = "Plexus: ";

export const commandLabel = (name) => `${COMMAND_PREFIX}${commandName(name)}`;

// "Plexus Diagram: Enhance", "Plexus: Enhance" and "Enhance" are all the name "Enhance".
export function commandName(label) {
  const text = String(label ?? "");
  if (text.startsWith(COMMAND_PREFIX)) return text.slice(COMMAND_PREFIX.length);
  if (text.startsWith(OLD_COMMAND_PREFIX)) return text.slice(OLD_COMMAND_PREFIX.length);
  return text;
}

export const COMMAND_SHEET_TITLE = "Plexus Diagram";
export const COMMAND_SEARCH_PLACEHOLDER = "Search Plexus Diagram commands…";
export const RECENT_COMMANDS_KEY = "plexus-diagram:recent-commands";
export const RECENT_COMMANDS_MAX = 3;

// The command sheet's groups, in the order a user expects. A name not listed here falls into the last group, so a new
// command still shows up.
export const COMMAND_GROUPS = [
  ["Board", ["Enhance this diagram", "Restore native diagram", "New whiteboard here", "New drawing here", "Add page…", "Resurface here"]],
  ["View", ["Fullscreen this diagram", "All diagrams", "Open the library", "Find related to the selected card", "Toggle ref arrows"]],
  ["Export", ["Export board as SVG", "Export board as JSON Canvas", "Copy board as text", "Refresh static picture"]],
  ["Convert and repair", ["Convert all Roam diagrams to Plexus boards", "Fold tables under captions", "Fold queries on this page", "Fold sections in the outline", "Unfold sections"]],
  ["PDF", ["Move PDFs to their own pages"]],
  ["Settings and help", ["Copy speed report"]],
];

// entries: [[label, fn]] → [{ title, rows: [{ name, label, fn }] }], empty groups left out.
export function groupCommands(entries) {
  const rows = new Map();
  for (const [label, fn] of entries || []) rows.set(commandName(label), { name: commandName(label), label, fn });
  const used = new Set();
  const groups = [];
  for (const [title, names] of COMMAND_GROUPS) {
    const list = [];
    for (const name of names) {
      const row = rows.get(name);
      if (!row) continue;
      used.add(name);
      list.push(row);
    }
    groups.push({ title, rows: list });
  }
  const rest = [...rows.values()].filter((row) => !used.has(row.name));
  if (rest.length) groups[groups.length - 1].rows.push(...rest);
  return groups.filter((group) => group.rows.length);
}

// The names a user ran last, newest first, read from the stored list (old "Plexus: …" names read as the new ones).
export function readRecentCommands(storage, known) {
  let raw = null;
  try { raw = storage?.getItem?.(RECENT_COMMANDS_KEY); } catch { raw = null; }
  let list = [];
  try { list = JSON.parse(raw || "[]"); } catch { list = []; }
  if (!Array.isArray(list)) return [];
  const have = known ? new Set(known) : null;
  const out = [];
  for (const entry of list) {
    const name = commandName(entry);
    if (!name || out.includes(name) || (have && !have.has(name))) continue;
    out.push(name);
    if (out.length >= RECENT_COMMANDS_MAX) break;
  }
  return out;
}

export function noteRecentCommand(storage, label) {
  const name = commandName(label);
  if (!name || !storage?.setItem) return;
  const next = [name, ...readRecentCommands(storage).filter((n) => n !== name)].slice(0, RECENT_COMMANDS_MAX);
  try { storage.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next)); } catch { /* storage is full or blocked */ }
}

// Rows whose name or group matches every word typed; an empty query keeps all.
export function filterCommandGroups(groups, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return groups;
  const out = [];
  for (const group of groups) {
    const rows = group.rows.filter((row) => {
      const hay = `${row.name} ${group.title}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (rows.length) out.push({ title: group.title, rows });
  }
  return out;
}
