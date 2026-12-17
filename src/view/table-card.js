// Host for one Roam table inside a card. The live block is renderBlock, never a
// flattened child list. The grid renders in world units and scales with the
// board like any card body (Roam Grid divides pointer deltas by the ancestor's
// scale). Open grid mounts a second render at 100% on .pxd-root, outside the
// transformed .pxd-world, as the editing surface.

function drawBlock(renderBlock, el, uid) {
  if (typeof renderBlock !== "function" || !el) return;
  try { renderBlock(el, uid); } catch { /* Roam declined this block */ }
}

function outlineNodesOf(root) {
  if (!root || typeof root.querySelectorAll !== "function") return [];
  const all = [...root.querySelectorAll(".rm-block-children")];
  return all.filter((node) => !node.closest?.(".roam-table, .rm-table, .rg-root"));
}

function isHiddenNode(node, view) {
  if (!node) return true;
  if (String(node.style?.display || "").toLowerCase() === "none") return true;
  try {
    const cs = view?.getComputedStyle?.(node);
    const disp = cs?.display || cs?.getPropertyValue?.("display") || "";
    if (String(disp).toLowerCase() === "none") return true;
  } catch { /* stub */ }
  return false;
}

function setStyleImportant(st, prop, camel, value) {
  if (!st) return;
  if (typeof st.getPropertyValue === "function" && typeof st.getPropertyPriority === "function") {
    if (st.getPropertyValue(prop) === value && st.getPropertyPriority(prop) === "important") return;
    st.setProperty(prop, value, "important");
    return;
  }
  if (st[prop] === value && (!camel || st[camel] === value)) return;
  if (typeof st.setProperty === "function") st.setProperty(prop, value, "important");
  else st[prop] = value;
  if (camel) st[camel] = value;
}

function gridRootOf(root) {
  return root?.querySelector?.(".rg-root, [data-roam-grid-uid]") || null;
}

function nativeTableOf(root) {
  if (!root) return null;
  if (typeof root.querySelectorAll === "function") {
    for (const t of root.querySelectorAll("table")) {
      if (!t.closest?.(".rg-native-hidden, .rg-root")) return t;
    }
    for (const w of root.querySelectorAll(".roam-table, .rm-table")) {
      if (!w.classList?.contains?.("rg-native-hidden") && !w.closest?.(".rg-root")) return w;
    }
  }
  const hit = root.querySelector?.("table") || root.querySelector?.(".roam-table, .rm-table") || null;
  if (!hit || hit.closest?.(".rg-native-hidden, .rg-root")) return null;
  return hit;
}

function syncGridHost(host, fit, scope, { notifyLarge = false } = {}) {
  const rg = gridRootOf(scope || fit);
  if (!rg) return false;
  for (let cur = rg.parentElement; cur && cur !== fit && cur !== host; cur = cur.parentElement) {
    const st = cur.style;
    if (!st) continue;
    const tag = String(cur.tagName || "").toUpperCase();
    if (tag === "SPAN") setStyleImportant(st, "display", "display", "block");
    setStyleImportant(st, "height", "height", "100%");
    setStyleImportant(st, "min-height", "minHeight", "0");
    if (st.width && st.width !== "100%") setStyleImportant(st, "width", "width", "100%");
    if (st.maxWidth && st.maxWidth !== "none" && st.maxWidth !== "100%") setStyleImportant(st, "max-width", "maxWidth", "none");
  }
  const rgs = rg.style;
  if (rgs) {
    setStyleImportant(rgs, "width", "width", "100%");
    setStyleImportant(rgs, "height", "height", "100%");
    setStyleImportant(rgs, "max-width", "maxWidth", "none");
    setStyleImportant(rgs, "min-width", "minWidth", "0");
    setStyleImportant(rgs, "margin", "margin", "0");
  }
  const vp = rg.querySelector?.(".rg-viewport") || null;
  if (vp?.style) {
    setStyleImportant(vp.style, "max-height", "maxHeight", "none");
    setStyleImportant(vp.style, "min-height", "minHeight", "0");
  }
  if (notifyLarge && rg.classList?.contains?.("rg-large-root") && vp && typeof vp.dispatchEvent === "function") {
    try {
      const Ev = host?.ownerDocument?.defaultView?.Event || globalThis.Event;
      vp.dispatchEvent(typeof Ev === "function" ? new Ev("scroll") : { type: "scroll" });
    } catch { /* stub */ }
  }
  return true;
}

export function fitTableHost(host, fit, scope, cardRect = null) {
  if (!host || !fit) return false;
  const clearFit = () => {
    if (!fit.style) return;
    if (fit.style.transform) fit.style.transform = "";
    if (fit.style.transformOrigin) fit.style.transformOrigin = "";
    if (fit.style.width) fit.style.width = "";
    if (fit.style.marginBottom) fit.style.marginBottom = "";
    if (host.style?.overflowX) host.style.overflowX = "";
  };
  const root = scope || fit;
  const rg = gridRootOf(root);
  if (rg || host.classList?.contains?.("pxd-roam-table--grid")) {
    if (rg) host.classList?.add?.("pxd-roam-table--grid");
    clearFit();
    host.__pxdScaledH = 0;
    if (rg) syncGridHost(host, fit, root, { notifyLarge: Boolean(cardRect) });
    return false;
  }
  const table = nativeTableOf(root);
  if (!table) { clearFit(); host.__pxdScaledH = 0; return false; }
  // Measure natural unscaled table + non-outline scroller content (never sibling outline children in fit).
  clearFit();
  const savedHostH = host.style ? (host.style.height ?? "") : null;
  let availW = 0;
  let naturalW = 0;
  let naturalH = 0;
  try {
    if (host.style) host.style.height = "auto";
    const hostW = Number(host.clientWidth) || 0;
    availW = hostW > 0
      ? hostW
      : (Number(cardRect?.w) > 26 ? Math.max(0, Number(cardRect.w) - 26) : 0);
    if (!(availW > 0)) { host.__pxdScaledH = 0; return false; }
    const tableW = Math.max(Number(table.scrollWidth) || 0, Number(table.offsetWidth) || 0);
    const tableH = Math.max(Number(table.scrollHeight) || 0, Number(table.offsetHeight) || 0);
    const wrap = table.closest?.(".roam-table, .rm-table") || null;
    const wrapH = Math.max(Number(wrap?.scrollHeight) || 0, Number(wrap?.offsetHeight) || 0);
    const main = table.closest?.(".rm-block-main") || root.querySelector?.(".rm-block-main") || null;
    const mainH = Math.max(Number(main?.scrollHeight) || 0, Number(main?.offsetHeight) || 0);
    const view = host.ownerDocument?.defaultView || globalThis.window || globalThis;
    const hasVisibleOutline = outlineNodesOf(root).some((node) => !isHiddenNode(node, view));
    naturalW = tableW > 0 ? tableW : (Number(fit.scrollWidth) || 0);
    if (!hasVisibleOutline) {
      const fitH = Math.max(Number(fit.scrollHeight) || 0, Number(fit.offsetHeight) || 0);
      const hostH = Number(host.scrollHeight) || 0;
      naturalH = Math.max(tableH, wrapH, mainH, fitH, hostH);
    } else {
      naturalH = Math.max(tableH, wrapH, mainH) || (Number(fit.scrollHeight) || 0);
    }
  } finally {
    if (host.style && savedHostH !== null) host.style.height = savedHostH;
  }
  let scale = 1;
  if (naturalW > availW + 1) {
    scale = Math.max(0.25, Math.min(1, Math.round((availW / naturalW) * 10000) / 10000));
    fit.style.transformOrigin = "top left";
    fit.style.transform = `scale(${scale})`;
    fit.style.width = `${naturalW}px`;
    // At the 0.25 scale floor the scaled table can still exceed availW; allow horizontal scroll instead of clipping.
    if (host.style) host.style.overflowX = naturalW * scale > availW + 1 ? "auto" : "hidden";
    if (naturalH > 0) fit.style.marginBottom = `${Math.floor(naturalH * scale - naturalH)}px`;
  }
  host.__pxdScaledH = naturalH > 0 ? Math.ceil(naturalH * scale) : 0;
  return true;
}

export function mountRoamTable(doc, parent, { uid, renderBlock, portalParent, unmount, cardRect = null } = {}) {
  const host = doc.createElement("div");
  host.className = "pxd-roam-table pxd-rs";
  if (uid) host.setAttribute("data-pxd-table", String(uid));
  const bar = doc.createElement("div");
  bar.className = "pxd-roam-table__bar";
  const open = doc.createElement("button");
  open.type = "button";
  open.className = "pxd-roam-table__open";
  open.setAttribute("aria-label", "Open grid");
  open.textContent = "Open grid";
  bar.append(open);
  const fit = doc.createElement("div");
  fit.className = "pxd-roam-table__fit";
  const live = doc.createElement("div");
  live.className = "pxd-rs__live";
  fit.append(live);
  host.append(bar, fit);
  parent?.append?.(host);

  const rec = { host, grid: false, overlay: null };
  drawBlock(renderBlock, live, uid);

  const view = doc.defaultView || globalThis.window || globalThis;
  const rafFn = typeof view.requestAnimationFrame === "function"
    ? (fn) => view.requestAnimationFrame(fn)
    : (typeof globalThis.requestAnimationFrame === "function" ? (fn) => globalThis.requestAnimationFrame(fn) : null);
  const cafFn = typeof view.cancelAnimationFrame === "function"
    ? (id) => view.cancelAnimationFrame(id)
    : (typeof globalThis.cancelAnimationFrame === "function" ? (id) => globalThis.cancelAnimationFrame(id) : null);

  const seeGrid = () => Boolean(gridRootOf(live));
  let lastCardRect = cardRect && typeof cardRect === "object" ? cardRect : null;
  let fitRaf = null;
  let fittedThisFrame = false;
  let fitPending = false;
  const applyGridClass = () => {
    rec.grid = seeGrid();
    host.classList.toggle("pxd-roam-table--grid", rec.grid);
    return rec.grid;
  };
  const flushFitFrame = () => {
    fitRaf = null;
    fittedThisFrame = false;
    if (!fitPending) return;
    fitPending = false;
    applyGridClass();
    fitTableHost(host, fit, live, lastCardRect);
  };
  const armFitFrame = () => {
    if (fitRaf != null) return;
    if (rafFn) fitRaf = rafFn(flushFitFrame);
    else flushFitFrame();
  };
  const scheduleFit = () => {
    fitPending = true;
    armFitFrame();
  };
  const fitNativeTable = (nextRect = null) => {
    if (nextRect && typeof nextRect === "object") lastCardRect = nextRect;
    if (applyGridClass()) {
      fitTableHost(host, fit, live, lastCardRect || nextRect || {});
      return;
    }
    if (fittedThisFrame) {
      scheduleFit();
      return;
    }
    const measured = fitTableHost(host, fit, live, lastCardRect);
    if (measured && rafFn) {
      fittedThisFrame = true;
      armFitFrame();
    }
  };
  const syncGrid = ({ deferred = false } = {}) => {
    if (applyGridClass()) {
      fitTableHost(host, fit, live, lastCardRect);
      return;
    }
    if (deferred) scheduleFit();
    else fitNativeTable();
  };

  const Obs = view.MutationObserver || globalThis.MutationObserver;
  let mo = null;
  if (typeof Obs === "function") {
    mo = new Obs((records) => {
      if (Array.isArray(records) && records.length > 0 && !records.some((r) => !r || r.type === "childList")) return;
      syncGrid({ deferred: true });
    });
    try { mo.observe(live, { childList: true, subtree: true }); } catch { /* stub */ }
  }
  const Ro = view.ResizeObserver || globalThis.ResizeObserver;
  let ro = null;
  if (typeof Ro === "function") {
    try {
      ro = new Ro(() => scheduleFit());
      ro.observe(host);
    } catch { ro = null; }
  }
  host.__pxdTableFit = fitNativeTable;
  host.__pxdMeasureTableH = (w = null) => {
    const rect = Number(w) > 0 ? { ...(lastCardRect || {}), w: Number(w) } : lastCardRect;
    fitTableHost(host, fit, live, rect);
    return Number(host.__pxdScaledH) || 0;
  };
  syncGrid();

  const portalRoot = () => {
    const given = portalParent && !portalParent.classList?.contains?.("pxd-world") ? portalParent : null;
    if (given) return given;
    const found = parent?.closest?.(".pxd-root");
    if (found && !found.classList?.contains?.("pxd-world")) return found;
    return doc.body || parent;
  };

  const closeOverlay = () => {
    const overlay = rec.overlay;
    if (!overlay) return;
    rec.overlay = null;
    const stage = overlay.querySelector?.(".pxd-table-overlay__stage");
    try { unmount?.(stage); } catch { /* not a roam root */ }
    try { overlay.remove(); } catch { /* already gone */ }
  };

  const openOverlay = () => {
    if (rec.overlay) return;
    const overlay = doc.createElement("div");
    overlay.className = "pxd-table-overlay";
    if (uid) overlay.setAttribute("data-pxd-table", String(uid));
    const close = doc.createElement("button");
    close.type = "button";
    close.className = "pxd-table-overlay__close";
    close.setAttribute("aria-label", "Close grid");
    close.textContent = "Close";
    const stage = doc.createElement("div");
    stage.className = "pxd-table-overlay__stage pxd-rs__live";
    overlay.append(close, stage);
    portalRoot()?.append?.(overlay);
    rec.overlay = overlay;
    drawBlock(renderBlock, stage, uid);
    close.addEventListener("pointerdown", (event) => { event.stopPropagation(); });
    close.addEventListener("click", (event) => { event.stopPropagation(); closeOverlay(); });
  };

  open.addEventListener("pointerdown", (event) => { event.stopPropagation(); });
  open.addEventListener("click", (event) => { event.stopPropagation(); openOverlay(); });

  const onKey = (event) => {
    if (event.key !== "Escape" || !rec.overlay) return;
    const field = event.target?.closest?.("input, textarea, [contenteditable=\"true\"], [contenteditable=\"\"]");
    if (field && rec.overlay.contains?.(field)) return;
    closeOverlay();
    event.stopPropagation();
  };
  view.addEventListener?.("keydown", onKey, true);

  host.__pxdEmbedMo = {
    disconnect() {
      if (fitRaf != null) {
        try { cafFn?.(fitRaf); } catch { /* already off */ }
        fitRaf = null;
      }
      fitPending = false;
      fittedThisFrame = false;
      try { mo?.disconnect(); } catch { /* already off */ }
      mo = null;
      try { ro?.disconnect(); } catch { /* already off */ }
      ro = null;
      host.__pxdTableFit = null;
      try { view.removeEventListener?.("keydown", onKey, true); } catch { /* already off */ }
      closeOverlay();
    },
  };
  return host;
}
