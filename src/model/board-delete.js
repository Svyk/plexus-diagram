// R7 A1-a: delete a board from its Atlas tile. Pure helpers plus two reads and one rebuild loop that go through an
// injected host: the subtree read (one pull, when the dialog is asked for), the counts the dialog shows, the snapshot
// that Undo rebuilds with the same uids, and the paced rebuild. Nothing here runs on a hot path, and nothing writes
// except `rebuildSnapshot`.
import { itemKind } from "./board-counts.js";
import { readFollow } from "./follow.js";
import { classifyString, firstLine, parseBoardTitle, plainKeys, readPlexus, UNTITLED_BOARD } from "./schema.js";

// One pull of the whole subtree: what the dialog counts and what Undo puts back. `:diagram.node/data` is read only to
// know that the subtree holds Roam's own diagram shapes, which no block create can rebuild.
export const DELETE_PULL = "[:block/uid :block/string :block/order :block/open :block/heading :block/text-align :children/view-type :block/props :diagram.node/data {:block/_children [:block/uid]} {(limit :block/children nil) ...}]";
// Blocks outside the board that point at a block inside it (refs and embeds), read with one pull_many.
export const REFS_PULL = "[:block/uid :block/string {(limit :block/_refs nil) [:block/uid :block/string {:block/page [:node/title]}]}]";
// Boards that may follow one inside (their follow pointer is in their props, not in :block/refs).
export const FOLLOW_PULL = "[:block/uid :block/string :block/props]";
// Below this many blocks, and with no board inside, one click deletes. Anything larger is held for HOLD_MS.
export const HOLD_MIN_BLOCKS = 25;
export const HOLD_MS = 1000;
// The toast's Undo stays this long.
export const UNDO_MS = 12000;
// Above this many blocks Plexus does not offer to rebuild (about two minutes of writes at the pace below).
export const UNDO_MAX_BLOCKS = 2000;
// The rebuild's pace: BATCH writes, then the rest of BATCH_MS. 15 a second is 900 a minute, under Roam's 1,200.
export const REBUILD_BATCH = 15;
export const REBUILD_BATCH_MS = 1000;
// The "Show" list of references from outside.
export const SHOW_MAX = 10;
// R7 A6: at most this many outside blocks that refer into the board get their text back on Undo (paced with the
// rebuild); above it the dialog says the rest keep Roam's text.
export const REFERRERS_MAX = 500;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : "");
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const kidsOf = (node) => listOf(node?.[":block/children"])
  .filter(isObject)
  .map((c, i) => ({ c, i }))
  .sort((a, b) => (a.c[":block/order"] ?? a.i) - (b.c[":block/order"] ?? b.i) || a.i - b.i)
  .map(({ c }) => c);
const keyword = (v) => {
  const s = str(v) || (v && typeof v === "object" ? str(v.fqn || v.name) : "");
  return s.startsWith(":") ? s.slice(1) : s;
};
const boardTitle = (s) => parseBoardTitle(s) || UNTITLED_BOARD;

// Every uid in a pulled subtree, the root included.
export function subtreeUids(tree) {
  const out = new Set();
  const walk = (node) => {
    const uid = str(node?.[":block/uid"]);
    if (uid) out.add(uid);
    for (const k of kidsOf(node)) walk(k);
  };
  if (isObject(tree)) walk(tree);
  return out;
}

// What the board holds, in the words a user knows. Cards, sections and arrows are counted per board: `own` is the board
// itself, `boards` every board inside it (any depth) with its own counts, and `all` the sums. A card that points at a
// page or at a block outside the board is a pointer card: only its card goes. `blocks` is every block, the board's own
// block included. `shapes` is true when a block carries Roam's own diagram data (no create can rebuild it).
export function summarizeBoard(tree) {
  const uids = subtreeUids(tree);
  const fresh = (uid, title, depth, parentUid) => ({ uid, title, depth, parentUid, cards: 0, sections: 0, arrows: 0, pointerCards: 0 });
  const own = fresh(str(tree?.[":block/uid"]), boardTitle(str(tree?.[":block/string"])), 0, null);
  const boards = [];
  let shapes = false;
  const scanShapes = (node) => {
    if (node?.[":diagram.node/data"] != null) shapes = true;
    for (const k of kidsOf(node)) scanShapes(k);
  };
  scanShapes(tree);
  const nestBoard = (child, rec) => {
    const nested = fresh(str(child[":block/uid"]), boardTitle(str(child[":block/string"])), rec.depth + 1, rec.uid);
    boards.push(nested);
    items(kidsOf(child), nested);
  };
  // R7 A3: rows under a card (or under a container that is not an item) can hold a board too: it goes with the board,
  // so it is found over the whole subtree. Those rows are not cards themselves.
  const boardsIn = (children, rec) => {
    for (const child of children) {
      if (classifyString(str(child[":block/string"])).kind === "board") nestBoard(child, rec);
      else boardsIn(kidsOf(child), rec);
    }
  };
  const items = (children, rec) => {
    for (const child of children) {
      const s = str(child[":block/string"]);
      const kids = kidsOf(child);
      const kind = itemKind(child, kids);
      if (kind === "arrows") { rec.arrows += kids.length; continue; }
      if (kind === "skip") { boardsIn(kids, rec); continue; }
      if (kind === "board") {
        nestBoard(child, rec);
        continue;
      }
      if (kind === "section") {
        rec.sections += 1;
        items(kids, rec);
        continue;
      }
      const cls = classifyString(s);
      rec.cards += 1;
      if (cls.kind === "page" || (cls.kind === "block" && cls.refUid && !uids.has(cls.refUid))) rec.pointerCards += 1;
      boardsIn(kids, rec);
    }
  };
  items(kidsOf(tree), own);
  const all = { cards: own.cards, sections: own.sections, arrows: own.arrows, pointerCards: own.pointerCards };
  for (const b of boards) {
    all.cards += b.cards;
    all.sections += b.sections;
    all.arrows += b.arrows;
    all.pointerCards += b.pointerCards;
  }
  // A nested board's card total is its own cards and those of the boards inside it.
  const byUid = new Map(boards.map((b) => [b.uid, b]));
  for (const b of boards) b.totalCards = b.cards;
  for (const b of [...boards].reverse()) {
    const up = byUid.get(b.parentUid);
    if (up) up.totalCards += b.totalCards;
  }
  return { uid: own.uid, title: own.title, blocks: uids.size, own, boards, all, shapes, uids };
}

// References from outside the board to a block inside it, from one pull_many over the subtree (REFS_PULL rows).
// `sources` are refs to a board (its own block or a nested board's: shortcut cards, embeds, `{{diagram ((uid))}}`),
// `breaks` refs to any other block. Each list holds { target, targetText, from, fromText, page }. R7 A6: `referrers` holds
// each outside block once, with its whole string ({ uid, string, page }): Roam's delete rewrites every `((uid))` in it
// that points into the board (plain, alias, embed, `{{diagram ((uid))}}`) into the target's text. Refs inside code
// and in page titles are not refs to Roam and are left as they are.
export function outsideRefs(rows, summary) {
  const inside = summary?.uids instanceof Set ? summary.uids : new Set();
  const boardUids = new Set([summary?.uid, ...(summary?.boards || []).map((b) => b.uid)].filter(Boolean));
  const sources = [];
  const breaks = [];
  const brokenTargets = new Set();
  const byFrom = new Map();
  for (const row of listOf(rows)) {
    const target = str(row?.[":block/uid"]);
    if (!target || !inside.has(target)) continue;
    for (const ref of listOf(row?.[":block/_refs"])) {
      const from = str(ref?.[":block/uid"]);
      if (!from || inside.has(from)) continue;
      const item = { target, targetText: firstLine(str(row[":block/string"])), from, fromText: firstLine(str(ref[":block/string"])), page: str(ref?.[":block/page"]?.[":node/title"]) };
      if (!byFrom.has(from)) byFrom.set(from, { uid: from, string: str(ref[":block/string"]), page: item.page, targetText: item.targetText });
      if (boardUids.has(target)) sources.push(item);
      else {
        breaks.push(item);
        brokenTargets.add(target);
      }
    }
  }
  return { sources, breaks, brokenBlocks: brokenTargets.size, referrers: [...byFrom.values()] };
}

// Boards outside that follow a board or block inside (a live board, a board mirror). `rows` are FOLLOW_PULL rows of the
// index entries marked `follow`; refs boards (`{{diagram ((uid))}}`) are counted by outsideRefs already.
export function followersOf(rows, summary) {
  const inside = summary?.uids instanceof Set ? summary.uids : new Set();
  const out = [];
  for (const row of listOf(rows)) {
    const uid = str(row?.[":block/uid"]);
    if (!uid || inside.has(uid)) continue;
    const pointer = readFollow(readPlexus(row[":block/props"]));
    if (pointer?.uid && inside.has(pointer.uid)) out.push({ uid, title: boardTitle(str(row[":block/string"])), kind: pointer.kind });
  }
  return out;
}

// The rebuild list for Undo: every block in pre-order (a parent before its children, siblings in order), with what a
// create can set again. The root keeps its parent and its place; children go in order under their new parent.
export function snapshotOf(tree) {
  const root = isObject(tree) ? tree : null;
  if (!root) return null;
  const parentUid = str(listOf(root[":block/_children"])[0]?.[":block/uid"]);
  if (!parentUid) return null;
  const ops = [];
  const add = (node, parent, order) => {
    const uid = str(node[":block/uid"]);
    if (!uid) return;
    const op = { uid, parentUid: parent, order, string: str(node[":block/string"]) };
    if (typeof node[":block/open"] === "boolean") op.open = node[":block/open"];
    const heading = Number(node[":block/heading"]) || 0;
    if (heading > 0) op.heading = heading;
    const align = keyword(node[":block/text-align"]);
    if (align) op.textAlign = align;
    const view = keyword(node[":children/view-type"]);
    if (view) op.viewType = view;
    if (isObject(node[":block/props"]) && Object.keys(node[":block/props"]).length) op.props = plainKeys(node[":block/props"]);
    ops.push(op);
    kidsOf(node).forEach((k, i) => add(k, uid, i));
  };
  const order = Number.isInteger(root[":block/order"]) ? root[":block/order"] : "last";
  add(root, parentUid, order);
  return { rootUid: str(root[":block/uid"]), parentUid, ops };
}

// Everything the dialog needs, from one subtree pull, one pull_many of the subtree's refs and one pull_many of the
// boards marked `follow` in the index. `pull(pattern, entity)` and `pullMany(pattern, uids)` read Roam fresh.
// null when the board block is gone.
export function readDeletePlan({ pull, pullMany }, uid, { followUids = [] } = {}) {
  if (!uid || typeof pull !== "function") return null;
  let tree = null;
  try { tree = pull(DELETE_PULL, [":block/uid", uid]); } catch { tree = null; }
  if (!isObject(tree) || str(tree[":block/uid"]) !== uid) return null;
  const summary = summarizeBoard(tree);
  let refRows = [];
  try { refRows = typeof pullMany === "function" ? listOf(pullMany(REFS_PULL, [...summary.uids])) : []; } catch { refRows = []; }
  const refs = outsideRefs(refRows, summary);
  const candidates = listOf(followUids).filter((u) => typeof u === "string" && u && !summary.uids.has(u));
  let followRows = [];
  try { followRows = candidates.length && typeof pullMany === "function" ? listOf(pullMany(FOLLOW_PULL, candidates)) : []; } catch { followRows = []; }
  const followers = followersOf(followRows, summary);
  const snapshot = snapshotOf(tree);
  // R7 A6: what each outside referrer says now; `after` (what Roam's delete leaves in it) is read right after the write.
  if (snapshot) snapshot.refs = refs.referrers.slice(0, REFERRERS_MAX).map((r) => ({ uid: r.uid, before: r.string, after: null }));
  const undoable = Boolean(snapshot) && !summary.shapes && summary.blocks <= UNDO_MAX_BLOCKS;
  return {
    uid,
    title: summary.title,
    summary,
    refs,
    followers,
    snapshot,
    undoable,
    hold: summary.blocks >= HOLD_MIN_BLOCKS || summary.boards.length > 0,
    boardUids: [uid, ...summary.boards.map((b) => b.uid)],
  };
}

// R7 A3: the one count wording for the delete (the model's lines, the dialog's button, the toasts), with thousands
// separators.
export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;

// R7 A3: a fresh read differs from what the dialog showed: the block count, the card count or the boards inside.
export function planChanged(shown, fresh) {
  const a = shown?.summary;
  const b = fresh?.summary;
  if (!a || !b) return true;
  if (a.blocks !== b.blocks || a.all.cards !== b.all.cards) return true;
  if ((shown?.refs?.referrers?.length || 0) !== (fresh?.refs?.referrers?.length || 0)) return true;
  const ids = (s) => s.boards.map((x) => x.uid).sort().join(" ");
  return ids(a) !== ids(b);
}
const listWords = (parts) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

// The dialog's lines, in order: { key, text }. Plain counts in the words a user knows, then the block total.
export function deleteLines(plan) {
  const s = plan?.summary;
  if (!s) return [];
  const lines = [];
  const own = [];
  if (s.own.cards) own.push(plural(s.own.cards, "card"));
  if (s.own.sections) own.push(plural(s.own.sections, "section"));
  if (s.own.arrows) own.push(plural(s.own.arrows, "arrow"));
  lines.push({ key: "own", text: own.length ? `This deletes its ${listWords(own)}.` : "This board has no cards." });
  if (s.boards.length) {
    const direct = s.boards.filter((b) => b.depth === 1);
    const names = direct.slice(0, 3).map((b) => `${b.title} (${plural(b.totalCards, "card")})`);
    const more = direct.length > 3 ? `, and ${direct.length - 3} more` : "";
    const inner = s.boards.reduce((n, b) => n + b.cards, 0);
    // R7 A2: the first number is the boards straight inside it, as the tile's footer counts them; boards deeper down are
    // named as a total after it, since they go too.
    const deeper = s.boards.length > direct.length ? ` (${s.boards.length} counting the boards inside those)` : "";
    lines.push({ key: "boards", text: `And ${plural(direct.length, "board")} inside it${deeper} with ${plural(inner, "card")}: ${names.join(", ")}${more}.` });
  }
  lines.push({ key: "blocks", text: `${plural(s.blocks, "block")} in all.` });
  if (s.all.pointerCards) {
    lines.push({ key: "stays", text: `${plural(s.all.pointerCards, "card")} ${s.all.pointerCards === 1 ? "points" : "point"} at a page or a block elsewhere: only the card goes, the page or block stays.` });
  }
  // R7 A6: Roam's delete puts the text of the deleted block in place of each link to it (shortcut cards, embeds, aliases
  // and plain references alike); the map's Undo puts the links back.
  const nRef = plan.refs?.referrers?.length || 0;
  if (nRef) {
    const one = nRef === 1;
    let tail = "";
    if (plan.undoable) tail = nRef > REFERRERS_MAX ? ` Undo puts back the first ${REFERRERS_MAX.toLocaleString("en-US")}; the rest keep the text.` : ` Undo puts ${one ? "it" : "them"} back.`;
    lines.push({ key: "refs", text: `${plural(nRef, "block")} elsewhere ${one ? "links" : "link"} to it or to something in it. ${one ? "It" : "Each"} will show the text in place of the link.${tail}` });
  }
  const followers = plan.followers?.length || 0;
  if (followers) {
    lines.push({ key: "follows", text: `${plural(followers, "board")} ${followers === 1 ? "follows" : "follow"} it and will show it missing.` });
  }
  if (!plan.undoable) {
    const why = s.shapes ? "it holds Roam's own diagram shapes" : `it is larger than ${UNDO_MAX_BLOCKS.toLocaleString("en-US")} blocks`;
    lines.push({ key: "undo", text: `Plexus cannot undo this delete: ${why}. Roam's own undo (Cmd+Z, right after) is the only way back.` });
  } else lines.push({ key: "undo", text: `You can undo it for ${Math.round(UNDO_MS / 1000)} seconds.` });
  return lines;
}

// Rebuild a snapshot with the same uids, paced at REBUILD_BATCH writes per REBUILD_BATCH_MS. `create(op)` writes one
// block, `exists(uid)` reads Roam fresh, `sleep(ms)` and `now()` are injected so tests own the clock. A block that is
// already there (Roam's own undo brought it back) is left alone. R7 A3: a create that fails stops the rebuild
// ({ ok: false }) with `back` of `total` there; running it again continues. R7 A6: then each outside referrer in
// `snapshot.refs` gets its string back, paced in the same batches, once every block is there (so each link resolves):
// only when `read(uid)` still gives what Roam's delete left (`after`). One that already says `before` (Roam's own undo,
// or an earlier run) is done; one the user changed meanwhile, or that is gone, is left alone and listed in `changed`.
// Returns { ok, made, skipped, back, total, blocks: { back, total }, refs: { back, total }, changed }.
export async function rebuildSnapshot(snapshot, { create, update = null, read = () => null, exists = () => false, sleep, now = () => Date.now(), onProgress = () => {}, batch = REBUILD_BATCH, batchMs = REBUILD_BATCH_MS } = {}) {
  const ops = listOf(snapshot?.ops);
  const refs = typeof update === "function" ? listOf(snapshot?.refs).filter((r) => isObject(r) && r.uid && typeof r.after === "string") : [];
  const total = ops.length + refs.length;
  const result = (ok, made, skipped, refsBack, changed, error) => {
    const blocksBack = Math.min(ops.length, made + skipped - refsBack);
    const out = { ok, made, skipped, back: made + skipped, total, blocks: { back: blocksBack, total: ops.length }, refs: { back: refsBack, total: refs.length }, changed };
    if (error) out.error = error;
    return out;
  };
  if (!ops.length || typeof create !== "function") return result(false, 0, 0, 0, [], null);
  const wait = typeof sleep === "function" ? sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  let made = 0;
  let skipped = 0;
  let refsBack = 0;
  const changed = [];
  let batchStart = now();
  let inBatch = 0;
  const pace = async () => {
    if (inBatch < batch) return;
    const rest = batchMs - (now() - batchStart);
    if (rest > 0) await wait(rest);
    batchStart = now();
    inBatch = 0;
  };
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    let there = false;
    try { there = Boolean(exists(op.uid)); } catch { there = false; }
    if (there) { skipped += 1; continue; }
    await pace();
    try {
      await create(op);
    } catch (error) {
      return result(false, made, skipped, refsBack, changed, error);
    }
    inBatch += 1;
    made += 1;
    try { onProgress({ done: i + 1, total }); } catch { /* progress is a convenience */ }
  }
  for (let j = 0; j < refs.length; j += 1) {
    const ref = refs[j];
    let now0 = null;
    try { now0 = read(ref.uid); } catch { now0 = null; }
    if (now0 === ref.before) { skipped += 1; refsBack += 1; continue; }
    if (typeof now0 !== "string" || now0 !== ref.after) { changed.push(ref.uid); continue; }
    await pace();
    try {
      await update(ref.uid, ref.before);
    } catch (error) {
      return result(false, made, skipped, refsBack, changed, error);
    }
    inBatch += 1;
    made += 1;
    refsBack += 1;
    try { onProgress({ done: ops.length + j + 1, total }); } catch { /* progress */ }
  }
  return result(true, made, skipped, refsBack, changed, null);
}

// Per-board keys in this browser's storage, `plexus-diagram:<kind>:<graph>:<uid>` (a key may add `@<kind>` or a
// further part after the uid). After a delete they would only hold stale state for a uid that Undo may bring back, so
// they go with the board.
export const BOARD_KEY_KINDS = ["vp", "visit", "follow-left", "collapsed", "migrated", "sketch", "h", "sidebar-mode"];
const UID_CHAR = /[A-Za-z0-9_-]/;

// R7 A3: `graph` given, only that graph's keys (the same uid can be a different board in another graph).
export function staleBoardKeys(keys, uids, graph = null) {
  const gone = new Set(listOf(uids).filter((u) => typeof u === "string" && u));
  if (!gone.size) return [];
  const out = [];
  for (const key of listOf(keys)) {
    if (typeof key !== "string" || !key.startsWith("plexus-diagram:")) continue;
    const rest = key.slice("plexus-diagram:".length);
    const kind = BOARD_KEY_KINDS.find((k) => rest.startsWith(`${k}:`));
    if (!kind) continue;
    // `<graph>:<uid…>`: the uid starts after the graph's colon.
    const tail = rest.slice(kind.length + 1);
    let after = null;
    if (typeof graph === "string" && graph) {
      if (!tail.startsWith(`${graph}:`)) continue;
      after = tail.slice(graph.length + 1);
    } else {
      const at = tail.indexOf(":");
      if (at < 0) continue;
      after = tail.slice(at + 1);
    }
    let end = 0;
    while (end < after.length && UID_CHAR.test(after[end])) end += 1;
    if (gone.has(after.slice(0, end))) out.push(key);
  }
  return out;
}
