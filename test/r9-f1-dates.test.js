// F1: a Due:: or Date:: value held in a child block reaches Lay out by date (attribute source) and the Timeline view.
import test from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/model/board.js";
import { calendarLayout, timelineAxis } from "../src/model/section6.js";

function board() {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      {
        ":block/uid": "note00001", ":block/string": "Ship it", ":block/order": 0,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } },
        ":block/children": [{ ":block/uid": "due000001", ":block/string": "Due::", ":block/order": 0,
          ":block/children": [{ ":block/uid": "dv0000001", ":block/string": "[[December 2nd, 2026]]", ":block/order": 0 }] }],
      },
      {
        ":block/uid": "note00002", ":block/string": "Plan", ":block/order": 1,
        ":block/props": { ":plexus": { ":x": 300, ":y": 0, ":w": 200, ":h": 100 } },
        ":block/children": [{ ":block/uid": "dt0000001", ":block/string": "Date:: [[December 5th, 2026]]", ":block/order": 0 }],
      },
    ],
  });
}

const cards = () => [...board().items.values()].filter((i) => i.type === "card");

test("F1: calendarLayout places cards whose Due:: / Date:: is in a child block", () => {
  const plan = calendarLayout(cards());
  assert.deepEqual(plan.map((p) => p.uid).sort(), ["note00001", "note00002"]);
  const byUid = new Map(plan.map((p) => [p.uid, p]));
  assert.equal(byUid.get("note00002").x - byUid.get("note00001").x, 3 * 28);
});

test("F1: timelineAxis lists cards whose Due:: value is a child of a bare Due::", () => {
  const axis = timelineAxis(cards());
  assert.deepEqual(axis.map((a) => a.uid), ["note00001", "note00002"]);
  assert.equal(axis[0].t, Date.UTC(2026, 11, 2));
});
