// MN-2: session.margin. Start code holds only this: createMargin is a forwarder into the reader piece
// (scripts/pieces.mjs "read" lists src/margin/), so nothing of the margin loads until a pane asks for it.
import { extendSession } from "./session.js";
import { createMargin } from "./margin/index.js";

// session.margin is null until session.ensureMargin() builds it; releaseMargin() (the reader closed) and the session's
// end drop it.
export function installMargin(session, api) {
  let margin = null;
  Object.defineProperty(session, "margin", { get: () => margin, configurable: true, enumerable: false });
  session.ensureMargin = () => {
    if (margin) return margin;
    if (api.isGone?.()) return null;
    margin = createMargin({
      host: api.host,
      queue: api.queue,
      passNames: api.passNames,
      isGone: api.isGone,
      emit: api.emit,
    });
    return margin;
  };
  session.releaseMargin = () => {
    const m = margin;
    margin = null;
    try { m?.destroy?.(); } catch { /* already gone */ }
  };
  api.onDestroy?.(() => session.releaseMargin());
}

extendSession(installMargin);
