// R6 M1-d: "Upload files…". Pure helpers: what kind of card a picked file makes, the string it holds, and where a
// pick lands (one row, left to right, top-aligned).

export const UPLOAD_MAX_FILES = 20;
export const UPLOAD_GAP = 24;
export const UPLOAD_TEXT_MAX = 8000;
export const UPLOAD_ACCEPT = "image/*,application/pdf,.pdf,video/*,audio/*,.md,.markdown,.txt,text/plain,text/markdown,.docx,.doc,.pptx,.xlsx,.csv";

const ext = (name) => {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
};

// image | pdf | video | audio | text | file
export function fileKind(file) {
  const type = String(file?.type || "").toLowerCase();
  const e = ext(file?.name);
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf" || e === "pdf") return "pdf";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "text/markdown" || type === "text/plain" || e === "md" || e === "markdown" || e === "txt") return "text";
  return "file";
}

const cleanName = (name) => String(name || "file").replace(/[[\]()]/g, " ").replace(/\s+/g, " ").trim() || "file";

// The block string a non-PDF upload becomes. Text files hold their own text; everything else a link to the upload.
export function uploadString(kind, { url = "", name = "", text = "" } = {}) {
  if (kind === "image") return `![](${url})`;
  if (kind === "video") return `{{[[video]]: ${url}}}`;
  if (kind === "audio") return `{{[[audio]]: ${url}}}`;
  if (kind === "text") {
    const body = String(text || "").replace(/\r\n?/g, "\n").trim().slice(0, UPLOAD_TEXT_MAX);
    return body || cleanName(name);
  }
  return `[${cleanName(name)}](${url})`;
}

// Sizes in, positions out: a row from `at` (its top-left), UPLOAD_GAP apart.
export function rowLayout(sizes, at) {
  let x = Number(at?.x) || 0;
  const y = Number(at?.y) || 0;
  return (sizes || []).map((s) => {
    const out = { x, y, w: s.w, h: s.h };
    x += (Number(s.w) || 0) + UPLOAD_GAP;
    return out;
  });
}

// Where a toolbar pick starts: to the right of everything on the board, level with its top. Null on an empty board.
export function rightOfContent(rects, gap = 80) {
  let right = -Infinity;
  let top = Infinity;
  for (const r of rects || []) {
    if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.w)) continue;
    right = Math.max(right, r.x + r.w);
    top = Math.min(top, r.y);
  }
  return Number.isFinite(right) ? { x: right + gap, y: top } : null;
}
