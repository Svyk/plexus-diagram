// HEP-9: Focused flashcard study modal for any Plexus board.
// Modal floating surface (markFloat({ modal: true })): swallows all keys while open so the board behind is untouched.
// Zero writes until the user rates a card; each rating commits in one host.group undo step.

import { buildStudyDeck, formatIntervalShort, planReviewWrites, scheduleReview } from "../model/flashcards.js";
import { hostTone, markFloat } from "./float-surface.js";

const RATINGS = [
  { id: "again", key: "1", label: "Again" },
  { id: "hard", key: "2", label: "Hard" },
  { id: "good", key: "3", label: "Good" },
  { id: "easy", key: "4", label: "Easy" },
];

function renderAnswerTree(doc, nodes, depth = 0) {
  const ul = doc.createElement("ul");
  ul.className = `pxd-study__list pxd-study__list--d${Math.min(depth, 4)}`;
  for (const node of nodes || []) {
    const li = doc.createElement("li");
    li.className = "pxd-study__item";
    if (node.text) {
      const span = doc.createElement("span");
      span.className = "pxd-study__item-text";
      span.textContent = node.text;
      li.append(span);
    }
    if (Array.isArray(node.children) && node.children.length) {
      li.append(renderAnswerTree(doc, node.children, depth + 1));
    }
    ul.append(li);
  }
  return ul;
}

export function openStudyModal({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis,
  root = null,
  mountOn = doc?.body,
  board = null,
  getBoard = null,
  boardTitle = "",
  host = null,
  resolve = null,
  childrenOf = null,
  now = () => Date.now(),
  initialDueOnly = false,
  onGoToCard = null,
  onClose = null,
  toast = null,
} = {}) {
  const currentBoard = () => (typeof getBoard === "function" ? (getBoard() || board) : board);
  const prior = doc?.activeElement || null;
  const resolveFn = typeof resolve === "function"
    ? resolve
    : (uid) => {
        try { return host?.blockString?.(uid) ?? ""; } catch { return ""; }
      };
  const childrenFn = typeof childrenOf === "function"
    ? childrenOf
    : (uid, extra) => {
        if (!host) return [];
        const targetUid = extra?.kind === "page"
          ? (extra.uid || (extra.title ? host.pageUid?.(extra.title) : null))
          : uid;
        if (!targetUid) return [];
        try { return host.pullTree?.(targetUid, 3, 60) || []; } catch { return []; }
      };

  const modal = doc.createElement("div");
  const isDark = root?.classList?.contains?.("pxd-root--dark") || hostTone(doc, win) === "dark";
  modal.className = `pxd-study pxd-tokens${isDark ? " pxd-tokens--dark" : ""}`;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-label", "Study flashcards");
  markFloat(modal, { modal: true });

  const backdrop = doc.createElement("div");
  backdrop.className = "pxd-study__backdrop";

  const dialog = doc.createElement("div");
  dialog.className = "pxd-study__dialog pxd-chrome";
  dialog.tabIndex = -1;

  const head = doc.createElement("div");
  head.className = "pxd-study__head";

  const titleWrap = doc.createElement("div");
  titleWrap.className = "pxd-study__title-wrap";
  const titleEl = doc.createElement("h2");
  titleEl.className = "pxd-study__title";
  titleEl.textContent = boardTitle ? `Study · ${boardTitle}` : "Study flashcards";
  const progressEl = doc.createElement("div");
  progressEl.className = "pxd-study__progress";
  titleWrap.append(titleEl, progressEl);

  const controls = doc.createElement("div");
  controls.className = "pxd-study__controls";
  const filterBtn = doc.createElement("button");
  filterBtn.type = "button";
  filterBtn.className = "pxd-btn pxd-study__filter";
  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "pxd-btn pxd-study__close";
  closeBtn.setAttribute("aria-label", "Close study session");
  closeBtn.textContent = "Close";
  controls.append(filterBtn, closeBtn);
  head.append(titleWrap, controls);

  const body = doc.createElement("div");
  body.className = "pxd-study__body";

  const foot = doc.createElement("div");
  foot.className = "pxd-study__foot";
  const gotoBtn = doc.createElement("button");
  gotoBtn.type = "button";
  gotoBtn.className = "pxd-btn pxd-study__goto";
  gotoBtn.textContent = "Go to card";
  const hintEl = doc.createElement("span");
  hintEl.className = "pxd-study__hint";
  hintEl.textContent = "Space reveal · 1–4 rate · Esc close";
  foot.append(gotoBtn, hintEl);

  dialog.append(head, body, foot);
  modal.append(backdrop, dialog);

  let closed = false;
  let dueOnly = Boolean(initialDueOnly);
  let deck = buildStudyDeck(currentBoard(), { resolve: resolveFn, childrenOf: childrenFn, now: now(), dueOnly });
  let index = 0;
  let revealed = false;
  let saving = false;
  let memoNoticeShown = false;
  const counts = { again: 0, hard: 0, good: 0, easy: 0 };
  const reviewedUids = new Set();

  const currentCard = () => (index < deck.cards.length ? deck.cards[index] : null);

  const updateHeader = () => {
    const totalShown = deck.cards.length;
    const dueRemaining = Math.max(0, deck.dueCount - reviewedUids.size);
    if (totalShown === 0) {
      progressEl.textContent = deck.total === 0 ? "0 cards" : `0 due · ${deck.total} total`;
    } else if (index >= totalShown) {
      progressEl.textContent = `Done · ${totalShown} of ${totalShown}`;
    } else {
      progressEl.textContent = `${index + 1} of ${totalShown} · ${dueRemaining} due`;
    }
    filterBtn.textContent = dueOnly ? "Due only" : "Study all";
    filterBtn.setAttribute("aria-pressed", dueOnly ? "true" : "false");
    filterBtn.classList.toggle("pxd-study__filter--active", dueOnly);
    const card = currentCard();
    gotoBtn.hidden = !card;
    gotoBtn.style.display = card ? "" : "none";
  };

  const commitRating = async (rating) => {
    const card = currentCard();
    if (!card || !revealed || saving || closed) return;
    saving = true;
    const t = now();
    const next = scheduleReview(card, rating, t);
    const ops = planReviewWrites(card.existingChildren, next, { memoMode: card.memoMode, parentUid: card.writeUid });

    const runOps = async () => {
      const created = [];
      for (const op of ops) {
        if (op.op === "update" && typeof host?.updateString === "function") {
          await host.updateString(op.uid, op.string);
          for (const child of card.existingChildren || []) {
            if ((child?.[":block/uid"] || child?.uid) === op.uid) {
              if (":block/string" in child) child[":block/string"] = op.string;
              else child.string = op.string;
            }
          }
        } else if (op.op === "create" && typeof host?.createBlock === "function") {
          const genUid = typeof host.generateUid === "function" ? host.generateUid() : undefined;
          const got = await host.createBlock({
            parentUid: op.parentUid || card.writeUid,
            order: op.order || "last",
            ...(genUid ? { uid: genUid } : {}),
            string: op.string,
          });
          const uid = typeof got === "string" ? got : (got?.uid || genUid || "");
          if (uid) created.push({ ":block/uid": uid, ":block/string": op.string });
        }
      }
      if (created.length) {
        card.existingChildren = [...(card.existingChildren || []), ...created];
      }
    };

    try {
      if (card.memoMode && !memoNoticeShown) {
        memoNoticeShown = true;
        toast?.("Roam Memo card — rated in session only (Roam Memo manages its schedule)");
      }
      if (ops.length && host) {
        if (typeof host.group === "function") await host.group(runOps, "Flashcard review");
        else await runOps();
      }
      counts[rating] = (counts[rating] || 0) + 1;
      if (card.due) reviewedUids.add(card.uid);
      // Update in-memory state so switching toggles or studying again reflects the latest schedule.
      card.intervalDays = next.intervalDays;
      card.ease = next.ease;
      card.reps = next.reps;
      card.nextDate = next.nextDate;
      card.nextDateTitle = next.nextDateTitle;
      card.due = false;
      index += 1;
      revealed = false;
    } catch {
      toast?.("Could not save flashcard review");
    } finally {
      saving = false;
      if (!closed) render();
    }
  };

  const render = () => {
    updateHeader();
    body.replaceChildren();

    if (deck.total === 0) {
      const empty = doc.createElement("div");
      empty.className = "pxd-study__empty";
      const heading = doc.createElement("div");
      heading.className = "pxd-study__empty-title";
      heading.textContent = "No flashcards on this board yet";
      const desc = doc.createElement("p");
      desc.className = "pxd-study__empty-desc";
      desc.textContent = "Add child blocks (or multiple lines) to any note, block, or page card to turn it into a flashcard.";
      empty.append(heading, desc);
      body.append(empty);
      return;
    }

    if (deck.cards.length === 0 && dueOnly) {
      const empty = doc.createElement("div");
      empty.className = "pxd-study__empty";
      const heading = doc.createElement("div");
      heading.className = "pxd-study__empty-title";
      heading.textContent = "All caught up for today";
      const desc = doc.createElement("p");
      desc.className = "pxd-study__empty-desc";
      desc.textContent = `${deck.total} ${deck.total === 1 ? "card" : "cards"} on this board, none due right now.`;
      const allBtn = doc.createElement("button");
      allBtn.type = "button";
      allBtn.className = "pxd-btn pxd-study__primary";
      allBtn.textContent = "Study all cards";
      allBtn.addEventListener("click", () => {
        dueOnly = false;
        rebuildDeck();
      });
      empty.append(heading, desc, allBtn);
      body.append(empty);
      return;
    }

    const card = currentCard();
    if (!card) {
      const done = doc.createElement("div");
      done.className = "pxd-study__summary";
      const heading = doc.createElement("h3");
      heading.className = "pxd-study__summary-title";
      heading.textContent = "Session complete";
      const totalReviewed = counts.again + counts.hard + counts.good + counts.easy;
      const stats = doc.createElement("div");
      stats.className = "pxd-study__summary-stats";
      stats.textContent = `Reviewed ${totalReviewed} ${totalReviewed === 1 ? "card" : "cards"} · Again ${counts.again} · Hard ${counts.hard} · Good ${counts.good} · Easy ${counts.easy}`;
      const actions = doc.createElement("div");
      actions.className = "pxd-study__summary-actions";
      const againBtn = doc.createElement("button");
      againBtn.type = "button";
      againBtn.className = "pxd-btn pxd-study__secondary";
      againBtn.textContent = "Study again";
      againBtn.addEventListener("click", () => {
        counts.again = 0; counts.hard = 0; counts.good = 0; counts.easy = 0;
        reviewedUids.clear();
        rebuildDeck();
      });
      const finishBtn = doc.createElement("button");
      finishBtn.type = "button";
      finishBtn.className = "pxd-btn pxd-study__primary";
      finishBtn.textContent = "Done";
      finishBtn.addEventListener("click", () => close());
      actions.append(againBtn, finishBtn);
      done.append(heading, stats, actions);
      body.append(done);
      return;
    }

    const cardEl = doc.createElement("div");
    cardEl.className = "pxd-study__card";
    cardEl.setAttribute("data-uid", card.uid);

    if (card.memoMode || deck.orderedBy === "trail") {
      const badges = doc.createElement("div");
      badges.className = "pxd-study__badges";
      if (deck.orderedBy === "trail" && deck.trailName) {
        const b = doc.createElement("span");
        b.className = "pxd-study__badge";
        b.textContent = `Trail · ${deck.trailName}`;
        badges.append(b);
      }
      if (card.memoMode) {
        const b = doc.createElement("span");
        b.className = "pxd-study__badge pxd-study__badge--memo";
        b.textContent = "Memo";
        badges.append(b);
      }
      cardEl.append(badges);
    }

    const front = doc.createElement("div");
    front.className = "pxd-study__front";
    front.textContent = card.front;
    cardEl.append(front);

    if (!revealed) {
      const revealWrap = doc.createElement("div");
      revealWrap.className = "pxd-study__reveal-wrap";
      const revealBtn = doc.createElement("button");
      revealBtn.type = "button";
      revealBtn.className = "pxd-btn pxd-study__reveal pxd-study__primary";
      revealBtn.textContent = "Show answer";
      revealBtn.addEventListener("click", () => {
        revealed = true;
        render();
      });
      revealWrap.append(revealBtn);
      cardEl.append(revealWrap);
    } else {
      const divider = doc.createElement("hr");
      divider.className = "pxd-study__divider";
      const back = doc.createElement("div");
      back.className = "pxd-study__back";
      back.append(renderAnswerTree(doc, card.back, 0));

      const ratings = doc.createElement("div");
      ratings.className = "pxd-study__ratings";
      const t = now();
      for (const r of RATINGS) {
        const preview = scheduleReview(card, r.id, t);
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = `pxd-btn pxd-study__rate pxd-study__rate--${r.id}`;
        btn.setAttribute("data-rating", r.id);
        btn.textContent = `${r.key} ${r.label} · ${formatIntervalShort(preview.intervalDays)}`;
        btn.setAttribute("aria-label", `${r.label}, next review in ${preview.intervalDays} ${preview.intervalDays === 1 ? "day" : "days"}`);
        btn.addEventListener("click", () => { void commitRating(r.id); });
        ratings.append(btn);
      }
      cardEl.append(divider, back, ratings);
    }

    body.append(cardEl);
  };

  const rebuildDeck = () => {
    deck = buildStudyDeck(currentBoard(), { resolve: resolveFn, childrenOf: childrenFn, now: now(), dueOnly });
    index = 0;
    revealed = false;
    render();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    const keyTarget = win || doc;
    keyTarget?.removeEventListener?.("keydown", onKey, true);
    keyTarget?.removeEventListener?.("keyup", onKeyUp, true);
    modal.remove();
    if (prior && prior !== doc?.body && prior.isConnected !== false && typeof prior.focus === "function") {
      try { prior.focus({ preventScroll: true }); } catch { try { prior.focus(); } catch { /* gone */ } }
    }
    onClose?.();
  };

  const onKeyUp = (event) => {
    if (closed) return;
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
  };

  const onKey = (event) => {
    if (closed) return;
    // Completely swallow keys while the study modal is open so the board behind never receives them.
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    if (event.key === "Escape") {
      event.preventDefault?.();
      close();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const card = currentCard();
    if (!card) {
      if (event.key === "Enter" || event.key === " ") {
        const tag = String(event.target?.tagName || "").toLowerCase();
        if (tag !== "button") {
          event.preventDefault?.();
          close();
        }
      }
      return;
    }
    if (!revealed) {
      if (event.key === " " || event.key === "Spacebar" || (event.key === "Enter" && event.target !== filterBtn && event.target !== closeBtn && event.target !== gotoBtn)) {
        event.preventDefault?.();
        revealed = true;
        render();
      }
      return;
    }
    const byKey = RATINGS.find((r) => r.key === event.key);
    if (byKey) {
      event.preventDefault?.();
      void commitRating(byKey.id);
    }
  };

  backdrop.addEventListener("click", (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  });
  for (const type of ["pointerdown", "pointerup", "click", "wheel", "contextmenu"]) {
    modal.addEventListener(type, (event) => event.stopPropagation?.());
  }
  closeBtn.addEventListener("click", (event) => {
    event.preventDefault?.();
    close();
  });
  filterBtn.addEventListener("click", () => {
    dueOnly = !dueOnly;
    rebuildDeck();
  });
  gotoBtn.addEventListener("click", () => {
    const card = currentCard();
    if (!card) return;
    const uid = card.uid;
    close();
    onGoToCard?.(uid);
  });

  const keyTarget = win || doc;
  keyTarget?.addEventListener?.("keydown", onKey, true);
  keyTarget?.addEventListener?.("keyup", onKeyUp, true);

  render();
  mountOn?.append?.(modal);
  try { dialog.focus({ preventScroll: true }); } catch { try { dialog.focus?.(); } catch { /* stub */ } }

  return {
    el: modal,
    close,
    isOpen: () => !closed,
    state: () => ({ open: !closed, dueOnly, index, revealed, total: deck.total, shown: deck.cards.length, dueCount: deck.dueCount, counts: { ...counts } }),
  };
}
