// R8 Q1-c: Space on a library page result opens a quick look of the page; a page that holds a board has a
// `{{[[diagram]]}}` block, and Roam's renderString throws on it ("Failed to render" plus a console error). Quick Look
// shows the board's name as text instead and never hands a diagram macro to renderString.
import assert from "node:assert/strict";
import test from "node:test";

import { createQuickLook } from "../src/view/quicklook.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": kids });

function open(item, host) {
  const stub = createDomStub();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const rendered = [];
  const ql = createQuickLook({ doc: stub.document, root, host: { renderString: (n, s) => { rendered.push(s); if (/\{\{\s*(\[\[)?diagram/i.test(s)) throw new TypeError("lastIndexOf of null"); n.textContent = s; }, unmount() {}, ...host } });
  ql.open(item);
  const texts = [...root.querySelectorAll(".pxd-ql__text, .pxd-ql__string")].map((n) => n.textContent);
  return { rendered, texts };
}

test("R8 Q1-c: a page holding a board shows the board's name, not Roam's failed render", () => {
  const blocks = [blk("b1", "{{[[diagram]]:Seed plan}}", [blk("c1", "Sow beans")]), blk("b2", "{{diagram}}"), blk("b3", "plain note")];
  const { rendered, texts } = open({ uid: "lib-ql", kind: "page", title: "Garden", string: "[[Garden]]" }, { pagePreview: () => ({ exists: true, blocks }) });
  assert.deepEqual(rendered, ["Sow beans", "plain note"], "no diagram macro reaches renderString");
  assert.deepEqual(texts, ["Seed plan", "Sow beans", "Untitled board", "plain note"]);
});

test("R8 Q1-c: a block result whose text is a board shows its name", () => {
  const { rendered, texts } = open({ uid: "lib-ql", kind: "block", title: "x", target: { uid: "b9" } }, { blockString: () => "{{[[diagram]]:Pond}}", pullTree: () => [] });
  assert.deepEqual(rendered, []);
  assert.deepEqual(texts, ["Pond"]);
});
