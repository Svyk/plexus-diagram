// E3-B item 3: relChips.scan must build endpointUids at most once per scan (not once per row)
// and skip rows inside hidden native diagrams (.pxd-native-hidden).
import assert from "node:assert/strict";
import test from "node:test";

import { createRelChips, SCAN_CAP } from "../src/relchips.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function addRow(doc, parent, uid) {
  const container = doc.createElement("div");
  container.className = "roam-block-container";
  container.setAttribute("data-block-uid", uid);
  const main = doc.createElement("div");
  main.className = "rm-block-main";
  const input = doc.createElement("div");
  input.className = "roam-block";
  input.id = `block-input-win-body-outline-${uid}`;
  main.append(input);
  container.append(main);
  parent.append(container);
  return { container, input };
}

test("E3-B: relChips.scan calls endpointUids once per scan across SCAN_CAP rows, not once per row", () => {
  const dom = createDomStub();
  const rows = [];
  for (let i = 0; i < 40; i += 1) {
    rows.push([`edge${String(i).padStart(4, "0")}`, "board0001", `((endA${String(i).padStart(4, "0")})) → links → ((endB${String(i).padStart(4, "0")}))`, "Main"]);
  }
  const host = {
    listConnectionRefs: () => rows,
    blockString: () => "",
    pullBoard: () => null,
  };
  const rel = createRelChips({ doc: dom.document, win: dom.window, host });
  try {
    rel.start();
    let endpointCalls = 0;
    const origEndpointUids = rel.cache.endpointUids;
    rel.cache.endpointUids = () => {
      endpointCalls += 1;
      return origEndpointUids();
    };

    const holder = dom.document.createElement("div");
    dom.document.body.append(holder);
    for (let i = 0; i < SCAN_CAP; i += 1) {
      addRow(dom.document, holder, i === 25 ? "endA0003" : `plainRow${String(i).padStart(3, "0")}`);
    }

    rel.scan(holder);
    assert.equal(endpointCalls, 1, `endpointUids should be built once per scan, got ${endpointCalls}`);
    assert.equal(rel.chipCount(), 1, "endpoint chip attached to matching block");
  } finally {
    rel.dispose();
  }
});

test("E3-B: relChips.scan skips rows inside .pxd-native-hidden without burning SCAN_CAP or endpointUids", () => {
  const dom = createDomStub();
  const host = {
    listConnectionRefs: () => [["edge0001", "board0001", "((endVis01)) → rel → ((endHid01))", "Main"]],
    blockString: () => "",
    pullBoard: () => null,
  };
  const rel = createRelChips({ doc: dom.document, win: dom.window, host });
  try {
    rel.start();
    let endpointCalls = 0;
    const origEndpointUids = rel.cache.endpointUids;
    rel.cache.endpointUids = () => {
      endpointCalls += 1;
      return origEndpointUids();
    };

    const wrap = dom.document.createElement("div");
    dom.document.body.append(wrap);
    const hidden = dom.document.createElement("div");
    hidden.className = "rm-diagram pxd-native-hidden";
    wrap.append(hidden);
    // Fill more than SCAN_CAP rows inside the hidden native diagram, including an endpoint uid.
    for (let i = 0; i < SCAN_CAP + 5; i += 1) {
      addRow(dom.document, hidden, i === 0 ? "endHid01" : `hidRow${String(i).padStart(3, "0")}`);
    }
    // Scanning the hidden subtree alone does zero endpointUids allocations and attaches zero chips.
    rel.scan(hidden);
    assert.equal(endpointCalls, 0, "scanning .pxd-native-hidden calls endpointUids zero times");
    assert.equal(rel.chipCount(), 0, "no chip inside .pxd-native-hidden");

    // A visible row after the hidden diagram is still reached (SCAN_CAP was not burned by hidden rows).
    addRow(dom.document, wrap, "endVis01");
    rel.scan(wrap);
    assert.equal(endpointCalls, 1, "one endpointUids allocation for visible scan");
    assert.equal(rel.chipCount(), 1, "visible endpoint row still receives its chip");
  } finally {
    rel.dispose();
  }
});
