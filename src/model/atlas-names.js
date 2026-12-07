// Plexus Atlas levels: the page names behind the levels (docs/spec-plexus-levels.md section 3). Pure. The hierarchy is
// Roam's namespace titles and nothing else: `Projects/Alpha` is under `Projects`, whether or not `Projects` is a page.
// Imported by the index and the layout only; start code never reaches it.

// The same order as cmpText in atlas-layout.js (copied, so this file does not import the layout).
const cmpText = (a, b) => {
  const la = String(a).toLowerCase();
  const lb = String(b).toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

const ROOT = "";
const edgeSpace = (part) => part !== part.trim();

// A title is a namespace path when it has no line break and no [[ or ]], and every part between slashes is non-empty
// with no white space at either end. Anything else is one name.
export function splitTitle(title) {
  if (typeof title !== "string" || !title) return [];
  if (!title.includes("/")) return [title];
  if (/[\r\n]/.test(title) || title.includes("[[") || title.includes("]]")) return [title];
  const parts = title.split("/");
  for (const part of parts) if (!part || edgeSpace(part)) return [title];
  return parts;
}

export function parentTitle(title) {
  const parts = splitTitle(title);
  return parts.length < 2 ? null : parts.slice(0, -1).join("/");
}

const keyOf = (prefix) => (typeof prefix === "string" ? prefix : ROOT);

// Children by prefix: a title of two parts or more adds itself under its parent and every ancestor under its own
// parent, so a prefix with no page (a namespace) still has its children. The first part of a path sits under ROOT.
function linkInto(kids, title) {
  const parts = splitTitle(title);
  if (parts.length < 2) return;
  let parent = ROOT;
  let path = "";
  for (let i = 0; i < parts.length; i += 1) {
    path = i ? `${path}/${parts[i]}` : parts[i];
    let set = kids.get(parent);
    if (!set) { set = new Set(); kids.set(parent, set); }
    set.add(path);
    parent = path;
  }
}

const sameSet = (set, titles) => {
  if (!set || set.size !== titles.length) return false;
  for (const t of titles) if (!set.has(t)) return false;
  return true;
};

export function createNameTree() {
  let loadedSet = null; // titles with "/" from the last load; null until the first
  let loadedKids = new Map(); // the children the loaded titles imply
  const added = new Set(); // pages known to exist: made here, or named by the page under the Atlas
  const known = new Map(); // title → true | false, from pagesExist, diagram pages, or a check by the caller
  const noted = new Set(); // titles a caller saw exist (note): in `known` and in the tree until a load answers for them
  let kids = new Map(); // loadedKids plus what `added` implies
  let sorted = new Map(); // prefix → sorted array, until the tree changes
  let version = 0;

  const changed = () => {
    sorted = new Map();
    version += 1;
  };
  // The query is the newer word on every title with "/": a fact a caller noted about one goes when a load completes.
  const dropSlashFacts = () => {
    let any = false;
    for (const t of [...known.keys()]) if (t.includes("/")) { known.delete(t); any = true; }
    for (const t of [...noted]) if (t.includes("/")) noted.delete(t);
    return any;
  };
  const relink = () => {
    kids = new Map();
    for (const [p, set] of loadedKids) kids.set(p, new Set(set));
    for (const t of added) linkInto(kids, t);
    for (const t of noted) linkInto(kids, t);
  };

  // A load in steps: step(shouldStop) links titles until shouldStop() says the slice is over and returns true once the
  // whole list is in. Nothing the tree answers changes until the last step. A list equal to the last one is no work.
  function loadSteps(titles) {
    const list = Array.isArray(titles) ? titles.filter((t) => typeof t === "string" && t) : [];
    let at = 0;
    let next = null;
    let nextKids = null;
    let done = false;
    let didChange = false;
    const EVERY = 64;
    return {
      step(shouldStop = () => false) {
        if (done) return true;
        if (next === null) {
          if (sameSet(loadedSet, list)) {
            done = true;
            if (dropSlashFacts()) { relink(); changed(); didChange = true; }
            return true;
          }
          next = new Set();
          nextKids = new Map();
        }
        while (at < list.length) {
          const end = Math.min(list.length, at + EVERY);
          for (; at < end; at += 1) {
            const t = list[at];
            next.add(t);
            linkInto(nextKids, t);
          }
          if (at < list.length && shouldStop()) return false;
        }
        loadedSet = next;
        loadedKids = nextKids;
        dropSlashFacts();
        relink();
        changed();
        didChange = true;
        done = true;
        return true;
      },
      changed: () => didChange,
      done: () => done,
    };
  }

  return {
    load(titles) {
      const steps = loadSteps(titles);
      steps.step();
      return steps.changed();
    },
    loadSteps,
    setKnown(existing = [], missing = []) {
      let any = false;
      for (const t of existing || []) {
        if (typeof t !== "string" || !t || known.get(t) === true) continue;
        known.set(t, true);
        any = true;
      }
      let unlinked = false;
      for (const t of missing || []) {
        if (typeof t !== "string" || !t || known.get(t) === false) continue;
        known.set(t, false);
        if (noted.delete(t)) unlinked = true;
        any = true;
      }
      if (unlinked) relink();
      if (any) changed();
      return any;
    },
    // A page the caller saw exist (the page under the Atlas, a level entered, a page opened). Held like a pagesExist
    // answer: shown under its parent at once, and replaced by the next completed load for a title with "/".
    note(title) {
      if (typeof title !== "string" || !title || added.has(title)) return false;
      let any = false;
      if (known.get(title) !== true) { known.set(title, true); any = true; }
      if (!noted.has(title)) {
        noted.add(title);
        linkInto(kids, title);
        any = true;
      }
      if (any) changed();
      return any;
    },
    add(title) {
      if (typeof title !== "string" || !title) return false;
      let any = false;
      if (known.get(title) === false) { known.delete(title); any = true; }
      if (!added.has(title)) {
        added.add(title);
        linkInto(kids, title);
        any = true;
      }
      if (any) changed();
      return any;
    },
    // A page the caller found missing after it was added or loaded (deleted or renamed elsewhere).
    forget(title) {
      if (typeof title !== "string" || !title) return false;
      const was = added.delete(title);
      const wasNoted = noted.delete(title);
      if (was || wasNoted) relink();
      if (known.get(title) === false && !was) return false;
      known.set(title, false);
      changed();
      return true;
    },
    has(title) {
      if (typeof title !== "string" || !title) return null;
      if (added.has(title)) return true;
      if (known.has(title)) return known.get(title);
      if (loadedSet) {
        if (loadedSet.has(title)) return true;
        if (title.includes("/")) return false;
      }
      return null;
    },
    kids(prefix) {
      const key = keyOf(prefix);
      let list = sorted.get(key);
      if (!list) {
        const set = kids.get(key);
        list = set ? [...set].sort(cmpText) : [];
        sorted.set(key, list);
      }
      return list;
    },
    count(prefix) {
      return kids.get(keyOf(prefix))?.size ?? 0;
    },
    loaded: () => loadedSet !== null,
    ver: () => version,
  };
}
