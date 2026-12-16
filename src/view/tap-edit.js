// E2. Where a tap edits a card. One source for the click path (cardTextHit, tapEditsCard) and for the text cursor
// in hepta-edit.css, so the I-beam shows exactly where a click would put the caret. A test keeps the CSS in step.
import { tableUidOf } from "../model/roam-table.js";

// The shell of a card a tap can edit (note, block or text; not a table or a lone picture). Set in paintShell.
export const TAP_EDIT_CLASS = "pxd-item--tapedit";
// The shell of the one selected card (not on the root: a root flag restyles every card on the board).
export const SOLO_CLASS = "pxd-item--solo";

// The card's own letters.
export const CARD_TEXT_PARTS = [".pxd-item__string", ".pxd-rs"];
// Inside the letters, these take the click themselves and show the pointer.
export const TEXT_POINTER_PARTS = ["a", "button", "input", "label", "img", ".check-container", ".pxd-task-check", ".rm-page-ref", ".rm-block-ref", "[data-link-uid]"];
// Areas drawn with .pxd-rs that are not the card's text: the linked references drawer and a rendered query.
export const NOT_TEXT_AREAS = [".pxd-refs", ".pxd-item__query", ".pxd-qc"];
// Card chrome that has its own cursor.
const CHROME_PARTS = [".pxd-grip", ".pxd-port", ".pxd-row-port", ".pxd-item__header", ".pxd-item__editor"];

export const CARD_TEXT = CARD_TEXT_PARTS.join(", ");
export const NOT_CARD_TEXT = [...TEXT_POINTER_PARTS, ...NOT_TEXT_AREAS, ...CHROME_PARTS].join(", ");

export function tapEditItem(item) {
  // R11 HEP-10: an ink card has no text to put a caret in.
  // DC: a drop chute's text is its target's reference; a tap jumps instead.
  if (!item || tableUidOf(item) || item.ink || item.chute) return false;
  return item.type === "text" || (item.type === "card" && (item.kind === "note" || item.kind === "block"));
}
