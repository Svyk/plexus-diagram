// Speed Wave 7, F1a-2: floatSet and sidebarSkip. Flag off runs the 3.67.0 lookups, flag on none.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { bindSpeedFlagSource, noteSpeedFlags } from "../src/settings.js";
import { floatOwnsKeys, markFloat } from "../src/view/float-surface.js";
import { sidebarPdfDirty, sidebarPdfScans, syncSidebarPdf } from "../src/view/sidebar-pdf.js";

const keysWithFlags = (flags) => {
  bindSpeedFlagSource(null);
  noteSpeedFlags(flags);
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    let scans = 0;
    const real = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (sel) => { scans += 1; return real(sel); };
    const root = doc.createElement("div");
    const input = doc.createElement("textarea");
    root.append(input);
    doc.body.append(root);
    for (let i = 0; i < 10; i += 1) assert.equal(floatOwnsKeys(root, input, input), false);
    const modal = markFloat(doc.createElement("div"), { modal: true });
    doc.body.append(modal);
    const owned = floatOwnsKeys(root, doc.body, doc.body);
    modal.remove();
    const after = floatOwnsKeys(root, doc.body, doc.body);
    return { scans, owned, after };
  } finally {
    restore();
    noteSpeedFlags(null);
  }
};

test("floatSet: off looks up the modal surfaces with querySelectorAll on every key, on never", () => {
  const off = keysWithFlags({ floatSet: false });
  assert.equal(off.scans, 12);
  assert.equal(off.owned, true);
  assert.equal(off.after, false);
  const on = keysWithFlags({ floatSet: true });
  assert.equal(on.scans, 0);
  assert.equal(on.owned, true);
  assert.equal(on.after, false);
});

const typingWithFlags = (flags) => {
  bindSpeedFlagSource(null);
  noteSpeedFlags(flags);
  try {
    let classLookups = 0;
    const html = { classList: { contains: () => false, toggle() {}, remove() {} } };
    const doc = {
      documentElement: html,
      getElementById: () => null,
      getElementsByClassName: () => { classLookups += 1; return []; },
    };
    syncSidebarPdf(doc);
    const scans = sidebarPdfScans();
    const lookups = classLookups;
    const row = { nodeType: 1 };
    for (let i = 0; i < 10; i += 1) {
      const typed = { nodeType: 1, classList: { contains: () => false }, querySelector: () => null, contains: () => false };
      assert.equal(sidebarPdfDirty([{ target: row, addedNodes: [typed], removedNodes: [] }], false, doc), false);
    }
    return { scans: sidebarPdfScans() - scans, lookups: classLookups - lookups };
  } finally {
    noteSpeedFlags(null);
  }
};

test("sidebarSkip: off looks up the sidebar list on every typing change, on never", () => {
  const off = typingWithFlags({ sidebarSkip: false });
  assert.equal(off.scans, 10);
  assert.equal(off.lookups, 10);
  const on = typingWithFlags({ sidebarSkip: true });
  assert.equal(on.scans, 0);
  assert.equal(on.lookups, 0);
});
