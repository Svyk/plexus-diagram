// A stand-in for session.margin (contract-diagram.wo.md) for pane tests: notes are plain blocks, the model is the
// shared core's buildMargin, writes are recorded. Made-up text only.
import { buildMargin } from "../../src/vendor/margin/core/index.js";

// hostKids(anchorUid) -> [{ uid, string }] (optional): blocks a pane wrote straight under a highlight count as notes too,
// as the real margin reads every child of a highlight.
export function createFakeMargin({ notes = [], hostKids = null } = {}) {
  const store = notes.map((n) => ({ children: [], ...n }));
  const calls = { read: [], addNote: [], link: [], unlink: [], relabel: [], open: [], watch: 0, stop: 0, mounted: 0, unmounted: 0, kitHost: 0, kitHostArgs: [] };
  let failNext = false;
  const watchers = new Set();
  let rev = 0;
  const margin = {
    calls,
    store,
    async read(anchors) {
      calls.read.push(anchors.map((a) => a.uid));
      // As the real margin when the anchor read fails: an empty model marked failed.
      if (failNext) { failNext = false; return { notes: [], byAnchor: new Map(), anchors: new Map(), missing: [], rev, failed: true }; }
      // As the real margin: only notes under these anchors or linking to one of them.
      const uids = new Set(anchors.map((a) => a.uid));
      const reaches = (n) => uids.has(n.parent) || JSON.stringify(n.children || []).match(/\(\(([\w-]+)\)\)/g)?.some((r) => uids.has(r.slice(2, -2)));
      const written = typeof hostKids === "function"
        ? anchors.flatMap((a) => (hostKids(a.uid) || []).filter((k) => !store.some((n) => n.uid === k.uid)).map((k) => ({ uid: k.uid, string: k.string ?? "", parent: a.uid, children: [] })))
        : [];
      const model = buildMargin({ anchors, notes: [...store.filter(reaches), ...written] });
      return { ...model, anchors: new Map(), missing: [], rev };
    },
    async addNote({ anchor, text = "" }) {
      calls.addNote.push({ anchor, text });
      const uid = `note${store.length + 1}`;
      store.push({ uid, string: text, parent: anchor, children: [] });
      rev += 1;
      return { ok: true, uid };
    },
    async link({ note, target, label }) {
      calls.link.push({ note, target, label });
      const n = store.find((x) => x.uid === note);
      n.children.push({ uid: `a${calls.link.length}`, string: `${label}:: ((${target}))`, order: n.children.length, children: [] });
      rev += 1;
      return { ok: true };
    },
    async unlink({ note, link }) { calls.unlink.push({ note, link }); return { ok: true }; },
    async relabel({ note, link, label }) { calls.relabel.push({ note, link, label }); return { ok: true }; },
    checkLabel: (label) => ({ ok: true, label: String(label).trim() }),
    labels: () => ({ recent: [], suggested: [] }),
    watch(anchors, onChange) {
      calls.watch += 1;
      watchers.add(onChange);
      return () => { calls.stop += 1; watchers.delete(onChange); };
    },
    fire() { for (const fn of [...watchers]) fn(); },
    failNextRead() { failNext = true; },
    watching: () => watchers.size,
    open(uid, opts) { calls.open.push([uid, opts]); },
    kitHost(opts = {}) {
      calls.kitHost += 1;
      calls.kitHostArgs.push(opts);
      return {
        mountNote(noteId, el) {
          calls.mounted += 1;
          el.textContent = store.find((n) => n.uid === noteId)?.string || "";
          return () => { calls.unmounted += 1; };
        },
        link: (noteId, anchorId, label) => margin.link({ note: noteId, target: anchorId, label }),
        unlink: (noteId, link) => margin.unlink({ note: noteId, link }),
        relabel: (noteId, link, label) => margin.relabel({ note: noteId, link, label }),
        open: (target, link) => margin.open(target, { link }),
        labels: () => [],
        checkLabel: margin.checkLabel,
        theme: () => "light",
      };
    },
  };
  return margin;
}

// The stub DOM has no parentNode, nextSibling or ownerDocument; the margin kit reads them.
export function kitReadyDom(stub) {
  const doc = stub.document;
  const patch = (el) => {
    if (!el || typeof el !== "object" || el.nodeType !== 1) return el;
    if (!el.ownerDocument) el.ownerDocument = doc;
    if (!Object.getOwnPropertyDescriptor(el, "parentNode")) {
      Object.defineProperty(el, "parentNode", { get() { return el.parentElement || null; }, configurable: true });
    }
    if (!Object.getOwnPropertyDescriptor(el, "nextSibling")) {
      Object.defineProperty(el, "nextSibling", {
        get() {
          const list = el.parentElement?._kids;
          if (!list) return null;
          return list[list.indexOf(el) + 1] || null;
        },
        configurable: true,
      });
    }
    return el;
  };
  const make = doc.createElement.bind(doc);
  const makeNs = doc.createElementNS.bind(doc);
  doc.createElement = (tag) => patch(make(tag));
  doc.createElementNS = (ns, tag) => patch(makeNs(ns, tag));
  patch(doc.body);
  patch(doc.documentElement);
  return stub;
}

// A ResizeObserver that remembers what it watches, so a test can deliver a size change to the right one.
export function recordingResizeObserver(stub) {
  const list = [];
  class Rec {
    constructor(cb) { this.cb = cb; this.targets = new Set(); list.push(this); }
    observe(t) { this.targets.add(t); }
    unobserve(t) { this.targets.delete(t); }
    disconnect() { this.targets.clear(); }
  }
  stub.window.ResizeObserver = Rec;
  globalThis.ResizeObserver = Rec;
  return {
    list,
    watching: (el) => list.filter((o) => o.targets.has(el)),
    resize(el) { for (const o of list) if (o.targets.has(el)) o.cb([{ target: el, contentRect: el.getBoundingClientRect() }]); },
  };
}

export const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });

// A toy layout for the stub DOM: rules(el) gives an element's client rect (or null for the stub's zero rect),
// read every time, so it follows the pane's width and the paragraph order. A test can still set _rect by hand.
export function fakeLayout(stub, rules) {
  const doc = stub.document;
  const make = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = make(tag);
    let own = null;
    Object.defineProperty(el, "_rect", {
      get() { return own || rules(el) || null; },
      set(v) { own = v; },
      configurable: true,
    });
    return el;
  };
  return stub;
}
