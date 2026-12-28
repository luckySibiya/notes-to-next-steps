/**
 * Embeddings for "Ask my notes".
 *
 * Without these, Ask sends the most recent notes up to a character budget and
 * hopes the answer is in there — so a question about something from months ago
 * misses. Each note is embedded once when it is saved and the vector is cached
 * in the browser; asking embeds only the question and ranks locally, so the
 * cost is one embedding per note plus one per question, not one per note per
 * question. That matters on a free tier.
 *
 * Vectors are deliberately short (256 dimensions). The full 3072 would be ~24KB
 * of localStorage per note, which fills the quota after a few dozen notes;
 * 256 is plenty for picking the right handful out of a personal note pile.
 */
import { GeminiError } from "./gemini";

const DEFAULT_EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIMS = 256;
export const MAX_EMBED_TEXTS = 50;
export const MAX_EMBED_CHARS = 8_000;

export function embeddingsConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

/**
 * Cosine similarity. Vectors from `embedTexts` are unit length, so this is a
 * dot product, but the normalisation is kept so cached vectors from an older
 * build cannot quietly skew the ranking.
 */
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

function normalise(v: number[]): number[] {
  // Google's guidance: re-normalise when the output is truncated below the
  // model's native dimensionality, which is exactly what we ask for.
  let sum = 0;
  for (const x of v) sum += x * x;
  const len = Math.sqrt(sum);
  if (!len) return v;
  // 5 decimals keeps ranking identical while roughly halving the stored size.
  return v.map((x) => Number((x / len).toFixed(5)));
}

/**
 * Embeds a batch of texts. `taskType` matters: Google tunes retrieval
 * embeddings differently for the stored document and the incoming query, and
 * using the matching pair measurably improves which note comes back.
 */
export async function embedTexts(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[][]> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("GEMINI_API_KEY is not set");
  if (!texts.length) return [];
  if (texts.length > MAX_EMBED_TEXTS) throw new GeminiError(`Too many texts to embed at once (max ${MAX_EMBED_TEXTS})`);

  const model = process.env.GEMINI_EMBED_MODEL || DEFAULT_EMBED_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`;
  const body = {
    requests: texts.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text: text.slice(0, MAX_EMBED_CHARS) }] },
      taskType,
      outputDimensionality: EMBED_DIMS,
    })),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const reason = res.status === 429 ? "rate limit reached on the free tier" : `HTTP ${res.status}`;
      throw new GeminiError(`Embedding request failed (${reason})`, res.status);
    }
    const data = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
    const out = data.embeddings?.map((e) => (Array.isArray(e.values) ? normalise(e.values) : [])) ?? [];
    if (out.length !== texts.length) throw new GeminiError("Embedding response did not match the request");
    return out;
  } catch (err) {
    if (err instanceof GeminiError) throw err;
    if ((err as Error).name === "AbortError") throw new GeminiError("Embedding took too long");
    throw new GeminiError("Could not reach the embedding service");
  } finally {
    clearTimeout(timer);
  }
}

/** Cheap content fingerprint, so an edited note is re-embedded and an untouched one is not. */
export function fingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}:${text.length}`;
}

export interface Ranked {
  id: string;
  score: number;
}

/** Ranks cached note vectors against a question vector, best first. */
export function rankByVector(query: number[], vectors: Record<string, number[]>, limit: number, floor = 0.25): Ranked[] {
  return Object.entries(vectors)
    .map(([id, v]) => ({ id, score: cosine(query, v) }))
    .filter((r) => r.score >= floor)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
