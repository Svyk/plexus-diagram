import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { MARGIN_ROOT_CLASS, createKitHost } from "../src/margin/kit-host.js";

function fakeMargin() {
  const calls = [];
  const rec = (name) => (args) => { calls.push([name, args]); return Promise.resolve({ ok: true }); };
  return {
    calls,
    lastAnchors: new Map([["hl1aaaaaa", { preview: "The leaves are rolled" }]]),
    link: rec("link"),
    unlink: rec("unlink"),
    relabel: rec("relabel"),
    addNote: rec("addNote"),
    open: (uid, opts) => { calls.push(["open", uid, opts]); return true; },
    labels: () => ({ recent: ["contradicts"], suggested: ["about", "supports"] }),
    checkLabel: (label) => (label.includes(":") ? { ok: false, reason: "has-colons" } : { ok: true, label: label.trim() }),
  };
}

function fakeHost(doc = null) {
  const calls = [];
  return {
    calls,
    renderBlock: (el, uid, opts) => {
      calls.push(["render", uid, opts]);
      if (doc) el.appendChild(doc.createElement("textarea"));
    },
    unmount: (el) => calls.push(["unmount", el === undefined ? "none" : "el"]),
    endPlexusFocus: (opts) => calls.push(["end", Boolean(opts?.within)]),
  };
}

// The column's shape: root > div.mgn-root.mgn-column > div.mgn-note > div.mgn-note__body
function columnDom(stub) {
  const doc = stub.document;
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const column = doc.createElement("div");
  column.className = "mgn-root mgn-column";
  root.appendChild(column);
  const box = doc.createElement("div");
  box.className = "mgn-note";
  column.appendChild(box);
  const body = doc.createElement("div");
  body.className = "mgn-note__body";
  box.appendChild(body);
  return { doc, root, column, box, body };
}

test("kitHost gives exactly the host the kit's createColumn asks for", () => {
  const stub = createDomStub();
  const kh = createKitHost({ margin: fakeMargin(), host: fakeHost(), doc: stub.document });
  assert.deepEqual(Object.keys(kh).sort(), ["checkLabel", "createNote", "describe", "describeAnchor", "editNote", "labels", "link", "mountNote", "open", "relabel", "theme", "unlink"]);
  for (const k of Object.keys(kh)) assert.equal(typeof kh[k], "function", k);
});

test("mountNote renders the note as Roam's own block and gives the column's root the theme class", () => {
  const stub = createDomStub();
  const host = fakeHost();
  const { doc, root, body } = columnDom(stub);
  const kh = createKitHost({ margin: fakeMargin(), host, doc });
  const dispose = kh.mountNote("noteOne01", body);
  assert.deepEqual(host.calls[0], ["render", "noteOne01", { open: false }]);
  assert.ok(root.classList.contains(MARGIN_ROOT_CLASS));
  dispose();
  dispose();
  assert.deepEqual(host.calls.filter((c) => c[0] === "unmount").length, 1);
  assert.equal(body.children.length, 0);
});

test("Escape in the note's editor ends the edit and gives focus back to the note's box", () => {
  const stub = createDomStub();
  const { doc, box, body } = columnDom(stub);
  const host = fakeHost(doc);
  const queued = [];
  const kh = createKitHost({ margin: fakeMargin(), host, doc, later: (fn) => queued.push(fn) });
  const dispose = kh.mountNote("noteOne01", body);
  const ta = body.children[0];
  ta.focus();
  stub.dispatch(ta, "keydown", { key: "Escape" });
  assert.equal(queued.length, 1);
  // Roam ended the edit: focus fell to the body.
  ta.blur();
  queued.shift()();
  assert.deepEqual(host.calls.filter((c) => c[0] === "end"), [["end", true]]);
  assert.ok(doc.activeElement === box, "focus is back on the note's box");
  // An Escape that only closed Roam's autocomplete leaves the edit alone.
  ta.focus();
  stub.dispatch(ta, "keydown", { key: "Escape" });
  queued.shift()();
  assert.equal(host.calls.filter((c) => c[0] === "end").length, 1);
  assert.ok(doc.activeElement === ta);
  // Other keys are Roam's.
  stub.dispatch(ta, "keydown", { key: "a" });
  assert.equal(queued.length, 0);
  dispose();
  assert.equal(host.calls.filter((c) => c[0] === "end").length, 2, "an open edit is ended on dispose");
});

test("link, createNote and open map the kit's anchor ids to blocks and quotes", async () => {
  const margin = fakeMargin();
  const known = new Map([["blk5aaaaa~abc12", { uid: "blk5aaaaa", quote: "the exact words" }]]);
  const kh = createKitHost({ margin, host: fakeHost(), doc: createDomStub().document, anchorOf: (id) => known.get(id) ?? null });
  await kh.link("noteOne01", "blk5aaaaa~abc12", "questions");
  await kh.link("noteOne01", "hl1aaaaaa", "about");
  await kh.createNote("hl2aaaaaa~zz9");
  kh.open("hl1aaaaaa", { target: "hl1aaaaaa" });
  await kh.unlink("noteOne01", { label: "about", target: "hl1aaaaaa" });
  await kh.relabel("noteOne01", { label: "about", target: "hl1aaaaaa" }, "supports");
  assert.deepEqual(margin.calls.map((c) => c[0]), ["link", "link", "addNote", "open", "unlink", "relabel"]);
  assert.deepEqual(margin.calls[0][1], { note: "noteOne01", target: "blk5aaaaa", quote: "the exact words", label: "questions" });
  assert.deepEqual(margin.calls[1][1], { note: "noteOne01", target: "hl1aaaaaa", quote: null, label: "about" });
  assert.deepEqual(margin.calls[2][1], { anchor: "hl2aaaaaa" });
  assert.deepEqual(margin.calls[3].slice(1), ["hl1aaaaaa", { where: "sidebar" }]);
});

test("labels, checkLabel, describe and theme", () => {
  const stub = createDomStub();
  const { doc, root } = columnDom(stub);
  const kh = createKitHost({ margin: fakeMargin(), host: fakeHost(), doc, root });
  assert.deepEqual(kh.labels(), ["contradicts", "about", "supports"]);
  assert.deepEqual(kh.checkLabel("a:b"), { ok: false, reason: "has-colons" });
  assert.deepEqual(kh.describe({ anchorId: "hl1aaaaaa" }), { text: "The leaves are rolled" });
  assert.deepEqual(kh.describe({ anchorId: null, missing: true, elsewhere: true }), { missing: true, elsewhere: true });
  assert.equal(kh.describe({ anchorId: null }), null);
  assert.equal(kh.describeAnchor("hl1aaaaaa"), "The leaves are rolled");
  assert.equal(kh.theme(), "light");
  root.classList.add("pxd-root--dark");
  assert.equal(kh.theme(), "dark");
});
