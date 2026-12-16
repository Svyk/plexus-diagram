// Script naming and owner attribution. A blob: URL has no name of its own, so we read the source head.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HINTS = ["roam-grid", "zoteroRoam", "better-tasks", "bettertasks", "live-ai", "liveai", "workbench", "roamjs", "smartblocks", "reference-path", "task-status", "plexus", "cursor-smith", "readwise", "blueprint", "chief-of-staff", "nautilus", "tldraw", "excalidraw", "mermaid", "pdf"];

export const isBig = (len) => !(len < 300000);

// What an extension's own text says about it. Self-contained (no closure) so the runner can also run it inside the page,
// where a multi-MB bundle is scanned without sending the text over CDP.
//   name: the most repeated tabTitle: "<name>", else a banner comment ("/*! Name v1.2"), else a `name:` literal, else a known hint
//   corejs: the version of a bundled core-js ("2.6.12"), or null
//   setImm: true when the text carries core-js' MessageChannel setImmediate (`port1.onmessage =` next to setImmediate); the key is left out otherwise
export function describeSource(text, hints = HINTS) {
  const src = String(text || "");
  let name = null;
  if (src.includes("__plexusDiagram") && src.includes("pxd-root")) name = "plexus-diagram";
  else {
    const counts = new Map();
    for (const m of src.matchAll(/tabTitle:\s*["'`]([^"'`\n]{2,40})["'`]/g)) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (top) name = top[0].trim();
    if (!name) {
      const m = src.slice(0, 400).match(/\/\*!?\s*([A-Za-z][\w .@/-]{2,60}?)\s+v?(\d+\.\d+[\w.-]*)/) || src.slice(0, 4000).match(/name:\s*["']([\w .-]{3,40})["']/);
      name = m ? m[1].trim() : null;
    }
    if (!name) { const low = src.toLowerCase(); name = hints.find((h) => low.includes(h.toLowerCase())) || null; }
  }
  let corejs = null;
  if (/core-js|__core-js_shared__/.test(src)) {
    const at = src.indexOf("__core-js_shared__");
    const near = at >= 0 ? src.slice(at, at + 1200).match(/version:\s*["'](\d+\.\d+\.\d+)["']/) : null;
    const any = near || src.match(/core-js[^]{0,300}?version:\s*["'](\d+\.\d+\.\d+)["']/) || src.match(/version:\s*["'](\d+\.\d+\.\d+)["']/);
    corejs = any ? any[1] : "unknown";
  }
  const setImm = !!corejs && /\.port1\.onmessage\s*=/.test(src) && /setImmediate/.test(src);
  return setImm ? { name, corejs, setImm: true } : { name, corejs };
}

// script hash -> {name, corejs}: a script is read once per run, and the same text under a new blob: URL after a reload costs nothing
const byHash = new Map();
export function clearNameCache() { byHash.clear(); }
export function nameCacheSize() { return byHash.size; }

// Naming happens without moving large script sources over CDP: a multi-MB reply drops the socket.
// A script up to STRESS_SRC_CAP chars is read once through Debugger.getScriptSource; a bigger one is scanned inside the page and only
// the short answer comes back.
// returns {url: {name, len, corejs, hash}} for blob: URLs only
export async function nameScripts(c, urls, opts = {}) {
  const want = [...new Set([...(urls || [])].filter((u) => typeof u === "string" && u.startsWith("blob:")))];
  if (!want.length) return {};
  const cap = opts.cap ?? Number(process.env.STRESS_SRC_CAP || 2000000);
  const settleMs = opts.settleMs ?? 1500;
  const byId = new Map(), byUrl = new Map();
  const off = c.on((m) => { if (m.method === "Debugger.scriptParsed" && m.params.url) { byId.set(m.params.scriptId, { url: m.params.url, length: m.params.length }); byUrl.set(m.params.url, { scriptId: m.params.scriptId, length: m.params.length, hash: m.params.hash || null }); } });
  const names = {};
  const info = (u) => byUrl.get(u) || {};
  const put = (u, d) => { names[u] = { name: d.name, len: info(u).length, ...(d.corejs ? { corejs: d.corejs } : {}), ...(d.setImm ? { setImm: true } : {}), ...(info(u).hash ? { hash: info(u).hash } : {}) }; };
  try {
    await c.send("Debugger.enable");
    await sleep(settleMs);
    // Plexus: the scriptId of a function it registered, no source read
    try {
      const r = await c.send("Runtime.evaluate", { expression: "window.__plexusDiagram && window.__plexusDiagram.views", returnByValue: false });
      const oid = r && r.result && r.result.result && r.result.result.objectId;
      if (oid) {
        try {
          const p = await c.send("Runtime.getProperties", { objectId: oid, ownProperties: false, accessorPropertiesOnly: false, generatePreview: false });
          const fl = ((p && p.result && p.result.internalProperties) || []).find((x) => x.name === "[[FunctionLocation]]");
          const sid = fl && fl.value && fl.value.value && fl.value.value.scriptId;
          const u = sid && byId.get(String(sid)) && byId.get(String(sid)).url;
          if (u && want.includes(u)) names[u] = { name: "plexus-diagram", len: info(u).length };
        } finally { try { await c.send("Runtime.releaseObject", { objectId: oid }); } catch {} }
      }
    } catch {}
    // a script whose hash was read before
    for (const u of want) {
      if (names[u]) continue;
      const h = info(u).hash;
      if (h && byHash.has(h)) { const d = byHash.get(h); if (d.name) put(u, d); }
    }
    // small enough for CDP: one getScriptSource each
    const big = [];
    for (const u of want) {
      if (names[u]) continue;
      const sc = byUrl.get(u);
      if (!sc) continue;
      if (sc.hash && byHash.has(sc.hash)) continue;
      if (sc.length > cap) { big.push(u); continue; }
      try {
        const got = await Promise.race([c.send("Debugger.getScriptSource", { scriptId: sc.scriptId }), sleep(6000).then(() => ({}))]);
        const src = (got && got.result && got.result.scriptSource) || "";
        if (!src) continue;
        const d = describeSource(src);
        if (sc.hash) byHash.set(sc.hash, d);
        if (d.name) put(u, d);
      } catch {}
    }
    // too big for CDP: scan the blob inside the page
    const rest = big.concat(want.filter((u) => !names[u] && !big.includes(u) && !byUrl.get(u)));
    if (rest.length) {
      const expr = `(async () => {
        const urls = ${JSON.stringify(rest)}, hints = ${JSON.stringify(HINTS)}, out = {};
        const describe = ${describeSource.toString()};
        const to = (ms) => new Promise((r) => setTimeout(() => r(null), ms));
        for (const url of urls) {
          let text = null;
          try { text = await Promise.race([fetch(url).then((r) => r.blob()).then((b) => b.text()), to(8000)]); } catch (e) {}
          if (text == null) continue;
          out[url] = describe(text, hints);
        }
        return JSON.stringify(out);
      })()`;
      try {
        const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
        const got = JSON.parse((r && r.result && r.result.result && r.result.result.value) || "{}");
        for (const [u, d] of Object.entries(got)) { const h = info(u).hash; if (h) byHash.set(h, d); if (d.name) put(u, d); }
      } catch {}
    }
  } finally {
    off();
    try { await c.send("Debugger.disable"); } catch {}
  }
  for (const u of want) if (!names[u]) names[u] = { name: "ext:" + u.slice(-6), len: info(u).length };
  return names;
}

export function ownerOf(url, names) {
  if (!url) return "(unknown)";
  if (url.startsWith("blob:")) {
    const n = names && names[url] && names[url].name;
    if (n === "plexus-diagram") return "plexus";
    return n && n !== "?" ? n : "ext:" + url.slice(-6);
  }
  if (url.includes("roamresearch.com")) return "roam";
  try { return new URL(url).host || "(unknown)"; } catch { return "(unknown)"; }
}

// I1-1: a script that ran from a MessagePort message in a blob whose source replaces setImmediate (core-js 2.x) is Roam's
// own work, queued through that extension's setImmediate. Not the extension's.
export const isRelayed = (sc, names) => /MessagePort\.onmessage/.test((sc && sc.inv) || "") && !!(names && sc && names[sc.u] && names[sc.u].setImm);

export function attributeStalls(summary, names) {
  const per = {}, forced = {}, core = {};
  let render = 0, unattributed = 0, relayed = 0;
  for (const s of summary?.stalls?.list || []) {
    let sd = 0;
    for (const sc of s.scripts || []) {
      const rel = isRelayed(sc, names);
      const o = rel ? "roam" : ownerOf(sc.u, names);
      const f = sc.f || 0;
      if (rel) relayed += sc.d;
      per[o] = (per[o] || 0) + (sc.d - f);
      forced[o] = (forced[o] || 0) + f;
      const cj = names && names[sc.u] && names[sc.u].corejs;
      if (cj && o !== "plexus" && !rel) core[o] = cj;
      sd += sc.d;
    }
    render += s.sl || 0;
    unattributed += Math.max(0, s.d - sd - (s.sl || 0));
  }
  const r = (x) => Math.round(x);
  const other = {};
  for (const [k, v] of Object.entries(per)) if (k !== "plexus" && k !== "roam") other[k] = r(v);
  const fo = {};
  for (const [k, v] of Object.entries(forced)) if (v) fo[k] = r(v);
  // every owner but Plexus by name, forced style and layout included (it is their script that asked for it)
  const byName = {};
  for (const [k, v] of Object.entries(per)) if (k !== "plexus") byName[k] = r(v + (forced[k] || 0));
  summary.owner = { plexus: r(per.plexus || 0), roam: r(per.roam || 0), other, forced: fo, render: r(render), unattributed: r(unattributed), byName, relayed: r(relayed), ...(Object.keys(core).length ? { corejs: core } : {}) };
  return summary.owner;
}
