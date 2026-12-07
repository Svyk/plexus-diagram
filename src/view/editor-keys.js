// Keys while a card's Roam editor is focused.
// A native Roam diagram node is one block: Enter adds a line to it. That is the
// default here too. The "child" setting hands Enter to Roam, which makes a child
// of the card inside this embed. Cmd+Enter stays with Roam, and so do Tab and Shift+Tab on a child.
// Tab on the card's own block would indent the card under the card above it, off the board.

const UID = /^[A-Za-z0-9_-]{9,15}$/;
// Older graphs and imports have shorter uids. Only trusted where the string can
// only be a uid: the final segment of an input id, or a data-uid attribute.
const SHORT_UID = /^[A-Za-z0-9_]{5,15}$/;

// Embed textareas are `block-input-render-block-path-<card>-uuid…-<block>`.
// The block is the shortest 9–15 char suffix after a hyphen: a uuid piece is
// 12 hex chars, and a longer match would swallow it. Uids may contain "-" and "_".
// With no 9–15 suffix, a 5–8 char final segment (after the last hyphen) is the uid.
function uidFromBlockInput(id) {
  const prefix = "block-input-";
  if (!id.startsWith(prefix)) return null;
  const rest = id.slice(prefix.length);
  if (UID.test(rest) || SHORT_UID.test(rest)) return rest;
  const last = rest.slice(rest.lastIndexOf("-") + 1);
  const short = last.length < 9 && SHORT_UID.test(last) ? last : null;
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (rest[i] !== "-") continue;
    const tail = rest.slice(i + 1);
    if (tail.length > 15) return short;
    if (UID.test(tail)) return tail;
  }
  return short;
}

export function blockUidFromNode(node) {
  let el = node;
  while (el && el.nodeType === 1) {
    const id = String(el.id || el.getAttribute?.("id") || "");
    const fromInput = uidFromBlockInput(id);
    if (fromInput) return fromInput;
    if (UID.test(id)) return id;
    const data = el.dataset?.uid || el.getAttribute?.("data-uid") || "";
    if (UID.test(data) || SHORT_UID.test(data)) return data;
    el = el.parentElement;
  }
  return null;
}

// A nested block lives in `.rm-block-children` inside the card editor.
// The page's own children wrapper is an ancestor of the whole board, so it does not count.
const inside = (node, ancestor) => {
  let el = node;
  while (el && el.nodeType === 1) {
    if (el === ancestor) return true;
    el = el.parentElement;
  }
  return false;
};

export function inputBlockRole(node, rootUid) {
  const uid = blockUidFromNode(node);
  const editor = node?.closest?.(".pxd-item__editor") || null;
  if (editor?.classList?.contains?.("pxd-page-edit") || node?.closest?.(".pxd-item--focusedit")) return { role: "child", uid };
  const nest = node?.closest?.(".rm-block-children") || null;
  if (nest && inside(nest, editor)) return { role: "child", uid };
  if (uid && rootUid && uid !== rootUid) return { role: "child", uid };
  return { role: "root", uid: uid || rootUid || null };
}

// A key that belongs to an IME composition (Japanese, Chinese, Korean input). Enter confirms a candidate and
// Escape cancels it; neither is ours. Chrome and Safari send keyCode 229 for the key that starts a composition.
export function isComposingKey(event) {
  return Boolean(event && (event.isComposing === true || event.keyCode === 229));
}

export function editorKeyAction({
  key,
  composing = false,
  shift = false,
  meta = false,
  ctrl = false,
  alt = false,
  autocomplete = false,
  isRoot = false,
  fresh = false,
  value = "",
  selectionStart = 0,
  selectionEnd = 0,
  enterMode = "newline",
} = {}) {
  if (composing || autocomplete) return { type: "roam" };
  const mod = Boolean(meta || ctrl);
  if (key === "Tab" && !alt && !meta && !ctrl && isRoot) return { type: "block-root-tab" };
  if (key === "Tab" && !alt) return { type: "roam" };
  if (key === "Enter" && mod && !shift && !alt) return { type: "roam" };
  // Shift+Enter on the card's top block makes a child. Inside a nested block it stays
  // Roam's soft newline. Autocomplete and a modifier chord stay with Roam too.
  if (key === "Enter" && shift && !mod && !alt && isRoot) return { type: "make-child" };
  // In "child" mode Enter stays with Roam, which inserts the new block as a child
  // of the card and repaints the outline. Writing the child through the API
  // leaves a block the open editor never shows.
  if (key === "Enter" && isRoot && !shift && !mod && !alt && enterMode !== "child") return { type: "newline" };
  if (key === "Backspace" && isRoot && fresh && !mod && !alt) {
    const text = String(value ?? "");
    const start = Math.min(selectionStart, selectionEnd);
    const end = Math.max(selectionStart, selectionEnd);
    if (!text.trim() && start === end) return { type: "delete-card" };
  }
  return { type: "roam" };
}
