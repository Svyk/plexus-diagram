// PDF-7 / NAV-1 uid map. Keyed by enhanced-board child uids. No writes.

const REF = /^\(\(([^\s()]+)\)\)$/;
const keyOf = (boardUid, target) => `${boardUid}\0${target}`;

export function createCardCache() {
  const childBoard = new Map();
  const targetBoards = new Map();
  const boards = new Map();
  const titles = new Map();
  const cardBy = new Map();
  // Pulled blocks and pages for the current graph session. A board open fills these
  // from one read; later block and page reads reuse them.
  const reads = new Map();
  const pageReads = new Map();
  const linkedReads = new Map();
  const linkedTimes = new Map();
  const refBoards = new Map();
  const pageBoards = new Map();
  const refUids = new Set();
  const nativeKnown = new Set();
  const noteBoard = (map, key, boardUid) => {
    if (!key || !boardUid) return;
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(boardUid);
  };

  // W1-2: per board, the children keyed by uid and how many children hold each key (a target two cards share).
  const keyUse = new Map();
  // Bumped by every write of a board's children (setBoard, patchBoard, clear): a patch is only applied on top of the
  // list its writer last saw.
  const revs = new Map();
  let revNext = 1;
  const bump = (boardUid) => { revs.set(boardUid, revNext); revNext += 1; };
  let entriesWritten = 0;
  const dropChild = (boardUid, child) => {
    if (childBoard.get(child.uid) === boardUid) childBoard.delete(child.uid);
    for (const target of child.keys || []) {
      if (cardBy.get(keyOf(boardUid, target)) === child.uid) cardBy.delete(keyOf(boardUid, target));
      const set = targetBoards.get(target);
      if (!set) continue;
      set.delete(boardUid);
      if (set.size === 0) targetBoards.delete(target);
    }
  };
  const drop = (boardUid) => {
    const prev = boards.get(boardUid);
    if (!prev) return;
    for (const child of prev.values()) dropChild(boardUid, child);
    boards.delete(boardUid);
    keyUse.delete(boardUid);
    titles.delete(boardUid);
  };
  const childOf = (boardUid, child) => {
    const uid = child && typeof child.uid === "string" ? child.uid : "";
    if (!uid) return null;
    let target = child && typeof child.target === "string" ? child.target : "";
    if (!target && typeof child?.string === "string") {
      const match = REF.exec(child.string.trim());
      if (match) target = match[1];
    }
    const keys = [];
    for (const value of [uid, target]) if (value && !keys.includes(value)) keys.push(value);
    return { uid, target, keys };
  };
  const addChild = (boardUid, entry, list, use) => {
    entriesWritten += 1;
    for (const key of entry.keys) {
      remember(boardUid, key, entry.uid);
      use.set(key, (use.get(key) || 0) + 1);
    }
    list.set(entry.uid, entry);
    childBoard.set(entry.uid, boardUid);
  };

  const remember = (boardUid, target, cardUid) => {
    if (!target) return;
    cardBy.set(keyOf(boardUid, target), cardUid);
    let set = targetBoards.get(target);
    if (!set) {
      set = new Set();
      targetBoards.set(target, set);
    }
    set.add(boardUid);
  };

  return {
    setBoard(boardUid, title, children) {
      if (typeof boardUid !== "string" || boardUid === "") return;
      drop(boardUid);
      const name = typeof title === "string" && title.trim() ? title.trim() : "Untitled board";
      titles.set(boardUid, name);
      const list = new Map();
      const use = new Map();
      for (const child of children || []) {
        const entry = childOf(boardUid, child);
        if (entry) addChild(boardUid, entry, list, use);
      }
      boards.set(boardUid, list);
      keyUse.set(boardUid, use);
      bump(boardUid);
    },
    revOf(boardUid) {
      return revs.get(boardUid) || 0;
    },
    // W1-2: only the children that changed (`upserts`, same shape as setBoard's) or went (`removed` uids). False, with
    // nothing changed, when the patch could differ from setBoard: the board is not known yet, or a key a changed child
    // has or had is held by another child too (setBoard lets the last card in board order answer for it).
    patchBoard(boardUid, title, upserts, removed) {
      const list = boards.get(boardUid);
      const use = keyUse.get(boardUid);
      if (!list || !use) return false;
      const next = [];
      for (const child of upserts || []) {
        const entry = childOf(boardUid, child);
        if (entry) next.push(entry);
      }
      const shared = (key, own) => (use.get(key) || 0) - own > 0;
      for (const entry of next) {
        const old = list.get(entry.uid);
        for (const key of entry.keys) if (shared(key, old?.keys.includes(key) ? 1 : 0)) return false;
        for (const key of old?.keys || []) if (shared(key, 1)) return false;
      }
      for (const uid of removed || []) {
        const old = list.get(uid);
        for (const key of old?.keys || []) if (shared(key, 1)) return false;
      }
      const unuse = (entry) => {
        for (const key of entry.keys) {
          const n = (use.get(key) || 0) - 1;
          if (n > 0) use.set(key, n); else use.delete(key);
        }
      };
      for (const uid of removed || []) {
        const old = list.get(uid);
        if (!old) continue;
        dropChild(boardUid, old);
        unuse(old);
        list.delete(uid);
        // dropChild takes the board off every key of the child; a key another child keeps holds it again.
      }
      for (const entry of next) {
        const old = list.get(entry.uid);
        if (old) { dropChild(boardUid, old); unuse(old); }
        addChild(boardUid, entry, list, use);
      }
      // A key two children never share (checked above), so the board stays on every key a remaining child has.
      const name = typeof title === "string" && title.trim() ? title.trim() : "Untitled board";
      titles.set(boardUid, name);
      bump(boardUid);
      return true;
    },
    // W1-2: how many children setBoard and patchBoard have written (a test counter).
    entriesWritten() {
      return entriesWritten;
    },
    hasChild(uid) {
      return childBoard.has(uid);
    },
    hasTarget(uid) {
      return targetBoards.has(uid);
    },
    boardsOf(uid) {
      return [...(targetBoards.get(uid) || [])];
    },
    titleOf(boardUid) {
      return titles.get(boardUid) || "Untitled board";
    },
    entries() {
      const out = [];
      for (const [boardUid, list] of boards) {
        for (const child of list.values()) {
          out.push({
            uid: child.uid,
            cardUid: child.uid,
            target: child.target || "",
            boardUid,
            title: titles.get(boardUid) || "Untitled board",
          });
        }
      }
      return out;
    },
    cardOn(boardUid, target) {
      return cardBy.get(keyOf(boardUid, target)) || "";
    },
    targets() {
      return new Set(targetBoards.keys());
    },
    rememberBlock(uid, node) {
      if (typeof uid === "string" && uid && node && typeof node === "object") reads.set(uid, node);
    },
    blockOf(uid) {
      return reads.get(uid);
    },
    rememberPage(title, node) {
      if (typeof title === "string" && title && node && typeof node === "object") pageReads.set(title, node);
    },
    pageOf(title) {
      return pageReads.get(title);
    },
    rememberLinked(key, rows) {
      if (typeof key === "string" && key) {
        linkedReads.set(key, Array.isArray(rows) ? rows : []);
        linkedTimes.set(key, Date.now());
      }
    },
    hasLinked(key) {
      return linkedReads.has(key);
    },
    linkedAt(key) {
      return linkedTimes.get(key) || 0;
    },
    linkedOf(key) {
      return linkedReads.get(key) || [];
    },
    markRef(uid, boardUid) {
      if (typeof uid !== "string" || uid === "") return;
      refUids.add(uid);
      noteBoard(refBoards, uid, boardUid);
    },
    isRef(uid) {
      return refUids.has(uid);
    },
    refBoardsOf(uid) {
      return [...(refBoards.get(uid) || [])];
    },
    notePageBoard(title, boardUid) {
      noteBoard(pageBoards, title, boardUid);
    },
    pageBoardsOf(title) {
      return [...(pageBoards.get(title) || [])];
    },
    markNative(uid) {
      if (typeof uid === "string" && uid) nativeKnown.add(uid);
    },
    nativeKnown(uid) {
      return nativeKnown.has(uid);
    },
    forgetBlock(uid) {
      reads.delete(uid);
      refUids.delete(uid);
      refBoards.delete(uid);
      nativeKnown.delete(uid);
    },
    forgetLinked(key) {
      linkedReads.delete(key);
      linkedTimes.delete(key);
    },
    forgetPage(title) {
      pageReads.delete(title);
      pageBoards.delete(title);
      linkedReads.delete(`page:${title}`);
      linkedTimes.delete(`page:${title}`);
    },
    clear() {
      keyUse.clear();
      revs.clear();
      childBoard.clear();
      targetBoards.clear();
      boards.clear();
      titles.clear();
      cardBy.clear();
      reads.clear();
      pageReads.clear();
      linkedReads.clear();
      linkedTimes.clear();
      refBoards.clear();
      pageBoards.clear();
      refUids.clear();
      nativeKnown.clear();
    },
  };
}

// W1-2 (speed flag patchListeners): the cards of each built board, as noteCards hands them to the cache. A publish
// that changed a few items rewrites only those: an item that is the same object with the same string as last time
// is passed over without resolving its target. Any write to that board the noter did not make (setBoard from
// elsewhere, clear) makes the next note a full one.
// F1a-4: the noter keeps no item object. Per board it keeps each card's last child ({ uid, target, string }) and a
// WeakMap from item object to the string it had, so a closed board's items can be collected. `memo: false` (a board
// that is only swept, not shown) writes the cards in full and keeps nothing; forget(uid) drops a board's entry.
export function createCardNoter({ cache, pageUid = () => "" } = {}) {
  const seen = new Map(); // board uid -> { rev, known: WeakMap(item -> string), recs: Map(item uid -> { child, pass }) }
  let resolved = 0;
  let pass = 0;
  const childOf = (item) => {
    resolved += 1;
    let target = "";
    if (item.target?.kind === "block" && item.target.uid) target = item.target.uid;
    else if (item.target?.kind === "page" && item.target.title) target = pageUid(item.target.title) || "";
    return { uid: item.uid, target, string: typeof item.string === "string" ? item.string : "" };
  };
  const full = (board, title, keep = true) => {
    const recs = keep ? new Map() : null;
    const known = keep ? new WeakMap() : null;
    const children = [];
    for (const item of board.items.values()) {
      if (!item?.uid || item.type !== "card") continue;
      const child = childOf(item);
      children.push(child);
      if (keep) {
        recs.set(item.uid, { child, pass });
        known.set(item, child.string);
      }
    }
    cache.setBoard(board.uid, title, children);
    if (keep) seen.set(board.uid, { rev: cache.revOf?.(board.uid) || 0, known, recs });
    else seen.delete(board.uid);
  };
  return {
    note(board, title, { patch = true, memo: keep = true } = {}) {
      if (!board?.uid || !board.items) return;
      pass += 1;
      if (!keep) {
        full(board, title, false);
        return;
      }
      const memo = seen.get(board.uid);
      if (!patch || !memo || typeof cache.patchBoard !== "function" || memo.rev !== (cache.revOf?.(board.uid) || 0)) {
        full(board, title);
        return;
      }
      const recs = memo.recs;
      const known = memo.known;
      const upserts = [];
      let fromBefore = 0;
      let added = 0;
      for (const item of board.items.values()) {
        if (!item?.uid || item.type !== "card") continue;
        const rec = recs.get(item.uid);
        const string = typeof item.string === "string" ? item.string : "";
        if (rec) {
          fromBefore += 1;
          rec.pass = pass;
          // A page card whose page had no uid yet is asked again each time, as the full pass does.
          if (known.get(item) === string && !(rec.child.target === "" && item.target?.kind === "page")) continue;
          const child = childOf(item);
          known.set(item, string);
          if (child.target === rec.child.target && child.string === rec.child.string) continue;
          rec.child = child;
          upserts.push(child);
          continue;
        }
        const child = childOf(item);
        recs.set(item.uid, { child, pass });
        known.set(item, string);
        upserts.push(child);
        added += 1;
      }
      // Every item seen before was met again unless the list holds more than this pass reached.
      const removed = [];
      if (recs.size - added > fromBefore) {
        for (const [id, rec] of recs) if (rec.pass !== pass) removed.push(id);
      }
      for (const id of removed) recs.delete(id);
      if (!upserts.length && !removed.length) {
        const name = typeof title === "string" ? title : "";
        if (cache.titleOf?.(board.uid) === (name.trim() || "Untitled board")) return;
      }
      if (!cache.patchBoard(board.uid, title, upserts, removed)) {
        full(board, title);
        return;
      }
      memo.rev = cache.revOf?.(board.uid) || 0;
    },
    forget(boardUid) {
      seen.delete(boardUid);
    },
    // F1a-4: boards and card entries the noter keeps (a test counter).
    stats() {
      let entries = 0;
      for (const memo of seen.values()) entries += memo.recs.size;
      return { boards: seen.size, entries };
    },
    // How many card entries were worked out (a target resolved), all boards: a test counter.
    resolved: () => resolved,
  };
}
