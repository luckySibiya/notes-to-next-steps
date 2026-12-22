/**
 * A small in-memory rate limit for the AI routes, so a public demo link cannot
 * use up the free Gemini quota. On serverless hosting each instance keeps its
 * own counts, so this is a speed bump, not a guarantee.
 */
const hits = new Map<string, number[]>();

export function rateLimited(key: string, limit = 20, windowMs = 60_000, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5_000) hits.clear(); // keep memory bounded
  return false;
}

export function clientKey(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
