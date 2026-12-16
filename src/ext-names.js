// R1-2 (speed flag slowNames): a display name for another extension's script. A Depot extension loads from a blob:
// URL, so the slow-moment log used to say "extension 2". The name is read once per blob, in a background job: the
// first 4 kB of the blob text (a leading banner comment), then, if there is no name yet and the blob is 8 MB or less,
// the whole text for the settings tab title every Depot extension registers (`tabTitle: "<name>"`). Only the name
// (and the blob's size in kB) is kept; the text is dropped. Memory only; nothing leaves the page.
export const NAME_HEAD_BYTES = 4096;
export const NAME_MAX_BYTES = 8 * 1024 * 1024;
const MAX_NAME = 40;
const MAX_BLOBS = 200;

// A display name: letters, digits and a few marks, 2 to 40 characters. Anything else is dropped whole.
export function cleanExtName(raw) {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (text.length < 2 || text.length > MAX_NAME) return "";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.&'+,()/-]*$/u.test(text)) return "";
  return text;
}

// The settings tab title: `tabTitle: "Name"`, `tabTitle:'Name'`, `"tabTitle":"Name"`.
export function nameFromTabTitle(text) {
  const m = /["']?tabTitle["']?\s*:\s*(["'`])((?:\\.|(?!\1)[^\\\n]){2,60})\1/.exec(String(text || ""));
  return m ? cleanExtName(m[2].replace(/\\(.)/g, "$1")) : "";
}

// A leading banner comment: `@name X`, `Name: X`, or the first line of a block / line comment that reads like a title.
export function nameFromBanner(head) {
  const text = String(head || "").replace(/^﻿/, "").trimStart();
  let body = "";
  if (text.startsWith("/*")) body = text.slice(2, Math.max(2, text.indexOf("*/") > 0 ? text.indexOf("*/") : text.length));
  else if (text.startsWith("//")) body = text.split("\n").slice(0, 6).map((l) => l.replace(/^\s*\/\/+/, "")).join("\n");
  else return "";
  body = body.replace(/^[!*\s]+/, "");
  const tagged = /(?:@name|@title|^\s*\*?\s*name\s*:)\s*([^\n*]{2,60})/im.exec(body);
  if (tagged) return cleanExtName(tagged[1]);
  for (const raw of body.split("\n").slice(0, 4)) {
    const line = raw.replace(/^[\s*#=-]+/, "").replace(/[\s*#=-]+$/, "");
    if (!line || /^(license|copyright|\(c\)|@|use strict|eslint|global|webpack|built|generated|source)/i.test(line)) continue;
    const name = cleanExtName(line.replace(/\s+v?\d+(\.\d+)*\b.*$/i, ""));
    if (name) return name;
  }
  return "";
}

export function nameFromText(text, { whole = false } = {}) {
  return nameFromTabTitle(text) || (whole ? "" : nameFromBanner(text));
}

// fetchBlob(key) -> Promise<{ size, head(): Promise<string>, text(): Promise<string> }>; the default reads a same-origin
// blob: URL through fetch. schedule(fn) runs fn in a background-budget job. Both are injected for tests.
export function createExtNames({
  win = globalThis,
  schedule = (fn) => { fn(); return () => {}; },
  fetchBlob,
  enabled = () => true,
} = {}) {
  const known = new Map(); // blob key -> { name, kb, state }
  const get = fetchBlob || (async (key) => {
    const res = await win.fetch(key);
    const blob = await res.blob();
    return { size: blob.size, head: () => blob.slice(0, NAME_HEAD_BYTES).text(), text: () => blob.text() };
  });
  const entry = (key) => {
    let e = known.get(key);
    if (!e) {
      if (known.size >= MAX_BLOBS) return null;
      e = { name: "", kb: 0, state: "new" };
      known.set(key, e);
    }
    return e;
  };
  const resolveOne = async (key, e) => {
    try {
      const blob = await get(key);
      e.kb = Math.max(1, Math.round((Number(blob?.size) || 0) / 1024));
      const head = await blob.head();
      e.name = nameFromTabTitle(head) || nameFromBanner(head);
      if (!e.name && (Number(blob.size) || 0) <= NAME_MAX_BYTES) {
        await new Promise((resolve) => { schedule(() => resolve()); });
        e.name = nameFromTabTitle(await blob.text());
      }
    } catch { /* no name: the report says "another extension" */ }
    e.state = "done";
  };
  return {
    on: () => enabled(),
    // Ask once per blob; never in an observer callback's own time (the job runs at idle).
    request(key) {
      if (!enabled() || !key) return;
      const e = entry(key);
      if (!e || e.state !== "new") return;
      e.state = "pending";
      schedule(() => { void resolveOne(key, e); });
    },
    nameOf: (key) => known.get(key)?.name || "",
    kbOf: (key) => known.get(key)?.kb || 0,
    // The label the report prints for a blob with this index when there is no name.
    label(key, index = 0) {
      const e = known.get(key);
      if (e?.name) return e.name;
      return e?.kb ? `another extension (${e.kb} kB)` : `another extension${index ? ` ${index}` : ""}`;
    },
    // Resolves when every requested blob has been read (the report waits for this once, briefly).
    async settled(ms = 1500) {
      const t0 = Date.now();
      while ([...known.values()].some((e) => e.state === "pending") && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 25));
    },
    keys: () => [...known.keys()],
    // Search every known blob's text for a function's source (R1-4). The text is dropped after each search.
    // I1-1: the blob key whose text holds the function's source ("" when none does).
    async findKey(snippet) {
      const needle = String(snippet || "");
      if (needle.length < 24) return "";
      for (const key of known.keys()) {
        try {
          const blob = await get(key);
          if ((Number(blob.size) || 0) > NAME_MAX_BYTES) continue;
          if ((await blob.text()).includes(needle)) return key;
        } catch { /* skip this blob */ }
      }
      return "";
    },
    async findSource(snippet) {
      const key = await this.findKey(snippet);
      if (!key) return "";
      const e = known.get(key);
      return e.name || `another extension${e.kb ? ` (${e.kb} kB)` : ""}`;
    },
    // F1a-8: every snippet against each known blob in one pass. Each blob's text is read once and dropped before the
    // next; between blobs the search gives the page a task (`yieldNow`). Map snippet -> { key, name } for the snippets
    // a blob holds (the first blob in order, as findKey and findSource answer).
    async findSources(snippets, { yieldNow = () => new Promise((resolve) => { setTimeout(resolve, 0); }) } = {}) {
      const out = new Map();
      const want = [];
      for (const s of snippets || []) {
        const needle = String(s || "");
        if (needle.length >= 24 && !want.includes(needle)) want.push(needle);
      }
      let first = true;
      for (const key of [...known.keys()]) {
        if (out.size === want.length) break;
        if (!first) await yieldNow();
        first = false;
        let text = "";
        try {
          const blob = await get(key);
          if ((Number(blob.size) || 0) > NAME_MAX_BYTES) continue;
          text = String(await blob.text());
        } catch { continue; }
        for (const needle of want) {
          if (out.has(needle) || !text.includes(needle)) continue;
          const e = known.get(key);
          out.set(needle, { key, name: e?.name || `another extension${e?.kb ? ` (${e.kb} kB)` : ""}` });
        }
      }
      return out;
    },
    clear: () => known.clear(),
  };
}
