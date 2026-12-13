// HEP-12 (R11 W3-A): video and YouTube cards, Roam-native timestamps, the video side pane.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import {
  captionsJsonUrl,
  captionTracksFromWatchHtml,
  countTimestampBlocks,
  extractTranscriptLines,
  formatClock,
  formatDisplayTime,
  formatRoamTimestamp,
  parseCaptionsXml,
  parsePlainTimestamp,
  parseTimestampSeconds,
  parseVideoSource,
  parseVideoTimestamp,
  parseVttOrSrt,
  pickCaptionTrack,
  planTimestampCard,
  planTimestampInsert,
  planTranscriptWrites,
  readPlayerMessage,
  seekMessages,
  youtubeEmbedUrl,
} from "../src/model/video.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createVideoPane } from "../src/view/video-pane.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { buildMenu } from "../src/view/menu-model.js";
import { PIECES } from "../scripts/pieces.mjs";
import { createDomStub } from "./fixtures/dom-stub.js";

const FB = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fsvy%2F-AbC12.mp4?alt=media&token=tok";

// ---------------------------------------------------------------- macros

test("Roam's video macro: YouTube watch / shorts / youtu.be / id, Vimeo, Loom", () => {
  const w = parseVideoSource("{{[[video]]: https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90}}");
  assert.equal(w.provider, "youtube");
  assert.equal(w.videoId, "dQw4w9WgXcQ");
  assert.equal(w.startSeconds, 90);
  assert.equal(w.posterUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(w.isUploaded, false);
  assert.equal(parseVideoSource("{{youtube: https://youtu.be/dQw4w9WgXcQ?t=1m5s}}").startSeconds, 65);
  assert.equal(parseVideoSource("{{[[youtube]]: https://www.youtube.com/shorts/abcdefghijk}}").videoId, "abcdefghijk");
  assert.equal(parseVideoSource("{{[[youtube]]: dQw4w9WgXcQ}}").videoId, "dQw4w9WgXcQ");
  assert.equal(parseVideoSource("{{video:https://m.youtube.com/watch?v=dQw4w9WgXcQ#t=12}}").startSeconds, 12);
  const v = parseVideoSource("{{[[video]]: https://vimeo.com/123456789}}");
  assert.equal(v.provider, "vimeo");
  assert.equal(v.videoId, "123456789");
  const l = parseVideoSource("{{[[video]]: https://www.loom.com/share/0a1b2c3d4e}}");
  assert.equal(l.provider, "loom");
  assert.equal(l.videoId, "0a1b2c3d4e");
  assert.equal(parseVideoSource("{{[[video]]: https://www.loom.com/embed/ffee00}}").videoId, "ffee00");
});

test("user-uploaded Roam videos and audio, encrypted ones, and plain media links", () => {
  const up = parseVideoSource(`{{[[video]]: ${FB}}}`);
  assert.equal(up.provider, "html5-video");
  assert.equal(up.isUploaded, true);
  assert.equal(up.encrypted, false);
  assert.equal(up.url, FB);
  for (const ext of ["webm", "mov", "m4v", "ogv"]) {
    assert.equal(parseVideoSource(`{{[[video]]: https://cdn.example/a.${ext}}}`).provider, "html5-video", ext);
  }
  const enc = parseVideoSource("{{[[video]]: https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fx.mp4.enc?alt=media}}");
  assert.equal(enc.encrypted, true);
  assert.equal(enc.provider, "html5-video");
  for (const ext of ["mp3", "m4a", "wav", "ogg"]) {
    assert.equal(parseVideoSource(`{{[[audio]]: https://cdn.example/a.${ext}}}`).provider, "html5-audio", ext);
  }
  assert.equal(parseVideoSource("{{audio: https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fvoice?alt=media}}").provider, "html5-audio");
  assert.equal(parseVideoSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ").provider, "youtube");
  const md = parseVideoSource("[My talk](https://cdn.example/talk.webm)");
  assert.equal(md.provider, "html5-video");
  assert.equal(md.title, "My talk");
  assert.equal(parseVideoSource("https://example.com/page"), null);
  assert.equal(parseVideoSource("see https://www.youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseVideoSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { bare: false }), null);
  assert.equal(parseVideoSource("a note"), null);
});

test("{{[[video-timestamp]]}}: parse, write and label match Roam (fRb / hRb)", () => {
  for (const s of [0, 1, 59, 60, 83, 3599, 3600, 3723, 86399]) {
    assert.equal(formatClock(s), new Date(s * 1000).toISOString().slice(11, 19), String(s));
  }
  assert.equal(formatClock(12.9), "00:00:12");
  assert.equal(formatClock(-4), "00:00:00");
  assert.equal(formatClock(90000), "25:00:00");
  assert.equal(formatDisplayTime(83), "1:23");
  assert.equal(formatDisplayTime(725), "12:05");
  assert.equal(formatDisplayTime(3912), "1:05:12");
  assert.equal(formatRoamTimestamp("vid123abc", 83), "{{[[video-timestamp]]: ((vid123abc)) 00:01:23}}");
  const hit = parseVideoTimestamp("{{[[video-timestamp]]: ((vid123abc)) 00:01:23}} the key bit");
  assert.deepEqual({ uid: hit.videoUid, s: hit.seconds, d: hit.displayTime, rest: hit.rest }, { uid: "vid123abc", s: 83, d: "1:23", rest: "the key bit" });
  assert.equal(parseVideoTimestamp("{{video-timestamp: 1:02:03.5}}").seconds, 3723.5);
  assert.equal(parseVideoTimestamp("{{video-timestamp: 1:02:03.5}}").videoUid, "");
  assert.equal(parseVideoTimestamp("no macro"), null);
  const round = parseVideoTimestamp(formatRoamTimestamp("abc", 3912));
  assert.equal(round.seconds, 3912);
  assert.equal(parseTimestampSeconds("[01:23]"), 83);
  assert.equal(parseTimestampSeconds("00:00:01,500"), 1.5);
  assert.equal(parseTimestampSeconds("1:75"), null);
  assert.equal(parsePlainTimestamp("01:23 - hello").rest, "hello");
  assert.equal(parsePlainTimestamp("12 apples"), null);
});

test("transcripts: WebVTT, SRT, plain lines, YouTube timedtext XML and JSON3", () => {
  assert.deepEqual(parseVttOrSrt("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello <b>there</b>\n\n00:01:05.500 --> 00:01:07.000\nNext\n\n00:01:07.000 --> 00:01:08.000\nNext"),
    [{ seconds: 1, text: "Hello there" }, { seconds: 65.5, text: "Next" }]);
  assert.deepEqual(parseVttOrSrt("1\r\n00:00:01,000 --> 00:00:03,000\r\nSrt one\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nSrt &amp; two"),
    [{ seconds: 1, text: "Srt one" }, { seconds: 4, text: "Srt & two" }]);
  assert.deepEqual(parseVttOrSrt("0:00\nIntro\ncontinued\n0:15 More\n[01:02] bracket"),
    [{ seconds: 0, text: "Intro continued" }, { seconds: 15, text: "More" }, { seconds: 62, text: "bracket" }]);
  assert.deepEqual(parseCaptionsXml("<transcript><text start=\"1.5\" dur=\"2\">Hi &amp;#39;you&amp;#39;</text><text start=\"4\">ok</text></transcript>"),
    [{ seconds: 1.5, text: "Hi 'you'" }, { seconds: 4, text: "ok" }]);
  assert.deepEqual(parseCaptionsXml(JSON.stringify({ events: [{ tStartMs: 0 }, { tStartMs: 1200, segs: [{ utf8: "a " }, { utf8: "b" }] }] })),
    [{ seconds: 1.2, text: "a b" }]);
  const html = 'x"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=ID\\u0026lang=en","languageCode":"en","kind":"asr"},{"baseUrl":"https://www.youtube.com/api/timedtext?v=ID\\u0026lang=en&fmt=srv3","languageCode":"en"}],"audioTracks":[]';
  const tracks = captionTracksFromWatchHtml(html);
  assert.equal(tracks.length, 2);
  const pick = pickCaptionTrack(tracks, "en-US");
  assert.equal(pick.kind, "");
  assert.equal(captionsJsonUrl(pick), "https://www.youtube.com/api/timedtext?v=ID&lang=en&fmt=json3");
  assert.equal(captionsJsonUrl(tracks[0]), "https://www.youtube.com/api/timedtext?v=ID&lang=en&fmt=json3");
  assert.deepEqual(captionTracksFromWatchHtml("<html>no captions</html>"), []);
});

test("transcript lines: children, a Transcript child, refs elsewhere; other videos' timestamps are skipped", () => {
  const kids = [
    { uid: "c1", string: "{{[[video-timestamp]]: ((vid)) 00:00:10}} first" },
    { uid: "c2", string: "plain note" },
    { uid: "c3", string: "1:30 a plain timestamp" },
    { uid: "c4", string: "{{[[video-timestamp]]: ((other)) 00:00:20}} not mine" },
    { uid: "tr", string: "Transcript", children: [{ uid: "t1", string: "{{[[video-timestamp]]: ((vid)) 00:00:02}} hello" }] },
  ];
  const refs = [
    { uid: "r1", string: "{{[[video-timestamp]]: ((vid)) 00:02:00}} from my notes", pageTitle: "Notes" },
    { uid: "c1", string: "{{[[video-timestamp]]: ((vid)) 00:00:10}} first" },
    { uid: "r2", string: "mentions ((vid))" },
  ];
  const lines = extractTranscriptLines(kids, "vid", { refs });
  assert.deepEqual(lines.map((l) => [l.uid, l.seconds, l.text]), [["c1", 10, "first"], ["c3", 90, "a plain timestamp"], ["t1", 2, "hello"], ["r1", 120, "from my notes"]]);
  assert.equal(lines[0].targetUid, "vid");
  assert.equal(lines[2].transcript, true);
  assert.equal(lines[3].elsewhere, true);
  assert.equal(countTimestampBlocks(kids), 4);
});

test("planTranscriptWrites: one folded Transcript and native lines, merged past the cap", () => {
  const plan = planTranscriptWrites({ videoUid: "vid", lines: [{ seconds: 5, text: "b" }, { seconds: 1, text: "a" }] });
  assert.deepEqual(plan.parent, { string: "Transcript", open: false });
  assert.deepEqual(plan.children.map((c) => c.string), ["{{[[video-timestamp]]: ((vid)) 00:00:01}} a", "{{[[video-timestamp]]: ((vid)) 00:00:05}} b"]);
  assert.equal(plan.writes, 3);
  const many = Array.from({ length: 100 }, (_, i) => ({ seconds: i * 2, text: `w${i}` }));
  const big = planTranscriptWrites({ videoUid: "vid", lines: many, cap: 45 });
  assert.ok(big.children.length <= 45);
  assert.equal(big.merged, true);
  assert.equal(big.total, 100);
  assert.match(big.children[0].string, /^\{\{\[\[video-timestamp\]\]: \(\(vid\)\) 00:00:00\}\} w0 w1 w2$/);
  assert.equal(planTranscriptWrites({ videoUid: "vid", lines: [] }), null);
  assert.equal(planTranscriptWrites({ videoUid: "", lines: many }), null);
  assert.equal(planTimestampInsert({ videoUid: "vid", seconds: 83 }).string, "{{[[video-timestamp]]: ((vid)) 00:01:23}} ");
  assert.equal(planTimestampInsert({ videoUid: "vid", seconds: 83, text: " key  point " }).string, "{{[[video-timestamp]]: ((vid)) 00:01:23}} key point");
  assert.deepEqual(planTimestampCard({ videoUid: "vid", seconds: 1, lineUid: "line1", x: 10, y: 20 }), { string: "((line1))", x: 10, y: 20, w: 280, h: 80 });
  assert.equal(planTimestampCard({ videoUid: "vid", seconds: 61, text: "x" }).string, "{{[[video-timestamp]]: ((vid)) 00:01:01}} x");
});

test("player protocol: YouTube embed URL, seekTo + playVideo, infoDelivery and Vimeo timeupdate", () => {
  const url = youtubeEmbedUrl("dQw4w9WgXcQ", { start: 42 });
  assert.match(url, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  assert.match(url, /enablejsapi=1/);
  assert.match(url, /rel=0/);
  assert.match(url, /start=42/);
  assert.deepEqual(seekMessages("youtube", 12.5).map((m) => JSON.parse(m)), [
    { event: "command", func: "seekTo", args: [12.5, true] },
    { event: "command", func: "playVideo", args: [] },
  ]);
  assert.equal(readPlayerMessage('{"event":"infoDelivery","info":{"currentTime":7.5,"playerState":1}}').currentTime, 7.5);
  assert.equal(readPlayerMessage({ event: "timeupdate", data: { seconds: 3 } }).currentTime, 3);
  assert.equal(readPlayerMessage("not json"), null);
});

// ---------------------------------------------------------------- the pane

function paneFixture({ string, kids = [], refs = [], fetchText = null, getFile = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const writes = [];
  const groups = [];
  const toasts = [];
  const placed = [];
  const blocks = new Map([["vid", string]]);
  let n = 0;
  const host = {
    blockString: (uid) => blocks.get(uid) ?? null,
    pullTree: (uid) => (uid === "vid" ? kids : []),
    linkedRefs: () => refs,
    async createBlock(args) { n += 1; const uid = `new${n}`; writes.push({ ...args, uid }); return uid; },
    async group(fn, label) { groups.push(label); return fn(); },
    getFile,
  };
  const urlLog = { made: [], revoked: [] };
  const urls = { createObjectURL: (b) => { const u = `blob:local/${urlLog.made.length + 1}`; urlLog.made.push(b); return u; }, revokeObjectURL: (u) => urlLog.revoked.push(u) };
  const base = stub.listenerCount();
  const pane = createVideoPane({ doc, root, host, toast: (m) => toasts.push(m), fetchText, urls, onPlace: (line, ctx) => { placed.push({ line, ctx }); return "card"; } });
  return { stub, restore, doc, root, pane, writes, groups, toasts, placed, urlLog, base, kids };
}
const tick = () => new Promise((r) => setImmediate(r));

test("pane: opening a YouTube video mounts one iframe and writes nothing, fetches nothing", async (t) => {
  let fetched = 0;
  const f = paneFixture({ string: "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}", kids: [{ uid: "c1", string: "{{[[video-timestamp]]: ((vid)) 00:00:10}} first" }], fetchText: async () => { fetched += 1; return ""; } });
  t.after(f.restore);
  assert.equal(f.root.querySelector(".pxd-video"), null, "nothing exists before Play");
  assert.equal(f.pane.open({ videoUid: "vid", source: "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}", cardUid: "card1" }), true);
  await tick();
  assert.equal(f.writes.length, 0);
  assert.equal(fetched, 0);
  assert.equal(f.root.querySelectorAll("iframe").length, 1);
  assert.match(f.root.querySelector("iframe").getAttribute("src"), /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?enablejsapi=1/);
  assert.ok(f.root.classList.contains("pxd-root--video"));
  assert.equal(f.root.querySelector(".pxd-video__pill").textContent, "YouTube");
  assert.equal(f.root.querySelectorAll(".pxd-video__row").length, 1);
  for (const b of f.root.querySelectorAll(".pxd-video button")) {
    assert.equal(b.hasAttribute("title"), false);
    const tip = b.getAttribute("data-tip");
    assert.ok(tip && TIP_TEXT[tip], `${b.className} has a registered tip`);
  }
});

test("pane: YouTube seek goes by postMessage once the player talks, and reloads at start= before", async (t) => {
  const string = "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}";
  const f = paneFixture({ string, kids: [{ uid: "c1", string: "{{[[video-timestamp]]: ((vid)) 00:01:23}} here" }] });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  const frame = f.pane.player();
  const posted = [];
  const win = { postMessage: (m, origin) => posted.push({ m: JSON.parse(m), origin }) };
  frame.contentWindow = win;
  // Before the player answers: a click reloads the iframe at that second.
  f.root.querySelector(".pxd-video__row .pxd-video__time").click();
  const reloaded = f.pane.player();
  assert.notEqual(reloaded, frame);
  assert.match(reloaded.getAttribute("src"), /start=83/);
  assert.match(reloaded.getAttribute("src"), /autoplay=1/);
  reloaded.contentWindow = win;
  reloaded.dispatchEvent({ type: "load" });
  assert.deepEqual(posted.at(-1).m, { event: "listening", id: 1, channel: "widget" });
  f.stub.dispatch(f.stub.window, "message", { data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 90 } }), source: win });
  assert.equal(f.pane.currentTime(), 90);
  assert.ok(f.root.querySelector(".pxd-video__row").classList.contains("pxd-video__row--active"));
  f.pane.seek(30);
  assert.deepEqual(posted.slice(-2).map((p) => p.m.func), ["seekTo", "playVideo"]);
  assert.deepEqual(posted.at(-2).m.args, [30, true]);
  assert.equal(posted.at(-1).origin, "https://www.youtube-nocookie.com");
  assert.equal(f.pane.player(), reloaded, "no reload once it is ready");
  // A message from another frame is ignored.
  f.stub.dispatch(f.stub.window, "message", { data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 5 } }), source: {} });
  assert.equal(f.pane.currentTime(), 30);
});

test("pane: an uploaded Roam video is a native <video>; a line click sets currentTime and plays", async (t) => {
  const string = `{{[[video]]: ${FB}}}`;
  const f = paneFixture({ string, kids: [{ uid: "c1", string: "0:42 the demo" }] });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  const media = f.pane.player();
  assert.equal(media.tagName, "VIDEO");
  assert.equal(media.getAttribute("src"), FB);
  assert.equal(media.getAttribute("preload"), "metadata");
  assert.equal(f.root.querySelectorAll("iframe").length, 0);
  let played = 0;
  media.play = () => { played += 1; return Promise.resolve(); };
  f.root.querySelector(".pxd-video__row").click();
  assert.equal(media.currentTime, 42);
  assert.equal(played, 1);
  assert.equal(f.root.querySelector(".pxd-video__pill").textContent, "Video");
});

test("pane: an encrypted .enc upload plays from a blob URL that is revoked on close", async (t) => {
  const url = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fclip.mp4.enc?alt=media";
  const string = `{{[[video]]: ${url}}}`;
  const asked = [];
  const f = paneFixture({ string, getFile: async (u) => { asked.push(u); return { size: 3 }; } });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  await tick();
  assert.deepEqual(asked, [url]);
  assert.equal(f.pane.player().getAttribute("src"), "blob:local/1");
  f.pane.close();
  assert.deepEqual(f.urlLog.revoked, ["blob:local/1"]);
  assert.equal(f.root.querySelector(".pxd-video"), null);
  assert.equal(f.root.classList.contains("pxd-root--video"), false);
});

test("pane: Insert timestamp writes Roam's native child in one undo group, with the typed note", async (t) => {
  const string = `{{[[video]]: ${FB}}}`;
  const f = paneFixture({ string });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  f.pane.player().currentTime = 83.7;
  f.root.querySelector(".pxd-video__note").value = "great point";
  f.root.querySelector(".pxd-video__insert").click();
  await tick();
  assert.deepEqual(f.groups, ["Video timestamp"]);
  assert.equal(f.writes.length, 1);
  assert.deepEqual({ p: f.writes[0].parentUid, s: f.writes[0].string }, { p: "vid", s: "{{[[video-timestamp]]: ((vid)) 00:01:23}} great point" });
  assert.equal(f.root.querySelector(".pxd-video__note").value, "");
  assert.equal(f.root.querySelectorAll(".pxd-video__row").length, 1, "the new line shows at once");
});

test("pane: Get transcript runs only on click, writes one folded Transcript group; blocked fetch offers paste", async (t) => {
  const string = "{{[[video]]: https://www.youtube.com/watch?v=dQw4w9WgXcQ}}";
  const calls = [];
  const fetchText = async (url) => {
    calls.push(url);
    if (url.includes("/watch")) return '"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ\\u0026lang=en","languageCode":"en"}]';
    return JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: "hello" }] }, { tStartMs: 2500, segs: [{ utf8: "world" }] }] });
  };
  const f = paneFixture({ string, fetchText });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  await tick();
  assert.equal(calls.length, 0, "never on open");
  f.root.querySelector(".pxd-video__transcript").click();
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(calls.length, 2);
  assert.deepEqual(f.groups, ["Video transcript"]);
  assert.deepEqual(f.writes.map((w) => [w.parentUid, w.string, w.open]), [
    ["vid", "Transcript", false],
    ["new1", "{{[[video-timestamp]]: ((vid)) 00:00:00}} hello", undefined],
    ["new1", "{{[[video-timestamp]]: ((vid)) 00:00:02}} world", undefined],
  ]);

  const g = paneFixture({ string, fetchText: async () => { throw new Error("cors"); } });
  t.after(g.restore);
  g.pane.open({ videoUid: "vid", source: string });
  g.root.querySelector(".pxd-video__transcript").click();
  for (let i = 0; i < 4; i += 1) await tick();
  assert.equal(g.writes.length, 0);
  assert.equal(g.root.querySelector(".pxd-video__paste").hidden, false);
  g.root.querySelector(".pxd-video__paste-text").value = "WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nPasted";
  g.root.querySelector(".pxd-video__paste-save").click();
  for (let i = 0; i < 4; i += 1) await tick();
  assert.deepEqual(g.writes.map((w) => w.string), ["Transcript", "{{[[video-timestamp]]: ((vid)) 00:00:03}} Pasted"]);
  assert.equal(g.root.querySelector(".pxd-video__paste").hidden, true);
});

test("pane: an uploaded video never fetches; its transcript button opens the paste box", async (t) => {
  let fetched = 0;
  const string = `{{[[audio]]: https://cdn.example/voice.m4a}}`;
  const f = paneFixture({ string, fetchText: async () => { fetched += 1; return ""; } });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  assert.equal(f.pane.player().tagName, "AUDIO");
  f.root.querySelector(".pxd-video__transcript").click();
  await tick();
  assert.equal(fetched, 0);
  assert.equal(f.root.querySelector(".pxd-video__paste").hidden, false);
  assert.match(f.root.querySelector(".pxd-video__paste-hint").textContent, /never sends/);
});

test("pane: Add to board and dragging a line hand over the line's block as a ((ref))", async (t) => {
  const string = "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}";
  const f = paneFixture({ string, kids: [{ uid: "line1", string: "{{[[video-timestamp]]: ((vid)) 00:00:10}} first" }] });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string, cardUid: "card1" });
  f.root.querySelector(".pxd-video__add").click();
  assert.equal(f.placed.length, 1);
  assert.equal(f.placed[0].line.uid, "line1");
  assert.deepEqual(f.placed[0].ctx, { videoUid: "vid", cardUid: "card1" });
  const data = new Map();
  const row = f.root.querySelector(".pxd-video__row");
  assert.equal(row.getAttribute("draggable"), "true");
  f.stub.dispatch(row, "dragstart", { dataTransfer: { setData: (k, v) => data.set(k, v) } });
  assert.equal(data.get("text/plain"), "((line1))");
});

test("pane: dispose leaves no listeners and no DOM", async (t) => {
  const string = "{{[[video]]: https://youtu.be/dQw4w9WgXcQ}}";
  const f = paneFixture({ string, kids: [{ uid: "c1", string: "0:10 a" }, { uid: "c2", string: "0:20 b" }] });
  t.after(f.restore);
  f.pane.open({ videoUid: "vid", source: string });
  const during = f.stub.listenerCount() - f.base;
  assert.ok(during <= 6, `delegated listeners only, not per row (${during})`);
  f.pane.close();
  f.pane.open({ videoUid: "vid", source: string });
  assert.equal(f.stub.listenerCount() - f.base, during, "reopening adds nothing");
  f.pane.dispose();
  assert.equal(f.stub.listenerCount(), f.base);
  assert.equal(f.root.querySelectorAll(".pxd-video, iframe").length, 0);
  assert.equal(f.pane.open({ videoUid: "vid", source: string }), false);
});

// ---------------------------------------------------------------- the card

function cardFixture(children, { onVideoOpen, blocks = {}, kids = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);
  const idleQueue = [];
  const rendered = [];
  const strings = [];
  const host = {
    renderString(node, string) { strings.push(string); node.textContent = string; },
    renderBlock(node, uid) { rendered.push(uid); node.append(doc.createElement("iframe")); },
    unmount() {},
    blockString: (uid) => blocks[uid] ?? null,
    pullTree: (uid) => kids[uid] || [],
  };
  const board = buildBoard({
    ":block/uid": "boardw3a",
    ":block/string": "{{[[diagram]]:Videos}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children.map(([uid, string], i) => ({
      ":block/uid": uid,
      ":block/string": string,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": i * 300, ":y": 0, ":w": 280, ":h": 200 } },
      ":block/children": [],
    })),
  }, { resolve: (uid) => blocks[uid] ?? "" });
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer, onVideoOpen,
    timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } },
  });
  r.sync({ board, rects: worldRects(board), structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 4000, h: 2000 }, zoom: 1, tier: "detail" });
  let guard = 0;
  while (idleQueue.length && guard++ < 30) idleQueue.shift()({ timeRemaining: () => 10 });
  return { stub, restore, root, r, rendered, strings };
}

test("card: a YouTube card is a poster with a thumbnail, provider pill and count; Play opens the pane, no iframe", (t) => {
  const opened = [];
  const f = cardFixture([
    ["ytcard01", "{{[[video]]: https://www.youtube.com/watch?v=dQw4w9WgXcQ}}"],
    ["upcard01", `{{[[video]]: ${FB}}}`],
    ["aucard01", "{{[[audio]]: https://cdn.example/voice.mp3}}"],
    ["barecard", "https://youtu.be/dQw4w9WgXcQ"],
  ], { onVideoOpen: (uid, opts) => opened.push([uid, opts.seconds]), kids: { ytcard01: [{ uid: "k1", string: "{{[[video-timestamp]]: ((ytcard01)) 00:00:05}} x" }, { uid: "k2", string: "0:09 y" }] } });
  t.after(f.restore);
  assert.equal(f.root.querySelectorAll("iframe, video, audio").length, 0);
  const yt = f.root.querySelector("[data-uid=ytcard01] .pxd-video-poster");
  assert.ok(yt);
  assert.equal(yt.getAttribute("data-provider"), "youtube");
  assert.equal(yt.querySelector(".pxd-video-poster__img").src, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(yt.querySelector(".pxd-video-poster__pill").textContent, "YouTube");
  assert.equal(yt.querySelector(".pxd-video-poster__count").textContent, "2 timestamps");
  const up = f.root.querySelector("[data-uid=upcard01] .pxd-video-poster");
  assert.equal(up.querySelector(".pxd-video-poster__pill").textContent, "Video");
  assert.equal(up.querySelector(".pxd-video-poster__img"), null);
  assert.equal(f.root.querySelector("[data-uid=aucard01] .pxd-video-poster__pill").textContent, "Audio");
  assert.ok(f.root.querySelector("[data-uid=barecard] .pxd-video-poster"));
  const play = yt.querySelector(".pxd-video-play");
  assert.equal(play.getAttribute("data-tip"), "video.play");
  assert.equal(play.hasAttribute("title"), false);
  play.click();
  assert.deepEqual(opened, [["ytcard01", null]]);
  assert.equal(f.rendered.length, 0, "Play does not mount Roam's embed in the card");
  assert.equal(f.root.querySelectorAll("iframe").length, 0);
});

test("card: a timestamp line shows a badge carrying its video and second; the rest renders through Roam", (t) => {
  const f = cardFixture([["tscard01", "{{[[video-timestamp]]: ((vid12345)) 00:01:23}} the key [[Idea]]"]], { onVideoOpen: () => {} });
  t.after(f.restore);
  const badge = f.root.querySelector("[data-uid=tscard01] .pxd-video-ts");
  assert.ok(badge);
  assert.equal(badge.getAttribute("data-video-uid"), "vid12345");
  assert.equal(badge.getAttribute("data-seconds"), "83");
  assert.equal(badge.getAttribute("data-tip"), "video.timestamp");
  assert.match(badge.textContent, /1:23$/);
  assert.ok(f.strings.includes("the key [[Idea]]"));
});

test("card: without the pane wired, videos keep the old in-card poster", (t) => {
  const f = cardFixture([["ytcard01", "{{[[video]]: https://www.youtube.com/watch?v=dQw4w9WgXcQ}}"]]);
  t.after(f.restore);
  assert.equal(f.root.querySelector(".pxd-video-poster"), null);
  assert.equal(f.root.querySelector("[data-uid=ytcard01] .pxd-embed-open").textContent, "Open");
});

// ---------------------------------------------------------------- wiring

test("wiring: menu item, tooltips, the read piece, and the board routes timestamp clicks and drops", () => {
  const menu = buildMenu("card", { item: { uid: "a", kind: "note" }, videoUid: "a" });
  const flat = JSON.stringify(menu);
  assert.match(flat, /"open-video"/);
  assert.match(flat, /Open video & transcript/);
  assert.doesNotMatch(JSON.stringify(buildMenu("card", { item: { uid: "a", kind: "note" } })), /open-video/);
  for (const id of ["video.play", "video.timestamp", "video.close", "video.insert", "video.transcript", "video.paste", "video.pasteSave", "video.pasteCancel", "video.seek", "video.add"]) {
    assert.ok(TIP_TEXT[id], id);
  }
  assert.ok(PIECES.read.includes("src/view/video-pane.js"));
  assert.ok(PIECES.read.includes("src/model/video.js"));
  const bv = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(bv, /if \(openVideoTsFromClick\(event\)\)/);
  assert.match(bv, /closest\?\.\("\.pxd-read, \.pxd-video(?:, \.pxd-web-pane)?"\)\) return;/);
  assert.match(bv, /step\(\(\) => \{ videoPane\?\.dispose\?\.\(\); videoPane = null; \}\);/);
  assert.match(bv, /case "open-video":/);
  const pane = readFileSync(new URL("../src/view/video-pane.js", import.meta.url), "utf8");
  assert.doesNotMatch(pane, /new Function|\beval\(|:diagram\/|:harc\/|BT_attr/);
  const css = readFileSync(new URL("../src/css/video-pane.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /:has\(/);
});
