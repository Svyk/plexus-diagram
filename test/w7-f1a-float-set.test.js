// Speed Wave 7, F1a-1/2: the modal surface set keeps only open surfaces, a reused surface counts again on each open,
// and the set path sits behind the floatSet speed flag.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { floatModalCount, floatOwnsKeys, markFloat } from "../src/view/float-surface.js";
import { createVideoPane } from "../src/view/video-pane.js";

const bare = () => {
  const attrs = new Map();
  return { isConnected: false, setAttribute: (k, v) => attrs.set(k, v), getAttribute: (k) => attrs.get(k) ?? null, hasAttribute: (k) => attrs.has(k) };
};

test("floatOwnsKeys: 1,000 modals opened and closed with no key between leave the set empty after the next key", () => {
  const doc = { contains: (m) => m.isConnected };
  const root = { ownerDocument: doc, contains: () => false };
  floatOwnsKeys(root, null, null);
  const made = [];
  for (let i = 0; i < 1000; i += 1) {
    const m = markFloat(bare(), { modal: true });
    m.isConnected = true;
    m.isConnected = false;
    made.push(m);
  }
  assert.equal(floatModalCount(), 1000);
  assert.equal(floatOwnsKeys(root, null, null), false);
  assert.equal(floatModalCount(), 0);
  let reads = 0;
  for (const m of made) Object.defineProperty(m, "isConnected", { get() { reads += 1; return false; } });
  floatOwnsKeys(root, null, null);
  assert.equal(reads, 0);
});

test("floatOwnsKeys: the video pane owns another board's keys on its second open too", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const a = doc.createElement("div");
    a.className = "pxd-root";
    const b = doc.createElement("div");
    b.className = "pxd-root";
    doc.body.append(a);
    doc.body.append(b);
    const pane = createVideoPane({ doc, root: a, host: { blockString: () => null, pullTree: () => [], linkedRefs: () => [] } });
    const src = "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}";
    assert.equal(floatOwnsKeys(b, doc.body, doc.body), false);
    assert.equal(pane.open({ videoUid: "vid", source: src }), true);
    assert.equal(floatOwnsKeys(b, doc.body, doc.body), true);
    assert.equal(floatOwnsKeys(a, doc.body, doc.body), false, "the pane is board A's own overlay");
    pane.close();
    assert.equal(floatOwnsKeys(b, doc.body, doc.body), false);
    assert.equal(pane.open({ videoUid: "vid", source: src }), true);
    assert.equal(floatOwnsKeys(b, doc.body, doc.body), true, "the reopened pane owns the keys again");
    pane.close();
    pane.destroy?.();
  } finally {
    restore();
  }
});
