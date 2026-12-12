// R10 Y3 item 5: the Markdown outline prints a block-reference card as the whole referenced block (its text and its
// children, like a page card's rows), an embed prints the embedded block's content (never "{{embed: text}}"), and the
// AI read_board tool resolves block references to text, the uid kept in its own field. Boards and texts are made up.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { REF_MARK, boardToMarkdown } from "../src/model/export.js";
import { createAiTools } from "../src/model/ai-tools.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

const blk = (uid, order, string, plexus, extra = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ...(plexus ? { ":block/props": { ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } } : {}),
  ...extra,
});
const card = (uid, order, string, x, y, extra = {}) => blk(uid, order, string, { x, y, w: 200, h: 100 }, extra);
const build = (children) => buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Made up}}", ":block/children": children });

const GRAPH = {
  shop01: "Shopping for **Sunday**\nfrom the market",
  kettle: "the blue kettle",
};
// The referenced blocks' children, as Roam's pull gives them (order, nested children).
const KIDS = {
  shop01: [
    { ":block/uid": "sk2", ":block/string": "ferns for ((kettle))", ":block/order": 1 },
    { ":block/uid": "sk1", ":block/string": "bread", ":block/order": 0, ":block/children": [{ ":block/uid": "sk11", ":block/string": "rye", ":block/order": 0 }] },
  ],
  kettle: [],
};

function readers() {
  const calls = { texts: [], kids: [] };
  const blockTexts = (uids) => { calls.texts.push([...uids]); return new Map(uids.map((u) => [u, GRAPH[u] ?? null])); };
  const blockKids = (uids) => { calls.kids.push([...uids]); return new Map(uids.map((u) => [u, KIDS[u] ?? null])); };
  return { calls, blockTexts, blockKids };
}

const WHOLE = [
  "- Shopping for Sunday",
  "  - from the market",
  "  - bread",
  "    - rye",
  "  - ferns for the blue kettle",
  "",
].join("\n");

test("Y3-5: a block-reference card prints the whole referenced block: its text and its children", () => {
  const b = build([card("c1", 0, "((shop01))", 0, 0)]);
  const { calls, blockTexts, blockKids } = readers();
  const out = boardToMarkdown(b, worldRects(b), { blockTexts, blockKids });
  assert.equal(out, WHOLE);
  assert.equal(calls.kids.length, 1, "the children are read in one batch");
  assert.deepEqual(calls.kids[0], ["shop01"]);
  assert.ok(!out.includes("(("), "no raw uid");
});

test("Y3-5: the card's own rows follow the referenced block's rows", () => {
  const b = build([card("c1", 0, "((shop01))", 0, 0, { ":block/children": [blk("own1", 0, "my note", null)] })]);
  const out = boardToMarkdown(b, worldRects(b), readers());
  assert.equal(out, WHOLE.replace(/\n$/, "\n  - my note\n"));
});

test("Y3-5: {{embed: ((uid))}} prints the embedded block's content, as a card and inline", () => {
  for (const form of ["{{embed: ((shop01))}}", "{{[[embed]]: ((shop01))}}", "{{embed-path: ((shop01))}}"]) {
    const b = build([card("c1", 0, form, 0, 0)]);
    const out = boardToMarkdown(b, worldRects(b), readers());
    assert.equal(out, WHOLE, form);
  }
  const b = build([card("c1", 0, "Put {{embed: ((kettle))}} on", 0, 0, { ":block/children": [blk("k1", 0, "see {{[[embed]]: ((kettle))}}", null)] })]);
  const out = boardToMarkdown(b, worldRects(b), readers());
  assert.equal(out, "- Put the blue kettle on\n  - see the blue kettle\n");
  assert.ok(!out.includes("{{"), "no embed macro left");
});

test("Y3-5: an embed of a block that cannot be read prints the neutral mark", () => {
  const b = build([card("c1", 0, "x {{embed: ((gone99))}}", 0, 0)]);
  const out = boardToMarkdown(b, worldRects(b), readers());
  assert.equal(out, `- x ${REF_MARK}\n`);
});

test("Y3-5: with only a text reader (no children reader) the card still prints the whole block text", () => {
  const b = build([card("c1", 0, "((shop01))", 0, 0)]);
  const { blockTexts } = readers();
  assert.equal(boardToMarkdown(b, worldRects(b), { blockTexts }), "- Shopping for Sunday\n  - from the market\n");
});

test("Y3-5: a board with no references and no embeds reads nothing and prints what it did", () => {
  const b = build([card("c1", 0, "[[Kitchen]]", 0, 0, { ":block/children": [blk("k1", 0, "kettle", null)] })]);
  const { calls, blockTexts, blockKids } = readers();
  assert.equal(boardToMarkdown(b, worldRects(b), { blockTexts, blockKids }), boardToMarkdown(b, worldRects(b)));
  assert.equal(calls.texts.length + calls.kids.length, 0);
});

test("Y3-5: the AI read_board tool prints text for block references and keeps the uid in its own field", () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "shop01", string: GRAPH.shop01, children: [{ uid: "sk1", string: "bread", children: [{ uid: "sk11", string: "rye" }] }, { uid: "sk2", string: "ferns for ((kettle))" }] });
  fake.seedBoard({ uid: "kettle", string: GRAPH.kettle });
  fake.seedBoard({
    uid: "b1",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "((shop01))", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
      { uid: "c2", string: "Boil ((kettle))", props: { plexus: { x: 400, y: 0, w: 280, h: 160 } } },
    ],
  });
  const tools = createAiTools({
    listBoards: () => [],
    pullBoard: (uid) => host.pullBoard(uid),
    withSession: async () => null,
    // The fake has no pull_many, so the batch read goes one pull per uid here (Roam uses host.blockStrings).
    blockTexts: (uids) => new Map(uids.map((u) => [u, host.blockString(u)])),
    blockKids: (uids) => new Map(uids.map((u) => [u, host.pullTree(u, 8, 200)])),
  });
  const out = tools.find((t) => t.name === "read_board").handler({ board: "b1" });
  assert.ok(!out.text.includes("(("), `no uid in the text: ${out.text}`);
  assert.match(out.text, /- Shopping for Sunday\n {2}- from the market\n {2}- bread\n {4}- rye\n {2}- ferns for the blue kettle/);
  assert.match(out.text, /- Boil the blue kettle/);
  const c1 = out.cards.find((c) => c.uid === "c1");
  assert.equal(c1.title, "Shopping for Sunday");
  assert.equal(c1.ref, "shop01", "the referenced uid in its own field");
  const c2 = out.cards.find((c) => c.uid === "c2");
  assert.equal(c2.title, "Boil the blue kettle");
});
