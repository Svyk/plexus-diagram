import assert from "node:assert/strict";
import test from "node:test";

import { highlightRows } from "../src/model/highlight-pick.js";
import { openHighlightDialog } from "../src/view/board-view.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createHost } from "../src/host/roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const AREA_URL = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fcrop.png?alt=media";

test("L2A-5: Add highlights picker renders area highlights as thumbnail + label and strips [[...]] from date group headers", () => {
  const tree = [
    {
      uid: "dateBlk01",
      string: "[[December 7th, 2026]]",
      props: {},
      children: [
        {
          uid: "hlArea001",
          string: `![](${AREA_URL}) #h/yellow`,
          props: { ":pdf-highlight": { ":type": "area", ":position": { ":boundingRect": { ":pageNumber": 1 } } } },
          children: [],
        },
        {
          uid: "hlText002",
          string: "Attention is all you need #h/green",
          props: { ":pdf-highlight": { ":position": { ":boundingRect": { ":pageNumber": 2 } } } },
          children: [],
        },
      ],
    },
  ];
  const rows = highlightRows(tree, { placed: [] });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].image, true, "area highlight flagged as image");
  assert.equal(rows[0].imageUrl, AREA_URL, "area highlight exposes safe imageUrl");
  assert.equal(rows[0].snippet.includes("!["), false, "snippet must not contain raw markdown image syntax");

  const stub = createDomStub();
  const restore = stub.install();
  try {
    const dialog = openHighlightDialog(stub.document, { rows, origin: { x: 0, y: 0 } });
    stub.document.body.append(dialog);

    const groups = [...dialog.querySelectorAll(".pxd-hl-group")].map((n) => n.textContent);
    assert.deepEqual(groups, ["December 7th, 2026"], "group header renders plain text without [[...]]");

    const rowEls = [...dialog.querySelectorAll(".pxd-hl-row")];
    const areaRow = rowEls.find((n) => n.getAttribute("data-uid") === "hlArea001");
    assert.ok(areaRow, "area highlight row rendered");
    const thumb = areaRow.querySelector(".pxd-hl-row__thumb");
    assert.ok(thumb && thumb.tagName === "IMG", "area highlight renders a thumbnail <img>");
    assert.equal(thumb.getAttribute("src"), AREA_URL);
    const labelText = areaRow.querySelector(".pxd-hl-row__text")?.textContent || "";
    assert.equal(labelText, "Area highlight", "area highlight text shows 'Area highlight', not raw ![](https://...)");
    assert.equal(areaRow.textContent.includes("https://"), false, "no raw URL text shown in picker");

    const textRow = rowEls.find((n) => n.getAttribute("data-uid") === "hlText002");
    assert.ok(textRow, "text highlight row rendered");
    assert.equal(Boolean(textRow.querySelector("img")), false, "text highlight has no thumbnail");
    assert.equal(textRow.querySelector(".pxd-hl-row__text").textContent, "Attention is all you need");
  } finally {
    restore();
  }
});

test("L2A-5: reader footer updates from 0 highlights to 1 highlight when first area highlight lands on a newly created PDF page", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const timers = [];
  const origSetTimeout = stub.window.setTimeout;
  stub.window.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  stub.window.clearTimeout = (id) => {
    const entry = timers.find((t) => t.id === id);
    if (entry) entry.cleared = true;
  };
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);

    let pdfPageCreated = false;
    const watchedTitles = [];
    const coverCalls = [];
    const areaBlock = {
      uid: "Od1aOfYrT",
      string: `![](${AREA_URL})`,
      props: { ":pdf-highlight": { ":type": "area", ":position": { ":boundingRect": { ":pageNumber": 1 } } } },
      children: [],
    };
    const host = {
      renderString(el, s) { el.textContent = s; },
      renderBlock(el) {
        const box = doc.createElement("div");
        box.className = "rm-pdf-container";
        el.append(box);
      },
      unmount() {},
      pdfCover(source, opts) {
        coverCalls.push({ source, opts });
        if (!pdfPageCreated) return { title: "", pageUid: null, count: 0 };
        return { title: "Untitled PDF - og8yDKkZF", pageUid: "ODI7sryHg", count: 1 };
      },
      pdfHighlightTree(pageUid) {
        return pageUid === "ODI7sryHg" ? [areaBlock] : [];
      },
      watchPage(title, cb) {
        watchedTitles.push({ title, cb });
        return () => {};
      },
    };

    const pane = createReadPane({ doc, root, host });
    // Open reader BEFORE any highlight exists (like arXiv 1706.03762 live check).
    pane.open({
      cardUid: "pdfCard01",
      blockUid: "pdfBlk001",
      title: "Attention Is All You Need",
      source: "{{[[pdf]]: https://arxiv.org/pdf/1706.03762.pdf}}",
      pageUid: "",
    });
    const footerCount = () => pane.element().querySelector(".pxd-read-drawer__count")?.textContent;
    assert.equal(footerCount(), "0 highlights");

    // User draws an area highlight inside the PDF reader -> Roam creates the PDF page & highlight block.
    pdfPageCreated = true;
    const live = pane.element().querySelector(".pxd-read__live");
    stub.dispatch(live, "mouseup", {});
    for (const t of [...timers]) {
      if (!t.cleared && t.ms >= 100) t.fn();
    }

    assert.equal(footerCount(), "1 highlight", "reader footer updates from '0 highlights' to '1 highlight'");
    assert.ok(
      watchedTitles.some((w) => w.title === "Untitled PDF - og8yDKkZF"),
      `watchPage armed on Roam's actual PDF page title, got: ${JSON.stringify(watchedTitles.map((w) => w.title))}`,
    );
    assert.ok(coverCalls.some((c) => c.opts?.fresh === true), "reader asks host.pdfCover with fresh: true");
    pane.dispose();
  } finally {
    stub.window.setTimeout = origSetTimeout;
    restore();
  }
});

test("L2A-5: host.pdfCover with fresh: true bypasses warm coverIndex when a new PDF highlight page appears", () => {
  const fake = createFakeRoam();
  const url = "https://arxiv.org/pdf/1706.03762.pdf";
  let pageExists = false;
  fake.setQ((q, arg) => {
    const s = String(q);
    if (s.includes(":pdf/url") && !s.includes(":pdf-highlight")) {
      if (arg === url) return pageExists ? [["ODI7sryHg", "Untitled PDF - og8yDKkZF"]] : [];
      return pageExists ? [["ODI7sryHg", "Untitled PDF - og8yDKkZF", url]] : [];
    }
    if (s.includes(":block/page")) {
      return pageExists ? [[{ ":pdf-highlight": { ":type": "area" } }]] : [];
    }
    return [];
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  // Warm coverIndex with 0 highlights for url.
  const job = host.warmCoverIndexJob();
  while (job.step() !== true) { /* finish warm */ }
  assert.equal(host.pdfCover(`{{[[pdf]]: ${url}}}`).pageUid, null);

  // Roam creates the PDF page & area highlight.
  pageExists = true;
  const fresh = host.pdfCover(`{{[[pdf]]: ${url}}}`, { fresh: true });
  assert.equal(fresh.pageUid, "ODI7sryHg");
  assert.equal(fresh.pageTitle, "Untitled PDF - og8yDKkZF");
  assert.equal(fresh.count, 1);
  // Warm index is updated too so subsequent normal reads see it.
  assert.equal(host.pdfCover(`{{[[pdf]]: ${url}}}`).count, 1);
});
