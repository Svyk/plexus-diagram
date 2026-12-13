// R9 B4: the face of a card that refs a roam-plexus library shape. The picture is an SVG data URL built from graph
// data (never a Roam render); the card keeps every block-ref behaviour. No graph write.

const IMAGE_SRC = /^data:image\//;

function stop(event) {
  event.stopPropagation?.();
}

function part(doc, node, tag, className) {
  let el = node.querySelector(`.${className}`);
  if (!el) {
    el = doc.createElement(tag);
    el.className = className;
    node.append(el);
  }
  return el;
}

export function renderShapeCard(doc, node, model, hooks = {}) {
  const el = node || doc.createElement("div");
  el.classList.add("pxd-shape-card");
  // R10 Y4: the "Shape cards" setting. Unframed: only the drawing (cards.js drops the card frame on the item).
  const unframed = hooks.look === "unframed";
  el.classList.toggle("pxd-shape-card--unframed", unframed);
  el.dataset.look = unframed ? "unframed" : "framed";
  const name = String(model?.name || "Shape");
  const src = typeof hooks.src === "string" && IMAGE_SRC.test(hooks.src) ? hooks.src : "";
  const show = hooks.tier === "detail" && hooks.visible !== false && src;
  let img = el.querySelector("img.pxd-shape-card__img");
  if (show) {
    if (!img) {
      img = doc.createElement("img");
      img.className = "pxd-shape-card__img";
      img.setAttribute("draggable", "false");
      el.prepend(img);
    }
    img.alt = name;
    if (img.src !== src) img.src = src;
    if (img.style) img.style.background = unframed ? "transparent" : "";
  } else if (img) {
    img.remove();
  }
  part(doc, el, "div", "pxd-shape-card__title").textContent = name;
  const bar = part(doc, el, "div", "pxd-shape-card__bar");
  bar.querySelector(".pxd-shape-card__sidebar")?.remove();
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.setAttribute("type", "button");
  btn.className = "pxd-shape-card__sidebar";
  btn.textContent = "Open in sidebar";
  btn.addEventListener("pointerdown", stop);
  btn.addEventListener("mousedown", stop);
  btn.addEventListener("click", (event) => {
    stop(event);
    if (typeof hooks.openSidebar === "function") hooks.openSidebar();
  });
  bar.append(btn);
  return el;
}
