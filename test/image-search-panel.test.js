import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createEncThumbCache } from "../src/host/enc-thumbs.js";
import { createPanel } from "../src/view/panel.js";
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

function setup({ types = ["image", "figure"], on = {}, host = {}, encThumbs = makeFakeEncThumbs().cache } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host, timers, encThumbs, on: { loadTypes: () => types, ...on } });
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
  assert.deepEqual(kids, ["pxd-panel__thumb", "pxd-panel__row-col", "pxd-panel__dots"]);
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

test("image search obeys tag and days while dropping PDF figures, orphan keeps excluding images, metadata falls back to librarySearch", async (t) => {
  const imgCalls = [];
  const hostCalls = [];
  const f = setup({
    types: ["image", "figure", "page"],
    on: {
      searchImages: async (query) => { imgCalls.push(query); return { images: [IMG], figures: [] }; },
      searchParts: async () => [],
    },
    host: { librarySearch: (filter) => { hostCalls.push(filter); return { rows: [], queries: [] }; } },
  });
  t.after(f.restore);

  // Tag filter: graph images run with normalized tag; PDF figures are excluded.
  q(f.root, ".pxd-panel__tag").value = "#lab";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", tag: "lab" });
  assert.ok(!hostCalls.at(-1).types.includes("image"));

  // Days filter: graph images run with days; PDF figures are excluded.
  q(f.root, ".pxd-panel__tag").value = "";
  q(f.root, ".pxd-panel__days").value = "7";
  await search(f, "chart");
  assert.deepEqual(imgCalls.at(-1), { text: "chart", images: true, figures: false, pages: "", days: 7 });

  // Orphan filter: keeps excluding images from both searchImages and librarySearch.
  q(f.root, ".pxd-panel__days").value = "";
  q(f.root, ".pxd-panel__orphan-box").checked = true;
  const beforeOrphan = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeOrphan);
  assert.ok(!hostCalls.at(-1).types.includes("image"));

  // Metadata filter (Under page): searchImages stays off (no PDF figures), librarySearch keeps "image" for meta filtering.
  q(f.root, ".pxd-panel__orphan-box").checked = false;
  q(f.root, ".pxd-panel__more-under").value = "Lab";
  const beforeMeta = imgCalls.length;
  await search(f, "chart");
  assert.equal(imgCalls.length, beforeMeta);
  assert.ok(hostCalls.at(-1).types.includes("image"));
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
