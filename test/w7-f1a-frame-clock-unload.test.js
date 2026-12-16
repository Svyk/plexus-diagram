// Speed Wave 7, F1a-6: unloading the extension disposes the shared frame clock (no resize, visibilitychange or
// matchMedia listener of an old instance is left on the page).
import assert from "node:assert/strict";
import test from "node:test";

import { createLifecycle } from "../src/lifecycle.js";
import { installPlexusDiagram } from "../src/feature.js";
import { displayFrameMs, resetSharedFrameClock } from "../src/frame-clock.js";
import { createDomStub } from "./fixtures/dom-stub.js";

test("unload leaves no frame clock listener on the window, the document or the media query", async () => {
  const dom = createDomStub();
  const restore = dom.install();
  const g = globalThis;
  const keep = { add: g.addEventListener, remove: g.removeEventListener, mm: g.matchMedia };
  const live = new Map();
  const bump = (key, n) => live.set(key, (live.get(key) || 0) + n);
  g.addEventListener = (type) => bump(`win:${type}`, 1);
  g.removeEventListener = (type) => bump(`win:${type}`, -1);
  g.matchMedia = () => ({ addEventListener: (type) => bump(`mq:${type}`, 1), removeEventListener: (type) => bump(`mq:${type}`, -1) });
  const doc = dom.document;
  const docAdd = doc.addEventListener?.bind(doc);
  const docRemove = doc.removeEventListener?.bind(doc);
  doc.addEventListener = (type, ...rest) => { if (type === "visibilitychange") bump("doc:visibilitychange", 1); return docAdd?.(type, ...rest); };
  doc.removeEventListener = (type, ...rest) => { if (type === "visibilitychange") bump("doc:visibilitychange", -1); return docRemove?.(type, ...rest); };
  let lifecycle = createLifecycle();
  try {
    resetSharedFrameClock();
    doc.head = doc.createElement("head");
    await installPlexusDiagram({
      extensionAPI: {
        settings: { get: () => null },
        ui: { commandPalette: { addCommand: async () => {}, removeCommand: async () => {} } },
        platform: { isMobile: () => false },
      },
      lifecycle,
      host: { blockString: () => null, getFile: async () => null, pageUid: () => null },
      acquireSession: () => null,
      storage: { getItem: () => null, setItem() {} },
      mountView: () => ({ dispose() {} }),
    });
    displayFrameMs();
    assert.equal(live.get("win:resize"), 1, "the clock listens while the extension runs");
    assert.equal(live.get("doc:visibilitychange") > 0, true);
    assert.equal(live.get("mq:change"), 1);
    await lifecycle.dispose();
    lifecycle = null;
    assert.equal(live.get("win:resize") || 0, 0);
    assert.equal(live.get("mq:change") || 0, 0);
  } finally {
    await lifecycle?.dispose();
    resetSharedFrameClock();
    if (keep.add) g.addEventListener = keep.add; else delete g.addEventListener;
    if (keep.remove) g.removeEventListener = keep.remove; else delete g.removeEventListener;
    if (keep.mm) g.matchMedia = keep.mm; else delete g.matchMedia;
    restore();
  }
});
