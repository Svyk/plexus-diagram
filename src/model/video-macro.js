// HEP-12: Roam's own video, audio and video-timestamp macros, read the way Roam Desktop's route-app.js reads them
// (oRb for the block macro, kRb/JNb for a timestamp, fRb for the stored time, hRb for the label). This module is the
// start-up half: a card asks it on paint, so it stays small and pure. Transcripts and the side pane live in the read
// piece (src/model/video.js, src/view/video-pane.js).

const MACRO_RE = /\{\{\s*(?:\[\[(video|youtube|audio)\]\]|(video|youtube|audio))\s*:\s*([^}]+)\}\}/i;
export const VIDEO_MACRO_RE = /\{\{\s*(?:\[\[(?:video|youtube|audio)\]\]|video|youtube|audio)\s*:\s*([^}]+)\}\}/i;
export const VIDEO_TS_RE = /\{\{(?:\[\[video-timestamp\]\]|video-timestamp):\s*(?:\(\(([^()]+)\)\)\s*)?([0-9:]+(?:\.[0-9]+)?)\s*\}\}/i;
const TS_HINT = /\{\{(?:\[\[)?video-timestamp/i;
const BARE_URL_RE = /^(https?:\/\/[^\s<>"'`]+)$/i;
const MD_LINK_RE = /^\[([^\]\n]*)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|aac|flac|opus)$/i;
const YT_ID = /^[A-Za-z0-9_-]{6,20}$/;

export const PROVIDER_LABEL = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  loom: "Loom",
  "html5-video": "Video",
  "html5-audio": "Audio",
};

// Cheap guards for paint paths: no URL parsing unless the string can hold a macro or a lone link.
export const hasVideoTimestamp = (s) => TS_HINT.test(String(s ?? ""));

function decodedPath(u) {
  let path = u.pathname || "";
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  return path;
}

// `t=90`, `t=1m30s`, `t=1h2m3s`, `start=90`, `#t=90`. 0 when there is none.
function startOf(u) {
  const raw = u.searchParams.get("t") || u.searchParams.get("start")
    || (/(?:^|[#&])t=([^&]+)/.exec(u.hash || "")?.[1] ?? "");
  if (!raw) return 0;
  const plain = /^(\d+(?:\.\d+)?)s?$/.exec(raw);
  if (plain) return Math.floor(Number(plain[1]));
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(raw);
  if (hms && (hms[1] || hms[2] || hms[3])) return (Number(hms[1]) || 0) * 3600 + (Number(hms[2]) || 0) * 60 + (Number(hms[3]) || 0);
  const clock = parseTimestampSeconds(raw);
  return clock == null ? 0 : Math.floor(clock);
}

function fileStem(path) {
  const name = String(path || "").split("/").pop() || "";
  return name.replace(/\.enc$/i, "").replace(/\.[a-z0-9]{2,5}$/i, "");
}

// { provider, url, videoId, startSeconds, isUploaded, encrypted, posterUrl, title, macro } for one URL, or null.
export function classifyVideoUrl(url, { audio = false, title = "", youtubeId = false, inMacro = false } = {}) {
  let raw = String(url ?? "").trim();
  if (!raw) return null;
  // {{[[youtube]]: dQw4w9WgXcQ}}: Roam's youtube macro also takes a bare video id.
  if (youtubeId && YT_ID.test(raw)) raw = `https://www.youtube.com/watch?v=${raw}`;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "").replace(/^music\./, "");
  const base = { url: raw, videoId: "", startSeconds: startOf(u), isUploaded: false, encrypted: false, posterUrl: "", title: String(title || "").trim() };
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
    let id = "";
    if (host === "youtu.be") id = u.pathname.split("/")[1] || "";
    else if (u.pathname === "/watch") id = u.searchParams.get("v") || "";
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
      id = m ? m[1] : "";
    }
    if (!YT_ID.test(id)) return null;
    return { ...base, provider: "youtube", videoId: id, posterUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, title: base.title || "YouTube" };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = /^\/(?:video\/)?(\d{3,})/.exec(u.pathname);
    if (!m) return null;
    return { ...base, provider: "vimeo", videoId: m[1], title: base.title || "Vimeo" };
  }
  if (host === "loom.com") {
    const m = /^\/(?:share|embed)\/([A-Za-z0-9]+)/.exec(u.pathname);
    if (!m) return null;
    return { ...base, provider: "loom", videoId: m[1], title: base.title || "Loom" };
  }
  const path = decodedPath(u);
  const encrypted = /\.enc$/i.test(path);
  const bare = path.replace(/\.enc$/i, "");
  const uploaded = host === "firebasestorage.googleapis.com" || host.endsWith(".firebasestorage.googleapis.com");
  const stem = fileStem(path);
  const hasExt = /\/[^/?#]*\.[a-z0-9]{1,8}$/i.test(bare);
  // A file uploaded to Roam has a generated name, so it is titled by kind.
  // Outside {{[[video]]}}/{{[[audio]]}}, require a video/audio extension so uploaded .docx/.xlsx/.zip/.epub links never become videos.
  if (AUDIO_EXT.test(bare) || (audio && inMacro && !VIDEO_EXT.test(bare))) {
    return { ...base, provider: "html5-audio", isUploaded: true, encrypted, title: base.title || (uploaded ? "Audio" : stem) || "Audio", uploadedToRoam: uploaded };
  }
  if (VIDEO_EXT.test(bare) || (inMacro && uploaded && !hasExt)) {
    return { ...base, provider: "html5-video", isUploaded: true, encrypted, title: base.title || (uploaded ? "Video" : stem) || "Video", uploadedToRoam: uploaded };
  }
  return null;
}

// A string that is a video: Roam's {{[[video]]: url}} / {{youtube: url}} / {{[[audio]]: url}} macro (first one wins),
// or, when `bare` is on, a lone link or a lone [title](url) to a known player or a media file.
export function parseVideoSource(str, { bare = true } = {}) {
  const text = String(str ?? "").trim();
  if (!text) return null;
  const m = MACRO_RE.exec(text);
  if (m) {
    const name = String(m[1] || m[2] || "").toLowerCase();
    const body = String(m[3] || "").trim();
    const link = /https?:\/\/[^\s}]+/.exec(body);
    const hit = classifyVideoUrl(link ? link[0] : body, { audio: name === "audio", youtubeId: name === "youtube", inMacro: true });
    if (hit) return { ...hit, macro: true, macroName: name };
    // {{[[video]]: some-host-we-do-not-know}}: still Roam's player, shown as a plain video.
    if (link) return { provider: name === "audio" ? "html5-audio" : "html5-video", url: link[0], videoId: "", startSeconds: 0, isUploaded: false, encrypted: false, posterUrl: "", title: name === "audio" ? "Audio" : "Video", macro: true, macroName: name };
    return null;
  }
  if (!bare) return null;
  const md = MD_LINK_RE.exec(text);
  if (md) {
    const hit = classifyVideoUrl(md[2], { title: md[1] });
    return hit ? { ...hit, macro: false } : null;
  }
  const one = BARE_URL_RE.exec(text);
  if (one) {
    const hit = classifyVideoUrl(one[1]);
    return hit ? { ...hit, macro: false } : null;
  }
  return null;
}

// "83", "1:23", "01:23", "1:02:03", "00:01:23.5", "[01:23]", "01:23,500" (SRT) → seconds, or null.
export function parseTimestampSeconds(raw) {
  const s = String(raw ?? "").trim().replace(/^\[|\]$/g, "").replace(",", ".");
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(s)) return null;
  const [clock, frac = ""] = s.split(".");
  const parts = clock.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length > 1 && parts.slice(1).some((n) => n >= 60)) return null;
  let sec = 0;
  for (const n of parts) sec = sec * 60 + n;
  return frac ? sec + Number(`0.${frac}`) : sec;
}

const pad = (n) => String(n).padStart(2, "0");

// HH:MM:SS, the stored form (Roam's fRb: toISOString().slice(11, 19) under a day; hours keep counting past it).
export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (total < 86400) return new Date(total * 1000).toISOString().slice(11, 19);
  const h = Math.floor(total / 3600);
  return `${h}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

// The label Roam shows (hRb): no leading 00: hour under an hour, no leading zero.
export function formatDisplayTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatRoamTimestamp(videoUid, seconds) {
  const uid = String(videoUid ?? "").trim();
  return uid ? `{{[[video-timestamp]]: ((${uid})) ${formatClock(seconds)}}}` : `{{[[video-timestamp]]: ${formatClock(seconds)}}}`;
}

// { videoUid, seconds, displayTime, raw, rest, index } for the first video-timestamp macro in a string, or null.
export function parseVideoTimestamp(str) {
  const text = String(str ?? "");
  if (!TS_HINT.test(text)) return null;
  const m = VIDEO_TS_RE.exec(text);
  if (!m) return null;
  const seconds = parseTimestampSeconds(m[2]);
  if (seconds == null) return null;
  const rest = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
  return { videoUid: String(m[1] || "").trim(), seconds, displayTime: formatDisplayTime(seconds), raw: m[0], rest, index: m.index };
}

// A plain timestamp at the start of a line: "1:23 text", "[01:23] text", "00:01:23 - text". Needs a colon, so a
// line that starts with a number is not a timestamp.
const PLAIN_TS_RE = /^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\]?(?:\s*[-–—:|]\s*|\s+|$)/;
export function parsePlainTimestamp(str) {
  const m = PLAIN_TS_RE.exec(String(str ?? ""));
  if (!m) return null;
  const seconds = parseTimestampSeconds(m[1]);
  if (seconds == null) return null;
  return { seconds, displayTime: formatDisplayTime(seconds), rest: String(str).slice(m[0].length).trim() };
}

const kidsOf = (node) => (Array.isArray(node?.children) ? node.children : Array.isArray(node?.[":block/children"]) ? node[":block/children"] : []);
const stringOf = (node) => String(node?.string ?? node?.[":block/string"] ?? "");
export const isTranscriptHeading = (s) => /^\s*(?:#+\s*)?(?:\*\*)?transcript(?:\*\*)?\s*:{0,2}\s*$/i.test(String(s ?? ""));

// How many timestamped lines a card would list: direct children, and the children of a "Transcript" child.
export function countTimestampBlocks(children) {
  let n = 0;
  for (const node of Array.isArray(children) ? children : []) {
    const s = stringOf(node);
    if (isTranscriptHeading(s)) {
      for (const k of kidsOf(node)) if (hasVideoTimestamp(stringOf(k)) || parsePlainTimestamp(stringOf(k))) n += 1;
    } else if (hasVideoTimestamp(s) || parsePlainTimestamp(s)) n += 1;
  }
  return n;
}
