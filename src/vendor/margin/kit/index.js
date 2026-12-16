// Margin notes kit: DOM pieces with no Roam API. Copy the whole folder.
export const KIT_REV = 2;
export const DEFAULT_LABEL = "about";

export { placeNotes, totalDisplacement } from "./layout.js";
export { resolveTheme, applyTheme, measuredTheme, parseColor, luminance, DARK_MARKERS } from "./theme.js";
export { OWNER_ATTR, markOwner, ownerOf, checkMount } from "./dom.js";
export { createConnectors, curvePath } from "./connectors.js";
export { createChips, linkKey, isImplicit } from "./chips.js";
export { openLabelEditor, filterSuggestions, LABEL_MESSAGES } from "./label-editor.js";
export { createPick } from "./pick.js";
export { createColumn } from "./column.js";
