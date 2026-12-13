// IMG-1: CLIP text prototypes for picture kinds, Int8-quantized (one scale per kind), base64.
// Made from ~/wo/pxd-images/kinds/protos.json (mean of 3-5 prompt embeddings per kind, CLIP ViT-B/32 text tower).
// Pure data and math: no model, no WASM, safe for the Depot build.

export const KIND_PROTO_DIM = 512;
export const KIND_PROTO_ORDER = Object.freeze(["photo","screenshot","chart","diagram","table","page","handwriting","cover"]);
const SCALES = [0.00467197,0.00464252,0.00446472,0.00436079,0.00449835,0.0048211,0.0046385,0.00478748];
const DATA = [
  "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",
  "A///BPsGAwIB/wH//QT/AP78BP0CB+34BAH7BQIC+v4BAQIDAdYE/wD7AQAAAAD///ACAfsLAvsCAgAAAgADBQD+/QH+Af4G//X8AgL9AwP+/v/8AwUBAQEB",
  "/gED+wD8BAH+//3/Af8CAQD8AAEA/vwHBv0D/P/+/v0D/gYBAAD+fwAA/gH//wIAAAL+Bfz/Bf/+APz+Af4D/QIJAAH8AvUAAAT4Af79AAX///kCBwH+AgEB",
  "AAAPAf8GAQYCAwUB/gAF/gYB/QD5/QX6/wL+//8A+vwA/QQBAgEDAv/o/QD9AQH8Cf4CBf4D+wD++wID/gAAAwEEAP7/+//+AgT8BAEBAwH88AT/gf79/QP/",
  "/wIA/QL8//0AAvwC/gH0Av0BAQEDBAP+9wH+//8C/wUDBAECAf0C//0GAB4BAf/8CQQC+QAA+AYAAQECAf/9BP39AwEEAQMC5AD+/AACAAP8A/kF/gEBAQD4",
  "CP/9AfgB/gP+/AABAQH7/P0EAQT++wL6+P3//vwAAQP+AgX+/P0C/AAC+/z3AgMAAwb9B/sABv8DAwEBBf8A/gAF/f8F/f0A/P/7B/7/Af8CAAMEAAH6/wP/",
  "/QH9/vgE//z/AvwAAf39/gX/AAIA/wIB/AP9EgDvABEBAQIAAgD+AQT9/fv/AQ==",
].join("");

function decodeBase64(text) {
  if (typeof atob === "function") {
    const bin = atob(text);
    const out = new Int8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = (bin.charCodeAt(i) << 24) >> 24;
    return out;
  }
  const raw = globalThis.Buffer.from(text, "base64");
  return new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength);
}

let decoded = null;

// { kind: Float32Array(512) } with unit length; decoded once and shared.
export function decodeProtos() {
  if (decoded) return decoded;
  const q = decodeBase64(DATA);
  const out = {};
  KIND_PROTO_ORDER.forEach((kind, i) => {
    const v = new Float32Array(KIND_PROTO_DIM);
    let sum = 0;
    for (let j = 0; j < KIND_PROTO_DIM; j += 1) {
      const x = q[i * KIND_PROTO_DIM + j] * SCALES[i];
      v[j] = x;
      sum += x * x;
    }
    const inv = sum > 0 ? 1 / Math.sqrt(sum) : 0;
    for (let j = 0; j < KIND_PROTO_DIM; j += 1) v[j] *= inv;
    out[kind] = v;
  });
  decoded = Object.freeze(out);
  return decoded;
}
