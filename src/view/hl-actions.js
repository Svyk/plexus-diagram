// Poster P7: the highlight action runner (lazy piece hlact). The board hands it highlights whose colour has a rule;
// it reads the highlight and the page text it needs, asks Ask AI or the PDF's reference list, and writes the result
// cards beside the highlight in one undo step (session.writeHlResult). A run never starts at board open, never runs
// twice at once for one highlight, never repeats for a highlight that already has its result card, and a failed run
// leaves no card and one quiet toast. At most three runs at once; the rest wait.

import * as liveai from "../host/liveai.js";
import { pickAskModel, modelPickKey, graphOfWindow } from "../model/ask-models.js";
import { getAskModelSetting } from "../model/ask-setting.js";
import { highlightGeometry } from "../model/clipping.js";
import { highlightModel } from "../model/highlight.js";
import { HL_ACTION_LABELS, hlRuleFor } from "../model/hl-rules.js";
import {
  HL_MAX_RUNS, REF_PAGES, aiCard, aiRequest, bestLibraryHit, citationMarkers, createRunQueue, findCards, libraryNeedles, pageLines,
  paragraphText, parseReferences, resolveCitations, textSpans,
} from "../model/hl-actions.js";

export const SET_UP_AI = "Set up Ask AI first";

// The Live AI adapter, as the runner uses it. Tests pass their own.
export function liveAiFor(win, storage) {
  return {
    ready: () => liveai.available(win) && liveai.listModels(win).length > 0,
    model: () => {
      let remembered = "";
      try { remembered = storage?.getItem?.(modelPickKey(graphOfWindow(win))) || ""; } catch { remembered = ""; }
      return pickAskModel(liveai.listModels(win), { setting: getAskModelSetting(), remembered, liveDefault: liveai.defaultModel(win) });
    },
    ask: (opts) => liveai.ask({ ...opts, window: win }),
  };
}

// ctx: { session, host, toast, rules() -> list, pageText(pdfUid, n) -> page|null, pageCount(pdfUid) -> n,
// pdfOf(hlUid) -> pdf block uid, anchorOf(hlUid, pdfUid) -> board item uid, place(anchorUid, { w, h }, index) -> { x, y },
// libraryRows(ref, needles) -> [{ kind: "pdf" | "page", uid, title }] (graph pages and PDFs that may be it), titleOf(pdfUid) -> string, ai (liveAiFor), onDone(result) }.
// Returns { run(rows, { manual }) -> Promise<[result]>, busy(), dispose() }. A row: { uid, color, pdfUid?, note? }.
export function createHlRunner(ctx) {
  const queue = createRunQueue({ max: HL_MAX_RUNS });
  const refsByPdf = new Map();
  let disposed = false;
  const toast = (message) => { if (!disposed) { try { ctx.toast?.(message); } catch { /* host */ } } };

  const readHighlight = (uid) => {
    let bag = null;
    try { bag = ctx.host?.blockProps?.(uid) || null; } catch { bag = null; }
    if (!bag) return null;
    let children = [];
    try { children = ctx.host?.pullTree?.(uid, 1, 20) || []; } catch { children = []; }
    const model = highlightModel({ props: bag.props, string: bag.string, pageTitle: bag.pageTitle, children: (children || []).map((c) => ({ string: c?.string ?? "", props: c?.props ?? {} })) });
    if (!model) return null;
    const geo = highlightGeometry(bag.props);
    return { ...model, rects: geo?.rects || [], page: model.page ?? geo?.page ?? null };
  };

  const spansOf = async (pdfUid, n) => {
    if (!pdfUid || !(n >= 1)) return [];
    try { return textSpans(await ctx.pageText?.(pdfUid, n)); } catch { return []; }
  };

  // The PDF's reference list from its last pages (REF_PAGES, then twice that when no heading is found), once per PDF.
  const referencesOf = async (pdfUid) => {
    if (!pdfUid) return [];
    if (refsByPdf.has(pdfUid)) return refsByPdf.get(pdfUid);
    const job = (async () => {
      let count = 0;
      try { count = Number(await ctx.pageCount?.(pdfUid)) || 0; } catch { count = 0; }
      if (!count) return [];
      const lines = [];
      let from = count + 1;
      for (const want of [REF_PAGES, REF_PAGES * 2]) {
        const first = Math.max(1, count - want + 1);
        const fresh = [];
        // A board closed while the pages are read stops here: no page is asked for after dispose.
        for (let n = first; n < from; n += 1) {
          if (disposed) return [];
          fresh.push(...pageLines(await spansOf(pdfUid, n)));
        }
        if (disposed) return [];
        lines.unshift(...fresh);
        from = first;
        const refs = parseReferences(lines);
        if (refs.length && lines.some((l) => /^(?:\d+\.?\s*)?(references|bibliography|literature cited|works cited)/i.test(l.text))) return refs;
        if (first === 1) return refs;
      }
      return parseReferences(lines);
    })();
    refsByPdf.set(pdfUid, job);
    const refs = await job;
    if (!refs.length) refsByPdf.delete(pdfUid);
    return refs;
  };

  async function findCited(hl, pdfUid) {
    const markers = citationMarkers(hl.text);
    if (!markers.length) return { ok: false, quiet: "No citation marker in that highlight" };
    const self = markers[0].kind === "ref";
    const refs = self ? [] : await referencesOf(pdfUid);
    const resolved = resolveCitations(markers, refs);
    const found = [];
    for (const ref of resolved) {
      let hit = null;
      try { hit = bestLibraryHit(ref, ctx.libraryRows?.(ref, libraryNeedles(ref)) || [], { skip: pdfUid }); } catch { hit = null; }
      found.push({ ref, hit });
    }
    const unresolved = found.length ? [] : markers.slice(0, 1);
    return { ok: true, cards: findCards(found, unresolved) };
  }

  async function askAi(action, hl, pdfUid, note, uid) {
    const ai = ctx.ai;
    if (!ai?.ready?.()) return { ok: false, quiet: SET_UP_AI };
    const paragraph = paragraphText(await spansOf(pdfUid, hl.page), hl.rects);
    let title = "";
    try { title = ctx.titleOf?.(pdfUid) || ""; } catch { title = ""; }
    const question = action === "ask" ? String(note || hl.note || "").trim() : "";
    const req = aiRequest({ action, text: hl.text, paragraph, page: hl.page, title, question });
    if (disposed) return { ok: false };
    const res = await ai.ask({ ...req, model: ai.model?.() || "" });
    if (!res?.ok) return { ok: false, quiet: `${HL_ACTION_LABELS[action]} did not finish: ${res?.error || "no answer"}` };
    const card = aiCard({ action, answer: res.text, question, hlUid: uid });
    if (!card) return { ok: false, quiet: `${HL_ACTION_LABELS[action]}: the model returned nothing` };
    return { ok: true, cards: [card] };
  }

  async function runOne(row, action, { manual }) {
    if (disposed) return { uid: row.uid, status: "gone" };
    if (ctx.session?.hlResultFor?.(row.uid)) {
      if (manual) toast("That highlight has its result card already");
      return { uid: row.uid, status: "has-result" };
    }
    const hl = readHighlight(row.uid);
    if (!hl || (!hl.text && !hl.image)) return { uid: row.uid, status: "unreadable" };
    let pdfUid = row.pdfUid || "";
    if (!pdfUid) { try { pdfUid = ctx.pdfOf?.(row.uid) || ""; } catch { pdfUid = ""; } }
    let out;
    try {
      out = action === "find-cited" ? await findCited(hl, pdfUid) : await askAi(action, hl, pdfUid, row.note, row.uid);
    } catch {
      out = { ok: false, quiet: `${HL_ACTION_LABELS[action]} did not finish` };
    }
    if (disposed) return { uid: row.uid, status: "gone" };
    if (!out.ok) {
      if (out.quiet) toast(out.quiet);
      return { uid: row.uid, status: "failed" };
    }
    // Another run may have landed its card while this one waited.
    if (ctx.session?.hlResultFor?.(row.uid)) return { uid: row.uid, status: "has-result" };
    let anchor = "";
    try { anchor = ctx.anchorOf?.(row.uid, pdfUid) || ""; } catch { anchor = ""; }
    const cards = out.cards.map((card, i) => {
      const at = ctx.place?.(anchor, { w: card.w, h: card.h }, i) || { x: 0, y: 0 };
      return { ...card, x: at.x, y: at.y };
    });
    const res = await ctx.session?.writeHlResult?.({ hlUid: row.uid, action, anchorUid: anchor, cards });
    if (!res?.ok) {
      toast(`${HL_ACTION_LABELS[action]} could not add its card`);
      return { uid: row.uid, status: "failed" };
    }
    return { uid: row.uid, status: "done", cards: res.uids };
  }

  return {
    // Rows whose colour has no rule on this board are skipped: nothing is read or sent for them.
    run(rows, { manual = false } = {}) {
      if (disposed) return Promise.resolve([]);
      const rules = ctx.rules?.() || [];
      const jobs = [];
      let unruled = 0;
      for (const row of Array.isArray(rows) ? rows : []) {
        const action = row?.uid ? hlRuleFor(rules, row.color) : "";
        if (!action) { unruled += 1; continue; }
        const queued = queue.add(row.uid, () => runOne(row, action, { manual }));
        if (!queued) { jobs.push(Promise.resolve({ uid: row.uid, status: "running" })); continue; }
        jobs.push(queued.then((r) => {
          const res = r || { uid: row.uid, status: disposed ? "gone" : "failed" };
          try { ctx.onDone?.(res); } catch { /* host */ }
          return res;
        }));
      }
      if (manual && !jobs.length && unruled) toast("No highlight action for that colour on this board");
      return Promise.all(jobs);
    },
    busy: () => queue.running() + queue.waiting(),
    dispose() {
      disposed = true;
      queue.clear();
      refsByPdf.clear();
    },
  };
}
