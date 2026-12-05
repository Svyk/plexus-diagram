// Roam Depot build: the on-device picture vector store is left out.
export const VECTOR_DB = "";
export const VECTOR_DB_VERSION = 0;
export const STORE_IMAGE_VECTORS = "";
export const DEFAULT_VECTOR_DIM = 512;
export function vectorDbName() { return ""; }
export function openVectorDb() { return Promise.resolve(null); }
export function createImageVectorStore() { return null; }
export function sharedImageVectorStore() { return null; }
export function acquireSharedImageVectorStore() { return { store: null, release() {} }; }
export function disposeSharedImageVectorStore() {}
