// Pinned MobileCLIP S0 assets. The extension bundle does not contain these bytes.
// createClipWeb fetches them only on demand, checks SHA-256 and byte length, and caches
// the bodies in Cache Storage ("plexus-diagram-models").

import { CACHE_NAME, ORT_BASE, ORT_FILES, ORT_VERSION, PAGES_ORIGIN, joinUrl } from "../ocr/manifest.js";

export { CACHE_NAME, ORT_BASE, ORT_FILES, ORT_VERSION, PAGES_ORIGIN, joinUrl };

export const CLIP_SCHEMA = "pxd-clip/1";
export const CLIP_ENGINE = "mobileclip-web";

const ID = "Xenova/mobileclip_s0";
const REVISION = "757d59c9c6870a76a4b0306f05f5061bca15c39f";
const DIM = 512;
const VISION = "fp32";
const TEXT = "q8";

export const CLIP_BASE = `https://huggingface.co/${ID}/resolve/${REVISION}/`;

export const CLIP_MODEL_INFO = Object.freeze({
  id: ID,
  revision: REVISION,
  dim: DIM,
  vision: VISION,
  text: TEXT,
  key: `${ID}@${REVISION}:d${DIM}:v-${VISION}:t-${TEXT}`,
});

export const CLIP_LICENCE = Object.freeze({
  models: "Apple Sample Code License (MobileCLIP)",
  runtime: "MIT",
  url: `${CLIP_BASE}LICENSE`,
  note: "Apple MobileCLIP-S0 weights redistributed in ONNX format at Xenova/mobileclip_s0 (downloaded at run time; not hosted in this repository). onnxruntime-web 1.30.0 is MIT.",
});

export const ORT_ASYNCIFY_FILES = Object.freeze({
  mjs: ORT_FILES.mjs,
  wasmMjs: Object.freeze({
    file: "ort-wasm-simd-threaded.asyncify.mjs",
    sha256: "3d1c85995364bb643302fc6fd877a0c3ba5ae72401815e0f24828a53d9191e28",
    bytes: 53057,
  }),
  wasm: Object.freeze({
    file: "ort-wasm-simd-threaded.asyncify.wasm",
    sha256: "39f9f0894d478800487ed9f7dbe92618498db320cf55c8e3d89adff8dce658da",
    bytes: 26781914,
  }),
});

export const CLIP_FILES = Object.freeze({
  vision: Object.freeze({
    file: "vision_model.onnx",
    path: "onnx/vision_model.onnx",
    url: `${CLIP_BASE}onnx/vision_model.onnx`,
    sha256: "17d3c037b1d488c10c50e09f6009ea5a198caef4e0e8f4ea5617b7cb2d067ac0",
    bytes: 45543630,
  }),
  text: Object.freeze({
    file: "text_model_quantized.onnx",
    path: "onnx/text_model_quantized.onnx",
    url: `${CLIP_BASE}onnx/text_model_quantized.onnx`,
    sha256: "b8557b10e5c23a0126c6d2e6eba48d240484979007917d128953b31618a04211",
    bytes: 42799238,
  }),
  tokenizer: Object.freeze({
    file: "tokenizer.json",
    path: "tokenizer.json",
    url: `${CLIP_BASE}tokenizer.json`,
    sha256: "72ed5c96db5729294468543e4bc75fce14ca63f58e37300290189ba1c1e52b85",
    bytes: 2224081,
  }),
});
