import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import {
  ATLAS_EXISTS_PULL, ATLAS_LIST_PULL, ATLAS_NAMESPACE_QUERY, ATLAS_ROW_PULL, ATLAS_SECTIONS_PULL, ATLAS_TOP_PULL, atlasMembersPull, createHost,
} from "../src/host/roam.js";

const flat = (s) => String(s).replace(/\s+/g, " ").trim();

function setup({ pullMany = true } = {}) {
  const fake = createFakeRoam({ pullMany });
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Golf",
    uid: "golfPage1",
    children: [
      { uid: "golfNote1", string: "notes" },
      { uid: "golfHold1", string: "holder", children: [{ uid: "outerBrd1", string: "{{[[diagram]]:Outer}}", props: { plexus: { v: 2 } }, children: [{ uid: "innerBrd1", string: "{{[[diagram]]:Inner}}" }] }] },
    ],
  });
  fake.seedPage({ title: "December 6th, 2026", uid: "12-06-2026", children: [{ uid: "dailyBrd1", string: "{{[[diagram]]}}" }] });
  fake.seedPage({ title: "Bare", uid: "barePage1", children: [{ uid: "bareBrd01", string: "{{diagram}}" }] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host };
}

test("the Atlas pull patterns are exactly the spec's", () => {
  assert.equal(flat(ATLAS_LIST_PULL), flat(`[{(limit :block/_refs nil)
  [:block/uid :block/string :block/props :edit/time :create/time :block/order
   {:block/_children [:block/uid :block/string :block/order :node/title :log/id :page/edit-time :page/edit-nonce
                      {:block/_children ...}]}]}]`));
  assert.equal(flat(ATLAS_TOP_PULL), flat(`[:block/uid :block/string :block/props
   {(limit :block/children nil) [:block/uid :block/string :block/order :block/heading :block/props]}]`));
  assert.equal(flat(ATLAS_SECTIONS_PULL), flat(`[:block/uid
   {(limit :block/children nil) [:block/uid :block/string :block/props :block/heading
     {(limit :block/children nil) [:block/uid :block/string :block/props :block/heading
       {(limit :block/children nil) [:block/uid]}]}]}]`));
  assert.equal(flat(atlasMembersPull()), flat("[:block/uid {(limit :block/children 60) [:block/uid :block/string :block/order :block/props]}]"));
  assert.equal(flat(atlasMembersPull(120)), flat("[:block/uid {(limit :block/children 120) [:block/uid :block/string :block/order :block/props]}]"));
  assert.ok(ATLAS_LIST_PULL.includes(ATLAS_ROW_PULL));
});

test("listDiagramBlocks is one pull on the diagram page with each block's chain of parents to the page", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const rows = host.listDiagramBlocks();
  assert.equal(fake.pullLog.length, 1);
  assert.equal(fake.pullLog[0].pattern, ATLAS_LIST_PULL);
  assert.deepEqual(fake.pullLog[0].entity, [":node/title", "diagram"]);
  const byUid = new Map(rows.map((r) => [r[":block/uid"], r]));
  assert.deepEqual([...byUid.keys()].sort(), ["dailyBrd1", "innerBrd1", "outerBrd1"]);
  const inner = byUid.get("innerBrd1");
  const up1 = inner[":block/_children"][0];
  const up2 = up1[":block/_children"][0];
  const up3 = up2[":block/_children"][0];
  assert.deepEqual([up1[":block/uid"], up2[":block/uid"], up3[":block/uid"]], ["outerBrd1", "golfHold1", "golfPage1"]);
  assert.equal(up3[":node/title"], "Golf");
  assert.equal(up2[":block/order"], 1);
  assert.equal(byUid.get("dailyBrd1")[":block/_children"][0][":log/id"], Date.UTC(2026, 11, 6));
  assert.ok(Number.isFinite(inner[":create/time"]) && Number.isFinite(inner[":edit/time"]));
});

test("listDiagramBlocks is [] when the diagram page answers nothing or the pull throws", () => {
  const { fake, host } = setup();
  fake.atlasRefs = false;
  assert.deepEqual(host.listDiagramBlocks(), []);
  fake.atlasRefs = true;
  const pull = fake.api.data.pull;
  fake.api.data.pull = () => { throw new Error("boom"); };
  const host2 = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  assert.deepEqual(host2.listDiagramBlocks(), []);
  fake.api.data.pull = pull;
});

test("pullDiagramRows reads the same row pattern for known uids in one pull_many, dropping missing uids", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const rows = host.pullDiagramRows(["bareBrd01", "nope00001", "bareBrd01", "", null]);
  assert.equal(fake.pullLog.length, 1);
  assert.equal(fake.pullLog[0].pattern, ATLAS_ROW_PULL);
  assert.equal(fake.pullLog[0].many, 2);
  assert.deepEqual(rows.map((r) => r[":block/uid"]), ["bareBrd01"]);
  assert.equal(rows[0][":block/_children"][0][":node/title"], "Bare");
  assert.deepEqual(host.pullDiagramRows([]), []);
});

test("pullDiagramRows without pull_many pulls one at a time", () => {
  const { host } = setup({ pullMany: false });
  assert.deepEqual(host.pullDiagramRows(["bareBrd01", "dailyBrd1"]).map((r) => r[":block/uid"]), ["bareBrd01", "dailyBrd1"]);
});

test("scanDiagramUids uses backend.q on an unencrypted graph, and reads nothing on an encrypted one", async () => {
  const { fake, host } = setup();
  const calls = [];
  fake.api.data.backend = { q: async (query, pat) => { calls.push([query, pat]); return [["bareBrd01"], ["bareBrd01"], ["outerBrd1"], [null]]; } };
  const syncQ = fake.api.data.q;
  let syncCalls = 0;
  fake.api.data.q = (...args) => { syncCalls += 1; return syncQ?.(...args); };
  const pending = host.scanDiagramUids();
  assert.ok(pending instanceof Promise, "the scan is async");
  assert.deepEqual(await pending, ["bareBrd01", "outerBrd1"]);
  assert.equal(syncCalls, 0, "draft 4: never the synchronous data.q");
  fake.api.data.q = syncQ;
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /re-pattern \?pat/);
  const re = new RegExp(calls[0][1].replace("(?i)", ""), "i");
  assert.ok(re.test("{{diagram ((abc))}}") && re.test("{{[[diagram]]:x}}") && re.test("{{ Diagram}}") && !re.test("diagram"));

  fake.api.graph = { isEncrypted: () => true };
  calls.length = 0;
  assert.deepEqual(await host.scanDiagramUids(), []);
  assert.equal(calls.length, 0);

  fake.api.graph = { isEncrypted: () => false };
  fake.api.data.backend = { q: async () => { throw new Error("offline"); } };
  assert.deepEqual(await host.scanDiagramUids(), []);
  delete fake.api.data.backend;
  assert.deepEqual(await host.scanDiagramUids(), []);
});

test("pullBoardTop is one pull of the board and its top-level items; null for a missing block", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const top = host.pullBoardTop("outerBrd1");
  assert.equal(fake.pullLog.length, 1);
  assert.equal(fake.pullLog[0].pattern, ATLAS_TOP_PULL);
  assert.equal(top[":block/uid"], "outerBrd1");
  assert.deepEqual(top[":block/children"].map((k) => k[":block/uid"]), ["innerBrd1"]);
  assert.equal(host.pullBoardTop("nope00001"), null);
  assert.equal(host.pullBoardTop(""), null);
});

test("pullBoardMembers reads at most six containers per call, with the children limit asked for", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const uids = ["outerBrd1", "golfHold1", "a", "b", "c", "d", "e", "f"];
  const rows = host.pullBoardMembers(uids);
  assert.equal(fake.pullLog.length, 1);
  assert.equal(fake.pullLog[0].pattern, atlasMembersPull(60));
  assert.equal(fake.pullLog[0].many, 6);
  assert.deepEqual(rows.map((r) => r[":block/uid"]), ["outerBrd1", "golfHold1"]);
  fake.pullLog = [];
  host.pullBoardMembers(["outerBrd1"], { limit: 120 });
  assert.equal(fake.pullLog[0].pattern, atlasMembersPull(120));
  assert.deepEqual(host.pullBoardMembers([]), []);
});

// ---- Atlas levels (docs/spec-plexus-levels.md section 3) ----

test("listNamespaceTitles is the one titles-only query, through fast.q, else q; [] on any failure", () => {
  const { fake, host } = setup();
  assert.equal(ATLAS_NAMESPACE_QUERY, '[:find [?t ...] :where [_ :node/title ?t] [(clojure.string/includes? ?t "/")]]');
  const route = fake.onQuery(/clojure\.string\/includes\?/, () => ["Projects/Alpha", "Projects/Beta", "", 7]);
  const fastCalls = [];
  const fastQ = fake.api.data.fast.q;
  fake.api.data.fast.q = (...args) => { fastCalls.push(args); return fastQ(...args); };
  assert.deepEqual(host.listNamespaceTitles(), ["Projects/Alpha", "Projects/Beta"]);
  assert.equal(fastCalls.length, 1);
  assert.deepEqual(fastCalls[0], [ATLAS_NAMESPACE_QUERY]);
  delete fake.api.data.fast;
  assert.deepEqual(host.listNamespaceTitles(), ["Projects/Alpha", "Projects/Beta"], "data.q without fast.q");
  assert.equal(route.calls.length, 2);
  fake.api.data.q = () => { throw new Error("db"); };
  assert.deepEqual(host.listNamespaceTitles(), []);
  fake.api.data.q = () => null;
  assert.deepEqual(host.listNamespaceTitles(), []);
});

test("pagesExist is one pull_many on the titles and answers the ones that are pages", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  assert.deepEqual(host.pagesExist(["Golf", "Nowhere", "Bare", "Golf", "", null]), ["Golf", "Bare"]);
  assert.deepEqual(fake.pullLog, [{ pattern: ATLAS_EXISTS_PULL, many: 3 }]);
  assert.equal(ATLAS_EXISTS_PULL.includes(":block/children"), false, "no children: no (limit ...) needed");
  fake.pullLog = [];
  assert.deepEqual(host.pagesExist([]), []);
  assert.deepEqual(fake.pullLog, [], "nothing asked: nothing read");
});

test("pagesExist without pull_many, or when it throws, pulls each title", () => {
  const { host } = setup({ pullMany: false });
  assert.deepEqual(host.pagesExist(["Golf", "Nowhere"]), ["Golf"]);
  const { fake, host: host2 } = setup();
  fake.api.data.pull_many = () => { throw new Error("lookup"); };
  assert.deepEqual(host2.pagesExist(["Bare", "Nowhere"]), ["Bare"]);
});
