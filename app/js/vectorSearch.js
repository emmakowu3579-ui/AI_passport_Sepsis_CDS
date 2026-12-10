/**
 * Hybrid Vector & Lexical Clinical Search Engine (In-Browser)
 * Combines deterministic 384-dimensional cosine similarity (exact parity with
 * `scripts/generate_vector_index.py`: SHA-256 unigrams + MD5 character trigrams
 * + 15 clinical concept anchor clusters + trigger boosts), BM25-style lexical
 * query matching, and clinical trigger tag overlap.
 */

const VECTOR_DIMENSIONS = 384;

const CLINICAL_ANCHORS = [
  ["resuscitation", ["crystalloid", "bolus", "fluids", "saline", "balanced", "hypoperfusion", "volume", "30 ml/kg"]],
  ["hemodynamics", ["map", "blood pressure", "hypotension", "target", "norepinephrine", "vasopressor", "vasopressin", "epinephrine"]],
  ["antimicrobial", ["antibiotic", "empiric", "broad-spectrum", "culture", "de-escalation", "infusion", "bacteremia"]],
  ["renal_kidney", ["creatinine", "crcl", "clearance", "dialysis", "crrt", "nephrotoxic", "aki", "oliguria", "bun"]],
  ["hepatic_liver", ["bilirubin", "liver", "hepatic", "cirrhosis", "jaundice", "ast", "alt"]],
  ["coagulation", ["platelets", "thrombocytopenia", "coagulopathy", "bleeding", "ptt", "inr"]],
  ["metabolic_lactate", ["lactate", "lactic", "acidosis", "acidemia", "bicarbonate", "clearance", "cellular"]],
  ["respiratory_pulm", ["ventilation", "ards", "pao2", "fio2", "hypoxemia", "peep", "plateau pressure", "oxygen"]],
  ["sepsis_definition", ["sofa", "qsofa", "organ dysfunction", "dysregulated", "mortality", "septic shock"]],
  ["vancomycin", ["vancomycin", "mrsa", "trough", "auc", "loading dose", "glycopeptide"]],
  ["piperacillin", ["piperacillin", "tazobactam", "zosyn", "pseudomonas", "beta-lactam"]],
  ["cefepime", ["cefepime", "maxipime", "neurotoxicity", "encephalopathy", "cephalosporin"]],
  ["meropenem", ["meropenem", "carbapenem", "esbl", "seizure", "valproate"]],
  ["gentamicin", ["gentamicin", "aminoglycoside", "ototoxicity", "tubular necrosis", "synergy", "once-daily"]],
  ["adjunctive_care", ["hydrocortisone", "steroid", "transfusion", "hemoglobin", "insulin", "glucose"]]
];

const UTF8_ENCODER = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

function utf8Bytes(str) {
  if (UTF8_ENCODER) return UTF8_ENCODER.encode(str);
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256Hex(str) {
  const bytes = utf8Bytes(str);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, x => x.toString(16).padStart(8, "0")).join("");
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
];
const MD5_K = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000));

function md5Hex(str) {
  const bytes = utf8Bytes(str);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
      else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | (~D)); g = (7 * i) % 16; }
      const temp = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((temp << MD5_S[i]) | (temp >>> (32 - MD5_S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0].map(v => {
    const b = [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    return b.map(x => x.toString(16).padStart(2, "0")).join("");
  }).join("");
}

const _SHA256_CACHE = new Map();
function sha256HexCached(str) {
  let res = _SHA256_CACHE.get(str);
  if (res !== undefined) return res;
  res = sha256Hex(str);
  if (_SHA256_CACHE.size < 4096) _SHA256_CACHE.set(str, res);
  return res;
}

const _MD5_CACHE = new Map();
function md5HexCached(str) {
  let res = _MD5_CACHE.get(str);
  if (res !== undefined) return res;
  res = md5Hex(str);
  if (_MD5_CACHE.size < 4096) _MD5_CACHE.set(str, res);
  return res;
}

/**
 * Computes a unit-normalized 384-d query vector matching `scripts/generate_vector_index.py`
 * (`clinical-semantic-384d-v1`). Synchronous and <0.2 ms in the browser when warm.
 */
export function computeClinicalVector(text = "", triggers = [], category = "") {
  const lowerBase = String(text || "").toLowerCase();
  const fullLower = `${lowerBase} ${(triggers || []).join(" ").toLowerCase()} ${String(category || "").toLowerCase()}`;
  // Emulate Python 3 `re.findall(r'\b[a-z0-9_-]+\b', ...)` Unicode \w boundary semantics
  const pyBoundary = "(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))";
  const words = fullLower.match(new RegExp(`${pyBoundary}[a-z0-9_-]+${pyBoundary}`, "gu")) || [];
  const vec = new Float64Array(VECTOR_DIMENSIONS);

  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    const h = parseInt(sha256HexCached(w).slice(0, 8), 16) >>> 0;
    const dim = h % VECTOR_DIMENSIONS;
    const sign = ((h >>> 31) & 1) ? 1.5 : -1.5;
    vec[dim] += sign;

    if (w.length >= 4) {
      for (let i = 0; i <= w.length - 3; i++) {
        const tri = w.slice(i, i + 3);
        const hTri = parseInt(md5HexCached(tri).slice(0, 6), 16) >>> 0;
        const dimTri = hTri % VECTOR_DIMENSIONS;
        const signTri = ((hTri >>> 23) & 1) ? 0.5 : -0.5;
        vec[dimTri] += signTri;
      }
    }
  }

  for (let cIdx = 0; cIdx < CLINICAL_ANCHORS.length; cIdx++) {
    const keywords = CLINICAL_ANCHORS[cIdx][1];
    const clusterOffset = (cIdx * 10) % (VECTOR_DIMENSIONS - 20);
    let matchCount = 0;
    for (let k = 0; k < keywords.length; k++) {
      if (lowerBase.includes(keywords[k])) matchCount++;
    }
    if (matchCount > 0) {
      const weight = Math.sqrt(matchCount) * 2.5;
      for (let offset = 0; offset < 8; offset++) {
        vec[(clusterOffset + offset) % VECTOR_DIMENSIONS] += weight;
      }
    }
  }

  for (let t = 0; t < triggers.length; t++) {
    const trg = triggers[t];
    const hTrg = parseInt(sha256HexCached(String(trg)).slice(0, 6), 16) >>> 0;
    for (let offset = 0; offset < 4; offset++) {
      vec[(hTrg + offset * 17) % VECTOR_DIMENSIONS] += 3.0;
    }
  }

  let sqSum = 0;
  for (let i = 0; i < VECTOR_DIMENSIONS; i++) sqSum += vec[i] * vec[i];
  const norm = sqSum > 0 ? Math.sqrt(sqSum) : 1.0;
  const out = new Array(VECTOR_DIMENSIONS);
  for (let i = 0; i < VECTOR_DIMENSIONS; i++) {
    out[i] = Math.round((vec[i] / norm) * 1e5) / 1e5;
  }
  return out;
}

/**
 * Synthesizes a structured clinical query string from live patient physiology,
 * antimicrobial selection, and interventions for real-time hybrid vector search.
 */
export function buildBedsideQueryText(vitals = {}, labs = {}, sofa = {}, status = {}, alerts = [], selectedDrugs = [], interventions = {}) {
  const parts = ["sepsis management surviving sepsis campaign 2021"];
  if (sofa.total >= 2) parts.push("sofa organ dysfunction sepsis-3");
  if ((vitals.map !== null && vitals.map < 65) || (interventions.norepinephrine || 0) > 0) {
    parts.push("hypotension map target 65 mmhg norepinephrine vasopressor fluid resuscitation balanced crystalloid bolus 30 ml/kg");
  }
  if ((labs.lactate_mmol_l || 0) >= 2.0) {
    parts.push("hyperlactatemia lactate clearance resuscitation");
  }
  if ((labs.creatinine_mg_dl || 0) >= 1.5 || (sofa.renal || 0) >= 1) {
    parts.push("acute kidney injury renal creatinine clearance dose adjustment nephrotoxic");
  }
  if ((labs.bilirubin_total_mg_dl || 0) >= 2.0) {
    parts.push("hepatic dysfunction hyperbilirubinemia bilirubin");
  }
  if ((labs.platelets_k_ul !== null && labs.platelets_k_ul < 100)) {
    parts.push("thrombocytopenia platelets coagulopathy");
  }
  if ((sofa.resp || 0) >= 2 || (interventions.fluidBolusMlKg || 0) >= 30) {
    parts.push("hypoxemia fio2 respiratory pulmonary edema fluid responsiveness");
  }
  if ((interventions.norepinephrine || 0) >= 0.25) {
    parts.push("refractory septic shock vasopressin hydrocortisone steroid");
  }
  if (selectedDrugs && selectedDrugs.length > 0) {
    parts.push(`empiric antimicrobial antibiotic ${selectedDrugs.join(" ").replace(/_/g, " ")}`);
  }
  if (status && status.status === "Septic Shock") {
    parts.push("septic shock 1-hour bundle");
  }
  return parts.join(" ");
}

const CLINICAL_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "what", "when", "where",
  "which", "why", "how", "should", "would", "could", "are", "was", "were",
  "have", "has", "had", "not", "but", "can", "into", "about", "there", "their",
  "they", "them", "then", "than", "also", "very", "just", "please", "tell",
  "explain", "give", "patient", "current", "hour", "hours", "now"
]);

const CLINICAL_QUERY_EXPANSIONS = {
  pressor: ["norepinephrine", "vasopressin", "vasopressor", "map"],
  pressors: ["norepinephrine", "vasopressin", "vasopressor", "map"],
  vasopressor: ["norepinephrine", "vasopressin", "map", "shock"],
  levophed: ["norepinephrine", "vasopressor", "map"],
  fluid: ["crystalloid", "resuscitation", "lactate", "bolus"],
  fluids: ["crystalloid", "resuscitation", "lactate", "bolus"],
  bolus: ["crystalloid", "fluid", "resuscitation"],
  antibiotic: ["antimicrobial", "cefepime", "piperacillin", "vancomycin", "meropenem"],
  antibiotics: ["antimicrobial", "cefepime", "piperacillin", "vancomycin", "meropenem"],
  abx: ["antimicrobial", "cefepime", "piperacillin", "vancomycin", "meropenem"],
  kidney: ["renal", "creatinine", "aki", "nephrotoxic"],
  renal: ["creatinine", "aki", "clearance", "cefepime", "vancomycin"],
  aki: ["renal", "creatinine", "nephrotoxic", "zosyn", "vancomycin"],
  neurotoxicity: ["cefepime", "encephalopathy", "myoclonus", "renal"],
  encephalopathy: ["cefepime", "neurotoxicity", "renal"],
  steroid: ["hydrocortisone", "corticosteroid", "refractory", "shock"],
  steroids: ["hydrocortisone", "corticosteroid", "refractory", "shock"],
  risk: ["forecast", "early", "warning", "sofa", "lactate"],
  forecast: ["risk", "early", "warning", "sofa", "lactate"]
};

export function tokenizeClinicalQuery(text = "") {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length >= 2 && !CLINICAL_STOPWORDS.has(token));
}

export class LocalVectorIndex {
  constructor() {
    this.chunks = [];
    this.dimensions = 384;
    this.isLoaded = false;
    this._lexicalStats = null;
  }

  async load(url = "data/knowledge_index.json") {
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Failed to load knowledge index: ${resp.status} ${resp.statusText}`);
      }
      const data = await resp.json();
      this.chunks = data.chunks || [];
      this.dimensions = data.dimensions || 384;
      this.isLoaded = true;
      this._lexicalStats = null;
      this._ensureLexicalStats();
      console.log(`[VectorSearch] Successfully loaded ${this.chunks.length} chunks with ${this.dimensions}d vectors.`);
      return true;
    } catch (err) {
      console.error("[VectorSearch] Error loading vector index:", err);
      return false;
    }
  }

  _buildTermFreq(tokens) {
    const tf = new Map();
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      tf.set(t, (tf.get(t) || 0) + 1);
    }
    return tf;
  }

  _ensureLexicalStats() {
    if (this._lexicalStats && this._lexicalStats.chunkCount === this.chunks.length) {
      return this._lexicalStats;
    }

    const docFreq = new Map();
    const docs = [];
    let totalBodyLen = 0;

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const titleTokens = tokenizeClinicalQuery(`${chunk.id || ""} ${chunk.title || ""} ${chunk.source || ""}`);
      const triggerTokens = tokenizeClinicalQuery((chunk.clinical_triggers || []).join(" "));
      const bodyTokens = tokenizeClinicalQuery(chunk.text || "");

      const titleTf = this._buildTermFreq(titleTokens);
      const triggerTf = this._buildTermFreq(triggerTokens);
      const bodyTf = this._buildTermFreq(bodyTokens);
      const uniqueTerms = new Set([...titleTf.keys(), ...triggerTf.keys(), ...bodyTf.keys()]);

      uniqueTerms.forEach(term => {
        docFreq.set(term, (docFreq.get(term) || 0) + 1);
      });

      const bodyLen = Math.max(1, bodyTokens.length);
      totalBodyLen += bodyLen;
      docs.push({
        titleTf,
        triggerTf,
        bodyTf,
        bodyLen,
        lowerHaystack: `${chunk.id || ""} ${chunk.title || ""} ${chunk.text || ""}`.toLowerCase()
      });
    }

    this._lexicalStats = {
      chunkCount: this.chunks.length,
      avgBodyLen: this.chunks.length > 0 ? totalBodyLen / this.chunks.length : 1,
      docFreq,
      docs
    };
    return this._lexicalStats;
  }

  cosineSimilarity(vecA, vecB) {
    let dot = 0;
    const len = vecA.length;
    for (let i = 0; i < len; i++) {
      dot += vecA[i] * vecB[i];
    }
    return dot;
  }

  /**
   * Generates a 384-d unit query vector in the same space as `knowledge_index.json`.
   */
  encodeQuery(queryText = "", activeTriggers = [], category = "") {
    return computeClinicalVector(queryText, activeTriggers, category);
  }

  /**
   * Hybrid Vector + Trigger Search:
   * Score = (alpha * CosineSimilarity) + ((1 - alpha) * TagOverlapScore)
   * Accepts either a precomputed 384-d vector or a clinical query string.
   */
  search(queryInput, activeTriggers = [], topK = 5, alpha = 0.65) {
    if (!this.isLoaded || this.chunks.length === 0) {
      return [];
    }

    const queryVector = typeof queryInput === "string"
      ? this.encodeQuery(queryInput, activeTriggers)
      : queryInput;

    const activeSet = new Set(activeTriggers);
    const scoredChunks = [];

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      let cosSim = 0;
      if (queryVector && queryVector.length === this.dimensions && chunk.embedding) {
        cosSim = Math.max(0, this.cosineSimilarity(queryVector, chunk.embedding));
      }

      let matchCount = 0;
      const cTriggers = chunk.clinical_triggers || [];
      for (let t = 0; t < cTriggers.length; t++) {
        if (activeSet.has(cTriggers[t])) {
          matchCount++;
        }
      }

      const tagScore = activeSet.size > 0 ? (matchCount / Math.max(1, Math.min(activeSet.size, 5))) : 0;
      const hybridScore = (alpha * cosSim) + ((1 - alpha) * tagScore);

      scoredChunks.push({
        ...chunk,
        cosineSimilarity: cosSim,
        tagMatchCount: matchCount,
        tagScore,
        hybridScore
      });
    }

    scoredChunks.sort((a, b) =>
      b.hybridScore - a.hybridScore ||
      b.cosineSimilarity - a.cosineSimilarity ||
      b.tagMatchCount - a.tagMatchCount
    );
    return scoredChunks.slice(0, topK);
  }

  /**
   * Tri-signal hybrid retrieval for real-time Copilot queries:
   * fuses BM25 lexical matching + clinical alias expansion + 384-d cosine similarity + clinical trigger overlap.
   */
  searchByQueryAndTriggers(queryText = "", activeTriggers = [], topK = 5) {
    if (!this.isLoaded || this.chunks.length === 0) {
      return [];
    }

    const stats = this._ensureLexicalStats();
    const rawTokens = tokenizeClinicalQuery(queryText);
    if (rawTokens.length === 0) {
      return this.search(this.encodeQuery("", activeTriggers), activeTriggers, topK, 0.35).map(chunk => ({
        ...chunk,
        lexicalScore: 0,
        matchedTerms: []
      }));
    }

    // Build weighted query term map (exact query tokens = 1.0, expanded clinical aliases = 0.45)
    const queryTermWeights = new Map();
    const expandedTerms = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      queryTermWeights.set(tok, 1.0);
      expandedTerms.push(tok);
      const aliases = CLINICAL_QUERY_EXPANSIONS[tok];
      if (aliases) {
        for (let j = 0; j < aliases.length; j++) {
          const alias = aliases[j];
          if (!queryTermWeights.has(alias)) {
            queryTermWeights.set(alias, 0.45);
          }
          expandedTerms.push(alias);
        }
      }
    }

    const queryVector = this.encodeQuery(`${queryText} ${expandedTerms.join(" ")}`, activeTriggers);
    const activeSet = new Set(activeTriggers);
    const trimmedPhrase = String(queryText || "").trim().toLowerCase();
    const nDocs = Math.max(1, stats.chunkCount);
    const k1 = 1.2;
    const b = 0.6;
    const scored = [];

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const doc = stats.docs[i];
      let bm25Raw = 0;
      const matchedTerms = [];

      queryTermWeights.forEach((termWeight, term) => {
        const titleHits = doc.titleTf.get(term) || 0;
        const triggerHits = doc.triggerTf.get(term) || 0;
        const bodyHits = doc.bodyTf.get(term) || 0;
        const weightedTf = (titleHits * 2.6) + (triggerHits * 2.0) + bodyHits;
        if (weightedTf <= 0) return;

        const df = stats.docFreq.get(term) || 0;
        const idf = Math.log(1 + ((nDocs - df + 0.5) / (df + 0.5)));
        const norm = weightedTf + k1 * (1 - b + (b * doc.bodyLen) / Math.max(1, stats.avgBodyLen));
        const bm25Term = idf * ((weightedTf * (k1 + 1)) / Math.max(0.0001, norm));
        bm25Raw += termWeight * bm25Term;
        if (termWeight >= 0.99) {
          matchedTerms.push(term);
        }
      });

      if (trimmedPhrase.length >= 4 && doc.lowerHaystack.includes(trimmedPhrase)) {
        bm25Raw += 0.85;
      }

      const lexicalScore = bm25Raw > 0 ? Math.min(1, bm25Raw / (bm25Raw + 2.6)) : 0;
      const cosSim = chunk.embedding ? Math.max(0, this.cosineSimilarity(queryVector, chunk.embedding)) : 0;

      let matchCount = 0;
      const cTriggers = chunk.clinical_triggers || [];
      for (let t = 0; t < cTriggers.length; t++) {
        if (activeSet.has(cTriggers[t])) {
          matchCount++;
        }
      }
      const tagScore = activeSet.size > 0 ? (matchCount / Math.max(1, Math.min(activeSet.size, 5))) : 0;
      const hybridScore = (0.45 * lexicalScore) + (0.35 * cosSim) + (0.20 * tagScore);

      scored.push({
        ...chunk,
        lexicalScore,
        cosineSimilarity: cosSim,
        tagMatchCount: matchCount,
        tagScore,
        hybridScore,
        matchedTerms
      });
    }

    scored.sort((a, b) =>
      b.hybridScore - a.hybridScore ||
      b.lexicalScore - a.lexicalScore ||
      b.cosineSimilarity - a.cosineSimilarity ||
      b.tagMatchCount - a.tagMatchCount
    );
    return scored.slice(0, topK);
  }

  /**
   * Search by active clinical triggers (pure tag overlap + category priority)
   */
  searchByTriggers(activeTriggers = [], topK = 5) {
    if (!this.isLoaded || this.chunks.length === 0) {
      return [];
    }

    const activeSet = new Set(activeTriggers);
    const scored = this.chunks.map(chunk => {
      let matchCount = 0;
      const cTriggers = chunk.clinical_triggers || [];
      for (let t = 0; t < cTriggers.length; t++) {
        if (activeSet.has(cTriggers[t])) {
          matchCount++;
        }
      }
      return {
        ...chunk,
        matchCount,
        score: matchCount / Math.max(1, cTriggers.length)
      };
    });

    scored.sort((a, b) => b.matchCount - a.matchCount || b.score - a.score);
    return scored.slice(0, topK);
  }

  getChunkById(chunkId) {
    return this.chunks.find(c => c.id === chunkId) || null;
  }
}
