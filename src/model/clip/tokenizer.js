// Pure CLIP BPE tokenizer built from Hugging Face tokenizer.json (Xenova/mobileclip_s0).
// No runtime dependencies; matches the transformers.js CLIPTokenizer pipeline exactly:
//   unnormalized added tokens -> NFC -> collapse whitespace -> lowercase ->
//   normalized added tokens -> CLIP regex split -> GPT-2 byte-level encode ->
//   BPE with </w> end-of-word suffix -> BOS/EOS -> truncate to 77 -> pad with "!" (id 0).

export const CLIP_MAX_LENGTH = 77;

const SPLIT_RE = /'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;
const BYTE_LEVEL_RE = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
const BPE_CACHE_LIMIT = 4096;

function buildByteEncoder() {
  const table = new Array(256);
  const direct = new Uint8Array(256);
  for (let b = 33; b <= 126; b += 1) direct[b] = 1;
  for (let b = 161; b <= 172; b += 1) direct[b] = 1;
  for (let b = 174; b <= 255; b += 1) direct[b] = 1;
  let extra = 256;
  for (let b = 0; b < 256; b += 1) {
    table[b] = String.fromCharCode(direct[b] ? b : extra++);
  }
  return table;
}

const BYTE_TO_CHAR = buildByteEncoder();
const UTF8 = new TextEncoder();

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildAddedSplitRegex(tokens) {
  if (!tokens.length) return null;
  const sorted = [...tokens].sort((a, b) => b.content.length - a.content.length);
  return new RegExp(`(${sorted.map((t) => escapeRegExp(t.content)).join("|")})`, "g");
}

function normalizeText(text) {
  return String(text).normalize("NFC").replace(/\s+/g, " ").toLowerCase();
}

function byteEncodePiece(piece) {
  const bytes = UTF8.encode(piece);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += BYTE_TO_CHAR[bytes[i]];
  return out;
}

function parseTokenizerConfig(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  if (!data || typeof data !== "object" || !data.model?.vocab || !Array.isArray(data.model?.merges)) {
    throw new TypeError("Invalid CLIP tokenizer.json");
  }
  const vocab = new Map();
  for (const [tok, id] of Object.entries(data.model.vocab)) vocab.set(tok, id);

  const added = Array.isArray(data.added_tokens) ? data.added_tokens : [];
  const unnormalizedAdded = [];
  const normalizedAdded = [];
  for (const entry of added) {
    if (!entry || typeof entry.content !== "string" || !Number.isInteger(entry.id)) continue;
    vocab.set(entry.content, entry.id);
    if (entry.normalized) normalizedAdded.push(entry);
    else unnormalizedAdded.push(entry);
  }

  const ranks = new Map();
  const merges = data.model.merges;
  for (let i = 0; i < merges.length; i += 1) {
    const entry = merges[i];
    const key = Array.isArray(entry) ? `${entry[0]}\0${entry[1]}` : entry.replace(" ", "\0");
    if (!ranks.has(key)) ranks.set(key, i);
  }

  const endSuffix = typeof data.model.end_of_word_suffix === "string" ? data.model.end_of_word_suffix : "</w>";
  const bosToken = data.post_processor?.cls?.[0] ?? "<|startoftext|>";
  const eosToken = data.post_processor?.sep?.[0] ?? "<|endoftext|>";
  const unkToken = data.model.unk_token ?? eosToken;

  const bosId = data.post_processor?.cls?.[1] ?? vocab.get(bosToken);
  const eosId = data.post_processor?.sep?.[1] ?? vocab.get(eosToken);
  const unkId = vocab.get(unkToken) ?? eosId;
  const padId = vocab.get("!") ?? 0;

  if (!Number.isInteger(bosId) || !Number.isInteger(eosId) || !Number.isInteger(unkId)) {
    throw new Error("Missing required special token IDs in tokenizer.json");
  }

  return {
    vocab,
    ranks,
    endSuffix,
    bosId,
    eosId,
    unkId,
    padId,
    unnormalizedAdded: new Map(unnormalizedAdded.map((t) => [t.content, t.id])),
    normalizedAdded: new Map(normalizedAdded.map((t) => [t.content, t.id])),
    unnormalizedRe: buildAddedSplitRegex(unnormalizedAdded),
    normalizedRe: buildAddedSplitRegex(normalizedAdded),
  };
}

export function createClipTokenizer(json) {
  const cfg = parseTokenizerConfig(json);
  const bpeCache = new Map();

  function bpe(token) {
    if (!token) return [];
    const cached = bpeCache.get(token);
    if (cached) return cached;

    const word = Array.from(token);
    if (cfg.endSuffix) word[word.length - 1] += cfg.endSuffix;

    if (word.length > 1) {
      let symbols = word;
      while (symbols.length > 1) {
        let bestRank = Infinity;
        let bestPair = null;
        for (let i = 0; i < symbols.length - 1; i += 1) {
          const rank = cfg.ranks.get(`${symbols[i]}\0${symbols[i + 1]}`);
          if (rank !== undefined && rank < bestRank) {
            bestRank = rank;
            bestPair = [symbols[i], symbols[i + 1]];
          }
        }
        if (!bestPair) break;
        const [first, second] = bestPair;
        const next = [];
        let i = 0;
        while (i < symbols.length) {
          if (i < symbols.length - 1 && symbols[i] === first && symbols[i + 1] === second) {
            next.push(first + second);
            i += 2;
          } else {
            next.push(symbols[i]);
            i += 1;
          }
        }
        symbols = next;
      }
      if (bpeCache.size >= BPE_CACHE_LIMIT) bpeCache.clear();
      bpeCache.set(token, symbols);
      return symbols;
    }

    if (bpeCache.size >= BPE_CACHE_LIMIT) bpeCache.clear();
    bpeCache.set(token, word);
    return word;
  }

  function encodeNormalizedChunk(chunk, out) {
    const pieces = chunk.match(SPLIT_RE);
    if (!pieces) return;
    for (const piece of pieces) {
      const subPieces = piece.match(BYTE_LEVEL_RE);
      if (!subPieces) continue;
      for (const sub of subPieces) {
        const byteToken = byteEncodePiece(sub);
        const tokens = bpe(byteToken);
        for (const sym of tokens) {
          const id = cfg.vocab.get(sym);
          out.push(id !== undefined ? id : cfg.unkId);
        }
      }
    }
  }

  function encodeBody(rawText) {
    const text = rawText == null ? "" : String(rawText);
    if (!text) return [];
    const out = [];
    const outerParts = cfg.unnormalizedRe ? text.split(cfg.unnormalizedRe) : [text];
    for (const part of outerParts) {
      if (!part) continue;
      const specialId = cfg.unnormalizedAdded.get(part);
      if (specialId !== undefined) {
        out.push(specialId);
        continue;
      }
      const norm = normalizeText(part);
      const innerParts = cfg.normalizedRe ? norm.split(cfg.normalizedRe) : [norm];
      for (const inner of innerParts) {
        if (!inner) continue;
        const normSpecialId = cfg.normalizedAdded.get(inner);
        if (normSpecialId !== undefined) {
          out.push(normSpecialId);
          continue;
        }
        encodeNormalizedChunk(inner, out);
      }
    }
    return out;
  }

  function encode(text, { maxLength = CLIP_MAX_LENGTH, preserveEos = false } = {}) {
    if (!Number.isInteger(maxLength) || maxLength < 2) {
      throw new RangeError(`maxLength must be an integer >= 2 (got ${maxLength})`);
    }
    const body = encodeBody(text);
    const seq = [cfg.bosId, ...body, cfg.eosId];
    if (seq.length > maxLength) {
      seq.length = maxLength;
      if (preserveEos) seq[maxLength - 1] = cfg.eosId;
    }
    const inputIds = new Int32Array(maxLength);
    const attentionMask = new Int32Array(maxLength);
    for (let i = 0; i < seq.length; i += 1) {
      inputIds[i] = seq[i];
      attentionMask[i] = 1;
    }
    if (cfg.padId !== 0) {
      for (let i = seq.length; i < maxLength; i += 1) inputIds[i] = cfg.padId;
    }
    return { inputIds, attentionMask };
  }

  return Object.freeze({
    encode,
    maxLength: CLIP_MAX_LENGTH,
    bosId: cfg.bosId,
    eosId: cfg.eosId,
    padId: cfg.padId,
    unkId: cfg.unkId,
    vocabSize: cfg.vocab.size,
  });
}
