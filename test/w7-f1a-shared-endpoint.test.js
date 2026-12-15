// Speed Wave 7, F1a-3: the connection cache's same-as-written skip never leaves out an endpoint another board dropped.
import test from "node:test";
import assert from "node:assert/strict";

import { createConnectionCache } from "../src/relchips.js";

const board = (uid, edges) => ({ uid, title: uid, edges: new Map(edges.map(([e, s]) => [e, { uid: e, string: s }])) });

test("a shared endpoint keeps its chip when the other board drops its connection and this board publishes again", () => {
  const c = createConnectionCache({ host: {} });
  const A = board("bA", [["eA", "((xxxxxxxxx)) → ((aaaaaaaaa))"]]);
  c.setBoard("bA", ["eA"], A);
  c.setBoard("bB", ["eB"], board("bB", [["eB", "((xxxxxxxxx)) → ((bbbbbbbbb))"]]));
  assert.ok(c.endpointUids().has("xxxxxxxxx"));
  c.setBoard("bB", [], board("bB", []));
  c.setBoard("bA", ["eA"], A);
  assert.ok(c.endpointUids().has("xxxxxxxxx"), "X still connected on board A");
  assert.ok(c.endpointUids().has("aaaaaaaaa"));
});

test("with no other board writing, the same publish again still indexes nothing", () => {
  const c = createConnectionCache({ host: {} });
  const A = board("bA", [["eA", "((xxxxxxxxx)) → ((aaaaaaaaa))"]]);
  c.setBoard("bA", ["eA"], A);
  const rows = c.indexedRows();
  for (let i = 0; i < 5; i += 1) c.setBoard("bA", ["eA"], A);
  assert.equal(c.indexedRows(), rows);
  c.setBoard("bC", [], board("bC", []));
  c.setBoard("bA", ["eA"], A);
  assert.equal(c.indexedRows(), rows, "a board that touched no endpoint does not end the skip");
});
