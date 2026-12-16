// MN-2 test graph: blocks and pages in memory with a small EDN pull evaluator (attributes, nested maps, the limit form,
// :block/children, :block/_children, :block/_refs computed from ((uid)) in strings). Writes as the Roam host makes them.
// Made-up neutral text only.

function tokenize(text) {
  const out = [];
  const re = /\s*([[\]{}()]|[^\s[\]{}()]+)/gy;
  let m;
  while ((m = re.exec(text)) && m[1]) out.push(m[1]);
  return out;
}

export function parseEdn(text) {
  const toks = tokenize(String(text));
  let i = 0;
  const read = () => {
    const t = toks[i++];
    if (t === "[" || t === "(") {
      const close = t === "[" ? "]" : ")";
      const list = [];
      while (toks[i] !== close) {
        if (i >= toks.length) throw new Error("unclosed");
        list.push(read());
      }
      i += 1;
      return t === "[" ? list : { list };
    }
    if (t === "{") {
      const map = [];
      while (toks[i] !== "}") {
        if (i >= toks.length) throw new Error("unclosed map");
        map.push([read(), read()]);
      }
      i += 1;
      return { map };
    }
    if (t === "nil") return null;
    if (/^-?\d+$/.test(t)) return Number(t);
    return t;
  };
  return read();
}

export function createMarginGraph() {
  const blocks = new Map(); // uid -> { uid, eid, string, order, parent, props, kids: [] }
  const pages = new Map(); // uid -> { uid, eid, title, kids: [] }
  let eid = 100;
  let seq = 0;
  const g = {
    pulls: [],
    writes: [],
    groups: [],
    blocks,
    pages,
    failNext: 0,
  };
  const kidsOf = (uid) => (blocks.get(uid) || pages.get(uid))?.kids;
  const renumber = (parent) => kidsOf(parent)?.forEach((u, i) => { blocks.get(u).order = i; });

  g.newUid = () => `u${String(++seq).padStart(8, "0")}`;
  g.page = (title, uid = g.newUid()) => {
    pages.set(uid, { uid, eid: ++eid, title, kids: [] });
    return uid;
  };
  g.add = (parent, string, { uid = g.newUid(), props = null, order = "last" } = {}) => {
    const list = kidsOf(parent);
    if (!list) throw new Error(`no parent ${parent}`);
    blocks.set(uid, { uid, eid: ++eid, string: String(string), order: 0, parent, props });
    blocks.get(uid).kids = [];
    if (order === "last" || order >= list.length) list.push(uid);
    else list.splice(Math.max(0, order), 0, uid);
    renumber(parent);
    return uid;
  };
  // tree(parent, [string | [string, [children...]] | { s, uid, props, kids }]) -> uids of the top level
  g.tree = (parent, rows) => rows.map((row) => {
    if (typeof row === "string") return g.add(parent, row);
    if (Array.isArray(row)) {
      const uid = g.add(parent, row[0]);
      g.tree(uid, row[1] || []);
      return uid;
    }
    const uid = g.add(parent, row.s, { uid: row.uid, props: row.props });
    g.tree(uid, row.kids || []);
    return uid;
  });
  g.remove = (uid) => {
    const b = blocks.get(uid);
    if (!b) return;
    for (const k of [...b.kids]) g.remove(k);
    blocks.delete(uid);
    const list = kidsOf(b.parent);
    if (list) {
      list.splice(list.indexOf(uid), 1);
      renumber(b.parent);
    }
  };
  g.setProps = (uid, props) => { blocks.get(uid).props = props; };
  g.string = (uid) => blocks.get(uid)?.string ?? null;
  g.childStrings = (uid) => (kidsOf(uid) || []).map((k) => blocks.get(k).string);

  const refersTo = (b, uid) => b.string.includes(`((${uid}))`);
  const project = (ent, vec) => {
    const isPage = pages.has(ent.uid) && !blocks.has(ent.uid);
    const out = {};
    for (const item of vec) {
      if (typeof item === "string") {
        if (item === ":db/id") out[item] = ent.eid;
        else if (item === ":block/uid") out[item] = ent.uid;
        else if (item === ":block/string" && !isPage) out[item] = ent.string;
        else if (item === ":block/order" && !isPage) out[item] = ent.order;
        else if (item === ":block/props" && !isPage && ent.props) out[item] = ent.props;
        else if (item === ":node/title" && isPage) out[item] = ent.title;
        continue;
      }
      for (const [rawKey, sub] of item.map) {
        let key = rawKey;
        let cap = 1000;
        if (rawKey && typeof rawKey === "object" && rawKey.list) {
          if (rawKey.list[0] !== "limit") throw new Error(`unknown form ${JSON.stringify(rawKey)}`);
          key = rawKey.list[1];
          cap = rawKey.list[2] === null ? Infinity : rawKey.list[2];
        }
        let vals = [];
        if (key === ":block/children") vals = (ent.kids || []).map((k) => blocks.get(k));
        else if (key === ":block/_children") {
          const p = ent.parent ? (blocks.get(ent.parent) || pages.get(ent.parent)) : null;
          vals = p ? [p] : [];
        } else if (key === ":block/_refs") vals = [...blocks.values()].filter((b) => refersTo(b, ent.uid));
        else throw new Error(`unknown key ${key}`);
        if (!vals.length) continue;
        out[key] = vals.slice(0, cap).map((v) => project(v, sub));
      }
    }
    return out;
  };
  g.pull = (pattern, entity) => {
    const vec = parseEdn(pattern);
    let ent = null;
    if (typeof entity === "number") ent = [...blocks.values(), ...pages.values()].find((x) => x.eid === entity) || null;
    else {
      const uid = Array.isArray(entity) ? entity[1] : entity;
      ent = blocks.get(uid) || pages.get(uid) || null;
    }
    return ent ? project(ent, vec) : null;
  };
  // The host's marginPull: aligned, null for a missing entity, null as a whole when failNext is set.
  g.marginPull = (pattern, ids) => {
    g.pulls.push({ pattern, n: ids.length, ids: [...ids] });
    if (g.failNext > 0) {
      g.failNext -= 1;
      return null;
    }
    return ids.map((id) => g.pull(pattern, typeof id === "number" ? id : [":block/uid", id]));
  };

  // A host with the write surface the margin uses.
  g.host = {
    marginPull: (...args) => g.marginPull(...args),
    generateUid: () => g.newUid(),
    graphName: () => "tea-graph",
    async createBlock({ parentUid, order = "last", uid, string = "" }) {
      if (g.failWrite) throw new Error("write refused");
      const made = g.add(parentUid, string, { uid: uid ?? g.newUid(), order });
      g.writes.push(["create", parentUid, made, string]);
      return made;
    },
    async updateString(uid, string) {
      if (g.failWrite) throw new Error("write refused");
      blocks.get(uid).string = string;
      g.writes.push(["update", uid, string]);
    },
    async deleteBlock(uid) {
      if (g.failWrite) throw new Error("write refused");
      g.remove(uid);
      g.writes.push(["delete", uid]);
    },
    async group(fn, label) {
      const entry = { label, writes: g.writes.length };
      g.groups.push(entry);
      const res = await fn();
      entry.end = g.writes.length;
      return res;
    },
    passThroughNames: () => new Set(["roam/meta"]),
  };
  return g;
}

// A queue like the session's: one job at a time.
export function fakeQueue() {
  let tail = Promise.resolve();
  const q = { runs: 0 };
  q.run = (fn) => {
    q.runs += 1;
    const next = tail.then(() => fn());
    tail = next.catch(() => {});
    return next;
  };
  return q;
}
