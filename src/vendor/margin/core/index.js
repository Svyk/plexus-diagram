// Shared margin-notes core. Pure ES modules: no DOM, no window, no Roam API, no imports from outside this folder.
// Other extensions copy this folder byte for byte; CORE_REV changes when the exported behaviour changes.

export const CORE_REV = 1;
export { DEFAULT_LABEL, QUOTE_ATTR, MAX_LABEL, checkLabel, passTest } from "./labels.js";
export { PASS_THROUGH_FIXED, parseAttr, refTokens, refsOnly, refsOnlyTokens, isBlank, stripClassTags } from "./attr.js";
export { readLinks, attrValues, quoteOf, sortedChildren } from "./links.js";
export { planLink, planUnlink, planRelabel, planSetQuote, applyOps, findNode, normQuote } from "./plan.js";
export { spansOf, visibleText, wrapSpan, unwrapSpan, matchSpan, normText } from "./spans.js";
export { describeRange, locateQuote, locateInParagraphs } from "./anchor.js";
export { anchorId, buildMargin } from "./model.js";
