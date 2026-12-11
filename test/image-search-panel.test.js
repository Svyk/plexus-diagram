import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createEncThumbCache } from "../src/host/enc-thumbs.js";
import { parseDropPayload } from "../src/model/drop.js";
import { imageCardHeight, normalizeStackEntry, stackCards } from "../src/model/image-aspect.js";
import { CARD_MIME, IMAGE_VECTORS_HINT, THUMB_PAUSE_MS, createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function makeFakeEncThumbs() {
  const made = [];
  const cache = createEncThumbCache({
    createBitmap: async () => ({ width: 320, height: 160, close() {} }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      convertToBlob: async ({ type }) => {
        const blob = new Blob([new Uint8Array(24)], { type: type || "image/webp" });
        made.push(blob);
        return blob;
      },
    }),
  });
  return { cache, made };
}

function setup({ types = ["image", "figure"], on = {}, host = {}, encThumbs = makeFakeEncThumbs().cache, timers: customTimers = timers } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host, timers: customTimers, encThumbs, on: { loadTypes: () => types, ...on } });
  return { stub, restore, root, panel, encThumbs };
}
const q = (root, sel) => root.querySelector(sel);
const search = async (f, text) => {
  const input = q(f.root, ".pxd-panel__input");
  input.value = text;
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await tick(5);
};

const IMG = { uid: "u1", string: "![chart](https://x.test/chart.png)", pageTitle: "Notes", palette: ["#e02020", "#ffffff"] };
const FIG = { kind: "figure", page: 3, text: "Figure 2 revenue", docTitle: "Report", blockId: "f2", sha256: "s", engine: "builtin", palette: ["#2060e0"] };

test("swatches show only when Image or Figure is on and a search hook exists", (t) => {
  const on = { searchImages: async () => ({ images: [], figures: [] }) };
  const a = setup({ on, types: ["image"] });
  t.after(a.restore);
  const swatches = q(a.root, ".pxd-panel__swatches");
  assert.notEqual(swatches.style.display, "none");
  assert.equal(a.root.querySelectorAll(".pxd-panel__swatch").length, 12);
  const b = setup({ on, types: ["page"] });
  t.after(b.restore);
  assert.equal(q(b.root, ".pxd-panel__swatches").style.display, "none");
  const c = setup({ types: ["image"] });
  t.after(c.restore);
  assert.equal(q(c.root, ".pxd-panel__swatches").style.display, "none");
});

test("image and figure types go to searchImages, with palette dots, and leave images out of the host query", async (t) => {
  const calls = [];
  const hostCalls = [];
  const f = setup({
    on: {
      searchImages: async (query, limit) => { calls.push([query, limit]); return { images: [IMG], figures: [FIG] }; },
      searchParts: async () => [],
    },
    host: { librarySearch: (filter) => { hostCalls.push(filter); return { rows: [], queries: [] }; } },
  });
  t.after(f.restore);
  await search(f, "blue chart");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][0], { text: "blue chart", images: true, figures: true, pages: "" });
  assert.ok(hostCalls.every((h) => !h.types.includes("image")));
  const rows = f.root.querySelectorAll(".pxd-panel__row");
  assert.equal(rows.length, 2);
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("src"), "https://x.test/chart.png");
  assert.equal(f.root.querySelectorAll(".pxd-panel__dot").length, 3);
});

test("with other types on, the host query excludes image and keeps the text as typed", async (t) => {
  const hostCalls = [];
  const f = setup({
    types: ["page", "image"],
    on: { searchImages: async () => ({ images: [IMG], figures: [] }) },
    host: { librarySearch: (filter) => { hostCalls.push(filter); return { rows: [{ string: "[[red]]", text: "red", kind: "page", label: "page" }], queries: [] }; } },
  });
  t.after(f.restore);
  await search(f, "red");
  assert.equal(hostCalls.length, 1);
  assert.deepEqual(hostCalls[0].types, ["page"]);
  assert.equal(hostCalls[0].text, "red");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row").length, 2);
});

test("clicking a swatch toggles the colour word in the query and searches", async (t) => {
  const texts = [];
  const f = setup({ on: { searchImages: async (query) => { texts.push(query.text); return { images: [], figures: [] }; } } });
  t.after(f.restore);
  const input = q(f.root, ".pxd-panel__input");
  input.value = "chart";
  const red = f.root.querySelectorAll(".pxd-panel__swatch").find((b) => b.dataset.color === "red");
  f.stub.dispatch(red, "click");
  await tick(5);
  assert.equal(input.value, "chart red");
  assert.equal(red.getAttribute("aria-pressed"), "true");
  f.stub.dispatch(red, "click");
  await tick(5);
  assert.equal(input.value, "chart");
  assert.deepEqual(texts, ["chart red", "chart"]);
});

test("typing reports to the host and does not run the search synchronously", (t) => {
  let typed = 0;
  let searched = 0;
  const f = setup({ on: { typing: () => { typed += 1; }, searchImages: async () => { searched += 1; return { images: [], figures: [] }; } } });
  t.after(f.restore);
  const input = q(f.root, ".pxd-panel__input");
  input.value = "x";
  f.stub.dispatch(input, "input");
  assert.equal(typed, 1);
  assert.equal(searched, 0);
});

test("the footer shows the indexing count and hides at zero", (t) => {
  const f = setup({ on: { searchImages: async () => ({ images: [], figures: [] }) } });
  t.after(f.restore);
  const note = q(f.root, ".pxd-panel__index-note");
  assert.equal(note.style.display, "none");
  f.panel.setIndexing(12);
  assert.equal(note.textContent, "Indexing 12 images…");
  assert.notEqual(note.style.display, "none");
  f.panel.setIndexing(0);
  assert.equal(note.style.display, "none");
});

test("image row layout: thumbnail, then a text column with name over 'in page', then dots", async (t) => {
  const f = setup({ on: { searchImages: async () => ({ images: [{ ...IMG, pageTitle: "A very long page title ".repeat(8) }], figures: [] }), searchParts: async () => [] } });
  t.after(f.restore);
  await search(f, "blue");
  const row = q(f.root, ".pxd-panel__row--image");
  assert.ok(row);
  const kids = [...row.children].map((c) => c.className.split(" ")[0]);
  // R7 L1-c: a picture cell adds its hover actions (add, open in sidebar) after the dots.
  assert.deepEqual(kids, ["pxd-panel__thumb", "pxd-panel__row-col", "pxd-panel__dots", "pxd-panel__cell-acts"]);
  const col = q(row, ".pxd-panel__row-col");
  assert.deepEqual([...col.children].map((c) => c.className.split(" ")[0]), ["pxd-panel__row-text", "pxd-panel__row-label"]);
  assert.match(col.children[1].textContent, /^in A very long/);
});

test("image row layout CSS: text column can shrink and ellipsises; thumb and dots do not shrink", () => {
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = (sel) => css.split("}").find((b) => b.includes(sel) && b.trim().startsWith(sel.split(",")[0].trim())) || "";
  const col = rule(".pxd-panel__row-col {");
  assert.match(col, /flex:\s*1 1 auto/);
  assert.match(col, /min-width:\s*0/);
  const sub = css.split("}").find((b) => b.includes(".pxd-panel__row-col .pxd-panel__row-sub")) || "";
  assert.match(sub, /text-overflow:\s*ellipsis/);
  assert.match(sub, /white-space:\s*nowrap/);
  assert.match(sub, /min-width:\s*0/);
  assert.match(rule(".pxd-panel__thumb {"), /flex:\s*0 0 auto/);
  assert.match(rule(".pxd-panel__dots {"), /flex:\s*0 0 auto/);
});

test("encrypted panel thumbnails decrypt only .enc uploads, cache thumbnails across close/reopen, drop the File, and revoke object URLs", async (t) => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic.png.enc?alt=media";
  const plainFbUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fplain.png?alt=media";
  const extUrl = "https://x.test/public.png";
  const createdBlobs = [];
  const created = [];
  const revoked = [];
  let seq = 0;
  let resolveFile = null;
  const getFileCalls = [];
  const fakeFile = new File([new Uint8Array(2048)], "pic.png", { type: "image/png" });
  const { cache: encThumbs, made } = makeFakeEncThumbs();

  const reply = {
    images: [
      { key: encUrl, url: encUrl, uid: "u1", string: `![enc](${encUrl})`, name: "enc", pageTitle: "Notes", palette: [] },
      { key: plainFbUrl, url: plainFbUrl, uid: "u2", string: `![plain](${plainFbUrl})`, name: "plain", pageTitle: "Notes", palette: [] },
      { key: extUrl, url: extUrl, uid: "u3", string: `![pub](${extUrl})`, name: "pub", pageTitle: "Notes", palette: [] },
    ],
    figures: [],
  };

  const f = setup({
    types: ["image"],
    encThumbs,
    on: { searchImages: async () => reply },
    host: {
      graphEncrypted: () => true,
      getFile: (url) => {
        getFileCalls.push(url);
        return new Promise((r) => { resolveFile = () => r(fakeFile); });
      },
    },
  });
  t.after(f.restore);
  f.stub.window.URL = {
    createObjectURL: (blob) => { createdBlobs.push(blob); const u = `blob:enc-${++seq}`; created.push(u); return u; },
    revokeObjectURL: (u) => { revoked.push(u); },
  };

  await search(f, "enc");
  const thumbs = f.root.querySelectorAll(".pxd-panel__thumb");
  assert.equal(thumbs.length, 3);
  // Only the .enc URL decrypts; plain firebasestorage upload and external URL set src directly.
  assert.equal(thumbs[0].getAttribute("src"), null);
  assert.equal(thumbs[0].style.visibility, "hidden");
  assert.equal(thumbs[1].getAttribute("src"), plainFbUrl);
  assert.equal(thumbs[2].getAttribute("src"), extUrl);
  assert.deepEqual(getFileCalls, [encUrl]);

  // Resolve getFile -> thumbnail Blob built and applied (NOT the raw decrypted File).
  resolveFile();
  await tick(10);
  assert.equal(thumbs[0].getAttribute("src"), "blob:enc-1");
  assert.equal(thumbs[0].style.visibility, "");
  assert.equal(made.length, 1);
  assert.equal(createdBlobs[0], made[0]);
  assert.notEqual(createdBlobs[0], fakeFile);

  // Re-searching revokes the old row's object URL and reuses the cached thumbnail (no second getFile call).
  await search(f, "enc2");
  await tick(10);
  assert.deepEqual(revoked, ["blob:enc-1"]);
  assert.deepEqual(getFileCalls, [encUrl]);
  assert.equal(f.root.querySelectorAll(".pxd-panel__thumb")[0].getAttribute("src"), "blob:enc-2");

  // Closing the panel revokes active object URLs but KEEPS the thumbnail cache so reopening decrypts nothing again.
  f.panel.close();
  assert.deepEqual(revoked, ["blob:enc-1", "blob:enc-2"]);
  assert.equal(encThumbs.has(encUrl), true);

  f.panel.open("search");
  await tick(10);
  assert.deepEqual(getFileCalls, [encUrl]);
  assert.equal(f.root.querySelectorAll(".pxd-panel__thumb")[0].getAttribute("src"), "blob:enc-3");

  // Second panel sharing the same session cache shows the cached thumbnail with zero getFile calls.
  const secondCalls = [];
  const f2 = setup({
    types: ["image"],
    encThumbs,
    on: { searchImages: async () => ({ images: [reply.images[0]], figures: [] }) },
    host: { graphEncrypted: () => true, getFile: async (u) => { secondCalls.push(u); return fakeFile; } },
  });
  t.after(f2.restore);
  f2.stub.window.URL = {
    createObjectURL: () => "blob:shared-1",
    revokeObjectURL: () => {},
  };
  await search(f2, "enc");
  assert.equal(secondCalls.length, 0);
  assert.equal(q(f2.root, ".pxd-panel__thumb").getAttribute("src"), "blob:shared-1");

  // Unencrypted graph: never calls getFile even for .enc URLs.
  const plainCalls = [];
  const plain = setup({
    types: ["image"],
    on: { searchImages: async () => ({ images: [reply.images[0]], figures: [] }) },
    host: { graphEncrypted: () => false, getFile: async (u) => { plainCalls.push(u); return fakeFile; } },
  });
  t.after(plain.restore);
  await search(plain, "enc");
  assert.equal(plainCalls.length, 0);
  assert.equal(q(plain.root, ".pxd-panel__thumb").getAttribute("src"), encUrl);
});

test("WO-1b Part 0C: loadEncryptedThumb bounds decrypts to 3 in flight in row order and skips rows removed before their turn", async (t) => {
  const urls = Array.from({ length: 7 }, (_, i) => `https://firebasestorage.googleapis.com/v0/b/x/o/pic-${i}.png.enc?alt=media`);
  const started = [];
  const resolvers = new Map();
  let live = 0;
  let peak = 0;

  const f = setup({
    types: ["image"],
    on: {
      searchImages: async () => ({
        images: urls.map((url, i) => ({
          key: url,
          url,
          uid: `u${i}`,
          string: `![p${i}](${url})`,
          name: `p${i}`,
          pageTitle: "Gallery",
          palette: [],
        })),
        figures: [],
      }),
    },
    host: {
      graphEncrypted: () => true,
      getFile: (url) => {
        started.push(url);
        live += 1;
        peak = Math.max(peak, live);
        return new Promise((resolve) => {
          resolvers.set(url, () => {
            live -= 1;
            resolve(new Blob([new Uint8Array(16)], { type: "image/png" }));
          });
        });
      },
    },
  });
  t.after(f.restore);
  let seq = 0;
  f.stub.window.URL = {
    createObjectURL: () => `blob:q-${++seq}`,
    revokeObjectURL: () => {},
  };

  await search(f, "");
  // Immediately at most 3 in flight, in strict row order (0, 1, 2).
  assert.equal(peak, 3);
  assert.deepEqual(started, urls.slice(0, 3));

  // Remove row 4 before its turn arrives.
  const rows = f.root.querySelectorAll(".pxd-panel__row--image");
  rows[4].remove();

  // Finish the first three; rows 3, 5, 6 should start in order, and row 4 must NEVER start.
  for (const u of urls.slice(0, 3)) resolvers.get(u)();
  await tick(10);
  assert.equal(peak, 3);
  assert.deepEqual(started, [urls[0], urls[1], urls[2], urls[3], urls[5], urls[6]]);

  for (const u of [urls[3], urls[5], urls[6]]) resolvers.get(u)();
  await tick(10);
  assert.equal(started.includes(urls[4]), false);
});

test("setIndexing shows unreadable counts and lists failure stages in plain words in title", (t) => {
  const f = setup({ on: { searchImages: async () => ({ images: [], figures: [] }) } });
  t.after(f.restore);
  const note = q(f.root, ".pxd-panel__index-note");

  f.panel.setIndexing({ pending: 0, failed: 16, failedByStage: { blocked: 10, dead: 3, http: 2, decode: 1 } });
  assert.equal(note.textContent, "16 unreadable");
  assert.notEqual(note.style.display, "none");
  assert.equal(note.getAttribute("title"), "10 blocked by the host site, 5 link no longer works, 1 could not be opened");

  f.panel.setIndexing({ pending: 4, failed: 2, failedByStage: { decrypt: 1, palette: 1 } });
  assert.equal(note.textContent, "Indexing 4 images… · 2 unreadable");
  assert.match(note.getAttribute("title"), /1 could not be decrypted/);
  assert.match(note.getAttribute("title"), /1 could not be read for colour/);

  f.panel.setIndexing({ pending: 0, failed: 0, failedByStage: {} });
  assert.equal(note.style.display, "none");
  assert.equal(note.getAttribute("title"), null);
});

test("image search obeys tag and days while dropping PDF figures, orphan keeps excluding images, metadata falls back to host browse/librarySearch (typed and empty box)", async (t) => {
  const imgCalls = [];
  const hostCalls = [];
  const browseCalls = [];
  const richImg = {
    ...IMG,
    key: "https://x.test/chart.png",
    url: "https://x.test/chart.png",
    name: "chart",
    count: 3,
  };
  const f = setup({
    types: ["image", "figure", "page"],
    on: {
      searchImages: async (query) => { imgCalls.push(query); return { images: [richImg], figures: [] }; },
      searchParts: async () => [],
    },
    host: {
      librarySearch: (filter) => { hostCalls.push(filter); return { rows: [], queries: [] }; },
      filterBrowse: (filter) => { browseCalls.push(filter); return { rows: [{ string: "[[Notes]]", text: "Notes", kind: "page", label: "page" }], queries: [] }; },
    },
  });
  t.after(f.restore);

  // Tag filter: graph images run with normalized tag; PDF figures are excluded.
  q(f.root, ".pxd-panel__tag").value = "#lab";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", tag: "lab" });
  assert.ok(!hostCalls.at(-1).types.includes("image"));

  // Days filter with typed text: graph images run with days; PDF figures are excluded.
  q(f.root, ".pxd-panel__tag").value = "";
  q(f.root, ".pxd-panel__days").value = "7";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", days: 7 });

  // Days filter with EMPTY search box (MF 2): pictures come from searchImages as Images rows; filterBrowse excludes "image".
  const beforeEmptyDays = imgCalls.length;
  const beforeEmptyBrowse = browseCalls.length;
  await search(f, "");
  assert.equal(imgCalls.length, beforeEmptyDays + 1);
  assert.deepEqual(imgCalls.at(-1), { text: "", images: true, figures: false, pages: "", days: 7 });
  assert.equal(browseCalls.length, beforeEmptyBrowse + 1);
  assert.ok(!browseCalls.at(-1).types.includes("image"), "filterBrowse must exclude image when searchImages owns pictures");
  assert.deepEqual(f.root.querySelectorAll(".pxd-panel__group").map((g) => g.textContent), ["Cards", "Images"]);
  const imgRow = q(f.root, ".pxd-panel__row--image");
  assert.ok(imgRow);
  assert.equal(q(imgRow, ".pxd-panel__row-count").textContent, " ×3");
  assert.equal(imgRow.querySelectorAll(".pxd-panel__dot").length, 2);
  assert.ok(q(imgRow, ".pxd-panel__row-like"), "More like this button shown");

  // Days filter in "created" mode (WO-11): searchImages owns pictures with dayMode: "created", host skips image.
  const dayModeSel = f.root.querySelectorAll("select").find((n) => n.getAttribute("aria-label") === "Days count from");
  dayModeSel.value = "created";
  const beforeCreatedEmpty = imgCalls.length;
  await search(f, "");
  assert.equal(imgCalls.length, beforeCreatedEmpty + 1, "empty-box created days routes pictures through searchImages");
  assert.deepEqual(imgCalls.at(-1), { text: "", images: true, figures: false, pages: "", days: 7, dayMode: "created" });
  assert.ok(!browseCalls.at(-1).types.includes("image"), "filterBrowse strips image in created dayMode");
  const beforeCreatedTyped = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeCreatedTyped + 1, "typed created days routes pictures through searchImages");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", days: 7, dayMode: "created" });
  assert.ok(!hostCalls.at(-1).types.includes("image"), "librarySearch strips image in created dayMode");
  dayModeSel.value = "edited";

  // Orphan filter (WO-11, typed AND empty box): searchImages owns pictures with orphan: true; host strips image; figures off.
  q(f.root, ".pxd-panel__days").value = "";
  q(f.root, ".pxd-panel__orphan-box").checked = true;
  const beforeOrphan = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeOrphan + 1);
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", orphan: true });
  assert.ok(!hostCalls.at(-1).types.includes("image"));
  await search(f, "");
  assert.equal(imgCalls.length, beforeOrphan + 2, "empty-box orphan calls searchImages");
  assert.deepEqual(imgCalls.at(-1), { text: "", images: true, figures: false, pages: "", orphan: true });
  assert.ok(!browseCalls.at(-1).types.includes("image"), "empty-box orphan strips image from filterBrowse");

  // Metadata filter (Under page): searchImages owns pictures with under: "Lab", figures stay off, librarySearch strips image.
  q(f.root, ".pxd-panel__orphan-box").checked = false;
  q(f.root, ".pxd-panel__more-under").value = "Lab";
  const beforeMeta = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeMeta + 1);
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", under: "Lab" });
  assert.ok(!hostCalls.at(-1).types.includes("image"));
});

test("WO-9b MF2 + WO-11: empty-box days or orphan with only Image checked skips host.filterBrowse and calls searchImages", async (t) => {
  const imgCalls = [];
  const browseCalls = [];
  const f = setup({
    types: ["image"],
    on: {
      searchImages: async (query) => { imgCalls.push(query); return { images: [{ ...IMG, key: "u1", url: "https://x.test/chart.png", name: "chart" }], figures: [] }; },
    },
    host: {
      filterBrowse: (filter) => { browseCalls.push(filter); return { rows: [], queries: [] }; },
    },
  });
  t.after(f.restore);

  // Days filter with only Image checked -> searchImages runs, host.filterBrowse skipped.
  q(f.root, ".pxd-panel__days").value = "14";
  await search(f, "");
  assert.equal(browseCalls.length, 0, "skip host.filterBrowse when no other type remains");
  assert.equal(imgCalls.length, 1);
  assert.deepEqual(imgCalls[0], { text: "", images: true, figures: false, pages: "", days: 14 });
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--image").length, 1);

  // Orphan filter with only Image checked -> host.filterBrowse skipped, searchImages runs with orphan: true.
  q(f.root, ".pxd-panel__days").value = "";
  q(f.root, ".pxd-panel__orphan-box").checked = true;
  await search(f, "");
  assert.equal(browseCalls.length, 0, "skip host.filterBrowse for image-only orphan");
  assert.equal(imgCalls.length, 2, "orphan routes pictures through searchImages");
  assert.deepEqual(imgCalls[1], { text: "", images: true, figures: false, pages: "", orphan: true });
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--image").length, 1);
});

test("panel image rows show multi-image url/name, bare/link images, and block count badge", async (t) => {
  const f = setup({
    types: ["image"],
    on: {
      searchImages: async () => ({
        images: [
          {
            key: "https://x.test/second.png",
            url: "https://x.test/second.png",
            uid: "u1",
            string: "![first](https://x.test/first.png) ![second](https://x.test/second.png)",
            name: "second",
            pageTitle: "Notes",
            count: 1,
            palette: [],
          },
          {
            key: "https://x.test/bare.webp",
            url: "https://x.test/bare.webp",
            uid: "u2",
            string: "See https://x.test/bare.webp in the lab",
            name: "bare.webp",
            pageTitle: "Lab",
            count: 3,
            palette: [],
          },
        ],
        figures: [],
      }),
    },
  });
  t.after(f.restore);

  await search(f, "");
  const rows = f.root.querySelectorAll(".pxd-panel__row--image");
  assert.equal(rows.length, 2);
  assert.equal(q(rows[0], ".pxd-panel__thumb").getAttribute("src"), "https://x.test/second.png");
  assert.equal(q(rows[0], ".pxd-panel__row-text").textContent, "second");
  assert.equal(q(rows[0], ".pxd-panel__row-count"), null);

  assert.equal(q(rows[1], ".pxd-panel__thumb").getAttribute("src"), "https://x.test/bare.webp");
  assert.equal(q(rows[1], ".pxd-panel__row-text").textContent, "bare.webp ×3");
  assert.equal(q(rows[1], ".pxd-panel__row-count").textContent, " ×3");
});

test("WO-2b Section 3: panel footer shows model download progress, pending vector counts, and unavailable reason in title", (t) => {
  const f = setup({ on: { searchImages: async () => ({ images: [], figures: [] }) } });
  t.after(f.restore);
  const note = q(f.root, ".pxd-panel__index-note");

  // Downloading model + pending vectors
  f.panel.setIndexing({
    pending: 2,
    vectorPending: 5,
    vectorDownload: { phase: "vision", loaded: 12_000_000, total: 45_000_000 },
    failed: 0,
  });
  assert.equal(note.textContent, "Getting picture model… 12 / 45 MB · Indexing 7 images…");

  // Model unavailable with reason in title
  f.panel.setIndexing({
    pending: 0,
    vectorPending: 0,
    vectorUnavailable: "sha256 mismatch for vision_model.onnx",
    failed: 1,
    failedByStage: { blocked: 1 },
  });
  assert.equal(note.textContent, "Picture model unavailable · 1 unreadable");
  assert.match(note.getAttribute("title"), /sha256 mismatch for vision_model\.onnx/);
  assert.match(note.getAttribute("title"), /1 blocked by the host site/);
});

test("WO-2b Section 4: literal image rows paint at once, meaning rows append with ≈ mark, and stale meaning results are dropped", async (t) => {
  const pendingResolvers = [];
  const signals = [];
  const f = setup({
    types: ["image", "figure"],
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
    on: {
      imageVectorsOn: () => true,
      searchImages: async (query, _limit, opts) => {
        signals.push(opts?.signal || null);
        let resolveMeaning;
        const meaning = new Promise((r) => { resolveMeaning = r; });
        pendingResolvers.push({ query: query.text, resolve: resolveMeaning });
        if (query.text === "cat") {
          return {
            images: [{ ...IMG, key: "lit-cat", name: "cat photo" }],
            figures: [],
            meaning,
          };
        }
        return {
          images: [{ ...IMG, key: "lit-dog", name: "dog photo" }],
          figures: [],
          meaning,
        };
      },
    },
  });
  t.after(f.restore);
  f.panel.open("search");

  await search(f, "cat");
  // Literal row paints immediately before meaning resolves
  assert.equal(f.root.querySelectorAll(".pxd-panel__row").length, 1);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--sem").length, 0);

  // Resolve meaning with a duplicate of lit-cat plus a fresh image and a fresh PDF figure
  pendingResolvers[0].resolve([
    { ...IMG, key: "lit-cat", name: "cat photo", semantic: true },
    { uid: "u2", key: "sem-cat", string: "![IMG_001](https://x.test/kitten.png)", name: "IMG_001", pageTitle: "Pets", palette: [], semantic: true },
    { ...FIG, key: "sem-fig", semantic: true },
  ]);
  await tick(5);

  const rows = f.root.querySelectorAll(".pxd-panel__row");
  assert.equal(rows.length, 3, "duplicate lit-cat must not be added twice");
  const semRows = f.root.querySelectorAll(".pxd-panel__row--sem");
  assert.equal(semRows.length, 2);
  assert.equal(q(semRows[0], ".pxd-panel__sem").textContent, "≈");
  assert.equal(q(semRows[1], ".pxd-panel__sem").textContent, "≈");
  assert.equal(f.root.querySelectorAll(".pxd-panel__group").length, 1, "one Images group with no extra heading");

  // Start a new query ("dog"), then resolve a stale meaning result from an earlier query -> dropped!
  await search(f, "dog");
  assert.equal(signals[0]?.aborted, true, "prior meaning query signal must abort on new query");
  await search(f, "cat");
  // Resolve the stale "dog" meaning promise now
  pendingResolvers[1].resolve([
    { uid: "u9", key: "stale-dog", string: "![stale](https://x.test/stale.png)", name: "stale", pageTitle: "Old", palette: [], semantic: true },
  ]);
  await tick(5);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--sem").length, 0, "stale meaning results must be dropped");
});

test("WO-2b Section 5b: panel image row with stored size lands with picture shape by click and drag; without size uses default", async (t) => {
  const besideCalls = [];
  const partCalls = [];
  const f = setup({
    types: ["image", "figure"],
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
    on: {
      addBeside: (entry, meta) => besideCalls.push([entry, meta]),
      addPart: (payload) => partCalls.push(payload),
      searchImages: async () => ({
        images: [
          { uid: "u1", key: "k1", string: "![tall](https://x.test/tall.png)", name: "tall", pageTitle: "P", palette: [], w: 400, h: 600 },
          { uid: "u2", key: "k2", string: "![plain](https://x.test/plain.png)", name: "plain", pageTitle: "P", palette: [] },
        ],
        figures: [
          { ...FIG, key: "f1", w: 800, h: 400 },
        ],
      }),
    },
  });
  t.after(f.restore);

  await search(f, "");
  const imgRows = [...f.root.querySelectorAll(".pxd-panel__row--image")].filter((r) => !r.classList.contains("pxd-panel__row--part"));
  assert.equal(imgRows.length, 2);

  // 1. Click sized image row -> passes (string, { w, h }) -> stacks to tall picture shape
  f.stub.dispatch(imgRows[0], "click");
  assert.deepEqual(besideCalls[0], ["((u1))", { w: 400, h: 600 }]);
  const readBlock = (uid) => (uid === "u1" ? "![tall](https://x.test/tall.png)" : "![plain](https://x.test/plain.png)");
  const placedClick = stackCards([normalizeStackEntry(besideCalls[0][0], besideCalls[0][1])], {
    x: 0, y: 0, defaultW: 280, defaultH: 160, readBlock,
  });
  assert.equal(placedClick[0].h, imageCardHeight(400, 600, 280));
  assert.equal(placedClick[0].h, 419);

  // 2. Drag sized image row -> CARD_MIME carries JSON { string, w, h } -> parseDropPayload restores w, h
  const dragMap1 = {};
  f.stub.dispatch(imgRows[0], "dragstart", { dataTransfer: { setData: (k, v) => { dragMap1[k] = v; } } });
  const parsedDrag1 = parseDropPayload({ getData: (k) => dragMap1[k] || "", types: Object.keys(dragMap1) });
  assert.equal(parsedDrag1[0].string, "((u1))");
  assert.equal(parsedDrag1[0].w, 400);
  assert.equal(parsedDrag1[0].h, 600);
  const placedDrag = stackCards([normalizeStackEntry(parsedDrag1[0])], {
    x: 0, y: 0, defaultW: 280, defaultH: 160, readBlock,
  });
  assert.equal(placedDrag[0].h, imageCardHeight(400, 600, 280));

  // 3. Click and drag unsized image row -> plain string -> default height 160
  f.stub.dispatch(imgRows[1], "click");
  assert.deepEqual(besideCalls[1], ["((u2))", undefined]);
  const placedDefault = stackCards([normalizeStackEntry(besideCalls[1][0], besideCalls[1][1])], {
    x: 0, y: 0, defaultW: 280, defaultH: 160, readBlock,
  });
  assert.equal(placedDefault[0].h, undefined);

  const dragMap2 = {};
  f.stub.dispatch(imgRows[1], "dragstart", { dataTransfer: { setData: (k, v) => { dragMap2[k] = v; } } });
  assert.equal(dragMap2[CARD_MIME], "((u2))");

  // 4. PDF figure row carries w and h on its payload
  const figRow = f.root.querySelector(".pxd-panel__row--part");
  f.stub.dispatch(figRow, "click");
  assert.equal(partCalls[0].w, 800);
  assert.equal(partCalls[0].h, 400);
});

test("WO-2b Section 6: quiet hint shows once per panel opening when image-vectors is off and word search gets rows", async (t) => {
  let vecOn = false;
  const f = setup({
    types: ["image"],
    on: {
      imageVectorsOn: () => vecOn,
      searchImages: async () => ({ images: [IMG], figures: [] }),
    },
  });
  t.after(f.restore);

  f.panel.open("search");
  // Colour-only query does not trigger hint
  await search(f, "red");
  assert.equal(q(f.root, ".pxd-panel__img-hint"), null);

  // Word query with rows shows the hint once
  await search(f, "chart");
  const hint = q(f.root, ".pxd-panel__img-hint");
  assert.ok(hint);
  assert.equal(hint.textContent, IMAGE_VECTORS_HINT);
  assert.ok(hint.classList.contains("pxd-panel__hint"));

  // Second word query in same panel opening does not show it again
  await search(f, "diagram");
  assert.equal(q(f.root, ".pxd-panel__img-hint"), null);

  // Closing and reopening allows the hint once again
  f.panel.close();
  f.panel.open("search");
  await search(f, "diagram");
  assert.ok(q(f.root, ".pxd-panel__img-hint"));

  // When setting is on, never shows the hint
  vecOn = true;
  f.panel.close();
  f.panel.open("search");
  await search(f, "diagram");
  assert.equal(q(f.root, ".pxd-panel__img-hint"), null);
});

function makeManualTimers() {
  let now = 0;
  let seq = 0;
  const jobs = new Map();
  return {
    timers: {
      later(fn, ms = 0) {
        const id = ++seq;
        jobs.set(id, { fn, at: now + Math.max(0, ms) });
        return () => { jobs.delete(id); };
      },
      frame(fn) {
        const id = ++seq;
        jobs.set(id, { fn, at: now + 16 });
        return () => { jobs.delete(id); };
      },
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let nextId = null;
        let nextJob = null;
        for (const [id, job] of jobs) {
          if (job.at <= target && (!nextJob || job.at < nextJob.at)) {
            nextId = id;
            nextJob = job;
          }
        }
        if (!nextJob) break;
        jobs.delete(nextId);
        now = nextJob.at;
        nextJob.fn();
      }
      now = target;
    },
    pending() { return jobs.size; },
  };
}

test("WO-9b contract + MF8: canGetFile gates decrypt, close cancels in-flight/debounced queries, setTab restores thumbs, detached row revokes, inflight is not duplicated, dispose blocks cache writes", async (t) => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic.png.enc?alt=media";
  const encUrl2 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fpic2.png.enc?alt=media";

  // 1. Contract: host.canGetFile() === false skips getFile even when host.getFile is a function.
  const blockedCalls = [];
  const blocked = setup({
    types: ["image"],
    on: { searchImages: async () => ({ images: [{ key: encUrl, url: encUrl, uid: "u1", string: `![](${encUrl})`, name: "p", pageTitle: "P", palette: [] }], figures: [] }) },
    host: {
      graphEncrypted: () => true,
      canGetFile: () => false,
      getFile: async (u) => { blockedCalls.push(u); return new Blob([new Uint8Array(8)], { type: "image/png" }); },
    },
  });
  t.after(blocked.restore);
  blocked.stub.window.URL = { createObjectURL: () => "blob:never", revokeObjectURL: () => {} };
  await search(blocked, "p");
  assert.equal(blockedCalls.length, 0);

  // 2. close() cancels search debounce and semantic timer and bumps queryId so in-flight queries paint nothing and start no decrypt.
  const clock = makeManualTimers();
  let resolveImgSearch = null;
  let imgSearchCalls = 0;
  let semCalls = 0;
  const closedDecrypts = [];
  const fClose = setup({
    types: ["image", "page"],
    timers: clock.timers,
    on: {
      searchImages: () => {
        imgSearchCalls += 1;
        return new Promise((r) => { resolveImgSearch = r; });
      },
      semantic: {
        enabled: () => true,
        search: async () => { semCalls += 1; return [{ uid: "s1" }]; },
      },
    },
    host: {
      graphEncrypted: () => true,
      librarySearch: () => ({ rows: [], queries: [] }),
      semanticRows: () => ({ rows: [{ string: "((s1))", text: "Sem", kind: "block", label: "in P", semantic: true }] }),
      getFile: async (u) => { closedDecrypts.push(u); return new Blob([new Uint8Array(8)], { type: "image/png" }); },
    },
  });
  t.after(fClose.restore);
  fClose.stub.window.URL = { createObjectURL: () => "blob:closed", revokeObjectURL: () => {} };
  fClose.panel.open("search");

  // Type and close BEFORE debounce fires -> debounce cancelled, searchImages never runs.
  const inp = q(fClose.root, ".pxd-panel__input");
  inp.value = "alpha";
  fClose.stub.dispatch(inp, "input");
  fClose.panel.close();
  clock.advance(1000);
  await tick(5);
  assert.equal(imgSearchCalls, 0, "close() must cancel search debounce");
  assert.equal(semCalls, 0, "close() must cancel semantic timer");

  // Close while semantic timer is pending (after keyword search finishes) -> semTimer cancelled, sem.search never runs.
  let semResolve = null;
  const fSem = setup({
    types: ["page"],
    timers: clock.timers,
    on: {
      semantic: {
        enabled: () => true,
        search: async () => { semCalls += 1; return new Promise((r) => { semResolve = r; }); },
      },
    },
    host: {
      librarySearch: () => ({ rows: [{ string: "[[Alpha]]", text: "Alpha", kind: "page", label: "page" }], queries: [] }),
      semanticRows: () => ({ rows: [{ string: "((s1))", text: "Sem", kind: "block", label: "in P", semantic: true }] }),
    },
  });
  t.after(fSem.restore);
  fSem.panel.open("search");
  const semInp = q(fSem.root, ".pxd-panel__input");
  semInp.value = "alpha";
  fSem.stub.dispatch(semInp, "keydown", { key: "Enter" });
  await tick(5);
  assert.equal(clock.pending(), 1, "semantic timer must be scheduled before close");
  assert.equal(semCalls, 0, "semantic search waits for pause timer");
  fSem.panel.close();
  assert.equal(clock.pending(), 0, "close() must cancel pending semantic timer");
  clock.advance(1000);
  await tick(5);
  assert.equal(semCalls, 0, "cancelled semantic timer must never run");
  assert.equal(semResolve, null);

  // Start an in-flight search, then close before searchImages resolves -> paints nothing, starts no decrypt.
  fClose.panel.open("search");
  inp.value = "beta";
  fClose.stub.dispatch(inp, "keydown", { key: "Enter" });
  await tick(5);
  assert.equal(imgSearchCalls, 1);
  fClose.panel.close();
  resolveImgSearch({ images: [{ key: encUrl, url: encUrl, uid: "u1", string: `![](${encUrl})`, name: "p", pageTitle: "P", palette: [] }], figures: [] });
  await tick(10);
  assert.equal(fClose.root.querySelectorAll(".pxd-panel__row").length, 0, "stale in-flight query after close must paint nothing");
  assert.equal(closedDecrypts.length, 0, "stale in-flight query after close must start no decrypt");

  // 3. setTab("search") restores .enc thumbs after close() + open("boards") + click Search tab,
  //    releaseContainerThumbs revokes detached rows, and clearThumbRows keeps thumbInflight deduplicated.
  const revoked = [];
  let urlSeq = 0;
  const getFileCalls = [];
  let resolveInflight = null;
  const { cache: thumbCache } = makeFakeEncThumbs();
  const f = setup({
    types: ["image"],
    encThumbs: thumbCache,
    on: {
      searchImages: async (query) => {
        if (query.text === "two") {
          return { images: [{ key: encUrl2, url: encUrl2, uid: "u2", string: `![](${encUrl2})`, name: "p2", pageTitle: "P", palette: [] }], figures: [] };
        }
        return { images: [{ key: encUrl, url: encUrl, uid: "u1", string: `![](${encUrl})`, name: "p1", pageTitle: "P", palette: [] }], figures: [] };
      },
    },
    host: {
      graphEncrypted: () => true,
      getFile: (u) => {
        getFileCalls.push(u);
        return new Promise((r) => { resolveInflight = () => r(new Blob([new Uint8Array(16)], { type: "image/png" })); });
      },
    },
  });
  t.after(f.restore);
  f.stub.window.URL = {
    createObjectURL: () => `blob:mf8-${++urlSeq}`,
    revokeObjectURL: (u) => { revoked.push(u); },
  };
  f.panel.open("search");
  await search(f, "one");
  assert.deepEqual(getFileCalls, [encUrl]);

  // Rapid close + reopen while getFile is still in flight -> must NOT start a second getFile call.
  f.panel.close();
  f.panel.open("search");
  assert.deepEqual(getFileCalls, [encUrl], "clearThumbRows must not drop thumbInflight while decrypt is running");

  // Finish the single in-flight decrypt -> paints the reopened row.
  resolveInflight();
  await tick(10);
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("src"), "blob:mf8-1");

  // Close, reopen on Boards tab, then click the Search tab -> setTab("search") restores the .enc thumb!
  f.panel.close();
  assert.deepEqual(revoked, ["blob:mf8-1"]);
  f.panel.open("boards");
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("src"), null);
  const searchTabBtn = f.root.querySelectorAll(".pxd-panel__tab").find((b) => b.dataset.tab === "search");
  f.stub.dispatch(searchTabBtn, "click");
  await tick(5);
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("src"), "blob:mf8-2", "setTab('search') must call restoreEncryptedThumbs");
  assert.deepEqual(getFileCalls, [encUrl], "cached thumb restored without another getFile");

  // Detach the row directly via .remove(), then run a new search -> releaseContainerThumbs still revokes its blob URL!
  const detachedRow = q(f.root, ".pxd-panel__row--image");
  detachedRow.remove();
  await search(f, "two");
  assert.ok(revoked.includes("blob:mf8-2"), "releaseContainerThumbs must revoke object URL of an already detached row");

  // 4. dispose() while getFile is in flight -> decryptAndThumb writes nothing to thumbCache.
  assert.equal(thumbCache.has(encUrl2), false);
  f.panel.dispose();
  resolveInflight();
  await tick(10);
  assert.equal(thumbCache.has(encUrl2), false, "decryptAndThumb must not write to encThumbs after dispose");
});

test("WO-9b Note 1: uncached .enc decrypts wait for the 600 ms typing pause while cached thumbs show at once", async (t) => {
  const cachedUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fcached.png.enc?alt=media";
  const freshUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Ffresh.png.enc?alt=media";
  const clock = makeManualTimers();
  const { cache: encThumbs } = makeFakeEncThumbs();
  encThumbs.set(cachedUrl, new Blob([new Uint8Array(12)], { type: "image/webp" }));
  const getFileCalls = [];
  let urlSeq = 0;

  const f = setup({
    types: ["image"],
    timers: clock.timers,
    encThumbs,
    on: {
      searchImages: async () => ({
        images: [
          { key: cachedUrl, url: cachedUrl, uid: "u1", string: `![](${cachedUrl})`, name: "cached", pageTitle: "P", palette: [] },
          { key: freshUrl, url: freshUrl, uid: "u2", string: `![](${freshUrl})`, name: "fresh", pageTitle: "P", palette: [] },
        ],
        figures: [],
      }),
    },
    host: {
      graphEncrypted: () => true,
      getFile: async (u) => {
        getFileCalls.push(u);
        return new Blob([new Uint8Array(16)], { type: "image/png" });
      },
    },
  });
  t.after(f.restore);
  f.stub.window.URL = { createObjectURL: () => `blob:type-${++urlSeq}`, revokeObjectURL: () => {} };
  f.panel.open("search");

  const input = q(f.root, ".pxd-panel__input");
  input.value = "a";
  f.stub.dispatch(input, "input");

  // At 150 ms the debounced search paints rows: cached thumb shows at once, uncached decrypt does NOT start yet.
  clock.advance(150);
  await tick(5);
  const thumbs = f.root.querySelectorAll(".pxd-panel__thumb");
  assert.equal(thumbs.length, 2);
  assert.equal(thumbs[0].getAttribute("src"), "blob:type-1", "cached thumbnail shows at once while typing");
  assert.equal(thumbs[1].getAttribute("src"), null);
  assert.equal(getFileCalls.length, 0, "uncached decrypt must wait while typing");

  // Another keystroke at 400 ms resets the 600 ms typing pause.
  clock.advance(250);
  input.value = "ab";
  f.stub.dispatch(input, "input");
  clock.advance(500); // 500 ms since second keystroke (< 600 ms)
  await tick(5);
  assert.equal(getFileCalls.length, 0, "still paused before 600 ms after last key");

  // Reaching 600 ms after the last key starts the decrypt.
  clock.advance(THUMB_PAUSE_MS - 500);
  await tick(10);
  assert.deepEqual(getFileCalls, [freshUrl]);
  assert.equal(f.root.querySelectorAll(".pxd-panel__thumb")[1].getAttribute("src"), "blob:type-3");
});

test("WO-10b #8: loadRelated carries row sizes onto relatedRows so Add all passes them to addMany", async (t) => {
  const manyCalls = [];
  const f = setup({
    host: {
      related: async () => [
        { target: { kind: "block", uid: "imgRel1" }, text: "Chart", relation: "links", w: 400, h: 600 },
        { target: { kind: "block", uid: "imgRel2", w: 180, h: 120 }, text: "Icon", relation: "links" },
        { target: { kind: "page", title: "Plain Page" }, text: "Plain Page", relation: "links" },
      ],
    },
    on: {
      addMany: (entries) => manyCalls.push(entries),
    },
  });
  t.after(f.restore);
  f.panel.setSelection({ uid: "sel1", type: "card", title: "Root", target: { kind: "block", uid: "sel1" } });
  f.panel.open("related");
  await tick(10);

  const addAllBtn = q(f.root, ".pxd-panel__add-all");
  assert.notEqual(addAllBtn.style.display, "none");
  f.stub.dispatch(addAllBtn, "click");
  assert.equal(manyCalls.length, 1);
  assert.deepEqual(manyCalls[0], [
    { string: "((imgRel1))", w: 400, h: 600 },
    { string: "((imgRel2))", w: 180, h: 120 },
    "[[Plain Page]]",
  ]);
});

test("WO-10b #9: paintImageMeaning paints nothing when panel is closed or on another tab, and paintSemantic preserves .pxd-panel__hint", async (t) => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fhidden.png.enc?alt=media";
  const { cache: encThumbs } = makeFakeEncThumbs();
  encThumbs.set(encUrl, new Blob([new Uint8Array(12)], { type: "image/webp" }));
  const createdUrls = [];
  let resolveMeaning = null;

  const f = setup({
    types: ["image"],
    encThumbs,
    host: {
      graphEncrypted: () => true,
      librarySearch: () => ({ rows: [], queries: [] }),
    },
    on: {
      imageVectorsOn: () => true,
      searchImages: async () => ({
        images: [],
        figures: [],
        meaning: new Promise((r) => { resolveMeaning = r; }),
      }),
    },
  });
  t.after(f.restore);
  f.stub.window.URL = {
    createObjectURL: () => { const u = `blob:hide-${createdUrls.length + 1}`; createdUrls.push(u); return u; },
    revokeObjectURL: () => {},
  };

  // 1. Cached/resolved meaning arriving while panel is closed paints nothing and creates no blob URLs.
  await search(f, "chart");
  resolveMeaning([
    { uid: "uEnc1", key: encUrl, url: encUrl, string: `![](${encUrl})`, name: "hidden", pageTitle: "P", palette: [], semantic: true },
  ]);
  await tick(10);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--sem").length, 0, "closed panel must not paint meaning rows");
  assert.equal(createdUrls.length, 0, "closed panel must not create blob URLs");

  // 2. Meaning resolving after switching to another tab paints nothing and creates no blob URLs.
  f.panel.open("search");
  await search(f, "chart");
  f.panel.open("boards");
  resolveMeaning([
    { uid: "uEnc2", key: encUrl, url: encUrl, string: `![](${encUrl})`, name: "hidden2", pageTitle: "P", palette: [], semantic: true },
  ]);
  await tick(10);
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--sem").length, 0, "other tab must not paint meaning rows");
  assert.equal(createdUrls.length, 0, "other tab must not create blob URLs");

  // 3. paintSemantic keeps .pxd-panel__hint (image-vectors off hint) when note semantic hits paint.
  const fHint = setup({
    types: ["image", "block"],
    host: {
      librarySearch: () => ({ rows: [], queries: [] }),
      semanticRows: () => ({
        rows: [{ kind: "block", string: "((semNote1))", text: "Semantic note hit", label: "in Notes", semantic: true }],
      }),
    },
    on: {
      imageVectorsOn: () => false,
      searchImages: async () => ({ images: [IMG], figures: [] }),
      semantic: {
        enabled: () => true,
        peek: () => [{ uid: "semNote1", string: "Semantic note hit" }],
        search: async () => [{ uid: "semNote1", string: "Semantic note hit" }],
      },
    },
  });
  t.after(fHint.restore);
  fHint.panel.open("search");
  await search(fHint, "chart");
  await tick(10);
  assert.ok(q(fHint.root, ".pxd-panel__sem-head"), "note semantic section painted");
  const hint = q(fHint.root, ".pxd-panel__img-hint");
  assert.ok(hint, "paintSemantic must not delete the image-vectors off hint (.pxd-panel__hint)");
  assert.equal(hint.textContent, IMAGE_VECTORS_HINT);
});

test("WO-10c #1: an unsized picture row reads the thumbnail's natural size at click and drag time", async (t) => {
  const besideCalls = [];
  const U = "https://x.test/";
  const f = setup({
    types: ["image"],
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
    on: {
      addBeside: (entry, meta) => besideCalls.push([entry, meta]),
      searchImages: async () => ({
        images: [
          { uid: "n1", key: "k1", string: `![a](${U}a.png)`, name: "a", pageTitle: "P", palette: [] },
          { uid: "n2", key: "k2", string: `![b](${U}b.png)`, name: "b", pageTitle: "P", palette: [] },
          { uid: "n3", key: "k3", string: `![c](${U}c.png)`, name: "c", pageTitle: "P", palette: [], thumb: "blob:thumb-c" },
          { uid: "n4", key: "k4", string: `![d](${U}d.png)`, name: "d", pageTitle: "P", palette: [], w: 400, h: 600 },
        ],
        figures: [],
      }),
    },
  });
  t.after(f.restore);
  await search(f, "");
  const rows = f.root.querySelectorAll(".pxd-panel__row--image");
  assert.equal(rows.length, 4);
  const thumbOf = (row, w, h) => {
    const img = row.querySelector(".pxd-panel__thumb");
    img.naturalWidth = w;
    img.naturalHeight = h;
    return img;
  };

  thumbOf(rows[0], 762, 845);
  f.stub.dispatch(rows[0], "click");
  assert.deepEqual(besideCalls[0], ["((n1))", { w: 762, h: 845 }]);
  const drag = {};
  f.stub.dispatch(rows[0], "dragstart", { dataTransfer: { setData: (k, v) => { drag[k] = v; } } });
  const payload = JSON.parse(Object.values(drag).find((v) => v.startsWith("{")));
  assert.equal(payload.w, 762);
  assert.equal(payload.h, 845);

  thumbOf(rows[1], 0, 0);
  f.stub.dispatch(rows[1], "click");
  assert.deepEqual(besideCalls[1], ["((n2))", undefined]);

  thumbOf(rows[2], 40, 40);
  f.stub.dispatch(rows[2], "click");
  assert.deepEqual(besideCalls[2], ["((n3))", undefined]);

  thumbOf(rows[3], 99, 99);
  f.stub.dispatch(rows[3], "click");
  assert.deepEqual(besideCalls[3], ["((n4))", { w: 400, h: 600 }]);
});

test("WO-11 Item 0: refreshSearch(kind) ignores irrelevant kinds, preserves unchanged DOM/scroll/active/hint, restores on diff, and never empties results", async (t) => {
  const pending = [];
  const manualTimers = {
    later(fn, ms) {
      const job = { fn, ms, cancelled: false };
      pending.push(job);
      return () => { job.cancelled = true; };
    },
    frame: () => () => {},
  };
  const flushTimers = async (ms = 300) => {
    const due = pending.filter((j) => !j.cancelled && j.ms === ms);
    due.forEach((j) => { j.cancelled = true; j.fn(); });
    await tick(10);
  };

  // 1. Image-only checked: refreshSearch("pdf-text") x5 does not run search again; first row element is identical.
  let imgSearchCalls = 0;
  let hostSearchCalls = 0;
  let currentImages = [
    { uid: "i1", key: "https://x.test/a.png", url: "https://x.test/a.png", string: "![a](https://x.test/a.png)", name: "diagram a", pageTitle: "Notes", palette: [] },
    { uid: "i2", key: "https://x.test/b.png", url: "https://x.test/b.png", string: "![b](https://x.test/b.png)", name: "diagram b", pageTitle: "Notes", palette: [] },
  ];
  const fImg = setup({
    types: ["image"],
    timers: manualTimers,
    on: {
      imageVectorsOn: () => false,
      searchImages: async () => { imgSearchCalls += 1; return { images: currentImages.slice(), figures: [] }; },
    },
    host: {
      librarySearch: () => { hostSearchCalls += 1; return { rows: [], queries: [] }; },
    },
  });
  t.after(fImg.restore);
  fImg.panel.open("search");
  imgSearchCalls = 0;
  await search(fImg, "diagram");
  assert.equal(imgSearchCalls, 1);
  const firstRowBefore = q(fImg.root, ".pxd-panel__row");
  assert.ok(firstRowBefore);
  assert.ok(q(fImg.root, ".pxd-panel__img-hint"), "one-time hint shown on first word search");

  // Select second row with keyboard and scroll down
  const input = q(fImg.root, ".pxd-panel__input");
  const results = q(fImg.root, ".pxd-panel__list");
  fImg.stub.dispatch(input, "keydown", { key: "ArrowDown" });
  fImg.stub.dispatch(input, "keydown", { key: "ArrowDown" });
  results.scrollTop = 95;

  for (let i = 0; i < 5; i += 1) fImg.panel.refreshSearch("pdf-text");
  await flushTimers(300);
  assert.equal(imgSearchCalls, 1, "pdf-text refresh must not trigger search with Image only");
  assert.equal(hostSearchCalls, 0);
  assert.equal(q(fImg.root, ".pxd-panel__row"), firstRowBefore, "same DOM element");
  assert.equal(results.scrollTop, 95);
  assert.ok(q(fImg.root, ".pxd-panel__img-hint"), "hint stays");

  // Now simulate refreshSearch("pictures") with one MORE row: observe every replaceChildren / append length!
  const lengths = [];
  const origReplace = results.replaceChildren.bind(results);
  results.replaceChildren = (...args) => { origReplace(...args); lengths.push(results.children.length); };
  const origAppend = results.append.bind(results);
  results.append = (...args) => { origAppend(...args); lengths.push(results.children.length); };

  const origQsa = results.querySelectorAll.bind(results);
  results.querySelectorAll = (sel) => {
    const arr = origQsa(sel);
    const list = { length: arr.length, item: (i) => arr[i] ?? null, forEach: (fn, thisArg) => arr.forEach(fn, thisArg), [Symbol.iterator]: () => arr[Symbol.iterator]() };
    arr.forEach((n, i) => { list[i] = n; });
    return list;
  };

  currentImages = [
    ...currentImages,
    { uid: "i3", key: "https://x.test/c.png", url: "https://x.test/c.png", string: "![c](https://x.test/c.png)", name: "diagram c", pageTitle: "Notes", palette: [] },
  ];
  fImg.panel.refreshSearch("pictures");
  await flushTimers(300);
  assert.equal(imgSearchCalls, 2);
  assert.equal(results.querySelectorAll(".pxd-panel__row").length, 3, "new row added");
  results.querySelectorAll = origQsa;
  assert.equal(results.scrollTop, 95, "scrollTop restored on diff");
  const activeAfter = results.querySelector(".pxd-panel__row--active");
  assert.ok(activeAfter, "keyboard-active row restored by key");
  assert.equal(activeAfter.dataset.string, "((i2))");
  assert.ok(q(fImg.root, ".pxd-panel__img-hint"), "hint that was showing is shown again");
  assert.ok(lengths.length > 0 && lengths.every((n) => n > 0), `refresh must never leave results empty: ${JSON.stringify(lengths)}`);

  // 2. With PDF checked: unchanged refreshSearch("pdf-text") runs search, keeps exact same row element & scrollTop.
  let pdfHostCalls = 0;
  let pdfRows = [{ url: "https://x.test/a.pdf", page: 2, title: "Paper A", snippet: { before: "a ", hit: "diagram", after: " b" } }];
  const fPdf = setup({
    types: ["pdf"],
    timers: manualTimers,
    on: {
      searchPdfText: () => pdfRows.slice(),
      searchParts: async () => [],
    },
    host: {
      librarySearch: () => {
        pdfHostCalls += 1;
        return { rows: [{ string: "((p1))", text: "Paper A", kind: "pdf", label: "in Notes", url: "https://x.test/a.pdf" }], queries: [] };
      },
    },
  });
  t.after(fPdf.restore);
  fPdf.panel.open("search");
  pdfHostCalls = 0;
  await search(fPdf, "diagram");
  assert.equal(pdfHostCalls, 1);
  const pdfResults = q(fPdf.root, ".pxd-panel__list");
  const pdfFirstBefore = q(fPdf.root, ".pxd-panel__row");
  pdfResults.scrollTop = 140;

  fPdf.panel.refreshSearch("pdf-text");
  fPdf.panel.refreshSearch("pdf-text"); // coalesces within 300ms
  await flushTimers(300);
  assert.equal(pdfHostCalls, 2, "search runs once after coalesced pdf-text refresh");
  assert.equal(q(fPdf.root, ".pxd-panel__row"), pdfFirstBefore, "unchanged result keeps exact same row element");
  assert.equal(pdfResults.scrollTop, 140, "scrollTop kept on unchanged refresh");

  // With one more PDF hit: list updates, scrollTop restored (and clamped if scrollHeight shrinks), never empty.
  const pdfLengths = [];
  const origPdfReplace = pdfResults.replaceChildren.bind(pdfResults);
  pdfResults.replaceChildren = (...args) => { origPdfReplace(...args); pdfLengths.push(pdfResults.children.length); };
  const origPdfAppend = pdfResults.append.bind(pdfResults);
  pdfResults.append = (...args) => { origPdfAppend(...args); pdfLengths.push(pdfResults.children.length); };
  pdfRows = [
    ...pdfRows,
    { url: "https://x.test/b.pdf", page: 5, title: "Paper B", snippet: { before: "c ", hit: "diagram", after: " d" } },
  ];
  const jobsBefore = pending.length;
  fPdf.panel.refreshSearch("pdf-text");
  // R8 LA-e: index progress re-runs the search at most once per 5 s, so this notice waits out that gap. R8 LA-f10: only
  // the PDF refresh this notice queued fires, not every other job that waits longer than 300 ms.
  const pdfJobs = pending.slice(jobsBefore).filter((j) => !j.cancelled && j.ms >= 300 && j.ms <= 5000);
  assert.equal(pdfJobs.length, 1, "one PDF refresh waits");
  pdfJobs[0].cancelled = true;
  pdfJobs[0].fn();
  await tick(10);
  assert.equal(pdfHostCalls, 3);
  assert.equal(pdfResults.querySelectorAll(".pxd-panel__row--pdftext").length, 2, "new PDF hit shown");
  assert.equal(pdfResults.scrollTop, 140, "scrollTop restored on diff");
  assert.ok(pdfLengths.length > 0 && pdfLengths.every((n) => n > 0), `PDF refresh must never leave results empty: ${JSON.stringify(pdfLengths)}`);
});

test("WO-11 Item 1: Not on any board, Under page, Created by, Has linked references (alone & combined) route pictures to searchImages; Parsed PDFs drops pictures; figures stay off", async (t) => {
  const imgCalls = [];
  const hostCalls = [];
  const browseCalls = [];
  const richImg = { ...IMG, key: "https://x.test/chart.png", url: "https://x.test/chart.png", name: "chart" };
  const f = setup({
    types: ["image", "figure", "page"],
    on: {
      userNames: () => ["Ann", "Bo"],
      searchImages: async (query) => { imgCalls.push(query); return { images: [richImg], figures: query.figures ? [FIG] : [] }; },
      searchParts: async () => [],
    },
    host: {
      librarySearch: (filter) => { hostCalls.push(filter); return { rows: [], queries: [] }; },
      filterBrowse: (filter) => { browseCalls.push(filter); return { rows: [], queries: [] }; },
    },
  });
  t.after(f.restore);

  // Open More so user names populate into Created by select
  f.stub.dispatch(q(f.root, ".pxd-panel__more-btn"), "click");
  const byAria = (label) => [...f.root.querySelectorAll("input, select")].find((n) => n.getAttribute("aria-label") === label);
  const orphanBox = q(f.root, ".pxd-panel__orphan-box");
  const underInput = q(f.root, ".pxd-panel__more-under");
  const createdBySel = byAria("Created by");
  const refsBox = byAria("Has linked references");
  const parsedBox = byAria("Parsed PDFs only");
  const highlightsBox = byAria("PDFs with highlights");

  const assertPictureRow = (msg) => {
    const row = q(f.root, ".pxd-panel__row--image");
    assert.ok(row, `${msg}: picture row must render`);
    assert.ok(q(row, ".pxd-panel__thumb"), `${msg}: thumbnail must render`);
    assert.ok(q(row, ".pxd-panel__row-like"), `${msg}: More like this button must render`);
    assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 0, `${msg}: figures must stay off under block/board filter`);
  };

  // Each filter alone (typed)
  orphanBox.checked = true;
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", orphan: true });
  assertPictureRow("Not on any board");
  orphanBox.checked = false;

  underInput.value = "Lab";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", under: "Lab" });
  assertPictureRow("Under page");
  underInput.value = "";

  createdBySel.value = "Ann";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", createdBy: "Ann" });
  assertPictureRow("Created by");
  createdBySel.value = "";

  refsBox.checked = true;
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", refs: true });
  assertPictureRow("Has linked references");

  // Two together (Not on any board + Under page) typed AND empty box
  refsBox.checked = false;
  orphanBox.checked = true;
  underInput.value = "Lab";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", orphan: true, under: "Lab" });
  assertPictureRow("orphan + under typed");
  assert.ok(!hostCalls.at(-1).types.includes("image"));

  await search(f, "");
  assert.deepEqual(imgCalls.at(-1), { text: "", images: true, figures: false, pages: "", orphan: true, under: "Lab" });
  assertPictureRow("orphan + under empty box");
  assert.ok(!browseCalls.at(-1).types.includes("image"));

  // Parsed PDFs only keeps figures (dropping graph images); Has highlights hides both graph images and figures.
  orphanBox.checked = false;
  underInput.value = "";
  parsedBox.checked = true;
  const beforeParsed = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeParsed + 1, "Parsed PDFs only calls searchImages for figures only");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: false, figures: true, pages: "", parsed: true });
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 1, "Parsed PDFs only renders figure row");
  parsedBox.checked = false;

  const beforeHighlights = imgCalls.length;
  highlightsBox.checked = true;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeHighlights, "Has highlights must not call searchImages");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--image").length, 0);
});

test("WO-11 Items 2 & 3: -word drops non-image rows in panel with positive words sent to host; text:word skips non-image searches", async (t) => {
  const hostCalls = [];
  const partsCalls = [];
  const pdfTextCalls = [];
  const imgCalls = [];
  const f = setup({
    types: ["page", "block", "pdf", "paragraph", "image", "figure"],
    on: {
      searchImages: async (query) => {
        imgCalls.push(query);
        return { images: [{ ...IMG, key: "u1", url: "https://x.test/chart.png", name: "chart" }], figures: [] };
      },
      searchParts: async (query) => {
        partsCalls.push(query);
        return [
          { kind: "paragraph", page: 1, text: "Final chart results", docTitle: "Paper", blockId: "p1", sha256: "s1" },
          { kind: "paragraph", page: 2, text: "Draft chart notes", docTitle: "Paper", blockId: "p2", sha256: "s1" },
        ];
      },
      searchPdfText: (query) => {
        pdfTextCalls.push(query);
        return [
          { url: "https://x.test/good.pdf", page: 3, title: "Clean Report", snippet: { before: "", hit: "chart", after: " summary" } },
          { url: "https://x.test/bad.pdf", page: 4, title: "Draft Report", snippet: { before: "", hit: "chart", after: " rough" } },
        ];
      },
    },
    host: {
      librarySearch: (filter) => {
        hostCalls.push(filter);
        return {
          rows: [
            { string: "[[Clean Chart]]", text: "Clean Chart", kind: "page", label: "page" },
            { string: "[[Draft Chart]]", text: "Draft Chart", kind: "page", label: "page" },
            { string: "((b1))", text: "chart overview", kind: "block", label: "in Ops" },
            { string: "((b2))", text: "chart draft version", kind: "block", label: "in Ops" },
          ],
          queries: [],
        };
      },
    },
  });
  t.after(f.restore);

  await search(f, "chart -draft");
  assert.equal(hostCalls.at(-1).text, "chart", "positive words only go to librarySearch");
  assert.equal(partsCalls.at(-1).text, "chart", "positive words only go to searchParts");
  assert.equal(pdfTextCalls.at(-1).text, "chart", "positive words only go to searchPdfText");
  assert.equal(imgCalls.at(-1).text, "chart -draft", "full query goes to searchImages");

  const cardTexts = [...f.root.querySelectorAll(".pxd-panel__row")]
    .filter((r) => !r.classList.contains("pxd-panel__row--image") && !r.classList.contains("pxd-panel__row--part") && !r.classList.contains("pxd-panel__row--pdftext"))
    .map((r) => r.textContent);
  assert.equal(cardTexts.some((s) => /draft/i.test(s)), false, "excluded page and block rows dropped");
  assert.equal(cardTexts.length, 2, "clean page and block kept");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 1, "excluded part dropped");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--pdftext").length, 1, "excluded pdf text hit dropped");

  // Query made only of text: tokens skips librarySearch, searchParts, and searchPdfText — returns pictures & figures only.
  const beforeHost = hostCalls.length;
  const beforeParts = partsCalls.length;
  const beforePdfText = pdfTextCalls.length;
  await search(f, "text:cusum");
  assert.equal(hostCalls.length, beforeHost, "text:-only query skips librarySearch");
  assert.equal(partsCalls.length, beforeParts, "text:-only query skips searchParts");
  assert.equal(pdfTextCalls.length, beforePdfText, "text:-only query skips searchPdfText");
  assert.equal(imgCalls.at(-1).text, "text:cusum");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--image").length, 1);
});

test("WO-14 S2 (MF2.2 + MF2.3): refresh repaints indexed fields, keeps grid in sync on meaning removal, and preserves ≈ selection and scroll", async (t) => {
  const realTimers = {
    later: (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
    frame: (fn) => { const id = setTimeout(fn, 0); return () => clearTimeout(id); },
  };
  // 1. MF 2.2: palette/size/snippet/failed updates repaint even when identity is unchanged, keeping activeRow.
  let imgState = { ...IMG, key: "u1", uid: "u1", url: "https://x.test/chart.png", name: "chart", palette: [], w: 0, h: 0, snippet: "", failed: false };
  const f1 = setup({
    types: ["image"],
    timers: realTimers,
    on: { searchImages: async () => ({ images: [imgState], figures: [] }) },
  });
  t.after(f1.restore);
  f1.panel.open("search");
  const input1 = q(f1.root, ".pxd-panel__input");
  await search(f1, "chart");
  let rowEl = f1.root.querySelector(".pxd-panel__row--image");
  assert.equal(rowEl.querySelectorAll(".pxd-panel__dot").length, 0);
  assert.equal(rowEl.classList.contains("pxd-panel__row--square"), true);
  assert.ok(rowEl.querySelector(".pxd-panel__row-like"), "More like this shown before failure");
  // Select the row via ArrowDown
  f1.stub.dispatch(input1, "keydown", { key: "ArrowDown" });
  assert.equal(rowEl.classList.contains("pxd-panel__row--active"), true);

  // Indexing completes: palette + 800x400 + snippet land
  imgState = { ...imgState, palette: ["#dc2020"], w: 800, h: 400, snippet: "chart axis cusum" };
  f1.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  rowEl = f1.root.querySelector(".pxd-panel__row--image");
  assert.equal(rowEl.querySelectorAll(".pxd-panel__dot").length, 1, "colour dot painted on refresh");
  assert.equal(rowEl.classList.contains("pxd-panel__row--square"), false, "known size clears square class");
  assert.match(rowEl.textContent, /chart axis cusum/, "snippet painted on refresh");
  assert.equal(rowEl.classList.contains("pxd-panel__row--active"), true, "activeRow preserved across indexed-field repaint");

  // Marking failed hides More like this
  imgState = { ...imgState, failed: true };
  f1.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  rowEl = f1.root.querySelector(".pxd-panel__row--image");
  assert.equal(rowEl.querySelector(".pxd-panel__row-like"), null, "failed item hides More like this after refresh");

  // 2. MF 2.3a: meaning-only picture rows refreshing to [] leaves grid mode and removes orphaned Images header.
  let semItems = [{ ...IMG, key: "u-sem", uid: "u-sem", url: "https://x.test/sem.png", name: "sem" }];
  const f2 = setup({
    types: ["image"],
    timers: realTimers,
    on: { searchImages: async () => ({ images: [], figures: [], meaning: Promise.resolve(semItems) }) },
  });
  t.after(f2.restore);
  f2.panel.open("search");
  await search(f2, "mountain");
  await new Promise((r) => setTimeout(r, 20));
  const results2 = f2.root.querySelector(".pxd-panel__list");
  assert.equal(results2.classList.contains("pxd-panel__list--grid"), true);
  semItems = [];
  f2.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  assert.equal(results2.classList.contains("pxd-panel__list--grid"), false, "exits grid when meaning rows drop to []");
  assert.equal(f2.root.querySelector(".pxd-panel__grid-btn").style.display, "none", "hides grid toggle when empty");
  assert.equal(results2.querySelector(".pxd-panel__group"), null, "removes orphaned Images group header");
  assert.match(results2.textContent, /No matches/);

  // 3. MF 2.3b: Roam semantic note rows refreshing to [] below literal picture rows re-enters grid mode.
  let roamSemRows = [{ string: "((n1))", text: "note hit", kind: "block", label: "in P", semantic: true }];
  const f3 = setup({
    types: ["block", "image"],
    timers: realTimers,
    host: {
      librarySearch: () => ({ rows: [], queries: [] }),
      semanticRows: (raw) => ({ rows: raw }),
    },
    on: {
      searchImages: async () => ({ images: [{ ...IMG, key: "u-lit", uid: "u-lit", url: "https://x.test/lit.png", name: "lit" }], figures: [] }),
      semantic: {
        enabled: () => true,
        peek: () => ({ data: roamSemRows, stale: false }),
        search: async () => roamSemRows,
      },
    },
  });
  t.after(f3.restore);
  f3.panel.open("search");
  await search(f3, "lit");
  const results3 = f3.root.querySelector(".pxd-panel__list");
  assert.equal(results3.classList.contains("pxd-panel__list--grid"), false, "Roam semantic note disables grid");
  roamSemRows = [];
  f3.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  assert.equal(results3.classList.contains("pxd-panel__list--grid"), true, "clearing Roam semantic notes re-enters grid");
  assert.notEqual(f3.root.querySelector(".pxd-panel__grid-btn").style.display, "none");

  // 4. MF 2.3c: literal row added during refresh preserves ≈ selection and scrollTop once meaning settles.
  let litRows = [{ ...IMG, key: "u-a", uid: "u-a", url: "https://x.test/a.png", name: "a" }];
  const semRows4 = [{ ...IMG, key: "u-b", uid: "u-b", url: "https://x.test/b.png", name: "b" }];
  let releaseMeaning = null;
  let holdMeaning = false;
  const f4 = setup({
    types: ["image"],
    timers: realTimers,
    on: {
      searchImages: async () => ({
        images: litRows,
        figures: [],
        meaning: holdMeaning ? new Promise((res) => { releaseMeaning = () => res(semRows4); }) : Promise.resolve(semRows4),
      }),
    },
  });
  t.after(f4.restore);
  f4.panel.open("search");
  const input4 = q(f4.root, ".pxd-panel__input");
  await search(f4, "a");
  await new Promise((r) => setTimeout(r, 20));
  const results4 = f4.root.querySelector(".pxd-panel__list");
  // ArrowDown twice: first selects literal u-a, second selects ≈ u-b.
  f4.stub.dispatch(input4, "keydown", { key: "ArrowDown" });
  f4.stub.dispatch(input4, "keydown", { key: "ArrowDown" });
  const semRowBefore = results4.querySelector('[data-img-sem="1"]');
  assert.equal(semRowBefore.classList.contains("pxd-panel__row--active"), true);
  // Simulate scroll clamping while meaning is absent (short literal list).
  Object.defineProperty(results4, "clientHeight", { configurable: true, get: () => 100 });
  Object.defineProperty(results4, "scrollHeight", {
    configurable: true,
    get: () => (results4.querySelector('[data-img-sem="1"]') ? 400 : 150),
  });
  results4.scrollTop = 220;

  holdMeaning = true;
  litRows = [...litRows, { ...IMG, key: "u-c", uid: "u-c", url: "https://x.test/c.png", name: "c" }];
  f4.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  // Literal rows repainted; meaning not yet resolved -> scroll clamped to 50.
  assert.equal(results4.scrollTop, 50);
  releaseMeaning();
  await new Promise((r) => setTimeout(r, 20));
  const semRowAfter = results4.querySelector('[data-img-sem="1"]');
  assert.equal(semRowAfter.classList.contains("pxd-panel__row--active"), true, "≈ selection restored after literal+meaning refresh");
  assert.equal(results4.scrollTop, 220, "scrollTop restored after meaning settles");
});

test("WO-14 S2 (MF3): leaving Search cancels timers/decrypts so Boards loads and hidden tabs leak no blob URLs; open while open skips on.opened(true)", async (t) => {
  const realTimers = {
    later: (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
    frame: (fn) => { const id = setTimeout(fn, 0); return () => clearTimeout(id); },
  };
  // 1. Type in Search then click Boards within 150ms -> Boards finishes loading (not stuck on Loading boards...).
  let searchCalls = 0;
  let resolveBoards = null;
  const openedCalls = [];
  const f1 = setup({
    types: ["image"],
    timers: realTimers,
    on: {
      opened: (v) => openedCalls.push(v),
      searchImages: async () => { searchCalls += 1; return { images: [], figures: [] }; },
      listBoards: () => new Promise((res) => { resolveBoards = () => res([{ uid: "b1", title: "Board One", count: 3 }]); }),
    },
  });
  t.after(f1.restore);
  f1.panel.open("search");
  assert.deepEqual(openedCalls, [true]);
  searchCalls = 0;

  const input1 = q(f1.root, ".pxd-panel__input");
  input1.value = "alpha";
  f1.stub.dispatch(input1, "input");
  const boardsBtn = [...f1.root.querySelectorAll(".pxd-panel__tab")].find((b) => b.dataset.tab === "boards");
  f1.stub.dispatch(boardsBtn, "click");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(searchCalls, 0, "Search debounce cancelled on tab switch");
  resolveBoards();
  await new Promise((r) => setTimeout(r, 20));
  const boardsPane = f1.root.querySelector(".pxd-panel__boards");
  assert.match(boardsPane.textContent, /Board One/, "Boards tab finished loading");

  // 2. open() while already open must not call on.opened(true) again.
  f1.panel.open("search");
  f1.panel.open("related");
  assert.deepEqual(openedCalls, [true], "on.opened(true) fires only on closed -> open transition");

  // 3. In-flight encrypted search + already-painted encrypted blobs are cleared when switching to Journal.
  const created = [];
  const revoked = [];
  const prevUrl = globalThis.URL;
  const fakeUrl = {
    createObjectURL: () => { const u = `blob:test-${created.length + 1}`; created.push(u); return u; },
    revokeObjectURL: (u) => { revoked.push(u); },
  };
  let resolveEncSearch = null;
  let holdEnc = false;
  const encImg = { ...IMG, key: "u-enc", uid: "u-enc", url: "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fa.png.enc?alt=media", name: "secret" };
  const f2 = setup({
    types: ["image"],
    timers: realTimers,
    host: {
      graphEncrypted: () => true,
      canGetFile: () => true,
      getFile: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    },
    on: {
      searchImages: () => (holdEnc
        ? new Promise((res) => { resolveEncSearch = () => res({ images: [encImg], figures: [] }); })
        : Promise.resolve({ images: [encImg], figures: [] })),
    },
  });
  t.after(() => { globalThis.URL = prevUrl; f2.restore(); });
  f2.stub.window.URL = fakeUrl;
  globalThis.URL = fakeUrl;
  f2.panel.open("search");

  await search(f2, "secret");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(created.length, 1, "painted encrypted thumb created 1 blob URL");

  // Start a second encrypted search, then immediately switch to Journal before it settles.
  holdEnc = true;
  const input2 = q(f2.root, ".pxd-panel__input");
  input2.value = "secret2";
  f2.stub.dispatch(input2, "keydown", { key: "Enter" });
  await new Promise((r) => setTimeout(r, 10));
  const journalBtn = [...f2.root.querySelectorAll(".pxd-panel__tab")].find((b) => b.dataset.tab === "journal");
  f2.stub.dispatch(journalBtn, "click");
  assert.deepEqual(revoked, created, "existing encrypted blob URLs revoked on tab switch");

  resolveEncSearch();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(created.length, 1, "in-flight encrypted search does not allocate blob URLs on hidden tab");
});

test("WO-14 S3 (MF4.3 + MF5.2): runFilterBrowse passes AbortSignal, Parsed PDFs only keeps figures (empty box, words, pages, colours) while other filters hide figures", async (t) => {
  const calls = [];
  const f = setup({
    types: ["image", "figure"],
    on: {
      searchImages: async (query, limit, opts) => {
        calls.push({ query, signal: opts?.signal || null });
        return {
          images: query.images ? [{ ...IMG, key: "u1", url: "https://x.test/pic.png", name: "pic" }] : [],
          figures: query.figures ? [{ ...FIG, key: "f1" }] : [],
        };
      },
    },
    host: {
      librarySearch: () => ({ rows: [], queries: [] }),
      filterBrowse: () => ({ rows: [], queries: [] }),
    },
  });
  t.after(f.restore);
  f.panel.open("search");
  f.stub.dispatch(q(f.root, ".pxd-panel__more-btn"), "click");
  const byAria = (label) => [...f.root.querySelectorAll("input, select")].find((n) => n.getAttribute("aria-label") === label);
  const parsedBox = byAria("Parsed PDFs only");
  const orphanBox = q(f.root, ".pxd-panel__orphan-box");
  const pagesInput = q(f.root, ".pxd-panel__pages");

  // 1. Empty-box Parsed PDFs only keeps figures, drops graph images, and passes an AbortSignal.
  parsedBox.checked = true;
  await search(f, "");
  assert.equal(calls.at(-1).query.images, false);
  assert.equal(calls.at(-1).query.figures, true);
  assert.equal(calls.at(-1).query.parsed, true);
  assert.ok(calls.at(-1).signal && typeof calls.at(-1).signal.aborted === "boolean", "runFilterBrowse passes AbortSignal");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 1);

  // 2. Parsed PDFs only combined with typed words, pages and colour word keeps figures.
  pagesInput.value = "1-5";
  await search(f, "blue revenue");
  assert.deepEqual(calls.at(-1).query, { text: "blue revenue", images: false, figures: true, pages: "1-5", parsed: true });
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 1);

  // 3. Adding Not on any board alongside Parsed PDFs only hides figures.
  orphanBox.checked = true;
  const beforeOrphan = calls.length;
  await search(f, "revenue");
  assert.equal(calls.length, beforeOrphan, "non-parsed filter alongside Parsed PDFs only suppresses searchImages");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 0);
});

test("WO-14 S6 (SF2 + SF3a + SF3b): picture snippet strips text:/-word, swatch click clears Related, and empty-box pages filter searches parts and figures", async (t) => {
  const longText = `${"alpha beta gamma ".repeat(8)}cusum threshold reached here`;
  const partsCalls = [];
  const imgCalls = [];
  let relatedCalls = 0;
  let hostCalls = 0;
  const f = setup({
    types: undefined,
    on: {
      loadTypes: () => null,
      searchImages: async (query) => {
        imgCalls.push(query);
        return {
          images: query.images ? [{ ...IMG, key: "u1", uid: "u1", url: "https://x.test/pic.png", name: "pic", snippet: longText }] : [],
          figures: query.figures ? [{ ...FIG, key: "f1", page: 4 }] : [],
        };
      },
      searchParts: async (query) => {
        partsCalls.push(query);
        return [{ kind: "paragraph", page: 5, text: "Page 5 body", docTitle: "Paper", blockId: "p5", sha256: "s1" }];
      },
      semantic: {
        enabled: () => true,
        search: async () => { relatedCalls += 1; return []; },
      },
    },
    host: {
      librarySearch: () => { hostCalls += 1; return { rows: [], queries: [] }; },
      semanticRows: () => ({ rows: [] }),
    },
  });
  t.after(f.restore);
  f.panel.open("search");

  // 1. SF 2: text:cusum highlights "cusum" past char 96 instead of searching for literal "text:cusum".
  await search(f, "text:cusum");
  const mark = f.root.querySelector(".pxd-panel__row-snip mark");
  assert.ok(mark, "text:cusum highlights matched OCR word");
  assert.equal(mark.textContent.toLowerCase(), "cusum");

  // chart -draft must not highlight "draft"
  await search(f, "gamma -cusum");
  const marks2 = [...f.root.querySelectorAll(".pxd-panel__row-snip mark")].map((m) => m.textContent.toLowerCase());
  assert.ok(marks2.includes("gamma"));
  assert.equal(marks2.includes("cusum"), false);

  // 2. SF 3a: clicking a colour swatch while Related to: is active clears Related and searches by colour.
  f.panel.findRelated({ query: "some note", label: "Note" });
  await tick(10);
  const relBefore = relatedCalls;
  const redSwatch = f.root.querySelector('.pxd-panel__swatch[data-color="red"]');
  f.stub.dispatch(redSwatch, "click");
  await tick(10);
  assert.equal(relatedCalls, relBefore, "swatch click does not re-run Related");
  assert.equal(imgCalls.at(-1).text, "red", "swatch click searches pictures by colour");

  // 3. SF 3b: with All types checked and empty search box, entering 3-8 in pagesInput searches parts and figures (not librarySearch).
  q(f.root, ".pxd-panel__input").value = "";
  const pagesInput = q(f.root, ".pxd-panel__pages");
  pagesInput.value = "3-8";
  const hostBefore = hostCalls;
  const partsBefore = partsCalls.length;
  await search(f, "");
  assert.equal(hostCalls, hostBefore, "empty-box pages query skips librarySearch");
  assert.equal(partsCalls.length, partsBefore + 1, "empty-box pages query calls searchParts");
  assert.equal(partsCalls.at(-1).pages, "3-8");
  assert.equal(imgCalls.at(-1).figures, true);
  assert.equal(imgCalls.at(-1).images, false, "empty-box pages query does not dump all graph images");
  assert.equal(imgCalls.at(-1).pages, "3-8");
  assert.equal(f.root.querySelectorAll(".pxd-panel__row--part").length, 2, "renders part and figure rows for pages 3-8");
});

test("WO-14 S8: picture pagination (word, meaning, filter browse, Like:) adds 40 per Show more, keeps grid & scroll, preserves size on refresh, resets on new query/filter/Like", async (t) => {
  const realTimers = {
    later: (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
    frame: (fn) => { const id = setTimeout(fn, 0); return () => clearTimeout(id); },
  };
  const all95 = Array.from({ length: 95 }, (_, i) => ({
    ...IMG,
    key: `u-${i}`,
    uid: `u-${i}`,
    url: `https://p8.test/${i}.png`,
    string: `![Pic ${i}](https://p8.test/${i}.png)`,
    name: `Pic ${i}`,
  }));
  const limitsSeen = [];
  let mode = "literal";
  const f = setup({
    types: ["image"],
    timers: realTimers,
    host: {
      librarySearch: () => ({ rows: [], queries: [] }),
      filterBrowse: () => ({ rows: [], queries: [] }),
    },
    on: {
      searchImages: async (query, limit) => {
        limitsSeen.push({ query, limit });
        if (query.like) {
          const slice = all95.slice(0, limit);
          return { similar: true, order: slice, images: slice, figures: [], more: all95.length > limit };
        }
        if (mode === "meaning") {
          const slice = all95.slice(0, limit);
          return { images: [], figures: [], meaning: Promise.resolve({ rows: slice, more: all95.length > limit }) };
        }
        const slice = all95.slice(0, limit);
        return { images: slice, figures: [], more: all95.length > limit };
      },
    },
  });
  t.after(f.restore);
  f.panel.open("search");
  const results = q(f.root, ".pxd-panel__list");

  // 1. Word search: 40 -> click Show more -> 80 -> click Show more -> 95 (button gone), scroll preserved, grid kept.
  await search(f, "pic");
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);
  assert.equal(results.classList.contains("pxd-panel__list--grid"), true);
  let moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn, "Show more renders after 40th picture");
  assert.equal(moreBtn.classList.contains("pxd-panel__row--image"), false, "Show more is not a tile");
  results.scrollTop = 650;
  f.stub.dispatch(moreBtn, "click");
  await tick(20);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 80);
  assert.equal(results.scrollTop, 650, "Show more click preserves scrollTop");
  assert.equal(results.classList.contains("pxd-panel__list--grid"), true);

  // Refresh keeps expanded size (80, not back to 40).
  f.panel.refreshSearch("pictures");
  await new Promise((r) => setTimeout(r, 340));
  assert.equal(limitsSeen.at(-1).limit, 80, "refresh keeps expanded browseLimit");
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 80);

  // Second Show more loads remaining 15 -> 95 total, Show more disappears.
  moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn);
  f.stub.dispatch(moreBtn, "click");
  await tick(20);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 95);
  assert.equal(results.querySelector(".pxd-panel__show-more"), null, "Show more hidden when no more rows");

  // New query resets limit back to 40.
  await search(f, "other");
  assert.equal(limitsSeen.at(-1).limit, 40);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);

  // 2. Meaning search: Show more loads 80 and preserves scrollTop.
  mode = "meaning";
  await search(f, "forest");
  await tick(20);
  assert.equal(results.querySelectorAll('[data-img-sem="1"]').length, 40);
  moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn, "Show more renders for meaning search > 40");
  results.scrollTop = 420;
  f.stub.dispatch(moreBtn, "click");
  await tick(30);
  assert.equal(results.querySelectorAll('[data-img-sem="1"]').length, 80);
  assert.equal(results.scrollTop, 420, "meaning Show more preserves scrollTop");

  // 3. Filter browse: Show more loads 80, filter change resets to 40.
  mode = "literal";
  const orphanBox = q(f.root, ".pxd-panel__orphan-box");
  orphanBox.checked = true;
  await search(f, "");
  assert.equal(limitsSeen.at(-1).limit, 40);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);
  moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn, "Show more renders for picture filter browse");
  f.stub.dispatch(moreBtn, "click");
  await tick(20);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 80);
  orphanBox.checked = false;

  // 4. Like: list: Show more loads 80 and preserves scrollTop; new Like: resets to 40.
  f.panel.moreLike({ key: "src-1", name: "Source 1" });
  await tick(20);
  assert.equal(limitsSeen.at(-1).limit, 40);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);
  moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn, "Show more renders for Like: list > 40");
  results.scrollTop = 310;
  f.stub.dispatch(moreBtn, "click");
  await tick(20);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 80);
  assert.equal(results.scrollTop, 310, "Like: Show more preserves scrollTop");
  f.panel.moreLike({ key: "src-2", name: "Source 2" });
  await tick(20);
  assert.equal(limitsSeen.at(-1).limit, 40, "new Like: resets limit to 40");
});

test("WO-14 S9: More filter labels never break inside words and selects shrink with ellipsis", () => {
  const css = readFileSync(new URL("../src/css/panel-search.css", import.meta.url), "utf8");
  const labelRule = css.match(/\.pxd-panel__more-label\s*\{([^}]*)\}/);
  assert.ok(labelRule, "missing .pxd-panel__more-label rule");
  assert.match(labelRule[1], /flex:\s*0\s+0\s+auto/);
  assert.match(labelRule[1], /white-space:\s*nowrap/);
  assert.match(labelRule[1], /word-break:\s*normal/);
  assert.match(labelRule[1], /overflow-wrap:\s*normal/);
  const selectRule = css.match(/\.pxd-panel__more-select\s*,\s*\.pxd-panel__more-under\s*\{([^}]*)\}/);
  assert.ok(selectRule, "missing .pxd-panel__more-select rule");
  assert.match(selectRule[1], /min-width:\s*0/);
  assert.match(selectRule[1], /overflow:\s*hidden/);
  assert.match(selectRule[1], /text-overflow:\s*ellipsis/);
  assert.match(selectRule[1], /white-space:\s*nowrap/);
});

test("WO-16b S6: opening Search with Image-only remembered lists pictures without typing, all types runs no search, reopen keeps rows", async (t) => {
  // 1. Image-only remembered: opening Search from closed runs searchImages once and lists pictures.
  const imgCalls = [];
  const fImg = setup({
    types: ["image"],
    on: {
      searchImages: async (query) => {
        imgCalls.push(query);
        return {
          images: [
            { key: "https://s6.test/a.png", url: "https://s6.test/a.png", uid: "u-a", string: "![A](https://s6.test/a.png)", name: "A", pageTitle: "P" },
            { key: "https://s6.test/b.png", url: "https://s6.test/b.png", uid: "u-b", string: "![B](https://s6.test/b.png)", name: "B", pageTitle: "P" },
          ],
          figures: [],
        };
      },
      searchParts: async () => [],
    },
    host: { librarySearch: () => ({ rows: [], queries: [] }) },
  });
  t.after(fImg.restore);

  assert.equal(fImg.panel.isOpen(), false);
  fImg.panel.open("search");
  await tick(20);
  assert.equal(imgCalls.length, 1, "open with Image-only remembered ran searchImages once");
  assert.equal(imgCalls[0].images, true);
  assert.equal(fImg.root.querySelectorAll(".pxd-panel__row--image").length, 2, "pictures listed without typing");

  // Reopening a panel that still shows rows keeps those rows and calls searchImages no further time.
  fImg.panel.close();
  fImg.panel.open("search");
  await tick(20);
  assert.equal(imgCalls.length, 1, "reopen with existing rows did not re-run searchImages");
  assert.equal(fImg.root.querySelectorAll(".pxd-panel__row--image").length, 2, "existing rows kept on reopen");

  // 2. All types remembered (loadTypes returns null -> all types checked) and no filter: opening runs no search and reads nothing.
  let allImgCalls = 0;
  let allHostCalls = 0;
  const fAll = setup({
    types: null,
    on: {
      searchImages: async () => { allImgCalls += 1; return { images: [], figures: [] }; },
      searchParts: async () => [],
    },
    host: {
      librarySearch: () => { allHostCalls += 1; return { rows: [], queries: [] }; },
      filterBrowse: () => { allHostCalls += 1; return { rows: [], queries: [] }; },
    },
  });
  t.after(fAll.restore);

  fAll.panel.open("search");
  await tick(20);
  assert.equal(allImgCalls, 0, "open with all types ticked ran no searchImages");
  assert.equal(allHostCalls, 0, "open with all types ticked ran no host search");
  assert.equal(fAll.root.querySelectorAll(".pxd-panel__row").length, 0);
});

test("WO-16b S7: Not on any board row in More list matches .pxd-panel__more-check style and keeps .pxd-panel__orphan-box", (t) => {
  const css = readFileSync(new URL("../src/css/panel-search.css", import.meta.url), "utf8");
  const orphanRule = css.match(/\.pxd-panel__more-pop\s+\.pxd-panel__orphan\s*\{([^}]*)\}/);
  assert.ok(orphanRule, "panel-search.css styles .pxd-panel__more-pop .pxd-panel__orphan");
  const body = orphanRule[1];
  assert.match(body, /gap:\s*6px/);
  assert.match(body, /padding:\s*3px\s+4px/);
  assert.match(body, /margin-left:\s*0/);
  assert.match(body, /color:\s*(?:inherit|var\(--pxd-text\))/);
  assert.match(body, /font-size:\s*inherit/);
  assert.match(body, /cursor:\s*pointer/);
  assert.match(body, /word-break:\s*normal/);
  assert.match(body, /overflow-wrap:\s*normal/);

  const f = setup({ types: null });
  t.after(f.restore);
  const morePop = q(f.root, ".pxd-panel__more-pop");
  assert.ok(morePop, "More popover exists");
  const orphanBox = morePop.querySelector(".pxd-panel__orphan-box");
  assert.ok(orphanBox, "pxd-panel__orphan-box class kept on input inside More popover");
  assert.equal(orphanBox.parentElement?.classList?.contains("pxd-panel__orphan"), true);
});
