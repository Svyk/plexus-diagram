// HEP-14: reads a web page once, when the user asks. A direct CORS fetch first; when the site refuses and Roam has a
// CORS proxy, the same URL through it. Only public http(s) pages (isProxyableUrl): never localhost, private hosts,
// credentials, Roam uploads or .enc files. HTML or plain text only, at most WEB_FETCH_MAX_BYTES, WEB_FETCH_TIMEOUT_MS.
// A blocked page is an answer, not an error: { ok: false, blocked: true, fallback } and nothing in the console.

import { isProxyableUrl } from "./image-index.js";
import { extractReadableHtml, parseWebCardSource } from "../model/web-card.js";

export const WEB_FETCH_TIMEOUT_MS = 10000;
export const WEB_FETCH_MAX_BYTES = 2 * 1024 * 1024;

const TEXT_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i;

function fallbackOf(url) {
  const parsed = parseWebCardSource(url);
  if (parsed) return { url: parsed.url, domain: parsed.domain, title: parsed.title };
  let domain = "";
  try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch { domain = ""; }
  return { url: String(url || ""), domain, title: "" };
}

function cleanProxy(raw) {
  const s = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : "";
  } catch { return ""; }
}

async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader?.();
  if (!reader || typeof TextDecoder !== "function") {
    const text = await res.text();
    return text.length > maxBytes ? { text: text.slice(0, maxBytes), truncated: true } : { text, truncated: false };
  }
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value?.byteLength || 0;
    if (bytes > maxBytes) {
      text += decoder.decode(value.subarray(0, Math.max(0, value.byteLength - (bytes - maxBytes))), { stream: false });
      try { await reader.cancel(); } catch { /* already closed */ }
      return { text, truncated: true };
    }
    text += decoder.decode(value, { stream: true });
  }
  return { text: text + decoder.decode(), truncated: false };
}

async function attempt(target, { fetchImpl, signal, maxBytes }) {
  let res;
  try {
    res = await fetchImpl(target, { mode: "cors", credentials: "omit", redirect: "follow", signal });
  } catch (err) {
    return { ok: false, reason: signal?.aborted ? "aborted" : "blocked", err };
  }
  if (!res?.ok) return { ok: false, reason: `http ${res?.status || "error"}` };
  const type = String(res.headers?.get?.("content-type") || "");
  if (type && !TEXT_TYPES.test(type.trim())) return { ok: false, reason: `not a page (${type.split(";")[0].trim()})` };
  const length = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(length) && length > maxBytes) return { ok: false, reason: "too large" };
  try {
    const { text, truncated } = await readCapped(res, maxBytes);
    return { ok: true, html: text, truncated, plain: /^text\/plain/i.test(type.trim()), finalUrl: String(res.url || "") };
  } catch (err) {
    return { ok: false, reason: signal?.aborted ? "aborted" : "read failed", err };
  }
}

// { ok: true, via, url, html, readable } | { ok: false, blocked, aborted?, reason, fallback }.
export async function fetchReadable(url, {
  fetch: fetchImpl = globalThis.fetch?.bind?.(globalThis),
  proxyUrl = "",
  signal = null,
  timeoutMs = WEB_FETCH_TIMEOUT_MS,
  maxBytes = WEB_FETCH_MAX_BYTES,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  AbortCtl = globalThis.AbortController,
  extract = extractReadableHtml,
} = {}) {
  const target = String(url ?? "").trim();
  const fallback = fallbackOf(target);
  const refuse = (reason, extra = {}) => ({ ok: false, blocked: true, reason, fallback, ...extra });
  if (!isProxyableUrl(target)) return refuse("not a public page");
  if (typeof fetchImpl !== "function") return refuse("no fetch");
  const ctl = typeof AbortCtl === "function" ? new AbortCtl() : null;
  const onAbort = () => { try { ctl?.abort(); } catch { /* already */ } };
  if (signal?.aborted) return refuse("aborted", { aborted: true });
  signal?.addEventListener?.("abort", onAbort, { once: true });
  const timer = setTimer(onAbort, Math.max(1, Number(timeoutMs) || WEB_FETCH_TIMEOUT_MS));
  const opts = { fetchImpl, signal: ctl?.signal || null, maxBytes: Math.max(1, Number(maxBytes) || WEB_FETCH_MAX_BYTES) };
  try {
    let got = await attempt(target, opts);
    let via = "direct";
    const proxy = cleanProxy(proxyUrl);
    if (!got.ok && got.reason !== "aborted" && !signal?.aborted && proxy && isProxyableUrl(target)) {
      const second = await attempt(`${proxy}/${target}`, opts);
      if (second.ok) { got = second; via = "proxy"; }
      else if (second.reason === "aborted") got = second;
    }
    if (!got.ok) {
      const aborted = got.reason === "aborted" || Boolean(signal?.aborted);
      return refuse(aborted && !signal?.aborted ? "timed out" : got.reason, aborted && signal?.aborted ? { aborted: true } : {});
    }
    const base = via === "direct" && got.finalUrl && isProxyableUrl(got.finalUrl) ? got.finalUrl : target;
    const escape = (text) => text.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
    const readable = got.plain
      ? extract(got.html.split(/\n\s*\n/).map((part) => `<p>${escape(part)}</p>`).join(""), base)
      : extract(got.html, base);
    return { ok: true, via, url: target, truncated: got.truncated, readable };
  } finally {
    clearTimer(timer);
    signal?.removeEventListener?.("abort", onAbort);
  }
}
