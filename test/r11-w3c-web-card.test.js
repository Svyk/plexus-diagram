// HEP-14 (R11 W3-C): web page cards you can highlight. Link detection, the readable extractor, the on-demand fetcher,
// the write plans, the web reader pane (select → highlight → card), the card head, menu, tooltips and pieces.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { PIECES } from "../scripts/pieces.mjs";
import { mayBeWebLink, parseWebCardSource, readWebCardChildren } from "../src/model/web-link.js";
import {
  HIGHLIGHTS_HEADER, READABLE_CAP, READABLE_HEADER, applyWebOps, boundParagraphs, extractReadableHtml,
  planReadableWrite, planWebHighlight, roamSafe, splitParagraph,
} from "../src/model/web-card.js";
import { WEB_FETCH_MAX_BYTES, fetchReadable } from "../src/host/web-fetch.js";
import { createWebReader, markRanges } from "../src/view/web-pane.js";
import { paintWebHead, webCardModel } from "../src/view/cards.js";
import { buildMenu } from "../src/view/menu-model.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

const ARTICLE = `<!doctype html><html><head>
<title>Fallback title</title>
<meta property="og:title" content="Why Spores Survive &amp; Thrive">
<meta property="og:image" content="/img/hero.jpg">
<meta name="description" content="A short description.">
<meta property="og:site_name" content="Example Science">
<script>window.track = "Paragraph text inside a script that must never show up anywhere";</script>
<style>p { color: red }</style>
</head><body>
<header><p>Header paragraph with navigation words that are long enough to count.</p></header>
<nav><p>Nav paragraph with home, about, contact and other links listed here.</p></nav>
<article>
<h2>Heat resistance</h2>
<p>Bacterial spores survive heat because their core is dehydrated and protected by a thick cortex layer.</p>
<p>Share</p>
<p>Germination starts when nutrients bind receptors in the inner membrane, and the cortex is then degraded.</p>
<aside><p>Aside paragraph that is a related link box and should be dropped from the text.</p></aside>
</article>
<footer><p>Footer paragraph with copyright and the newsletter sign-up form text.</p></footer>
</body></html>`;

test("parseWebCardSource takes web page links and leaves PDFs, EPUBs, pictures, videos and Roam uploads alone", () => {
  assert.deepEqual(parseWebCardSource("https://www.example.com/post/1"), { url: "https://www.example.com/post/1", domain: "example.com", title: "" });
  assert.deepEqual(parseWebCardSource(" [A post](https://blog.example.org/a?x=1) "), { url: "https://blog.example.org/a?x=1", domain: "blog.example.org", title: "A post" });
  assert.equal(parseWebCardSource("http://example.com")?.domain, "example.com");
  for (const no of [
    "https://example.com/paper.pdf", "https://example.com/book.EPUB", "https://example.com/a.png", "https://example.com/b.jpeg",
    "https://www.youtube.com/watch?v=x", "https://youtu.be/abc", "https://vimeo.com/1", "https://www.loom.com/share/1",
    "https://example.com/clip.mp4", "https://example.com/clip.webm", "https://example.com/clip.mov",
    "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/x?alt=media",
    "https://example.com/a.enc", "see https://example.com", "https://example.com and more", "[[Page]]", "", null,
    "ftp://example.com/x", "{{[[pdf]]: https://example.com/a.pdf}}", "[x](https://example.com/a.pdf)",
  ]) assert.equal(parseWebCardSource(no), null, String(no));
  assert.equal(mayBeWebLink("plain words"), false);
  assert.equal(mayBeWebLink("https://x"), true);
});

test("extractReadableHtml: title, og:image resolved to http(s), clean paragraphs; script, nav, header, footer, aside out", () => {
  const out = extractReadableHtml(ARTICLE, "https://example.com/post/1", { DOMParser: null });
  assert.equal(out.title, "Why Spores Survive & Thrive");
  assert.equal(out.imageUrl, "https://example.com/img/hero.jpg");
  assert.equal(out.description, "A short description.");
  assert.equal(out.siteName, "Example Science");
  assert.deepEqual(out.paragraphs, [
    "**Heat resistance**",
    "Bacterial spores survive heat because their core is dehydrated and protected by a thick cortex layer.",
    "Germination starts when nutrients bind receptors in the inner membrane, and the cortex is then degraded.",
  ]);
  const joined = out.paragraphs.join(" ");
  for (const gone of ["script", "Nav paragraph", "Header paragraph", "Footer paragraph", "Aside paragraph", "color: red"]) assert.ok(!joined.includes(gone), gone);
  const unsafe = extractReadableHtml(`<meta property="og:image" content="javascript:alert(1)"><p>${"word ".repeat(10)}</p>`, "https://x.com/", { DOMParser: null });
  assert.equal(unsafe.imageUrl, "");
  const noTitle = extractReadableHtml("<html><head><title>Only &lt;title&gt;</title></head><body><main><p>The main body paragraph has enough words to be kept here.</p></main></body></html>", "https://x.com/", { DOMParser: null });
  assert.equal(noTitle.title, "Only <title>");
  assert.equal(noTitle.paragraphs.length, 1);
  const descOnly = extractReadableHtml(`<meta name="description" content="Only a description that is long enough to be one block.">`, "https://x.com/", { DOMParser: null });
  assert.deepEqual(descOnly.paragraphs, ["Only a description that is long enough to be one block."]);
});

test("paragraphs are bounded: ~600 chars each, at most 40 blocks, repeats and boilerplate dropped", () => {
  const long = `${"Sentence number one is here. ".repeat(60)}`;
  const parts = splitParagraph(long, 600);
  assert.ok(parts.length >= 2 && parts.every((p) => p.length <= 600), parts.map((p) => p.length).join(","));
  const many = Array.from({ length: 290 }, (_, i) => ({ text: `Paragraph ${i} has enough words in it to be counted as text.` }));
  assert.equal(boundParagraphs(many).length, READABLE_CAP);
  assert.deepEqual(boundParagraphs([{ text: "Subscribe" }, { text: "Same words, enough of them here to count." }, { text: "same words, enough of them here to count." }]), ["Same words, enough of them here to count."]);
  const html = `<article>${Array.from({ length: 270 }, (_, i) => `<p>Paragraph ${i} of the article has enough words to be kept.</p>`).join("")}</article>`;
  assert.equal(extractReadableHtml(html, "https://x.com/", { DOMParser: null }).paragraphs.length, READABLE_CAP);
});

test("roamSafe keeps article text from becoming refs, macros, attributes or tags", () => {
  const out = roamSafe("See [[Page]] and ((uid)) and {{embed}} with Key:: value and #tag and #[[x]]");
  for (const bad of ["[[", "]]", "((", "))", "{{", "}}", "::", "#t", "#["]) assert.ok(!out.includes(bad), bad);
  assert.equal(out.replace(/​/g, ""), "See [[Page]] and ((uid)) and {{embed}} with Key:: value and #tag and #[[x]]");
});

function fakeResponse(body, { status = 200, type = "text/html; charset=utf-8", length = null, url = "" } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get: (k) => (k === "content-type" ? type : k === "content-length" ? (length == null ? null : String(length)) : null) },
    text: async () => body,
  };
}

test("fetchReadable: a direct read parses the page", async () => {
  const calls = [];
  const got = await fetchReadable("https://example.com/post/1", {
    fetch: async (url, opts) => { calls.push([url, opts.mode, opts.credentials]); return fakeResponse(ARTICLE); },
  });
  assert.equal(got.ok, true);
  assert.equal(got.via, "direct");
  assert.equal(got.readable.title, "Why Spores Survive & Thrive");
  assert.deepEqual(calls, [["https://example.com/post/1", "cors", "omit"]]);
});

test("fetchReadable: blocked by CORS goes through Roam's proxy when one is set", async () => {
  const calls = [];
  const got = await fetchReadable("https://example.com/post/1", {
    proxyUrl: "https://proxy.roam.example/",
    fetch: async (url) => {
      calls.push(url);
      if (!url.startsWith("https://proxy.roam.example/")) throw new TypeError("Failed to fetch");
      return fakeResponse(ARTICLE, { url });
    },
  });
  assert.equal(got.ok, true);
  assert.equal(got.via, "proxy");
  assert.equal(got.readable.imageUrl, "https://example.com/img/hero.jpg", "pictures resolve against the page, not the proxy");
  assert.deepEqual(calls, ["https://example.com/post/1", "https://proxy.roam.example/https://example.com/post/1"]);
});

test("fetchReadable never reads private, local, credentialed or Roam-upload URLs, not even directly", async () => {
  for (const url of ["http://localhost:3000/a", "http://192.168.1.4/a", "http://10.0.0.2/a", "https://user:pw@example.com/a", "http://[::1]/a",
    "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/a.enc?alt=media", "http://intranet/a"]) {
    let called = 0;
    const got = await fetchReadable(url, { proxyUrl: "https://proxy.example", fetch: async () => { called += 1; return fakeResponse(ARTICLE); } });
    assert.equal(got.ok, false, url);
    assert.equal(got.blocked, true, url);
    assert.equal(called, 0, url);
  }
});

test("fetchReadable: a blocked site falls back to title and link, quietly", async () => {
  const warn = console.warn;
  const error = console.error;
  let noise = 0;
  console.warn = () => { noise += 1; };
  console.error = () => { noise += 1; };
  try {
    const none = await fetchReadable("https://x.com/user/status/1", { fetch: async () => { throw new TypeError("Failed to fetch"); } });
    assert.deepEqual(none, { ok: false, blocked: true, reason: "blocked", fallback: { url: "https://x.com/user/status/1", domain: "x.com", title: "" } });
    const both = await fetchReadable("https://x.com/a", { proxyUrl: "https://p.example", fetch: async () => fakeResponse("no", { status: 403 }) });
    assert.equal(both.ok, false);
    assert.equal(both.reason, "http 403");
    const pdf = await fetchReadable("https://example.com/a", { fetch: async () => fakeResponse("%PDF", { type: "application/pdf" }) });
    assert.match(pdf.reason, /not a page/);
    const big = await fetchReadable("https://example.com/a", { fetch: async () => fakeResponse("x", { length: WEB_FETCH_MAX_BYTES + 1 }) });
    assert.equal(big.reason, "too large");
    let fire = null;
    const slow = await fetchReadable("https://example.com/a", {
      setTimer: (fn) => { fire = fn; return 1; },
      clearTimer: () => {},
      fetch: (url, opts) => new Promise((_, reject) => {
        opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
        fire();
      }),
    });
    assert.equal(slow.reason, "timed out");
    const ctl = new AbortController();
    const closed = fetchReadable("https://example.com/a", { signal: ctl.signal, fetch: (url, opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new Error("x")))) });
    ctl.abort();
    assert.equal((await closed).aborted, true);
  } finally {
    console.warn = warn;
    console.error = error;
  }
  assert.equal(noise, 0);
});

test("fetchReadable caps the body at the byte limit", async () => {
  const got = await fetchReadable("https://example.com/a", { maxBytes: 200, fetch: async () => fakeResponse(`<article><p>${"long words here ".repeat(100)}</p></article>`) });
  assert.equal(got.ok, true);
  assert.equal(got.truncated, true);
});

function fakeHost() {
  const blocks = new Map([["card1", { uid: "card1", string: "https://example.com/post/1", kids: [] }]]);
  let n = 0;
  const log = [];
  let groups = 0;
  let depth = 0;
  const node = (uid) => {
    const b = blocks.get(uid);
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/open": b.open !== false, ":block/children": b.kids.map((k, i) => ({ ...node(k), ":block/order": i })) };
  };
  return {
    blocks, log,
    groups: () => groups,
    generateUid: () => `u${(n += 1)}`,
    async group(fn, label) { groups += 1; depth += 1; log.push(["group", label]); try { return await fn(); } finally { depth -= 1; } },
    async createBlock({ parentUid, uid, string, open }) {
      assert.ok(depth > 0, "writes happen inside one group");
      const id = uid || `auto${(n += 1)}`;
      blocks.set(id, { uid: id, string, open, kids: [] });
      blocks.get(parentUid).kids.push(id);
      log.push(["create", parentUid, string, open]);
      return id;
    },
    async updateString(uid, string) { assert.ok(depth > 0); blocks.get(uid).string = string; log.push(["update", uid, string]); },
    async deleteBlock(uid) {
      assert.ok(depth > 0);
      for (const b of blocks.values()) b.kids = b.kids.filter((k) => k !== uid);
      blocks.delete(uid);
      log.push(["delete", uid]);
    },
    blockString: (uid) => blocks.get(uid)?.string ?? "",
    pullTree: (uid) => (blocks.has(uid) ? node(uid) : null),
    corsProxyUrl: () => "",
    childrenOf: (uid) => node(uid)[":block/children"],
  };
}

test("planReadableWrite: collapsed child blocks under the link, bare URL titled, one undo step", async () => {
  const host = fakeHost();
  const plan = planReadableWrite({
    cardUid: "card1", cardString: "https://example.com/post/1", title: "Why [Spores]", imageUrl: "https://example.com/i.jpg",
    url: "https://example.com/post/1", paragraphs: ["One paragraph of text.", "Another [[ref]] paragraph."], generateUid: host.generateUid,
  });
  assert.equal(plan.count, 3);
  await applyWebOps(host, plan.ops, "web-read");
  assert.equal(host.groups(), 1);
  assert.equal(host.blocks.get("card1").string, "[Why Spores](https://example.com/post/1)");
  const header = host.blocks.get(host.blocks.get("card1").kids[0]);
  assert.equal(header.string, READABLE_HEADER);
  assert.equal(header.open, false, "the readable text is folded");
  assert.deepEqual(header.kids.map((k) => host.blocks.get(k).string.replace(/​/g, "")), ["![](https://example.com/i.jpg)", "One paragraph of text.", "Another [[ref]] paragraph."]);
  const read = readWebCardChildren(host.childrenOf("card1"));
  assert.equal(read.readableUid, header.uid);
  assert.equal(read.imageUrl, "https://example.com/i.jpg");
  assert.deepEqual(read.paragraphs.map((p) => p.text), ["One paragraph of text.", "Another [[ref]] paragraph."]);
});

test("planReadableWrite keeps a title the user wrote, replaces an earlier fetch, and caps the writes", () => {
  const custom = planReadableWrite({ cardUid: "c", cardString: "[My words](https://example.com/a)", title: "Site title", url: "https://example.com/a", paragraphs: ["x".repeat(30)] });
  assert.ok(!custom.ops.some((op) => op.op === "update"), "never clobbers a user title");
  const again = planReadableWrite({ cardUid: "c", cardString: "[T](https://example.com/a)", existingUid: "old", paragraphs: ["p"] });
  assert.deepEqual(again.ops[0], { op: "delete", uid: "old" });
  const big = planReadableWrite({ cardUid: "c", cardString: "https://example.com/a", title: "T", url: "https://example.com/a", imageUrl: "https://example.com/i.png", existingUid: "old", paragraphs: Array.from({ length: 280 }, (_, i) => `p${i}`) });
  assert.equal(big.count, READABLE_CAP);
  assert.ok(big.ops.length <= READABLE_CAP + 5, `${big.ops.length} writes`);
  const capped = planReadableWrite({ cardUid: "c", paragraphs: ["a", "b", "c"], cap: 2 });
  assert.equal(capped.count, 2);
  assert.deepEqual(planReadableWrite({ paragraphs: ["a"] }).ops, []);
});

test("planWebHighlight makes the Highlights child once, then adds under it; readWebCardChildren reads them back", async () => {
  const host = fakeHost();
  const first = planWebHighlight({ cardUid: "card1", quote: "the cortex is then degraded", note: "key point", generateUid: host.generateUid });
  await applyWebOps(host, first.ops, "web-highlight");
  let read = readWebCardChildren(host.childrenOf("card1"));
  assert.equal(host.blocks.get(read.highlightsUid).string, HIGHLIGHTS_HEADER);
  assert.deepEqual(read.highlights.map((h) => [h.quote, h.note]), [["the cortex is then degraded", "key point"]]);
  assert.equal(host.blocks.get(first.highlightUid).string, "> \"the cortex is then degraded\"");
  const second = planWebHighlight({ cardUid: "card1", quote: "spores [[survive]]", color: "yellow", highlightsUid: read.highlightsUid, generateUid: host.generateUid });
  assert.equal(second.ops.length, 1);
  await applyWebOps(host, second.ops);
  read = readWebCardChildren(host.childrenOf("card1"));
  assert.deepEqual(read.highlights.map((h) => h.quote), ["the cortex is then degraded", "spores [[survive]]"]);
  assert.equal(host.groups(), 2, "one undo step per highlight");
  assert.deepEqual(planWebHighlight({ cardUid: "card1", quote: "  " }).ops, []);
  const direct = readWebCardChildren([{ string: "> \"a direct child quote\"", uid: "d1" }, { string: "plain child", uid: "d2" }]);
  assert.deepEqual(direct.highlights.map((h) => h.uid), ["d1"]);
  assert.deepEqual(markRanges([{ text: "Alpha beta gamma." }, { text: "Delta epsilon." }], [{ uid: "h", quote: "EPSILON" }]), [{ para: 1, start: 6, end: 13, uid: "h" }]);
});

function paneFixture({ fetchPage } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const host = fakeHost();
  const toasts = [];
  const refs = [];
  const edges = [];
  const session = {
    addRefCards: async (list) => { refs.push(...list); return list.map((_, i) => `ref${refs.length - list.length + i}`); },
    addEdge: async (edge) => { edges.push(edge); return "e1"; },
  };
  const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: host.blocks.get("card1").string, content: host.childrenOf("card1") } : null);
  const reader = createWebReader({
    doc, root, host, session, itemOf, rectOf: () => ({ x: 100, y: 50, w: 200, h: 120 }), toast: (m) => toasts.push(m),
    fetchPage: fetchPage || (async (url) => fetchReadable(url, { fetch: async () => fakeResponse(ARTICLE) })),
    selection: () => null,
  });
  return { stub, restore, doc, root, host, reader, toasts, refs, edges };
}

const click = (stub, node) => stub.dispatch(node, "click", { button: 0 });

test("web pane: fetch on demand, select text → highlight bar → highlight block, then add it to the board as a card", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const before = f.stub.listenerCount();
  assert.equal(await f.reader.open("card1"), true);
  const pane = f.root.querySelector(".pxd-web-pane");
  assert.ok(pane);
  assert.equal(pane.getAttribute("aria-modal"), "true");
  assert.ok(f.root.querySelector(".pxd-web-pane__empty"), "nothing fetched until asked");
  assert.equal(f.host.log.length, 0, "opening writes nothing");
  click(f.stub, f.root.querySelector(".pxd-web-pane__fetch"));
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await f.reader.refresh();
  const paras = f.root.querySelectorAll(".pxd-web-pane__p");
  assert.equal(paras.length, 2);
  assert.equal(f.root.querySelector(".pxd-web-pane__h").textContent, "Heat resistance");
  assert.equal(f.root.querySelector(".pxd-web-pane__hero").getAttribute("src"), "https://example.com/img/hero.jpg");
  assert.equal(f.host.blocks.get("card1").string, "[Why Spores Survive & Thrive](https://example.com/post/1)");
  assert.ok(f.toasts.some((m) => /Saved readable text \(4 blocks\)/.test(m)), f.toasts.join("|"));

  const bar = f.reader.selectText("the cortex is then degraded");
  assert.ok(bar && f.root.querySelector(".pxd-web-pane__bar"));
  f.root.querySelector(".pxd-web-pane__note").value = "why it germinates";
  const groupsBefore = f.host.groups();
  click(f.stub, f.root.querySelector(".pxd-web-pane__hl"));
  await new Promise((r) => setTimeout(r, 0));
  await f.reader.refresh();
  assert.equal(f.host.groups(), groupsBefore + 1, "one undo step");
  const read = readWebCardChildren(f.host.childrenOf("card1"));
  assert.deepEqual(read.highlights.map((h) => [h.quote, h.note]), [["the cortex is then degraded", "why it germinates"]]);
  const mark = f.root.querySelector(".pxd-web-pane__mark");
  assert.equal(mark?.textContent, "the cortex is then degraded");
  assert.equal(f.root.querySelectorAll(".pxd-web-pane__hl-row").length, 1);

  click(f.stub, f.root.querySelector(".pxd-web-pane__hl-board"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(f.refs, [{ string: `((${read.highlights[0].uid}))`, x: 360, y: 50 }]);
  assert.deepEqual(f.edges, [{ from: "card1", to: "ref0", dir: "one" }]);

  const added = await f.reader.highlight({ quote: "Bacterial spores survive heat", addToBoard: true });
  assert.ok(added);
  assert.equal(f.refs.at(-1).string, `((${added}))`);
  assert.equal(f.refs.at(-1).y, 170, "the next highlight card stacks below");

  const data = new Map();
  const row = f.root.querySelector(".pxd-web-pane__hl-row");
  f.stub.dispatch(row, "dragstart", { dataTransfer: { setData: (k, v) => data.set(k, v) } });
  assert.equal(data.get("application/x-plexus-card") ?? [...data.values()][0], `((${row.getAttribute("data-uid")}))`);

  f.reader.dispose();
  assert.equal(f.root.querySelectorAll("[class]").filter((n) => String(n.className).includes("pxd-web")).length, 0);
  assert.equal(f.root.classList.contains("pxd-root--web"), false);
  assert.equal(f.stub.listenerCount(), before, "no listener left");
});

test("web pane: a blocked site shows the fallback and takes pasted article text", async (t) => {
  const f = paneFixture({ fetchPage: async (url) => fetchReadable(url, { fetch: async () => { throw new TypeError("blocked"); } }) });
  t.after(f.restore);
  await f.reader.open("card1");
  const got = await f.reader.fetch("card1");
  assert.equal(got.ok, false);
  assert.ok(f.root.querySelector(".pxd-web-pane__blocked"));
  assert.equal(f.host.log.length, 0, "nothing written for a blocked site");
  assert.match(f.toasts.at(-1), /Paste the article text/);
  click(f.stub, f.root.querySelector(".pxd-web-pane__paste"));
  const area = f.root.querySelector(".pxd-web-pane__pastearea");
  assert.ok(area);
  area.value = "First pasted paragraph with plenty of words in it.\n\nSecond pasted paragraph, also long enough to keep.";
  click(f.stub, f.root.querySelector(".pxd-web-pane__pastesave"));
  await new Promise((r) => setTimeout(r, 0));
  await f.reader.refresh();
  assert.equal(f.host.blocks.get("card1").string, "https://example.com/post/1", "pasted text never retitles the link");
  assert.equal(f.root.querySelectorAll(".pxd-web-pane__p").length, 2);
  f.stub.dispatch(f.root.querySelector(".pxd-web-pane"), "keydown", { key: "Escape" });
  assert.equal(f.reader.isOpen(), false, "Escape closes the pane");
  assert.equal(f.root.querySelector(".pxd-web-pane"), null);
  f.reader.dispose();
});

test("the card head: domain, count, Read and Fetch buttons with tooltips and no title attribute", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const item = {
    uid: "c1", type: "card", kind: "note", string: "[Post](https://www.example.com/p)",
    content: [{ string: "Readable text", uid: "r", children: [{ string: "![](https://example.com/i.png)", uid: "i" }] }, { string: "Highlights", uid: "h", children: [{ string: "> \"q\"", uid: "q" }] }],
  };
  const model = webCardModel(item);
  assert.deepEqual({ ...model }, { url: "https://www.example.com/p", domain: "example.com", title: "Post", uid: "c1", imageUrl: "https://example.com/i.png", highlights: 1, fetched: true });
  assert.equal(webCardModel({ ...item, string: "https://example.com/a.pdf" }), null);
  assert.equal(webCardModel({ ...item, kind: "page" }), null);
  const calls = [];
  const head = paintWebHead(stub.document, stub.document.body, { ...model, fetched: false }, (uid, action) => calls.push([uid, action]));
  const buttons = head.querySelectorAll("button");
  assert.equal(buttons.length, 2);
  for (const b of buttons) {
    assert.equal(b.getAttribute("title"), null);
    assert.ok(TIP_TEXT[b.getAttribute("data-tip")], b.getAttribute("data-tip"));
  }
  assert.equal(head.querySelector(".pxd-web-card__count").textContent, "1");
  stub.dispatch(head.querySelector(".pxd-web-card__fetch"), "click", {});
  stub.dispatch(head.querySelector(".pxd-web-card__read"), "click", {});
  assert.deepEqual(calls, [["c1", "fetch"], ["c1", "read"]]);
  const before = stub.listenerCount();
  head._pxdWebOff();
  assert.equal(stub.listenerCount(), before - 4);
});

test("menu, tooltips, pieces and source rules", () => {
  const ids = (list) => list.flatMap((row) => [row.id, ...(row.children ? ids(row.children) : [])]);
  const web = ids(buildMenu("card", { item: { uid: "c", type: "card", kind: "note" }, isWeb: true, webFetched: false }));
  assert.ok(web.includes("web-read") && web.includes("web-fetch"));
  const label = buildMenu("card", { item: { uid: "c", type: "card", kind: "note" }, isWeb: true, webFetched: true }).find((r) => r.id === "web-fetch").label;
  assert.equal(label, "Refresh readable text");
  assert.ok(!ids(buildMenu("card", { item: { uid: "c", type: "card", kind: "note" } })).includes("web-read"));
  for (const file of ["src/model/web-card.js", "src/host/web-fetch.js", "src/view/web-pane.js"]) assert.ok(PIECES.read.includes(file), file);
  const root = new URL("../", import.meta.url);
  for (const file of ["src/model/web-link.js", "src/model/web-card.js", "src/host/web-fetch.js", "src/view/web-pane.js"]) {
    const src = readFileSync(new URL(file, root), "utf8");
    for (const [, tip] of src.matchAll(/"data-tip",\s*"([\w.]+)"/g)) assert.ok(TIP_TEXT[tip], `${file}: ${tip}`);
    for (const [, tip] of src.matchAll(/,\s*"(web\.[\w]+)",\s*\(/g)) assert.ok(TIP_TEXT[tip], `${file}: ${tip}`);
    assert.doesNotMatch(src, /\beval\(|new Function\b/, file);
    assert.doesNotMatch(src, /setAttribute\(\s*["']title["']/, file);
    assert.doesNotMatch(src, /:diagram\/|:harc\/|:entity\/attrs|:attr\/proxy|BT_attr/, file);
  }
  const css = readFileSync(new URL("src/css/web-pane.css", root), "utf8");
  assert.doesNotMatch(css, /:has\(/);
  assert.doesNotMatch(css, /prefers-color-scheme/);
  for (const marker of [".bp3-dark", "body.bt-theme-dark", ".pxd-root--dark"]) assert.ok(css.includes(marker), marker);
});
