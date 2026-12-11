// R9 Unit C: the Info tab lists attribute values the new model derives (child values, relationship attributes as
// `Owner › Role`) and the attributes proxy blocks elsewhere give the card's page, with `from` the proxy's page title.
import test from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

test("cardInfo lists child values, relationship attributes and a proxied row with from", () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Alpha", uid: "pageAlpha", children: [
    { uid: "st", string: "Status:: Active" },
    { uid: "tg", string: "Tags::", children: [{ uid: "tg1", string: "[[urgent]]" }, { uid: "tg2", string: "[[backend]]" }] },
    { uid: "ow", string: "Owner:: [[Jane]]", children: [{ uid: "ro", string: "Role:: Lead" }] },
    { uid: "pl", string: "plain line" },
  ] });
  fake.seedPage({ title: "December 1st, 2026", uid: "12-01-2026", children: [
    { uid: "px", string: "[[Alpha]]", children: [{ uid: "du", string: "Due::", children: [{ uid: "du1", string: "[[Friday]]" }] }] },
    { uid: "mn", string: "about [[Alpha]] today", children: [{ uid: "mn1", string: "Nope:: x" }] },
  ] });
  fake.seedBoard({
    uid: "boardV2",
    string: "{{[[diagram]]:Fixture}}",
    props: { plexus: { v: 2 } },
    children: [{ uid: "cardP", string: "[[Alpha]]", children: [{ uid: "own", string: "Card:: x" }] }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.setQ((query) => {
    const q = String(query);
    if (q.includes(":block/parents")) return [];
    if (q.includes(":block/refs")) {
      return [
        ["cardP", "[[Alpha]]", "Lab"],
        ["px", "[[Alpha]]", "December 1st, 2026"],
        ["mn", "about [[Alpha]] today", "December 1st, 2026"],
      ];
    }
    return [];
  });
  const info = host.cardInfo({
    uid: "cardP",
    type: "card",
    kind: "page",
    title: "Alpha",
    string: "[[Alpha]]",
    target: { kind: "page", title: "Alpha" },
  });
  assert.deepEqual(info.attributes, [
    { name: "Status", value: "Active" },
    { name: "Tags", value: "urgent backend" },
    { name: "Owner", value: "Jane" },
    { name: "Owner › Role", value: "Lead" },
    { name: "Card", value: "x", from: "Lab" },
    { name: "Due", value: "Friday", from: "December 1st, 2026" },
  ]);
});

test("cardInfo reads a block card's bare attribute through its value children", () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Notes", uid: "pageNotes", children: [
    { uid: "note1", string: "Field note", children: [{ uid: "pr", string: "Priority::", children: [{ uid: "pr1", string: "High" }] }] },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.setQ(() => []);
  const info = host.cardInfo({ uid: "refcard", type: "card", kind: "block", string: "((note1))", target: { kind: "block", uid: "note1" } });
  assert.deepEqual(info.attributes, [{ name: "Priority", value: "High" }]);
});
