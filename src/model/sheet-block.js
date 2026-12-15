// Poster P3: the few names of a print record that the core needs (to write it and to keep it off the board).
// The rest of the sheet model is in print-sheet.js, which travels with the print piece.

export const SHEET_MACRO = "{{[[plexus-sheet]]}}";
export const SHEET_CONTAINER = "Print sheets";
export const SHEET_TYPE = "sheets";

export const isSheetString = (s) => typeof s === "string" && s.trimStart().startsWith(SHEET_MACRO);
