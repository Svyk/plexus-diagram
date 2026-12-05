// Pure zoom and pan arithmetic for the Quick Look picture viewer.
// Coordinates: image top-left sits at (x, y) in stage CSS pixels; rendered size is (w * scale, h * scale).

export const MAX_ZOOM = 4;
export const KEY_ZOOM_STEP = 1.25;

const dim = (box) => {
  const w = Number(box?.width ?? box?.w);
  const h = Number(box?.height ?? box?.h);
  return {
    w: Number.isFinite(w) && w > 0 ? w : 0,
    h: Number.isFinite(h) && h > 0 ? h : 0,
  };
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Fitted scale for a picture inside a stage; never enlarges past natural size (1).
export function fitScale(image, stage) {
  const img = dim(image);
  const stg = dim(stage);
  if (!img.w || !img.h || !stg.w || !stg.h) return 1;
  return Math.min(1, stg.w / img.w, stg.h / img.h);
}

// Initial fitted, centered view state.
export function fitView(image, stage) {
  const img = dim(image);
  const stg = dim(stage);
  const scale = fitScale(img, stg);
  return {
    scale,
    x: (stg.w - img.w * scale) / 2,
    y: (stg.h - img.h * scale) / 2,
  };
}

// Clamps pan so an axis smaller than the stage stays centered and an oversized axis never exposes empty edge.
export function clampPan(state, image, stage) {
  const img = dim(image);
  const stg = dim(stage);
  const scale = Number.isFinite(state?.scale) && state.scale > 0 ? state.scale : fitScale(img, stg);
  const rw = img.w * scale;
  const rh = img.h * scale;
  const rawX = Number.isFinite(state?.x) ? state.x : (stg.w - rw) / 2;
  const rawY = Number.isFinite(state?.y) ? state.y : (stg.h - rh) / 2;
  const x = rw <= stg.w ? (stg.w - rw) / 2 : clamp(rawX, stg.w - rw, 0);
  const y = rh <= stg.h ? (stg.h - rh) / 2 : clamp(rawY, stg.h - rh, 0);
  return { scale, x, y };
}

// Re-fits a fitted picture on stage resize, or clamps a zoomed picture to the new [fitScale, MAX_ZOOM] and pan limits.
export function resizeView(state, image, stage, { fitted = false } = {}) {
  if (fitted) return fitView(image, stage);
  const img = dim(image);
  const stg = dim(stage);
  const min = fitScale(img, stg);
  const cur = Number.isFinite(state?.scale) && state.scale > 0 ? state.scale : min;
  if (cur <= min + 1e-4) return fitView(img, stg);
  const scale = clamp(cur, min, MAX_ZOOM);
  return clampPan({ scale, x: state?.x, y: state?.y }, img, stg);
}

// Zooms to nextScale (clamped to [fitScale, MAX_ZOOM]) while keeping the stage point stationary.
export function zoomAt(state, nextScale, point, image, stage) {
  const img = dim(image);
  const stg = dim(stage);
  const min = fitScale(img, stg);
  const curScale = Number.isFinite(state?.scale) && state.scale > 0 ? state.scale : min;
  const scale = clamp(Number.isFinite(nextScale) ? nextScale : curScale, min, MAX_ZOOM);
  const px = Number.isFinite(point?.x) ? point.x : stg.w / 2;
  const py = Number.isFinite(point?.y) ? point.y : stg.h / 2;
  const curX = Number.isFinite(state?.x) ? state.x : (stg.w - img.w * curScale) / 2;
  const curY = Number.isFinite(state?.y) ? state.y : (stg.h - img.h * curScale) / 2;
  const ratio = scale / curScale;
  const x = px - (px - curX) * ratio;
  const y = py - (py - curY) * ratio;
  return clampPan({ scale, x, y }, img, stg);
}

export function panBy(state, dx, dy, image, stage) {
  const sx = Number.isFinite(dx) ? dx : 0;
  const sy = Number.isFinite(dy) ? dy : 0;
  return clampPan({ scale: state.scale, x: state.x + sx, y: state.y + sy }, image, stage);
}

export function canPan(state, image, stage) {
  const img = dim(image);
  const stg = dim(stage);
  const scale = Number.isFinite(state?.scale) ? state.scale : 0;
  return img.w * scale > stg.w + 0.5 || img.h * scale > stg.h + 0.5;
}

// Switches between fitted scale and natural size (100%), about the pointer.
export function toggleFitActual(state, point, image, stage) {
  const fit = fitScale(image, stage);
  const cur = Number.isFinite(state?.scale) ? state.scale : fit;
  if (Math.abs(cur - fit) < 1e-4) {
    if (fit >= 1 - 1e-4) return fitView(image, stage);
    return zoomAt(state, 1, point, image, stage);
  }
  return fitView(image, stage);
}

export function wheelZoomFactor(deltaY, ctrlKey = false) {
  const d = clamp(Number(deltaY) || 0, -240, 240);
  const k = ctrlKey ? 0.01 : 0.0025;
  return Math.exp(-d * k);
}

export function pictureTransform(state) {
  const x = Number.isFinite(state?.x) ? Math.round(state.x * 100) / 100 : 0;
  const y = Number.isFinite(state?.y) ? Math.round(state.y * 100) / 100 : 0;
  const s = Number.isFinite(state?.scale) ? Math.round(state.scale * 10000) / 10000 : 1;
  return `translate(${x}px, ${y}px) scale(${s})`;
}
