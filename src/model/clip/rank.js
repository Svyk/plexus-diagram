// Pure vector ranking over a flat Float32Array matrix (rows of dim=512).
// Validates lengths, finite numbers, and non-zero norms. Sorting ties keep row order.

export const CLIP_DIM = 512;

function assertDim(dim) {
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new RangeError(`dim must be a positive integer (got ${dim})`);
  }
}

function assertFloat32(name, arr) {
  if (!(arr instanceof Float32Array)) {
    throw new TypeError(`${name} must be a Float32Array`);
  }
}

function assertMatrix(matrix, dim) {
  assertDim(dim);
  assertFloat32("matrix", matrix);
  if (matrix.length % dim !== 0) {
    throw new RangeError(`matrix length (${matrix.length}) is not a multiple of dim (${dim})`);
  }
  return matrix.length / dim;
}

// Validate a vector of length `dim` and return a new unit-length Float32Array(dim).
export function normalizeVector(vec, dim = CLIP_DIM) {
  assertDim(dim);
  if (!vec || typeof vec.length !== "number") {
    throw new TypeError("vec must be an array-like of numbers");
  }
  if (vec.length !== dim) {
    throw new RangeError(`vec length (${vec.length}) must equal dim (${dim})`);
  }
  let sumSq = 0;
  for (let i = 0; i < dim; i += 1) {
    const v = vec[i];
    if (!Number.isFinite(v)) throw new RangeError(`vec[${i}] is not finite (${v})`);
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!(norm > 0) || !Number.isFinite(norm)) {
    throw new RangeError("Cannot normalize a zero-length vector");
  }
  const inv = 1 / norm;
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) out[i] = vec[i] * inv;
  return out;
}

// Validate every row of a flat Float32Array matrix and return a new matrix with unit-length rows.
export function normalizeMatrix(matrix, dim = CLIP_DIM) {
  const rows = assertMatrix(matrix, dim);
  const out = new Float32Array(matrix.length);
  for (let r = 0; r < rows; r += 1) {
    const base = r * dim;
    let sumSq = 0;
    for (let i = 0; i < dim; i += 1) {
      const v = matrix[base + i];
      if (!Number.isFinite(v)) throw new RangeError(`matrix[${r}][${i}] is not finite (${v})`);
      sumSq += v * v;
    }
    const norm = Math.sqrt(sumSq);
    if (!(norm > 0) || !Number.isFinite(norm)) {
      throw new RangeError(`matrix row ${r} has zero norm`);
    }
    const inv = 1 / norm;
    for (let i = 0; i < dim; i += 1) out[base + i] = matrix[base + i] * inv;
  }
  return out;
}

// Exact cosine similarity between two vectors of length `dim`.
export function cosineSimilarity(a, b, dim = CLIP_DIM) {
  assertDim(dim);
  if (!a || a.length !== dim) throw new RangeError(`a length (${a?.length}) must equal dim (${dim})`);
  if (!b || b.length !== dim) throw new RangeError(`b length (${b?.length}) must equal dim (${dim})`);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < dim; i += 1) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x)) throw new RangeError(`a[${i}] is not finite (${x})`);
    if (!Number.isFinite(y)) throw new RangeError(`b[${i}] is not finite (${y})`);
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!(denom > 0) || !Number.isFinite(denom)) {
    throw new RangeError("Cannot compute cosine similarity for a zero-length vector");
  }
  return dot / denom;
}

function makeExcludeFn(exclude) {
  if (exclude == null) return null;
  if (typeof exclude === "number") return (idx) => idx === exclude;
  if (exclude instanceof Set) return (idx) => exclude.has(idx);
  if (Array.isArray(exclude)) {
    const set = new Set(exclude);
    return (idx) => set.has(idx);
  }
  if (typeof exclude === "function") return exclude;
  throw new TypeError("exclude must be a row index, Set, array, or predicate function");
}

// Rank rows of `matrix` against `query` by cosine similarity (descending; ties keep row order).
// Validates every row and query for finite values and non-zero norms.
export function topRows(matrix, query, { k = 10, dim = CLIP_DIM, minScore = -Infinity, exclude = null } = {}) {
  const rows = assertMatrix(matrix, dim);
  if (!Number.isInteger(k) || k < 0) {
    throw new RangeError(`k must be a non-negative integer (got ${k})`);
  }
  if (typeof minScore !== "number" || Number.isNaN(minScore)) {
    throw new RangeError(`minScore must be a number (got ${minScore})`);
  }
  const q = normalizeVector(query, dim);
  const isExcluded = makeExcludeFn(exclude);

  // Validate all rows first (even if k === 0 or excluded) so corrupted matrices fail loudly.
  const scored = [];
  for (let r = 0; r < rows; r += 1) {
    const base = r * dim;
    let dot = 0;
    let sumSq = 0;
    for (let i = 0; i < dim; i += 1) {
      const v = matrix[base + i];
      if (!Number.isFinite(v)) throw new RangeError(`matrix[${r}][${i}] is not finite (${v})`);
      dot += v * q[i];
      sumSq += v * v;
    }
    const norm = Math.sqrt(sumSq);
    if (!(norm > 0) || !Number.isFinite(norm)) {
      throw new RangeError(`matrix row ${r} has zero norm`);
    }
    if (k === 0 || isExcluded?.(r)) continue;
    const score = dot / norm;
    if (score >= minScore) scored.push({ index: r, score });
  }

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored.length > k ? scored.slice(0, k) : scored;
}

// Nearest rows to row `rowIndex` in `matrix` (excludes `rowIndex` unless `includeSelf: true`).
export function nearestRows(matrix, rowIndex, { k = 10, dim = CLIP_DIM, minScore = -Infinity, includeSelf = false } = {}) {
  const rows = assertMatrix(matrix, dim);
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= rows) {
    throw new RangeError(`rowIndex (${rowIndex}) out of range [0, ${rows - 1}]`);
  }
  const query = matrix.subarray(rowIndex * dim, (rowIndex + 1) * dim);
  return topRows(matrix, query, {
    k,
    dim,
    minScore,
    exclude: includeSelf ? null : rowIndex,
  });
}
