import { NextResponse } from "next/server";
import { embedTexts, embeddingsConfigured, MAX_EMBED_CHARS, MAX_EMBED_TEXTS } from "@/lib/embed";
import { GeminiError } from "@/lib/gemini";
import { clientKey, rateLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";

/**
 * Turns note or question text into vectors for "Ask my notes".
 *
 * A 200 with `ok: false` rather than an error status when there is no key: the
 * caller is expected to fall back to the recent-notes behaviour, and that is a
 * normal state for this app, not a failure.
 */
export async function POST(req: Request) {
  if (rateLimited(`embed:${clientKey(req)}`)) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  if (!embeddingsConfigured()) {
    return NextResponse.json({ ok: false, reason: "no-key", vectors: [] });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with texts and kind." }, { status: 400 });
  }

  const { texts, kind } = (body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(texts) || !texts.length) {
    return NextResponse.json({ error: "texts must be a non-empty list." }, { status: 400 });
  }
  if (texts.length > MAX_EMBED_TEXTS) {
    return NextResponse.json({ error: `Embed at most ${MAX_EMBED_TEXTS} texts at a time.` }, { status: 413 });
  }
  const safe = texts.map((t) => String(t ?? "").slice(0, MAX_EMBED_CHARS));
  if (safe.some((t) => !t.trim())) {
    return NextResponse.json({ error: "texts must not contain empty entries." }, { status: 400 });
  }

  try {
    const vectors = await embedTexts(safe, kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT");
    return NextResponse.json({ ok: true, vectors });
  } catch (err) {
    const message = err instanceof GeminiError ? err.message : "Could not create embeddings";
    // Still a 200: the client treats this as "fall back", not "something broke".
    return NextResponse.json({ ok: false, reason: message, vectors: [] });
  }
}
