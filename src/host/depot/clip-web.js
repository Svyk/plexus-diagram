// Roam Depot build: the on-device picture-model engine is left out.
export function createClipWeb() { return null; }
export function clipModelInfo() { return null; }
export function clipRank() { return null; }
export function sharedClipEngine() { return null; }
export function acquireSharedClipEngine() { return { engine: null, release() {} }; }
export function cancelSharedClipEngine() {}
export function disposeSharedClipEngine() {}
