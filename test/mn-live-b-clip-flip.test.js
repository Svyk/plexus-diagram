// LIVE-B (live, 2026-12-15): reshaping a clipping left its face on the old frame (the pin block outside the board was
// written after the card's sync ran), so an arrow end on a mark cut out of view never fell back to the edge; and Flip on
// a whole-block graph-link arrow said the arrow ended on highlighted words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

test("a reshape remounts the clipping card's face once the pin is written", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const at = src.indexOf("const reshapeClipping = ");
  assert.ok(at > 0);
  const body = src.slice(at, src.indexOf("\n  };", at));
  const then = body.slice(body.indexOf("session.reshapeClipping"));
  assert.match(then, /\.then\(\(\) => \{[\s\S]*itemsR\.repaintItems\?\.\(\[cardUid\]\)[\s\S]*itemsR\.expireContent\?\.\(\[cardUid\]\)[\s\S]*scheduleContent\(\)/, "the shell re-reads the pin, then the content is expired and refilled after the write");
});

function open() {
  const fake = createFakeRoam({ echoDelay: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Note on bridges", uid: "brpage001", children: [{ uid: "note00001", string: "A note on bridges" }] });
  fake.seedPage({ title: "bridges.pdf", uid: "pdfpage01", children: [{ uid: "hl0000001", string: "A stone arch carries its load #h/yellow" }] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "hlcard001", string: "((hl0000001))", props: { plexus: { x: 400, y: 0, w: 200, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, session };
}

test("Flip on a whole-block graph-link arrow is refused in words that fit it", async () => {
  const { fake, session } = open();
  const toasts = [];
  session.on?.("toast", (t) => toasts.push(t?.message || ""));
  const e1 = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  const before = fake.block(e1).string;
  assert.equal(await session.flipEdge(e1), null);
  assert.equal(fake.block(e1).string, before, "nothing written");
  assert.equal(toasts.length, 1);
  assert.doesNotMatch(toasts[0], /highlighted words/);
  assert.match(toasts[0], /link in the graph/);
});

test("a chute whose section was deleted (Roam put the section's text in place of the ref) reads as missing", async () => {
  const { buildBoard } = await import("../src/model/board.js");
  const { chutePillText, chutesOf } = await import("../src/model/chute.js");
  const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });
  const board = buildBoard(raw("b1", "{{[[diagram]]}}", { plexus: { v: 2 } }, [
    raw("chute0001", "Truss bridges", { plexus: { type: "text", x: 0, y: 0, w: 106, h: 32, chute: true } }, [], 0),
  ]));
  const item = board.items.get("chute0001");
  assert.deepEqual(chutesOf(board), ["chute0001"], "still a chute");
  assert.equal(item.chute.ok, false);
  assert.equal(chutePillText(item.chute), "Section missing");
});
