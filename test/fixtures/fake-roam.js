// In-memory fake of window.roamAlphaAPI for session and view tests.
// API: createFakeRoam(opts) -> fake. See the header of each section.

import { HOME_PULL, REFS_PULL } from "../../src/model/arrow-home.js";
import { ATLAS_LIST_PULL, ATLAS_ROW_PULL, BOARDS_CHECK_PULL, BOARDS_ROW_PULL, TARGET_REFS_PULL } from "../../src/host/roam.js";
import { MOVE_READ_PULL } from "../../src/model/atlas-actions.js";
import { PIN_REFS_PULL } from "../../src/model/clipping.js";
import { OUTLINE_PARENTS_PULL } from "../../src/model/outline-drop.js";

const colonKeys = (v) => {
  if (Array.isArray(v)) return v.map(colonKeys);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k.startsWith(":") ? k : `:${k}`] = colonKeys(val);
    return out;
  }
  return v;
};

const plainKeys = (v) => {
  if (Array.isArray(v)) return v.map(plainKeys);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k.startsWith(":") ? k.slice(1) : k] = plainKeys(val);
    return out;
  }
  return v;
};

function parseEntity(entity) {
  if (Array.isArray(entity)) return { key: entity[0], value: entity[1] };
  if (typeof entity === "number") return { key: ":db/id", value: entity }; // a bare entity id, as Roam's pull takes
  const m = /^\[\s*(:[\w/.-]+)\s+"((?:[^"\\]|\\.)*)"\s*\]$/.exec(String(entity));
  if (m) return { key: m[1], value: m[2] };
  return { key: ":block/uid", value: String(entity) };
}

// A pull pattern's :block/children shape: {kids: spec | "rec" | null}. Enough of EDN for the patterns Plexus uses.
function parseEdn(text) {
  const src = String(text);
  let i = 0;
  const ws = () => { while (i < src.length && /[\s,]/.test(src[i])) i += 1; };
  const read = () => {
    ws();
    const c = src[i];
    if (c === "[" || c === "(" || c === "{") {
      const close = c === "[" ? "]" : c === "(" ? ")" : "}";
      i += 1;
      const items = [];
      for (;;) {
        ws();
        if (src[i] === close) { i += 1; break; }
        if (i >= src.length) break;
        items.push(read());
      }
      return { t: c, items };
    }
    if (c === "\"") {
      let j = i + 1;
      while (j < src.length && src[j] !== "\"") j += src[j] === "\\" ? 2 : 1;
      const v = src.slice(i + 1, j);
      i = j + 1;
      return v;
    }
    let j = i;
    while (j < src.length && !/[\s,\[\]{}()]/.test(src[j])) j += 1;
    const tok = src.slice(i, j);
    i = j;
    return tok;
  };
  return read();
}
function childSpec(vec) {
  if (!vec || vec.t !== "[") return null;
  for (const item of vec.items) {
    if (item?.t !== "{") continue;
    for (let k = 0; k + 1 < item.items.length; k += 2) {
      const key = item.items[k];
      const name = typeof key === "string" ? key : key?.t === "(" ? key.items[1] : null;
      if (name !== ":block/children") continue;
      const val = item.items[k + 1];
      return { kids: val === "..." ? "rec" : childSpec(val) };
    }
  }
  return { kids: null };
}
const specCache = new Map();
const specOf = (pattern) => {
  const key = String(pattern);
  if (!specCache.has(key)) {
    let spec = null;
    try { spec = childSpec(parseEdn(key)); } catch { spec = null; }
    specCache.set(key, spec);
  }
  return specCache.get(key);
};
const cutTree = (node, spec, counter) => {
  if (!node || typeof node !== "object") return node;
  if (counter) counter.n += 1;
  const kids = node[":block/children"];
  if (!spec || !Array.isArray(kids)) return node;
  const next = spec.kids === "rec" ? spec : spec.kids;
  if (!next) { delete node[":block/children"]; return node; }
  node[":block/children"] = kids.map((k) => cutTree(k, next, counter));
  return node;
};

// Pull projection for patterns that name :edit/time: only the attributes the pattern lists come back, at every depth,
// the way Roam's pull does. (Other patterns keep the fake's historic "everything but the cut children" result.)
const attrOf = (key) => (typeof key === "string" ? key : key?.t === "(" ? key.items[1] : null);
function project(node, vec) {
  if (!node || typeof node !== "object" || !vec || vec.t !== "[") return node;
  const out = {};
  for (const item of vec.items) {
    if (typeof item === "string") {
      if (item === "*") Object.assign(out, node);
      else if (node[item] !== undefined) out[item] = node[item];
      continue;
    }
    if (item?.t !== "{") continue;
    for (let k = 0; k + 1 < item.items.length; k += 2) {
      const name = attrOf(item.items[k]);
      const val = item.items[k + 1];
      const value = name ? node[name] : undefined;
      if (value === undefined) continue;
      const sub = val === "..." ? vec : val?.t === "[" ? val : null;
      if (Array.isArray(value)) out[name] = sub ? value.map((c) => project(c, sub)) : value;
      else out[name] = sub && value && typeof value === "object" ? project(value, sub) : value;
    }
  }
  return out;
}
// Blocks a projected pull returns, for fake.pullCounter.
const countNodes = (node, vec) => {
  const projected = project(node, vec);
  let n = 0;
  const walk = (x) => { if (!x || typeof x !== "object") return; n += 1; for (const k of x[":block/children"] || []) walk(k); };
  walk(projected);
  return n;
};
const stripStamps = (node) => {
  if (!node || typeof node !== "object") return node;
  delete node[":edit/time"];
  delete node[":page/edit-time"];
  delete node[":page/edit-nonce"];
  if (Array.isArray(node[":block/children"])) node[":block/children"].forEach(stripStamps);
  return node;
};

export function createFakeRoam({ echoDelay = 5, writeDelay = 0, echoMode = "fresh", hash = "#/app/testgraph", pullMany = false, stamps = false } = {}) {
  const blocks = new Map(); // uid -> {uid,string,order,heading,open,props,children[],parent,eid,diagram?}
  const pages = new Map(); // uid -> {uid,title,children[],eid}
  const watches = []; // {pattern, entity, cb, uid}
  const timers = new Set();
  let eidCounter = 100;
  let uidCounter = 0;
  let qHandler = () => [];
  const qRoutes = [];
  let uploadStub = null;

  const fake = {
    echoDelay,
    writeDelay,
    echoMode, // "fresh": echo carries the state at fire time; "snapshot": state right after that write
    log: [],
    calls: [],
    failNext: 0,
    hash,
    roamWatch: false,
    watchRuns: 0,
    pullCounter: null,
    // Roam's stamp clock: :edit/time on a block, :page/edit-time and a fresh :page/edit-nonce on its page per write tx.
    clock: 1000,
    // stamps: true models Roam's :edit/time rules and projects pulls onto the attributes the pattern names.
    // Off, the fake returns no stamps, as it always did.
    stamps,
    // fake.pullLog = []: every pull and pull_many call is recorded as {pattern, entity}.
    pullLog: null,
  };
  const stamp = () => { fake.clock += 1; return fake.clock; };

  const parentOf = (uid) => {
    const b = blocks.get(uid);
    if (!b) return null;
    return b.parent;
  };
  const containerOf = (parentUid) => blocks.get(parentUid) ?? pages.get(parentUid) ?? null;
  const renumber = (parent) => {
    parent.children.forEach((u, i) => { const c = blocks.get(u); if (c) c.order = i; });
  };
  const detach = (uid) => {
    const b = blocks.get(uid);
    const p = b && b.parent ? containerOf(b.parent) : null;
    if (p) { p.children = p.children.filter((u) => u !== uid); renumber(p); }
  };
  const attach = (uid, parentUid, order) => {
    const b = blocks.get(uid);
    const p = containerOf(parentUid);
    if (!p) throw new Error(`fake-roam: unknown parent ${parentUid}`);
    const list = p.children;
    const idx = order === "last" || order == null ? list.length : Math.max(0, Math.min(list.length, order));
    list.splice(idx, 0, uid);
    b.parent = parentUid;
    renumber(p);
  };

  function makeBlock({ uid, string = "", props, heading, open = true }) {
    const b = {
      uid: uid ?? fake.generateUid(),
      string,
      order: 0,
      heading: heading || 0,
      open,
      props: props ? plainKeys(props) : {},
      children: [],
      parent: null,
      eid: ++eidCounter,
      editTime: stamp(),
    };
    b.createTime = b.editTime;
    blocks.set(b.uid, b);
    return b;
  }

  // One fromMarkdown is one undo, even when it builds a nested tree. Generic create/update stay
  // call-counters only: existing undo tests assert call names and must not see blocks disappear.
  const undoStack = [];
  // fake.trackUndo = true: every block/page write is one undo entry that restores the whole tree (opt-in).
  const history = [];
  const redoStack = [];
  const takeState = () => ({ blocks: structuredClone([...blocks]), pages: structuredClone([...pages]) });
  const putState = (state) => {
    const prior = new Map(blocks);
    blocks.clear(); pages.clear();
    for (const [k, v] of state.blocks) blocks.set(k, v);
    for (const [k, v] of state.pages) pages.set(k, v);
    // Undo and redo are edits: a block that comes back different (or comes back at all) gets a fresh stamp.
    for (const [k, b] of blocks) {
      const was = prior.get(k);
      if (!was || was.string !== b.string || JSON.stringify(was.props) !== JSON.stringify(b.props)) b.editTime = stamp();
    }
    for (const p of pages.values()) { p.editTime = stamp(); p.nonce = stamp(); }
    for (const w of watches.slice()) {
      schedule(() => { if (watches.includes(w)) w.cb(null, pull(w.pattern, [":block/uid", w.uid])); }, fake.echoDelay);
    }
  };
  const CONSUMED = new Set(["\\", "#", "`", "*", "-", ".", ">", "[", "]", "(", ")"]);
  const unescapeMeasured = (line) => {
    let out = "";
    const src = String(line ?? "");
    for (let i = 0; i < src.length; i += 1) {
      const next = src[i + 1];
      if (src[i] === "\\" && next != null && CONSUMED.has(next)) {
        out += next;
        i += 1;
      } else out += src[i];
    }
    return out;
  };
  function dropTree(uid) {
    const b = blocks.get(uid);
    if (!b) return;
    for (const child of b.children.slice()) dropTree(child);
    detach(uid);
    blocks.delete(uid);
  }
  function parseMarkdownRoots(markdown) {
    const root = { children: [] };
    const stack = [{ depth: -1, node: root }];
    let current = null;
    for (const line of String(markdown ?? "").split("\n")) {
      if (!line.trim()) continue;
      const bullet = /^(\s*)- (.*)$/.exec(line);
      if (!bullet) {
        if (current) current.string += `\n${unescapeMeasured(line.trim())}`;
        continue;
      }
      const depth = Math.floor(bullet[1].length / 2);
      const node = makeBlock({ string: unescapeMeasured(bullet[2]) });
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      const parent = stack[stack.length - 1].node;
      if (parent === root) root.children.push(node);
      else {
        node.parent = parent.uid;
        parent.children.push(node.uid);
        node.order = parent.children.length - 1;
      }
      stack.push({ depth, node });
      current = node;
    }
    return root.children;
  }

  function pullBlock(uid) {
    const b = blocks.get(uid);
    if (!b) return null;
    const out = { ":db/id": b.eid, ":block/uid": b.uid, ":block/string": b.string, ":block/order": b.order, ":block/open": b.open, ":edit/time": b.editTime };
    if (b.heading) out[":block/heading"] = b.heading;
    if (b.props && Object.keys(b.props).length) out[":block/props"] = colonKeys(b.props);
    if (b.children.length) out[":block/children"] = b.children.map(pullBlock);
    if (b.diagram) {
      out[":diagram/nodes"] = b.diagram.nodes.map((n) => {
        const node = { ":db/id": n.id, ":diagram.node/data": n.data };
        if (n.blockUid) node[":diagram.node/block"] = { ":block/uid": n.blockUid, ":block/string": blocks.get(n.blockUid)?.string ?? "" };
        if (n.parentId != null) node[":diagram.node/parent-node"] = { ":db/id": n.parentId };
        return node;
      });
      out[":diagram/edges"] = b.diagram.edges.map((e) => ({
        ":diagram.edge/source": { ":db/id": e.source },
        ":diagram.edge/target": { ":db/id": e.target },
        ":diagram.edge/data": e.data,
      }));
    }
    return out;
  }

  function pullPage(uid) {
    const p = pages.get(uid);
    if (!p) return null;
    const out = { ":db/id": p.eid, ":block/uid": p.uid, ":node/title": p.title, ":page/edit-time": p.editTime ?? 0, ":page/edit-nonce": p.nonce ?? 0 };
    if (p.children.length) out[":block/children"] = p.children.map(pullBlock);
    return out;
  }

  // Roam's DataScript pull returns at most 1000 values of a ref-many attribute unless the pattern says
  // `(limit :block/children nil)`. `(limit :block/children N)` joins cap their level, outermost first.
  const CHILDREN_CAP = 1000;
  function capChildren(node, caps = [], depth = 0) {
    const kids = node?.[":block/children"];
    if (!kids) return;
    const cap = caps[depth] ?? CHILDREN_CAP;
    if (kids.length > cap) node[":block/children"] = kids.slice(0, cap);
    for (const k of node[":block/children"]) capChildren(k, caps, depth + 1);
  }

  // Atlas Read 1 rows: the block and its exact chain of parents up to the page, one-element :block/_children arrays.
  const DAILY_UID = /^(\d{2})-(\d{2})-(\d{4})$/;
  function atlasChain(uid) {
    const b = blocks.get(uid);
    if (b) {
      const node = { ":block/uid": b.uid, ":block/string": b.string, ":block/order": b.order };
      const up = b.parent ? atlasChain(b.parent) : null;
      if (up) node[":block/_children"] = [up];
      return node;
    }
    const p = pages.get(uid);
    if (!p) return null;
    const node = { ":block/uid": p.uid, ":node/title": p.title };
    const day = DAILY_UID.exec(p.uid);
    if (day) node[":log/id"] = Date.UTC(Number(day[3]), Number(day[1]) - 1, Number(day[2]));
    return node;
  }
  function atlasRow(uid) {
    const b = blocks.get(uid);
    if (!b) return null;
    const row = { ":block/uid": b.uid, ":block/string": b.string, ":block/order": b.order, ":edit/time": b.editTime, ":create/time": b.createTime };
    if (b.props && Object.keys(b.props).length) row[":block/props"] = colonKeys(b.props);
    const up = b.parent ? atlasChain(b.parent) : null;
    if (up) row[":block/_children"] = [up];
    return row;
  }
  // fake.atlasRefs = false: the "diagram" page answers no reverse refs (Read 1 finds nothing).
  function atlasPull(pattern, entity) {
    const { key, value } = parseEntity(entity);
    if (pattern === ATLAS_ROW_PULL) return key === ":block/uid" ? atlasRow(value) : null;
    if (key !== ":node/title" || value !== "diagram" || fake.atlasRefs === false) return null;
    const refs = [];
    for (const b of blocks.values()) if (/\[\[diagram\]\]/.test(b.string)) refs.push(atlasRow(b.uid));
    return refs.length ? { ":db/id": 1, ":block/_refs": refs } : null;
  }

  // API-C: the boards index check rows (a diagram block with its page's stamp) and what refers to a target.
  // A block refers to a page by [[Title]] and to a block by ((uid)); a bare {{diagram}} refers to nothing.
  function pageOf(uid) {
    const chain = topUid(uid);
    return pages.get(chain[chain.length - 1]) ?? null;
  }
  function boardsRow(uid) {
    const b = blocks.get(uid);
    if (!b) return null;
    const p = pageOf(uid);
    const row = { ":block/uid": b.uid, ":block/string": b.string, ":edit/time": b.editTime };
    if (p) row[":block/page"] = { ":block/uid": p.uid, ":node/title": p.title, ":page/edit-time": p.editTime ?? 0, ":page/edit-nonce": p.nonce ?? 0 };
    return row;
  }
  fake.refersTo = (string, uid) => {
    const p = pages.get(uid);
    return String(string ?? "").includes(p ? `[[${p.title}]]` : `((${uid}))`);
  };
  function boardsPull(pattern, entity) {
    const { key, value } = parseEntity(entity);
    if (pattern === BOARDS_ROW_PULL) return key === ":block/uid" ? boardsRow(value) : null;
    if (pattern === BOARDS_CHECK_PULL) {
      if (key !== ":node/title" || value !== "diagram" || fake.atlasRefs === false) return null;
      const refs = [];
      for (const b of blocks.values()) if (/\[\[diagram\]\]/.test(b.string)) refs.push(boardsRow(b.uid));
      return refs.length ? { ":block/_refs": refs } : null;
    }
    const uid = key === ":block/uid" ? value : null;
    if (!uid || (!blocks.has(uid) && !pages.has(uid))) return null;
    const refs = [];
    for (const b of blocks.values()) {
      if (!fake.refersTo(b.string, uid)) continue;
      const p = pageOf(b.uid);
      refs.push({ ":block/uid": b.uid, ...(p ? { ":block/page": { ":block/uid": p.uid, ":page/edit-time": p.editTime ?? 0, ":page/edit-nonce": p.nonce ?? 0 } } : {}) });
    }
    return refs.length ? { ":block/uid": uid, ":block/_refs": refs } : { ":block/uid": uid };
  }
  // API-C: the whole-graph datalog reads the boards list and boardsWith ran, answered from the fake's blocks.
  fake.boardQueries = () => {
    const re = (pat) => new RegExp(pat);
    fake.onQuery(/:find \?u \?s \?pt \?pu :in \$ \?pat/, (q, pat) => {
      const rows = [];
      for (const b of blocks.values()) {
        if (!re(pat).test(b.string)) continue;
        const p = pageOf(b.uid);
        if (p) rows.push([b.uid, b.string, p.title, p.uid]);
      }
      return rows;
    });
    fake.onQuery(/:find \?board \?page \?card :in \$ \?uid \?pat/, (q, target, pat) => {
      const rows = [];
      const seen = new Set();
      for (const b of blocks.values()) {
        if (!fake.refersTo(b.string, target)) continue;
        for (const up of topUid(b.uid).slice(1)) {
          const d = blocks.get(up);
          if (!d || !re(pat).test(d.string)) continue;
          const page = pageOf(d.uid);
          const key = `${d.uid}|${b.uid}`;
          if (!page || seen.has(key)) continue;
          seen.add(key);
          rows.push([d.uid, page.uid, b.uid]);
        }
      }
      return rows;
    });
  };

  function pull(pattern, entity) {
    if (fake.pullLog) fake.pullLog.push({ pattern: String(pattern), entity });
    if (pattern === BOARDS_CHECK_PULL || pattern === BOARDS_ROW_PULL || pattern === TARGET_REFS_PULL) return boardsPull(pattern, entity);
    if (pattern === ATLAS_ROW_PULL || pattern === ATLAS_LIST_PULL) return atlasPull(pattern, entity);
    let out = pullUncapped(pattern, entity);
    // A nil limit holds its level open, so a number after it caps the level it names.
    const childLimits = [...String(pattern).matchAll(/\(limit :block\/children (\d+|nil)\)/g)].map((m) => (m[1] === "nil" ? Infinity : Number(m[1])));
    if (out && childLimits.some(Number.isFinite)) capChildren(out, childLimits);
    else if (out && !String(pattern).includes("(limit :block/children nil)")) capChildren(out);
    if (out && stamps && /:edit\/time|:page\/edit-/.test(String(pattern)) && !String(pattern).includes(":block/_refs")) {
      let vec = null;
      try { vec = parseEdn(String(pattern)); } catch { vec = null; }
      if (fake.pullCounter) fake.pullCounter.n += countNodes(out, vec);
      return vec ? project(out, vec) : out;
    }
    if (out) stripStamps(out);
    // fake.roamWatch: the pull keeps only the children levels the pattern names; fake.pulledNodes counts blocks.
    if (out && fake.roamWatch) {
      const spec = specOf(pattern);
      if (spec) cutTree(out, spec, fake.pullCounter);
    }
    return out;
  }

  function pullUncapped(pattern, entity) {
    const { key, value } = parseEntity(entity);
    let out = null;
    if (key === ":node/title") {
      const p = [...pages.values()].find((x) => x.title === value);
      out = p ? pullPage(p.uid) : null;
    } else if (key === ":db/id") {
      const b = [...blocks.values()].find((x) => x.eid === value);
      out = b ? pullBlock(b.uid) : null;
    } else if (pages.has(value)) out = pullPage(value);
    else out = pullBlock(value);
    // The derived-link source pull (host.linkRows): page and every ancestor as eids, like Roam's :block/parents.
    if (out && String(pattern).startsWith("[:db/id :block/uid :block/string {:block/page [:db/id]} {:block/parents [:db/id]}")) {
      delete out[":block/children"];
      const chain = topUid(out[":block/uid"]).slice(1);
      out[":block/parents"] = chain.map((u) => ({ ":db/id": (blocks.get(u) || pages.get(u))?.eid })).filter((x) => x[":db/id"] != null);
      const pg = chain.length ? pages.get(chain[chain.length - 1]) : null;
      if (pg) out[":block/page"] = { ":db/id": pg.eid };
    }
    // R9: a page parent also carries :node/title, and each nested {:block/_children ...} level is answered.
    if (out && String(pattern).includes(":block/_children")) {
      const levels = String(pattern).split(":block/_children").length - 1;
      const up = (uid, left) => {
        const child = blocks.get(uid);
        const par = child?.parent ? containerOf(child.parent) : null;
        if (!par) return null;
        const node = { ":db/id": par.eid, ":block/uid": par.uid, ":block/string": par.string ?? par.title ?? "" };
        if (par.title != null) node[":node/title"] = par.title;
        if (left > 1) {
          const next = up(par.uid, left - 1);
          if (next) node[":block/_children"] = [next];
        }
        return node;
      };
      const parent = up(out[":block/uid"], levels);
      if (parent) out[":block/_children"] = [parent];
    }
    // The Atlas move pre-read: ancestors as uids, and one level of children (Roam pulls the pattern's one level).
    if (out && String(pattern) === MOVE_READ_PULL) {
      out[":block/parents"] = topUid(out[":block/uid"]).slice(1).map((u) => ({ ":block/uid": u }));
      for (const k of out[":block/children"] || []) delete k[":block/children"];
    }
    // Arrow homes and ANCESTORS_PATTERN ask for parents; a broader board pull must not grow parents.
    const isAncestorsPull = String(pattern).includes("{:block/page [:block/uid :node/title :log/id]} {:block/parents [:block/uid :block/string :block/props :node/title :log/id");
    if (out && (String(pattern) === HOME_PULL || isAncestorsPull)) {
      const chain = topUid(out[":block/uid"]).slice(1);
      out[":block/parents"] = chain.map(parentNode).filter(Boolean);
      if (isAncestorsPull) {
        const pg = chain.length ? pages.get(chain[chain.length - 1]) : null;
        if (pg) {
          const pNode = { ":block/uid": pg.uid, ":node/title": pg.title };
          const day = DAILY_UID.exec(pg.uid);
          if (day) pNode[":log/id"] = Date.UTC(Number(day[3]), Number(day[1]) - 1, Number(day[2]));
          out[":block/page"] = pNode;
        }
      }
    }
    // A PXD-9 tree read asks a placed card's ancestors by this exact pattern.
    if (out && String(pattern) === "[:block/uid {:block/parents [:block/uid]}]") {
      out[":block/parents"] = topUid(out[":block/uid"]).slice(1).map((u) => ({ ":block/uid": u }));
    }
    // FD-1: one drop-time pull of target + parents to refuse drops into any board's block tree.
    if (out && String(pattern) === OUTLINE_PARENTS_PULL) {
      out[":block/parents"] = topUid(out[":block/uid"]).slice(1).map(parentNode).filter(Boolean);
    }
    // The blocks that refer to a clipping's pin, at most three (session.reshapeClipping). Same exact-pattern rule.
    if (out && String(pattern) === PIN_REFS_PULL) {
      const uid = out[":block/uid"];
      const refs = [];
      for (const b of blocks.values()) if (refs.length < 3 && String(b.string ?? "").includes(`((${uid}))`)) refs.push({ ":block/uid": b.uid });
      if (refs.length) out[":block/_refs"] = refs;
    }
    // Arrows that mention a card, for the quiet badge on a nested board. Same exact-pattern rule.
    if (out && String(pattern) === REFS_PULL) {
      const uid = out[":block/uid"];
      const refs = [];
      for (const b of blocks.values()) {
        const plexus = b.props?.plexus;
        if (plexus?.type !== "edge" || (plexus.from !== uid && plexus.to !== uid)) continue;
        refs.push({
          ":db/id": b.eid,
          ":block/uid": b.uid,
          ":block/string": b.string ?? "",
          ":block/props": colonKeys(b.props || {}),
          ":block/parents": topUid(b.uid).slice(1).map(parentNode).filter(Boolean),
        });
      }
      out[":block/_refs"] = refs;
    }
    return out;
  }

  function parentNode(uid) {
    const b = blocks.get(uid);
    const p = pages.get(uid);
    const node = b || p;
    if (!node) return null;
    const props = b?.props;
    return {
      ":db/id": node.eid,
      ":block/uid": uid,
      ":block/string": b?.string ?? p?.title ?? "",
      ...(props && Object.keys(props).length ? { ":block/props": colonKeys(props) } : {}),
      ":block/parents": topUid(uid).slice(1).map((u) => {
        const n = blocks.get(u) || pages.get(u);
        return n ? { ":db/id": n.eid } : null;
      }).filter(Boolean),
    };
  }

  // ---- watches ----
  function topUid(uid) {
    const chain = [];
    let cur = uid;
    while (cur) { chain.push(cur); cur = blocks.get(cur)?.parent ?? null; }
    return chain;
  }

  function schedule(fn, delay) {
    const t = setTimeout(() => { timers.delete(t); fn(); }, delay);
    timers.add(t);
  }

  // Roam: 100 ms after the last transaction every watch pulls again; a changed result calls back with old and new.
  let roamTimer = null;
  function roamNotify() {
    if (roamTimer) { clearTimeout(roamTimer); timers.delete(roamTimer); }
    roamTimer = setTimeout(() => {
      timers.delete(roamTimer);
      roamTimer = null;
      fake.watchRuns += 1;
      for (const w of watches.slice()) {
        if (!watches.includes(w)) continue;
        const after = pull(w.pattern, w.entity);
        const key = JSON.stringify(after);
        if (key === w.past) continue;
        const before = w.past == null ? null : JSON.parse(w.past);
        w.past = key;
        w.cb(before, after);
      }
    }, fake.echoDelay);
    timers.add(roamTimer);
  }

  function notify(uid, before, chainBefore = []) {
    if (fake.roamWatch) { roamNotify(); return; }
    const chain = new Set([...topUid(uid), ...chainBefore]);
    for (const w of watches.slice()) {
      if (!chain.has(w.uid)) continue;
      const after = fake.echoMode === "snapshot" ? structuredClone(pull(w.pattern, [":block/uid", w.uid])) : null;
      schedule(() => {
        if (!watches.includes(w)) return;
        w.cb(before.get(w.uid) ?? null, fake.echoMode === "snapshot" ? after : pull(w.pattern, [":block/uid", w.uid]));
      }, fake.echoDelay);
    }
  }

  function snapshotBefore(uid) {
    const before = new Map();
    if (fake.roamWatch) return before;
    for (const w of watches) before.set(w.uid, structuredClone(pull(w.pattern, [":block/uid", w.uid])));
    return before;
  }

  function write(uid, fn, logEntry) {
    return new Promise((resolve, reject) => {
      const run = () => {
        if (fake.failNext > 0) {
          fake.failNext--;
          fake.log.push(["fail", ...logEntry]);
          reject(new Error("fake-roam: write failed"));
          return;
        }
        const before = snapshotBefore(uid);
        const chainBefore = topUid(uid);
        if (fake.trackUndo) {
          const entries = logEntry[0] === "page-create" ? fake.pageCreateEntries || 1 : 1; // real Roam may stack more than one
          for (let i = 0; i < entries; i += 1) history.push(takeState());
          redoStack.length = 0;
        }
        fn();
        // Every write transaction stamps its page's :page/edit-time and a fresh :page/edit-nonce.
        for (const id of new Set([...chainBefore, ...topUid(uid)])) {
          const page = pages.get(id);
          if (page) { page.editTime = stamp(); page.nonce = stamp(); }
        }
        fake.log.push(logEntry);
        notify(uid, before, chainBefore);
        resolve();
      };
      if (fake.writeDelay > 0) schedule(run, fake.writeDelay);
      else run();
    });
  }

  const runQ = (query, ...inputs) => {
    for (const r of qRoutes) if (r.match.test(String(query))) { r.calls.push([query, ...inputs]); return r.fn(query, ...inputs); }
    return qHandler(query, ...inputs);
  };

  const api = {
    util: { generateUID: () => fake.generateUid() },
    data: {
      pull,
      q: (...args) => runQ(...args),
      fast: { q: (...args) => runQ(...args) },
      ...(pullMany ? {
        pull_many(pattern, entities) {
          if (fake.pullLog) fake.pullLog.push({ pattern: String(pattern), many: entities.length });
          const log = fake.pullLog;
          fake.pullLog = null;
          try { return entities.map((entity) => pull(pattern, entity)); } finally { fake.pullLog = log; }
        },
      } : {}),
      addPullWatch(pattern, entity, cb) {
        const { value } = parseEntity(entity);
        const past = fake.roamWatch ? JSON.stringify(pull(pattern, entity)) : null;
        watches.push({ pattern, entity, cb, uid: value, past });
        return true;
      },
      removePullWatch(pattern, entity, cb) {
        const i = watches.findIndex((w) => w.cb === cb && w.entity === entity);
        if (i >= 0) watches.splice(i, 1);
        return true;
      },
      block: {
        create({ location, block }) {
          return write(block.uid ?? location["parent-uid"], () => {
            const b = makeBlock({ uid: block.uid, string: block.string ?? "", props: block.props, heading: block.heading, open: block.open ?? true });
            block.uid = b.uid;
            attach(b.uid, location["parent-uid"], location.order);
          }, ["create", block.uid ?? "?"]);
        },
        update({ block }) {
          const { uid, ...fields } = block;
          return write(uid, () => {
            const b = blocks.get(uid);
            if (!b) throw new Error(`fake-roam: update unknown ${uid}`);
            // Roam stamps :edit/time on the entity whose string or props changed.
            const nextProps = fields.props !== undefined ? plainKeys(fields.props) : undefined;
            if ((fields.string !== undefined && fields.string !== b.string)
              || (nextProps !== undefined && JSON.stringify(nextProps) !== JSON.stringify(b.props))) {
              b.editTime = stamp();
              // Roam also re-stamps every block that references the edited one: an edge `((A)) → x → ((B))` is
              // stamped by any text or props write on card A (live, PhD MAIN 2026-10-13).
              if (stamps) for (const r of blocks.values()) if (r !== b && r.string.includes(`((${uid}))`)) r.editTime = stamp();
            }
            if (fields.string !== undefined) b.string = fields.string;
            if (nextProps !== undefined) b.props = nextProps;
            if (fields.open !== undefined) b.open = fields.open;
            if (fields.heading !== undefined) b.heading = fields.heading;
          }, ["update", uid, structuredClone(fields)]);
        },
        move({ location, block }) {
          return write(block.uid, () => {
            detach(block.uid);
            attach(block.uid, location["parent-uid"], location.order);
          }, ["move", block.uid, location["parent-uid"], location.order ?? "last"]);
        },
        delete({ block }) {
          return write(block.uid, () => {
            const drop = (u) => {
              const b = blocks.get(u);
              if (!b) return;
              b.children.slice().forEach(drop);
              blocks.delete(u);
            };
            detach(block.uid);
            drop(block.uid);
          }, ["delete", block.uid]);
        },
        fromMarkdown({ location, "markdown-string": markdown }) {
          const parentUid = location?.["parent-uid"];
          const entry = ["fromMarkdown", parentUid, 0];
          let uids = [];
          return write(parentUid, () => {
            const roots = parseMarkdownRoots(markdown);
            uids = roots.map((node) => node.uid);
            entry[2] = roots.length;
            const start = location?.order;
            roots.forEach((node, i) => {
              const order = typeof start === "number" ? start + i : "last";
              attach(node.uid, parentUid, order);
            });
            if (!fake.trackUndo) undoStack.push(() => { for (const node of roots) dropTree(node.uid); });
            try { fake.onFromMarkdown?.(uids); } catch { /* a test hook must not abort the write */ }
          }, entry).then(() => ({ uids }));
        },
      },
      page: {
        create({ page }) {
          return write(page.uid ?? page.title, () => {
            const uid = page.uid ?? fake.generateUid();
            pages.set(uid, { uid, title: page.title, children: [], eid: ++eidCounter });
          }, ["page-create", page.uid ?? "?", page.title]);
        },
        delete({ page }) {
          return write(page.uid, () => {
            const p = pages.get(page.uid);
            if (!p) return;
            for (const u of p.children.slice()) dropTree(u);
            pages.delete(page.uid);
          }, ["page-delete", page.uid]);
        },
        update(arg) {
          const page = arg?.page || {};
          const nextTitle = arg?.new?.title ?? (page.uid ? page.title : undefined);
          return write(page.uid || page.title, () => {
            let found = null;
            for (const p of pages.values()) {
              if (page.uid && p.uid === page.uid) found = p;
              else if (!page.uid && page.title && p.title === page.title) found = p;
            }
            if (!found) throw new Error(`fake-roam: page update unknown ${page.uid || page.title}`);
            if (nextTitle !== undefined) found.title = nextTitle;
          }, ["page-update", page.uid || page.title, nextTitle]);
        },
      },
      undo() {
        fake.calls.push(["undo"]);
        if (fake.trackUndo) {
          const prev = history.pop();
          if (prev) { redoStack.push(takeState()); putState(prev); }
          return Promise.resolve();
        }
        const fn = undoStack.pop();
        if (typeof fn === "function") fn();
        return Promise.resolve();
      },
      redo() {
        fake.calls.push(["redo"]);
        if (fake.trackUndo) {
          const next = redoStack.pop();
          if (next) { history.push(takeState()); putState(next); }
        }
        return Promise.resolve();
      },
    },
    get file() {
      if (!uploadStub && !fileGetStub && !fileDeleteStub) return undefined;
      const file = {};
      if (uploadStub) file.upload = uploadStub;
      if (fileGetStub) file.get = fileGetStub;
      if (fileDeleteStub) file.delete = fileDeleteStub;
      return file;
    },
    ui: {
      rightSidebar: { addWindow: (arg) => { fake.calls.push(["addWindow", arg]); return Promise.resolve(); } },
      mainWindow: { openBlock: (arg) => { fake.calls.push(["openBlock", arg]); return Promise.resolve(); } },
      components: {
        renderString(arg) { fake.calls.push(["renderString", arg]); mark(arg.el, `[string:${arg.string}]`); },
        renderBlock(arg) { fake.calls.push(["renderBlock", arg]); mark(arg.el, `[block:${arg.uid}]`); },
        renderPage(arg) { fake.calls.push(["renderPage", arg]); mark(arg.el, `[page:${arg.uid}]`); },
        unmountNode(arg) { fake.calls.push(["unmountNode", arg]); mark(arg.el, ""); },
      },
    },
  };
  function mark(el, text) {
    if (el && typeof el === "object" && "textContent" in el) el.textContent = text;
  }

  // ---- storage ----
  const store = new Map();
  fake.storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    _map: store,
  };

  fake.api = api;
  fake.onFromMarkdown = null;
  fake.pushUndo = (fn) => { if (typeof fn === "function") undoStack.push(fn); };
  // trackUndo: how many entries Roam's own undo and redo stacks hold now (PXD-21).
  fake.nativeDepth = () => ({ undo: history.length, redo: redoStack.length });
  fake.dropTree = (uid) => dropTree(uid);
  fake.stampProps = (uid, props) => {
    const b = blocks.get(uid);
    if (!b || !props || typeof props !== "object") return;
    Object.assign(b.props, plainKeys(props));
  };
  fake.generateUid = () => `gen${String(++uidCounter).padStart(6, "0")}`;
  fake.setQ = (fn) => { qHandler = fn; };
  // Route q calls whose query text matches `match` (RegExp) to fn; returns {calls} for asserting.
  fake.onQuery = (match, fn) => { const r = { match, fn, calls: [] }; qRoutes.push(r); return r; };
  let fileGetStub = null;
  let fileDeleteStub = null;
  fake.setUpload = (fn) => { uploadStub = fn; };
  fake.setFileGet = (fn) => { fileGetStub = fn; };
  fake.setFileDelete = (fn) => { fileDeleteStub = fn; };
  fake.watchCount = () => watches.length;
  fake.watchList = () => watches.map((w) => ({ uid: w.uid, pattern: String(w.pattern) }));
  fake.pull = (uid) => pull("[*]", [":block/uid", uid]);
  fake.block = (uid) => {
    const b = blocks.get(uid);
    return b ? { uid: b.uid, string: b.string, order: b.order, heading: b.heading, open: b.open, props: structuredClone(b.props), parent: b.parent, children: b.children.slice() } : null;
  };
  fake.props = (uid) => structuredClone(blocks.get(uid)?.props ?? null);
  // A change no transaction made here (a fold, which Roam does not stamp; an edit synced in from another device): no
  // page stamp, no watch callback.
  fake.quiet = (uid, fields) => { const b = blocks.get(uid); if (b) Object.assign(b, fields); };
  fake.children = (uid) => (containerOf(uid)?.children ?? []).slice();
  fake.has = (uid) => blocks.has(uid) || pages.has(uid);
  fake.writesLog = () => fake.log.filter((e) => e[0] !== "fail");
  fake.clearLog = () => { fake.log.length = 0; fake.calls.length = 0; };
  fake.flush = () => new Promise((resolve) => {
    const tick = () => (timers.size ? setTimeout(tick, Math.max(2, fake.echoDelay)) : resolve());
    setTimeout(tick, 0);
  });

  fake.seedPage = ({ title, uid = fake.generateUid(), children = [] }) => {
    pages.set(uid, { uid, title, children: [], eid: ++eidCounter });
    seedChildren(uid, children);
    return uid;
  };

  function seedChildren(parentUid, list) {
    for (const c of list) {
      const b = makeBlock({ uid: c.uid, string: c.string, props: c.props, heading: c.heading, open: c.open ?? true });
      attach(b.uid, parentUid, "last");
      if (c.children?.length) seedChildren(b.uid, c.children);
    }
  }

  // diagram: {nodes:[{id, blockUid, data, parentId?}], edges:[{source, target, data}]} (native :diagram/* entities)
  fake.seedBoard = ({ uid, string = "{{[[diagram]]}}", props, children = [], parent, diagram }) => {
    const b = makeBlock({ uid, string, props });
    if (diagram) b.diagram = diagram;
    if (parent) attach(b.uid, parent, "last");
    seedChildren(b.uid, children);
    return b.uid;
  };

  return fake;
}
