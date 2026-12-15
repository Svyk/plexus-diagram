// HEP-12: the video side pane. Docked right like the PDF reader, built on the first "Play" and never on board open.
// One player at a time: a YouTube / Vimeo / Loom iframe, or a native <video> / <audio> for a file uploaded to Roam
// (an encrypted .enc upload is decrypted through host.getFile into a blob URL, revoked when the player goes). Below it,
// the video block's timestamped lines: a click seeks, "Insert timestamp" writes Roam's own
// {{[[video-timestamp]]: ((uid)) HH:MM:SS}} child, a line drags out (or "Add to board") as a ((ref)) card, and
// "Get transcript" / "Paste transcript" write a folded Transcript child in one undo step. Nothing is written or
// fetched unless a button is clicked; uploaded media is never sent anywhere.
// Listeners: four delegated ones on the pane while it exists, plus the player's own while a player is up.
import { markFloat } from "./float-surface.js";
import { CARD_MIME } from "../model/drop.js";
import {
  captionsJsonUrl,
  captionTracksFromWatchHtml,
  embedUrlFor,
  extractTranscriptLines,
  formatDisplayTime,
  listenMessages,
  parseCaptionsXml,
  parseVideoSource,
  parseVttOrSrt,
  pickCaptionTrack,
  planTimestampInsert,
  planTranscriptWrites,
  PROVIDER_LABEL,
  readPlayerMessage,
  seekMessages,
  TRANSCRIPT_CAP,
  youtubeWatchUrl,
} from "../model/video.js";

const PLAYER_ORIGINS = new Set(["https://www.youtube-nocookie.com", "https://www.youtube.com", "https://player.vimeo.com"]);
const IFRAME_PROVIDERS = new Set(["youtube", "vimeo", "loom"]);
const PLAYER_ORIGIN = {
  youtube: "https://www.youtube-nocookie.com",
  vimeo: "https://player.vimeo.com",
};

// GET text: straight, then through Roam's CORS proxy. Throws when both are refused.
export async function fetchVideoText(url, { win = globalThis, host = null } = {}) {
  const get = win?.fetch || globalThis.fetch;
  if (typeof get !== "function") throw new Error("fetch-unavailable");
  try {
    const res = await get.call(win, url, { credentials: "omit" });
    if (res?.ok) return await res.text();
  } catch { /* CORS: try the proxy */ }
  let proxy = "";
  try { proxy = host?.corsProxyUrl?.() || ""; } catch { proxy = ""; }
  if (proxy) {
    const res = await get.call(win, `${proxy}/${url}`, { credentials: "omit" });
    if (res?.ok) return await res.text();
  }
  throw new Error("blocked");
}

export function createVideoPane({
  doc = globalThis.document,
  root,
  host,
  toast = () => {},
  fetchText = null,
  onClose = null,
  onPlace = null,
  onLayout = null,
  urls = null,
} = {}) {
  const win = doc?.defaultView || globalThis;
  const urlApi = urls || win.URL || globalThis.URL;
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const button = (cls, text, tip, parent, label = "") => {
    const b = el("button", `${cls} pxd-chrome`, parent);
    b.type = "button";
    b.textContent = text;
    if (tip) b.setAttribute("data-tip", tip);
    if (label) b.setAttribute("aria-label", label);
    return b;
  };
  const hide = (node, on) => {
    node.hidden = Boolean(on);
    if (on) node.setAttribute("hidden", "");
    else node.removeAttribute("hidden");
  };

  const pane = el("aside", "pxd-video pxd-chrome");
  pane.setAttribute("role", "complementary");
  pane.setAttribute("aria-label", "Video and transcript");
  // Keys typed in the note field or the paste box are the pane's, not the board's (Backspace, Delete, Enter, Escape).
  markFloat(pane, { modal: true });
  const head = el("div", "pxd-video__head", pane);
  const pill = el("span", "pxd-video__pill", head);
  const titleNode = el("div", "pxd-video__title", head);
  const closeBtn = button("pxd-video__close", "×", "video.close", head, "Close video");
  const playerBox = el("div", "pxd-video__player", pane);
  const status = el("div", "pxd-video__status", pane);
  status.setAttribute("role", "status");
  hide(status, true);
  const bar = el("div", "pxd-video__bar", pane);
  const note = el("input", "pxd-video__note", bar);
  note.type = "text";
  note.setAttribute("placeholder", "Note at the current time");
  note.setAttribute("aria-label", "Note for the new timestamp");
  const insertBtn = button("pxd-video__insert", "Insert timestamp", "video.insert", bar);
  const tools = el("div", "pxd-video__tools", pane);
  const transcriptBtn = button("pxd-video__transcript", "Get transcript", "video.transcript", tools);
  const pasteOpenBtn = button("pxd-video__paste-open", "Paste transcript", "video.paste", tools);
  const pasteBox = el("div", "pxd-video__paste", pane);
  hide(pasteBox, true);
  const pasteHint = el("div", "pxd-video__paste-hint", pasteBox);
  const pasteArea = el("textarea", "pxd-video__paste-text", pasteBox);
  pasteArea.setAttribute("aria-label", "Paste transcript (VTT / SRT / timestamps)");
  pasteArea.setAttribute("placeholder", "Paste transcript (VTT / SRT / timestamps)");
  const pasteRow = el("div", "pxd-video__paste-row", pasteBox);
  const pasteSave = button("pxd-video__paste-save", "Add transcript", "video.pasteSave", pasteRow);
  const pasteCancel = button("pxd-video__paste-cancel", "Cancel", "video.pasteCancel", pasteRow);
  const list = el("div", "pxd-video__list", pane);
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", "Timestamps");
  const empty = el("div", "pxd-video__empty", pane);
  empty.textContent = "No timestamps yet. Play the video and press Insert timestamp.";

  let open = false;
  let disposed = false;
  let source = null;
  let videoUid = "";
  let cardUid = "";
  let lines = [];
  let activeUid = "";
  let time = 0;
  let ready = false;
  let iframe = null;
  let media = null;
  let objectUrl = "";
  let playerGen = 0;
  let busy = false;
  const playerOffs = [];
  const paneOffs = [];

  const say = (message) => {
    status.textContent = String(message || "");
    hide(status, !message);
  };
  const listen = (target, type, fn, opts, offs) => {
    target.addEventListener(type, fn, opts);
    offs.push(() => target.removeEventListener(type, fn, opts));
  };
  const dropPlayer = () => {
    playerGen += 1;
    playerOffs.splice(0).forEach((off) => { try { off(); } catch { /* already off */ } });
    if (media) {
      try { media.pause?.(); } catch { /* stub */ }
      try { media.removeAttribute("src"); media.load?.(); } catch { /* stub */ }
    }
    if (objectUrl) {
      try { urlApi?.revokeObjectURL?.(objectUrl); } catch { /* already revoked */ }
      objectUrl = "";
    }
    iframe = null;
    media = null;
    ready = false;
    time = 0;
    try { playerBox.replaceChildren(); } catch { /* stub */ }
  };

  const post = (messages) => {
    const target = iframe?.contentWindow;
    if (!target || typeof target.postMessage !== "function") return false;
    const origin = PLAYER_ORIGIN[source?.provider] || "*";
    for (const m of messages) {
      try { target.postMessage(m, origin); } catch { return false; }
    }
    return true;
  };

  const syncActive = (t) => {
    let pick = "";
    for (const line of lines) if (line.seconds <= t + 0.25) pick = line.uid;
    setActive(pick);
  };
  const setActive = (uid) => {
    if (uid === activeUid) return;
    activeUid = uid;
    for (const row of list.querySelectorAll(".pxd-video__row")) {
      const on = row.getAttribute("data-uid") === uid;
      row.classList.toggle("pxd-video__row--active", on);
      if (on) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
  };

  const mountIframe = (start, autoplay) => {
    const gen = playerGen;
    let src = "";
    try { src = embedUrlFor(source, { start, origin: win.location?.origin || "" }); } catch { src = ""; }
    if (!src) { say("This video cannot play here."); return; }
    if (autoplay) src += `${src.includes("?") ? "&" : "?"}autoplay=1`;
    iframe = el("iframe", "pxd-video__frame", playerBox);
    iframe.setAttribute("src", src);
    iframe.setAttribute("title", source.title || PROVIDER_LABEL[source.provider] || "Video");
    iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
    iframe.setAttribute("allowfullscreen", "");
    iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    listen(iframe, "load", () => {
      if (gen !== playerGen) return;
      post(listenMessages(source.provider));
    }, undefined, playerOffs);
    listen(win, "message", (event) => {
      if (gen !== playerGen || !iframe) return;
      if (iframe.contentWindow && event.source !== iframe.contentWindow) return;
      if (event.origin && !PLAYER_ORIGINS.has(event.origin)) return;
      const got = readPlayerMessage(event.data);
      if (!got) return;
      ready = true;
      if (got.currentTime != null) {
        time = got.currentTime;
        syncActive(time);
      }
    }, undefined, playerOffs);
  };

  const mountMedia = (start) => {
    const gen = playerGen;
    const audio = source.provider === "html5-audio";
    media = el(audio ? "audio" : "video", `pxd-video__media${audio ? " pxd-video__media--audio" : ""}`, playerBox);
    media.setAttribute("controls", "");
    media.setAttribute("preload", "metadata");
    if (!audio) media.setAttribute("playsinline", "");
    const node = media;
    listen(node, "timeupdate", () => {
      if (gen !== playerGen) return;
      time = Number(node.currentTime) || 0;
      syncActive(time);
    }, undefined, playerOffs);
    const startAt = (s) => {
      if (!(s > 0)) return;
      const go = () => { try { node.currentTime = s; } catch { /* not seekable yet */ } };
      go();
      listen(node, "loadedmetadata", go, { once: true }, playerOffs);
    };
    if (!source.encrypted) {
      node.setAttribute("src", source.url);
      startAt(start);
      ready = true;
      return;
    }
    say("Opening the encrypted file…");
    Promise.resolve(host?.getFile?.(source.url)).then((blob) => {
      if (gen !== playerGen || disposed) return;
      if (!blob || typeof urlApi?.createObjectURL !== "function") { say("Could not open this encrypted file."); return; }
      objectUrl = urlApi.createObjectURL(blob);
      node.setAttribute("src", objectUrl);
      startAt(start);
      ready = true;
      say("");
    }).catch(() => { if (gen === playerGen) say("Could not open this encrypted file."); });
  };

  const mountPlayer = (start, autoplay) => {
    dropPlayer();
    say("");
    if (!source) return;
    if (IFRAME_PROVIDERS.has(source.provider)) mountIframe(start, autoplay);
    else mountMedia(start);
  };

  const seek = (seconds) => {
    const s = Math.max(0, Number(seconds) || 0);
    time = s;
    syncActive(s);
    if (!source) return;
    if (media) {
      try { media.currentTime = s; } catch { /* not seekable yet */ }
      try { const p = media.play?.(); p?.catch?.(() => {}); } catch { /* autoplay blocked */ }
      return;
    }
    if (iframe && ready && post(seekMessages(source.provider, s))) return;
    // Not ready (or Loom, which has no seek command): load the player again at that second.
    mountPlayer(s, true);
  };

  const currentTime = () => {
    if (media) return Number(media.currentTime) || 0;
    return Number(time) || 0;
  };

  const readLines = () => {
    let kids = [];
    try { kids = host?.pullTree?.(videoUid, 2, 400) || []; } catch { kids = []; }
    let refs = [];
    try { refs = host?.linkedRefs?.({ uid: "", type: "card", kind: "block", target: { kind: "block", uid: videoUid } }, { limit: 200 }) || []; } catch { refs = []; }
    return extractTranscriptLines(Array.isArray(kids) ? kids : [], videoUid, { refs: Array.isArray(refs) ? refs : [] });
  };

  const hasTranscriptChild = () => lines.some((line) => line.transcript === true);

  const paintLines = () => {
    try { list.replaceChildren(); } catch { /* stub */ }
    for (const line of lines) {
      const row = el("div", "pxd-video__row", list);
      row.setAttribute("role", "listitem");
      row.setAttribute("data-uid", line.uid);
      row.setAttribute("data-seconds", String(line.seconds));
      row.setAttribute("draggable", "true");
      if (line.elsewhere) row.classList.add("pxd-video__row--elsewhere");
      const t = button("pxd-video__time", line.displayTime || formatDisplayTime(line.seconds), "video.seek", row);
      t.setAttribute("aria-label", `Play from ${line.displayTime}`);
      el("span", "pxd-video__text", row).textContent = line.text || "";
      button("pxd-video__add", "+", "video.add", row, "Add to board");
      if (line.uid === activeUid) row.classList.add("pxd-video__row--active");
    }
    hide(empty, lines.length > 0);
  };

  const refresh = () => {
    if (!open || !videoUid) return lines;
    lines = readLines();
    paintLines();
    return lines;
  };

  const ensureListeners = () => {
    if (paneOffs.length) return;
    listen(pane, "click", (event) => {
      const t = event.target;
      if (!t?.closest) return;
      if (t.closest(".pxd-video__close")) { close(); return; }
      if (t.closest(".pxd-video__insert")) { void insertTimestamp(); return; }
      if (t.closest(".pxd-video__transcript")) { void getTranscript(); return; }
      if (t.closest(".pxd-video__paste-open")) { showPaste(""); return; }
      if (t.closest(".pxd-video__paste-cancel")) { hidePaste(); return; }
      if (t.closest(".pxd-video__paste-save")) { void pasteTranscript(pasteArea.value); return; }
      const row = t.closest(".pxd-video__row");
      if (!row) return;
      const uid = row.getAttribute("data-uid") || "";
      if (t.closest(".pxd-video__add")) { placeLine(uid); return; }
      const line = lines.find((l) => l.uid === uid);
      if (!line) return;
      setActive(uid);
      seek(line.seconds);
    }, undefined, paneOffs);
    listen(pane, "keydown", (event) => {
      const key = event.key;
      if (key === "Escape") {
        event.stopPropagation?.();
        if (!pasteBox.hidden) hidePaste();
        else close();
        return;
      }
      if (key === "Enter" && event.target === note) {
        event.preventDefault?.();
        void insertTimestamp();
        return;
      }
      if (key === "Enter" && (event.metaKey || event.ctrlKey) && event.target === pasteArea) {
        event.preventDefault?.();
        void pasteTranscript(pasteArea.value);
      }
    }, undefined, paneOffs);
    listen(pane, "dragstart", (event) => {
      const row = event.target?.closest?.(".pxd-video__row");
      const uid = row?.getAttribute?.("data-uid") || "";
      if (!uid || !event.dataTransfer) return;
      try {
        event.dataTransfer.setData(CARD_MIME, JSON.stringify({ string: `((${uid}))`, kind: "block", uid }));
        event.dataTransfer.setData("text/plain", `((${uid}))`);
        event.dataTransfer.effectAllowed = "copy";
      } catch { /* a drag without data does nothing */ }
    }, undefined, paneOffs);
    // The board must not take a press in the pane as the start of a pan or a marquee.
    listen(pane, "wheel", (event) => event.stopPropagation?.(), { passive: true }, paneOffs);
  };

  const showPaste = (hint) => {
    pasteHint.textContent = hint || (source?.isUploaded
      ? "Your video stays in Roam: Plexus never sends it to a transcription service. Paste a transcript you have."
      : "Paste a WebVTT or SRT file, or lines that start with a time (1:23 text).");
    hide(pasteBox, false);
    try { pasteArea.focus(); } catch { /* stub */ }
  };
  const hidePaste = () => {
    hide(pasteBox, true);
    pasteArea.value = "";
  };

  async function writeTranscript(parsed) {
    if (!videoUid) return false;
    if (hasTranscriptChild()) { toast("This video already has a Transcript"); return false; }
    const plan = planTranscriptWrites({ videoUid, lines: parsed, cap: TRANSCRIPT_CAP });
    if (!plan) { toast("No timestamped lines found"); return false; }
    const run = async () => {
      const parent = await host.createBlock({ parentUid: plan.parentUid, order: "last", string: plan.parent.string, open: false });
      for (let i = 0; i < plan.children.length; i += 1) {
        await host.createBlock({ parentUid: parent, order: i, string: plan.children[i].string });
      }
      return parent;
    };
    if (typeof host?.group === "function") await host.group(run, "Video transcript");
    else await run();
    toast(plan.merged
      ? `Transcript added: ${plan.total} lines in ${plan.children.length} timestamps`
      : `Transcript added: ${plan.children.length} lines`);
    refresh();
    return true;
  }

  async function pasteTranscript(text) {
    if (busy) return false;
    const parsed = parseVttOrSrt(text);
    if (!parsed.length) { say("No timestamps found. Paste WebVTT, SRT, or lines like 1:23 text."); return false; }
    busy = true;
    try {
      const ok = await writeTranscript(parsed);
      if (ok) hidePaste();
      return ok;
    } catch {
      toast("Could not write the transcript");
      return false;
    } finally { busy = false; }
  }

  async function getTranscript() {
    if (busy || !source) return false;
    if (source.provider !== "youtube") {
      showPaste();
      return false;
    }
    if (hasTranscriptChild()) { toast("This video already has a Transcript"); return false; }
    busy = true;
    transcriptBtn.setAttribute("aria-busy", "true");
    say("Getting captions from YouTube…");
    const get = fetchText || ((url) => fetchVideoText(url, { win, host }));
    let parsed = [];
    try {
      const html = await get(youtubeWatchUrl(source.videoId));
      const lang = String(win.navigator?.language || "en");
      const track = pickCaptionTrack(captionTracksFromWatchHtml(html), lang);
      if (track) parsed = parseCaptionsXml(await get(captionsJsonUrl(track)));
      if (track && !parsed.length) parsed = parseCaptionsXml(await get(track.baseUrl));
    } catch { parsed = []; }
    busy = false;
    transcriptBtn.removeAttribute("aria-busy");
    if (disposed || !open) return false;
    say("");
    if (!parsed.length) {
      showPaste("YouTube did not hand over captions here. Paste a transcript (VTT / SRT / timestamps) instead.");
      return false;
    }
    busy = true;
    try { return await writeTranscript(parsed); } catch { toast("Could not write the transcript"); return false; } finally { busy = false; }
  }

  async function insertTimestamp() {
    if (busy || !videoUid || typeof host?.createBlock !== "function") return null;
    const plan = planTimestampInsert({ videoUid, seconds: currentTime(), text: note.value });
    if (!plan) return null;
    busy = true;
    try {
      const make = () => host.createBlock({ parentUid: plan.parentUid, order: plan.order, string: plan.string });
      const uid = typeof host.group === "function" ? await host.group(make, "Video timestamp") : await make();
      note.value = "";
      const before = lines.length;
      refresh();
      if (uid && lines.length === before && !lines.some((l) => l.uid === uid)) {
        lines = [...lines, ...extractTranscriptLines([{ uid, string: plan.string }], videoUid)];
        paintLines();
      }
      return uid || null;
    } catch {
      toast("Could not insert the timestamp");
      return null;
    } finally { busy = false; }
  }

  function placeLine(uid) {
    const line = lines.find((l) => l.uid === uid);
    if (!line) return null;
    try { return onPlace?.(line, { videoUid, cardUid }) ?? null; } catch { return null; }
  }

  function openPane({ videoUid: nextUid = "", source: string = "", cardUid: nextCard = "", seconds = null } = {}) {
    if (disposed) return false;
    const uid = String(nextUid || "");
    if (!uid) return false;
    const want = Number.isFinite(Number(seconds)) && seconds !== null ? Math.max(0, Number(seconds)) : null;
    if (open && uid === videoUid) {
      cardUid = nextCard || cardUid;
      if (want != null) seek(want);
      return true;
    }
    const parsed = parseVideoSource(string);
    if (!parsed) { toast("This block is not a video"); return false; }
    source = parsed;
    videoUid = uid;
    cardUid = String(nextCard || "");
    activeUid = "";
    ensureListeners();
    pill.textContent = PROVIDER_LABEL[source.provider] || "Video";
    pill.setAttribute("data-provider", source.provider);
    titleNode.textContent = source.title || PROVIDER_LABEL[source.provider] || "Video";
    hide(transcriptBtn, false);
    transcriptBtn.textContent = source.provider === "youtube" ? "Get transcript" : "Transcript…";
    hidePaste();
    if (!pane.parentElement) root?.append?.(pane);
    markFloat(pane, { modal: true });
    open = true;
    try { root?.classList?.add?.("pxd-root--video"); } catch { /* stub */ }
    mountPlayer(want ?? source.startSeconds ?? 0, want != null);
    refresh();
    if (want != null) syncActive(want);
    try { onLayout?.({ open: true }); } catch { /* layout */ }
    return true;
  }

  function close({ notify = true } = {}) {
    if (!open) return;
    open = false;
    dropPlayer();
    hidePaste();
    say("");
    try { pane.remove(); } catch { /* already gone */ }
    try { root?.classList?.remove?.("pxd-root--video"); } catch { /* stub */ }
    lines = [];
    source = null;
    videoUid = "";
    cardUid = "";
    activeUid = "";
    try { onLayout?.({ open: false }); } catch { /* layout */ }
    if (notify) { try { onClose?.(); } catch { /* host */ } }
  }

  function dispose() {
    if (disposed) return;
    close({ notify: false });
    disposed = true;
    paneOffs.splice(0).forEach((off) => { try { off(); } catch { /* already off */ } });
  }

  return {
    open: openPane,
    close,
    dispose,
    seek,
    refresh,
    insertTimestamp,
    getTranscript,
    pasteTranscript,
    placeLine,
    currentTime,
    lines: () => lines.slice(),
    isOpen: () => open,
    videoUid: () => videoUid,
    cardUid: () => cardUid,
    source: () => source,
    element: () => pane,
    player: () => iframe || media,
    objectUrl: () => objectUrl,
  };
}
