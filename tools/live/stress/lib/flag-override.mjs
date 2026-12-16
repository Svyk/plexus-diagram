// Speed-flag arms without touching any store.
//
// A speed flag lives in the extension's hidden setting "speed-flags" (extensionAPI.settings.get). That setting belongs to the
// Roam user, not to one window, so writing it from the bench window would change Svy's window too. Instead the build the bench
// serves (serve.mjs) is rewritten on the way in: onload gets a wrapper that hands the extension a settings object whose
// get("speed-flags") returns the stored JSON with the arm's flags laid over it. Nothing is written anywhere. The flags are read
// from globalThis.__pxdBenchFlags on every read, so the arm ends when that global is deleted (cleanup does it) or the page reloads
// without the served build.
//
// The rewrite targets the tail every Plexus bundle ends with:
//   var M={onload:A,onunload:B};export{M as default,...,A as onload,...}
import { defaultSpeedFlags } from "../../../../src/settings.js";

export const FLAGS_GLOBAL = "__pxdBenchFlags";
export const SEEN_GLOBAL = "__pxdBenchFlagsSeen";

const WRAP = `var __pxdFlagWrap=(f)=>function(a){try{var api=a&&a.extensionAPI,s=api&&api.settings;if(s&&typeof s.get==="function"){var ov=function(raw){var o=globalThis.${FLAGS_GLOBAL};if(!o)return raw;globalThis.${SEEN_GLOBAL}=(globalThis.${SEEN_GLOBAL}||0)+1;var base={};try{base=typeof raw==="string"?(raw.trim()?JSON.parse(raw):{}):(raw&&typeof raw==="object"?raw:{})}catch(e){base={}}return JSON.stringify(Object.assign({},base,o))};var ps=new Proxy(s,{get:function(t,k){if(k==="get")return function(id){var v=t.get.apply(t,arguments);return id==="speed-flags"?ov(v):v};var v=t[k];return typeof v==="function"?v.bind(t):v}});var pa=new Proxy(api,{get:function(t,k){if(k==="settings")return ps;var v=t[k];return typeof v==="function"?v.bind(t):v}});a=Object.assign({},a,{extensionAPI:pa})}}catch(e){}return f.call(this,a)};`;

const TAIL = /var (\w+)=\{onload:([\w$]+),onunload:([\w$]+)\};export\{([^}]*)\}/g;
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\$]/g, "\\$&");

// Returns { text, patched } where patched is 1 when the tail was found and rewritten, else 0 (text unchanged).
export function patchBundle(text) {
  let last = null;
  for (const m of text.matchAll(TAIL)) last = m;
  if (!last) return { text, patched: 0 };
  const [whole, obj, onload, onunload, list] = last;
  if (!new RegExp(`(^|,)${esc(onload)} as onload(,|$)`).test(list)) return { text, patched: 0 };
  const list2 = list.replace(new RegExp(`(^|,)${esc(onload)} as onload(,|$)`), (_, a, b) => `${a}__pxdOnload as onload${b}`);
  const replaced = `${WRAP}var __pxdOnload=__pxdFlagWrap(${onload}),${obj}={onload:__pxdOnload,onunload:${onunload}};export{${list2}}`;
  return { text: text.slice(0, last.index) + replaced + text.slice(last.index + whole.length), patched: 1 };
}

// "a=off,b=on" -> { a: false, b: true }. Names must be speed flags of this checkout.
export function parseFlagSpec(text, known = Object.keys(defaultSpeedFlags())) {
  const out = {};
  for (const part of String(text || "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^([A-Za-z]\w*)=(on|off|true|false)$/.exec(part);
    if (!m) throw new Error(`bad flag setting ${JSON.stringify(part)}: write name=on or name=off`);
    if (!known.includes(m[1])) throw new Error(`${m[1]} is not a speed flag of this checkout (see SPEED_FLAG_NAMES in src/settings.js)`);
    out[m[1]] = m[2] === "on" || m[2] === "true";
  }
  if (!Object.keys(out).length) throw new Error("--flags needs at least one name=on or name=off");
  return out;
}

export function checkFlagNames(names, known = Object.keys(defaultSpeedFlags())) {
  const bad = names.filter((n) => !known.includes(n));
  if (bad.length) throw new Error(`not a speed flag of this checkout: ${bad.join(", ")} (see SPEED_FLAG_NAMES in src/settings.js)`);
  return names;
}

// ab.mjs --flag a,b: every listed flag off for arm A, on for arm B
export function armFlags(names, on) { return Object.fromEntries(names.map((n) => [n, !!on])); }
export function specOf(flags) { return Object.entries(flags).map(([k, v]) => `${k}=${v ? "on" : "off"}`).join(","); }

// the page-side script that fixes the flags for every document the window loads, and the one that undoes it
export const installSource = (flags) => `globalThis.${FLAGS_GLOBAL}=${JSON.stringify(flags)};`;
export const removeSource = `(delete globalThis.${FLAGS_GLOBAL}, delete globalThis.${SEEN_GLOBAL}, 1)`;
export const seenSource = `globalThis.${SEEN_GLOBAL}||0`;
