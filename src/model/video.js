// HEP-12: video and YouTube cards. The pure half of the video side pane: transcript lines from a video block's
// children, captions and pasted transcripts (YouTube timedtext XML / JSON3, WebVTT, SRT, plain "1:23 text"), the
// write plans (always run by a click, never on open), and the player postMessage protocol. Rides in the read piece.
// The macro readers a card needs on paint are in ./video-macro.js (start-up code).
import {
  countTimestampBlocks,
  formatClock,
  formatDisplayTime,
  formatRoamTimestamp,
  hasVideoTimestamp,
  isTranscriptHeading,
  parsePlainTimestamp,
  parseTimestampSeconds,
  parseVideoSource,
  parseVideoTimestamp,
  PROVIDER_LABEL,
} from "./video-macro.js";
import { roamSafe } from "./web-card.js";

export {
  countTimestampBlocks,
  formatClock,
  formatDisplayTime,
  formatRoamTimestamp,
  hasVideoTimestamp,
  isTranscriptHeading,
  parsePlainTimestamp,
  parseTimestampSeconds,
  parseVideoSource,
  parseVideoTimestamp,
  PROVIDER_LABEL,
};

export const TRANSCRIPT_CAP = 45;
export const TIMESTAMP_CARD_W = 280;
export const TIMESTAMP_CARD_H = 80;

const kidsOf = (node) => (Array.isArray(node?.children) ? node.children : Array.isArray(node?.[":block/children"]) ? node[":block/children"] : []);
const stringOf = (node) => String(node?.string ?? node?.[":block/string"] ?? "");
const uidOf = (node) => String(node?.uid ?? node?.[":block/uid"] ?? "");
const cleanText = (s) => String(s ?? "").replace(/^\s*[-–—:|]\s*/, "").replace(/\s+/g, " ").trim();

function lineOf(node, videoUid) {
  const string = stringOf(node);
  const uid = uidOf(node);
  const native = parseVideoTimestamp(string);
  if (native) {
    if (native.videoUid && videoUid && native.videoUid !== videoUid) return null;
    return { uid, seconds: native.seconds, displayTime: native.displayTime, text: cleanText(native.rest), targetUid: native.videoUid || videoUid || "", raw: string, native: true };
  }
  const plain = parsePlainTimestamp(string);
  if (plain) return { uid, seconds: plain.seconds, displayTime: plain.displayTime, text: cleanText(plain.rest), targetUid: videoUid || "", raw: string, native: false };
  return null;
}

// Timestamped lines under a video block, in outline order: its children and the children of a "Transcript" child.
// `refs` (blocks elsewhere that hold {{[[video-timestamp]]: ((videoUid)) …}}) follow, without repeats.
export function extractTranscriptLines(children, videoUid = "", { refs = [] } = {}) {
  const out = [];
  const seen = new Set();
  const push = (line) => {
    if (!line || (line.uid && seen.has(line.uid))) return;
    if (line.uid) seen.add(line.uid);
    out.push(line);
  };
  for (const node of Array.isArray(children) ? children : []) {
    if (isTranscriptHeading(stringOf(node))) {
      for (const k of kidsOf(node)) {
        const line = lineOf(k, videoUid);
        if (line) push({ ...line, transcript: true, parentUid: uidOf(node) });
      }
      continue;
    }
    push(lineOf(node, videoUid));
  }
  for (const ref of Array.isArray(refs) ? refs : []) {
    const hit = parseVideoTimestamp(stringOf(ref));
    if (!hit || (videoUid && hit.videoUid !== videoUid)) continue;
    push({ uid: uidOf(ref), seconds: hit.seconds, displayTime: hit.displayTime, text: cleanText(hit.rest), targetUid: hit.videoUid, raw: stringOf(ref), native: true, elsewhere: true, pageTitle: String(ref?.pageTitle || "") });
  }
  return out;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
function decodeEntities(s) {
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}
const stripTags = (s) => String(s ?? "").replace(/<[^>]*>/g, "");

// Drops empty cues and a cue that repeats the one before it (rolling auto-captions).
function tidy(lines) {
  const out = [];
  for (const line of lines) {
    const text = String(line.text || "").replace(/\s+/g, " ").trim();
    if (!text || !Number.isFinite(line.seconds)) continue;
    if (out.length && out[out.length - 1].text === text) continue;
    out.push({ seconds: Math.max(0, line.seconds), text });
  }
  return out;
}

// YouTube captions: timedtext XML (<text start dur>, or format 3 <p t d>) or JSON3 ({ events: [{ tStartMs, segs }] }).
export function parseCaptionsXml(input) {
  const text = String(input ?? "").trim();
  if (!text) return [];
  if (text.startsWith("{")) {
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    const events = Array.isArray(json?.events) ? json.events : [];
    return tidy(events.filter((ev) => Array.isArray(ev?.segs)).map((ev) => ({
      seconds: Number(ev.tStartMs) / 1000,
      text: ev.segs.map((seg) => String(seg?.utf8 ?? "")).join(""),
    })));
  }
  const out = [];
  for (const m of text.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const start = /\bstart="([\d.]+)"/.exec(m[1]);
    if (start) out.push({ seconds: Number(start[1]), text: decodeEntities(stripTags(decodeEntities(m[2]))) });
  }
  if (!out.length) {
    for (const m of text.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
      const t = /\bt="(\d+)"/.exec(m[1]);
      if (t) out.push({ seconds: Number(t[1]) / 1000, text: decodeEntities(stripTags(m[2])) });
    }
  }
  return tidy(out);
}

const CUE_RE = /^\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)/;

// WebVTT, SRT, or plain lines ("1:23 text", "[01:23] text", or YouTube's "0:05" line then the text line).
export function parseVttOrSrt(input) {
  const text = String(input ?? "").replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  if (!text.trim()) return [];
  const rows = text.split("\n");
  if (rows.some((row) => CUE_RE.test(row))) {
    const out = [];
    let cue = null;
    const close = () => { if (cue) out.push(cue); cue = null; };
    for (const row of rows) {
      const m = CUE_RE.exec(row);
      if (m) {
        close();
        cue = { seconds: parseTimestampSeconds(m[1]) ?? NaN, text: "" };
        continue;
      }
      if (!row.trim()) { close(); continue; }
      if (cue) cue.text = `${cue.text} ${decodeEntities(stripTags(row))}`.trim();
    }
    close();
    return tidy(out);
  }
  const out = [];
  let open = null;
  for (const row of rows) {
    const line = row.trim();
    if (!line) continue;
    const hit = parsePlainTimestamp(line);
    if (hit) {
      open = { seconds: hit.seconds, text: hit.rest };
      out.push(open);
    } else if (open) {
      open.text = `${open.text} ${line}`.trim();
    }
  }
  return tidy(out);
}

// The writes "Get transcript" or "Paste transcript" makes, as one plan: a folded "Transcript" child of the video
// block and one Roam-native timestamp line per cue. Past `cap` lines, neighbouring cues share a line so nothing is
// dropped and the write count stays bounded (one undo step either way).
export function planTranscriptWrites({ videoUid, lines, cap = TRANSCRIPT_CAP, heading = "Transcript" } = {}) {
  const uid = String(videoUid ?? "").trim();
  if (!uid) return null;
  const list = tidy(Array.isArray(lines) ? lines : []).sort((a, b) => a.seconds - b.seconds);
  if (!list.length) return null;
  const max = Math.max(1, Math.floor(Number(cap) || TRANSCRIPT_CAP));
  const per = Math.ceil(list.length / max);
  const groups = [];
  for (let i = 0; i < list.length; i += per) groups.push(list.slice(i, i + per));
  const children = groups.map((group) => ({
    seconds: group[0].seconds,
    string: `${formatRoamTimestamp(uid, group[0].seconds)} ${roamSafe(group.map((l) => l.text).join(" "))}`.trim(),
  }));
  return {
    parentUid: uid,
    parent: { string: heading, open: false },
    children,
    total: list.length,
    merged: per > 1,
    writes: 1 + children.length,
  };
}

// The child block "Insert timestamp" writes: Roam's own form, so Roam's scrubber dots and sidebar list it too.
export function planTimestampInsert({ videoUid, seconds, text = "" } = {}) {
  const uid = String(videoUid ?? "").trim();
  if (!uid) return null;
  const note = roamSafe(String(text ?? "").replace(/\s+/g, " ").trim());
  return { parentUid: uid, order: "last", string: `${formatRoamTimestamp(uid, seconds)} ${note}` };
}

// A board card for one timestamp: a ((ref)) to the line when it is a block already, otherwise a new card holding
// the native macro and the text.
export function planTimestampCard({ videoUid, seconds, text = "", x = 0, y = 0, lineUid = "" } = {}) {
  const px = Number.isFinite(Number(x)) ? Number(x) : 0;
  const py = Number.isFinite(Number(y)) ? Number(y) : 0;
  const ref = String(lineUid ?? "").trim();
  if (ref) return { string: `((${ref}))`, x: px, y: py, w: TIMESTAMP_CARD_W, h: TIMESTAMP_CARD_H };
  const uid = String(videoUid ?? "").trim();
  if (!uid || !Number.isFinite(Number(seconds))) return null;
  const note = roamSafe(String(text ?? "").replace(/\s+/g, " ").trim());
  return { string: `${formatRoamTimestamp(uid, seconds)}${note ? ` ${note}` : ""}`, x: px, y: py, w: TIMESTAMP_CARD_W, h: TIMESTAMP_CARD_H };
}

// ---- players

const whole = (n) => Math.max(0, Math.floor(Number(n) || 0));

export function youtubeEmbedUrl(videoId, { start = 0, origin = "", nocookie = true } = {}) {
  const host = nocookie ? "https://www.youtube-nocookie.com" : "https://www.youtube.com";
  const q = new URLSearchParams({ enablejsapi: "1", rel: "0", playsinline: "1" });
  if (whole(start) > 0) q.set("start", String(whole(start)));
  if (origin) q.set("origin", origin);
  return `${host}/embed/${encodeURIComponent(String(videoId || ""))}?${q.toString()}`;
}

export function vimeoEmbedUrl(videoId, { start = 0 } = {}) {
  const t = whole(start);
  return `https://player.vimeo.com/video/${encodeURIComponent(String(videoId || ""))}?api=1${t ? `#t=${t}s` : ""}`;
}

export function loomEmbedUrl(videoId, { start = 0 } = {}) {
  const t = whole(start);
  return `https://www.loom.com/embed/${encodeURIComponent(String(videoId || ""))}${t ? `?t=${t}` : ""}`;
}

export function embedUrlFor(source, { start = 0, origin = "" } = {}) {
  if (!source) return "";
  if (source.provider === "youtube") return youtubeEmbedUrl(source.videoId, { start, origin });
  if (source.provider === "vimeo") return vimeoEmbedUrl(source.videoId, { start });
  if (source.provider === "loom") return loomEmbedUrl(source.videoId, { start });
  return "";
}

// The iframe API messages: YouTube's widget protocol and Vimeo's player.js protocol, as the strings postMessage sends.
export const youtubeCommand = (func, args = []) => JSON.stringify({ event: "command", func, args });
export const youtubeListening = (id = 1) => JSON.stringify({ event: "listening", id, channel: "widget" });
export function seekMessages(provider, seconds, { play = true } = {}) {
  const t = Math.max(0, Number(seconds) || 0);
  if (provider === "youtube") return [youtubeCommand("seekTo", [t, true]), ...(play ? [youtubeCommand("playVideo")] : [])];
  if (provider === "vimeo") return [JSON.stringify({ method: "setCurrentTime", value: t }), ...(play ? [JSON.stringify({ method: "play" })] : [])];
  return [];
}
export function listenMessages(provider) {
  if (provider === "youtube") return [youtubeListening()];
  if (provider === "vimeo") return [JSON.stringify({ method: "addEventListener", value: "timeupdate" })];
  return [];
}

// The playing time from a player's message: YouTube infoDelivery / initialDelivery, Vimeo timeupdate. null otherwise.
export function readPlayerMessage(data) {
  let msg = data;
  if (typeof msg === "string") {
    if (!msg.startsWith("{")) return null;
    try { msg = JSON.parse(msg); } catch { return null; }
  }
  if (!msg || typeof msg !== "object") return null;
  if ((msg.event === "infoDelivery" || msg.event === "initialDelivery") && msg.info && typeof msg.info === "object") {
    const t = Number(msg.info.currentTime);
    const state = Number(msg.info.playerState);
    return { provider: "youtube", currentTime: Number.isFinite(t) ? t : null, playing: state === 1 };
  }
  if (msg.event === "onReady") return { provider: "youtube", currentTime: null, ready: true };
  if (msg.event === "timeupdate" && msg.data && typeof msg.data === "object") {
    const t = Number(msg.data.seconds);
    return { provider: "vimeo", currentTime: Number.isFinite(t) ? t : null };
  }
  if (msg.event === "ready" && msg.player_id !== undefined) return { provider: "vimeo", currentTime: null, ready: true };
  return null;
}

// ---- YouTube captions (on a click only)

export const youtubeWatchUrl = (videoId) => `https://www.youtube.com/watch?v=${encodeURIComponent(String(videoId || ""))}`;

// The captionTracks array in a watch page's player response, or [].
export function captionTracksFromWatchHtml(html) {
  const text = String(html ?? "");
  const at = text.indexOf("\"captionTracks\":");
  if (at < 0) return [];
  const open = text.indexOf("[", at);
  if (open < 0) return [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
      continue;
    }
    if (ch === "\"") inStr = true;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        try {
          const list = JSON.parse(text.slice(open, i + 1));
          return Array.isArray(list) ? list.filter((t) => typeof t?.baseUrl === "string").map((t) => ({
            baseUrl: t.baseUrl,
            languageCode: String(t.languageCode || ""),
            kind: String(t.kind || ""),
            name: String(t.name?.simpleText || t.name?.runs?.[0]?.text || ""),
          })) : [];
        } catch { return []; }
      }
    }
  }
  return [];
}

// Made captions in the preferred language, then automatic ones, then any.
export function pickCaptionTrack(tracks, lang = "en") {
  const list = Array.isArray(tracks) ? tracks : [];
  const want = String(lang || "en").toLowerCase().split("-")[0];
  const inLang = (t) => String(t.languageCode || "").toLowerCase().split("-")[0] === want;
  return list.find((t) => inLang(t) && t.kind !== "asr") || list.find(inLang) || list.find((t) => t.kind !== "asr") || list[0] || null;
}

export function captionsJsonUrl(track) {
  const base = String(track?.baseUrl || "");
  if (!base) return "";
  return /[?&]fmt=/.test(base) ? base.replace(/([?&])fmt=[^&]*/, "$1fmt=json3") : `${base}${base.includes("?") ? "&" : "?"}fmt=json3`;
}
