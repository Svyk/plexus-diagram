// The fake DOM's node links must not be enumerable. A failing `assert.equal(element, …)` prints the element with getters
// on, depth 1000 and custom inspect off, following every enumerable property; Node stops only at a cycle on the current
// path, so an enumerable link to another node printed the whole fake page over and over (13 GB in seconds, R7 A1-b).
// Checked by reading one level of own enumerable properties, never by printing.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";

test("no stub element has an enumerable own property that holds another node or a list of nodes", () => {
  const stub = createDomStub({ width: 400, height: 300 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const win = stub.window;
    const isNode = (v) => Boolean(v) && typeof v === "object" && (v.nodeType === 1 || v.nodeType === 9 || v === win);
    const holdsNode = (v) => {
      if (isNode(v)) return true;
      if (!v || typeof v !== "object") return false;
      let items = [];
      try { items = typeof v[Symbol.iterator] === "function" && !(v instanceof Map) ? Array.from(v) : Object.values(v); } catch { items = []; }
      if (v instanceof Map) items = [...v.values()];
      return items.some((x) => isNode(x) || (x && typeof x === "object" && Object.values(x).some(isNode)));
    };
    const a = doc.createElement("div");
    doc.body.append(a);
    const b = doc.createElement("span");
    a.append(b);
    a.append(doc.createElement("i"));
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    a.append(svg);
    for (const el of [a, b, svg]) el.addEventListener("click", () => {});
    b.focus?.();
    for (const el of [a, b, svg, doc.body]) {
      const links = Object.entries(el).filter(([, v]) => holdsNode(v)).map(([k]) => k);
      assert.deepEqual(links, [], `${el.tagName}: an enumerable link to another node`);
    }
    assert.ok(b.parentElement === a && a.firstChild === b && b.nextElementSibling === a.children[1], "the links still work");
    assert.equal(b.listeners.get("click").size, 1, "and the listener registry");
  } finally { restore(); }
});
