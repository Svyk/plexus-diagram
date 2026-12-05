// WS1: a page-card row whose string Roam would render as the same plain text. Such a row paints as a text node and
// never mounts a Roam root. Any markup, link, widget, attribute, quote, math, code or HTML sends the row to Roam.
// When in doubt the answer is false.
const MARKUP = [
  "[[", "]]", "((", "))", "{{", "}}", "#", "**", "__", "^^", "~~", "`", "![", "](", "::", "$$",
  "http://", "https://", "www.", "://", "mailto:", ":hiccup", "\\",
];
const HTML_TAG = /<\/?[a-z!]/i;
const QUOTE = /^\s*>/;

export function isPlainRowString(str) {
  if (typeof str !== "string") return false;
  const s = str.toLowerCase();
  for (const mark of MARKUP) if (s.includes(mark)) return false;
  if (HTML_TAG.test(str) || QUOTE.test(str)) return false;
  return true;
}
