// Poster P7 items 4-6: Skeptical reading and Ask with context through Ask AI, and what they may send. A card titled by
// its action, linked to the highlight, with the answer and an empty "My take" block; never a summary or a verdict on
// the paper. Only the highlight's text and its paragraph are sent, and only when a rule is on for the board; with no
// Ask AI model nothing is sent and the toast says "Set up Ask AI first". At most three runs at once.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import {
  ASK_PROMPT, HL_MAX_RUNS, MY_TAKE, SKEPTICAL_PROMPT, aiCard, aiRequest, answerRows, createRunQueue, paragraphText, textSpans,
} from "../src/model/hl-actions.js";
import { SET_UP_AI, createHlRunner } from "../src/view/hl-actions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { tick } from "./fixtures/own-clock.js";

afterEach(() => resetSessions());

test("the skeptical prompt asks for the four parts and forbids a summary, a verdict and unverifiable sources", () => {
  for (const h of ["## What holds up", "## What needs qualifying", "## What evidence would change it", "## Questions for you"]) assert.ok(SKEPTICAL_PROMPT.includes(h), h);
  assert.match(SKEPTICAL_PROMPT, /Do not summarize the paper and do not give a verdict/);
  assert.match(SKEPTICAL_PROMPT, /Name a source only when you are sure it exists and the reader can check it/);
  assert.match(ASK_PROMPT, /Do not summarize the paper/);
  assert.match(ASK_PROMPT, /End with one question back to the reader/);
});

test("a request holds the highlight, its paragraph and the title, nothing more; the note is the question", () => {
  const sk = aiRequest({ action: "skeptical", text: "Spores survive.", paragraph: "Before. Spores survive. After.", page: 3, title: "Paper" });
  assert.equal(sk.systemPrompt, SKEPTICAL_PROMPT);
  assert.equal(sk.context, 'Document: Paper · Page 3\n\nHighlighted text:\n"Spores survive."\n\nThe paragraph around it:\nBefore. Spores survive. After.');
  const ask = aiRequest({ action: "ask", text: "Spores survive.", paragraph: "", question: "For how long?" });
  assert.equal(ask.systemPrompt, ASK_PROMPT);
  assert.equal(ask.prompt, "My question: For how long?");
  assert.ok(!ask.context.includes("paragraph around it"));
  assert.match(aiRequest({ action: "ask", text: "x" }).prompt, /^My question is the highlighted text itself/);
  assert.equal(aiRequest({ action: "skeptical", text: "x".repeat(5000) }).context.length < 1700, true, "the claim is capped");
});

test("the paragraph is the lines around the highlight on its page, not the page", () => {
  const H = 800;
  const lines = ["Title of the paper up top", "", "First paragraph line one about drying.", "First paragraph line two goes on.", "", "", "", "Far below: another paragraph entirely."];
  const page = { width: 600, height: H, items: lines.map((str, i) => ({ str, width: str.length * 5, height: 10, transform: [10, 0, 0, 10, 50, H - (50 + i * 14) - 10] })).filter((it) => it.str) };
  const spans = textSpans(page);
  const rect = spans.find((s) => s.str.startsWith("First paragraph line one"));
  const text = paragraphText(spans, [rect]);
  assert.match(text, /line one about drying/);
  assert.match(text, /line two goes on/);
  assert.doesNotMatch(text, /Far below/);
});

test("the answer card: titled by its action, the answer's rows, an empty My take, Source:: back to the highlight", () => {
  const card = aiCard({ action: "skeptical", answer: "## What holds up\n- a\n- b\n## Questions for you\n- q1", hlUid: "hl1" });
  assert.equal(card.string, "Skeptical reading");
  assert.deepEqual(card.children.map((c) => c.string), ["What holds up", "Questions for you", MY_TAKE, "Source:: ((hl1))"]);
  assert.deepEqual(card.children[0].children.map((c) => c.string), ["a", "b"]);
  assert.deepEqual(card.children[2].children, [{ string: "" }], "My take is there and empty");
  const ask = aiCard({ action: "ask", answer: "Answer.", question: "For how long?", hlUid: "hl1" });
  assert.equal(ask.string, "Ask with context: For how long?");
  assert.equal(aiCard({ action: "ask", answer: "  ", hlUid: "hl1" }), null);
  assert.deepEqual(answerRows("See [[Page]] and ((abc123def)).").length, 1);
  assert.equal(answerRows("See [[Page]] and ((abc123def)).")[0].string, "See `[[Page]]` and `((abc123def))`.", "Roam syntax in an answer stays text");
});

test("the queue runs at most three at once and never one key twice", async () => {
  const q = createRunQueue();
  assert.equal(HL_MAX_RUNS, 3);
  let live = 0;
  let peak = 0;
  const gates = [];
  const job = () => new Promise((resolve) => { live += 1; peak = Math.max(peak, live); gates.push(() => { live -= 1; resolve(); }); });
  const runs = ["a", "b", "c", "d", "e"].map((k) => q.add(k, job));
  assert.equal(q.add("a", job), null);
  await tick(2);
  assert.equal(q.running(), 3);
  assert.equal(q.waiting(), 2);
  while (gates.length) { gates.shift()(); await tick(2); }
  await Promise.all(runs);
  assert.equal(peak, 3);
  assert.equal(q.has("a"), false);
});

const HL_PROPS = (text) => ({ ":pdf-highlight": { position: { boundingRect: { x1: 10, y1: 10, x2: 90, y2: 20, width: 100, height: 100, pageNumber: 2 }, rects: [] }, content: { text } } });

async function board(rules = [{ color: "red", action: "skeptical" }, { color: "purple", action: "ask" }]) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2, ...(rules.length ? { hlRules: rules } : {}) } }, children: [{ uid: "card1", string: "((hl1))", props: { plexus: { x: 0, y: 0, w: 200, h: 80 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.ready;
  return { fake, host, session };
}

function runner(session, { ready = true, answer = "## What holds up\n- a\n## Questions for you\n- q", toasts = [], children = [], gate = null } = {}) {
  const sent = [];
  const texts = { hl1: "Spores survive drying.", hl2: "Second claim.", hl3: "Third.", hl4: "Fourth.", hl5: "Fifth." };
  const r = createHlRunner({
    session,
    host: { blockProps: (uid) => ({ props: HL_PROPS(texts[uid] || "x"), string: "x", pageTitle: "Paper" }), pullTree: () => children },
    toast: (m) => toasts.push(m),
    rules: () => session.hlRules(),
    pageText: async () => null,
    pageCount: async () => 0,
    pdfOf: () => "pdfA",
    anchorOf: () => "card1",
    place: (_a, _s, i) => ({ x: 400, y: 100 * i }),
    libraryRows: () => [],
    titleOf: () => "Paper",
    ai: {
      ready: () => ready,
      model: () => "model-x",
      ask: async (req) => { sent.push(req); if (gate) await gate(); return { ok: true, text: answer }; },
    },
  });
  return { r, sent, toasts };
}

const flat = (host) => {
  const out = [];
  const walk = (nodes, depth) => { for (const n of nodes || []) { out.push({ uid: n.uid, string: n.string, depth, plexus: host.pullProps(n.uid)?.plexus || null, children: n.children || [] }); walk(n.children, depth + 1); } };
  walk(host.pullTree("b1", 5, 400), 0);
  return out;
};

test("Skeptical reading: one card linked to the highlight, an empty My take, the request carries only the highlight and its paragraph", async () => {
  const { host, session } = await board();
  const { r, sent } = runner(session);
  const [res] = await r.run([{ uid: "hl1", color: "red" }]);
  assert.equal(res.status, "done");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].systemPrompt, SKEPTICAL_PROMPT);
  assert.equal(sent[0].model, "model-x");
  assert.deepEqual(Object.keys(sent[0]).sort(), ["context", "model", "prompt", "systemPrompt"]);
  assert.match(sent[0].context, /Spores survive drying/);
  for (let i = 0; i < 20; i += 1) await tick(2);
  const rows = flat(host);
  const card = rows.find((n) => n.plexus?.hlAct?.action === "skeptical" && n.string === "Skeptical reading");
  assert.ok(card);
  const mine = rows.find((n) => n.string === MY_TAKE);
  assert.ok(mine);
  assert.deepEqual(mine.children.map((c) => c.string), [""]);
  assert.ok(rows.some((n) => n.string === "Source:: ((hl1))"));
  assert.ok(rows.some((n) => n.plexus?.hlAct?.uid === "hl1" && n.uid !== card.uid), "the arrow carries the highlight too");
});

test("Ask with context: a note under the highlight is the question", async () => {
  const { host, session } = await board();
  const { r, sent } = runner(session, { answer: "It lasts months.\n\nWhat drying method did they use?" });
  await r.run([{ uid: "hl1", color: "purple", note: "For how long?" }]);
  assert.equal(sent[0].systemPrompt, ASK_PROMPT);
  assert.equal(sent[0].prompt, "My question: For how long?");
  for (let i = 0; i < 20; i += 1) await tick(2);
  assert.ok(flat(host).some((n) => n.string === "Ask with context: For how long?"));
});

test("no Ask AI model: nothing is sent, nothing written, the toast says Set up Ask AI first", async () => {
  const { host, session } = await board();
  const toasts = [];
  const { r, sent } = runner(session, { ready: false, toasts });
  const before = host.stats.writes;
  const [res] = await r.run([{ uid: "hl1", color: "red" }]);
  assert.equal(res.status, "failed");
  assert.deepEqual(sent, []);
  assert.equal(host.stats.writes, before);
  assert.deepEqual(toasts, [SET_UP_AI]);
});

test("no rule on the board: nothing is read or sent", async () => {
  const { session } = await board([]);
  const { r, sent, toasts } = runner(session);
  assert.deepEqual(await r.run([{ uid: "hl1", color: "red" }, { uid: "hl2", color: "purple" }]), []);
  assert.deepEqual(sent, []);
  assert.deepEqual(toasts, []);
});

test("five highlights at once: at most three asks are out at a time, all five finish", async () => {
  const { session } = await board();
  let out = 0;
  let peak = 0;
  const gate = async () => { out += 1; peak = Math.max(peak, out); await tick(5); out -= 1; };
  const { r, sent } = runner(session, { gate });
  const res = await r.run(["hl1", "hl2", "hl3", "hl4", "hl5"].map((uid) => ({ uid, color: "red" })));
  assert.equal(sent.length, 5);
  assert.equal(peak, 3);
  assert.deepEqual(res.map((x) => x.status), ["done", "done", "done", "done", "done"]);
});

test("dispose drops waiting runs and writes nothing after", async () => {
  const { host, session } = await board();
  const releases = [];
  const gate = () => new Promise((resolve) => { releases.push(resolve); });
  const { r } = runner(session, { gate });
  const all = r.run(["hl1", "hl2", "hl3", "hl4"].map((uid) => ({ uid, color: "red" })));
  await tick(5);
  const before = host.stats.writes;
  r.dispose();
  for (const go of releases) go();
  const res = await all;
  assert.equal(host.stats.writes, before);
  assert.ok(res.every((x) => x.status === "gone"), JSON.stringify(res.map((x) => x.status)));
});
