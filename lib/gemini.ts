/**
 * Minimal Gemini client using the REST API directly (no SDK, one less dependency).
 * Runs only on the server, so the key never reaches the browser.
 */

const DEFAULT_MODEL = "gemini-2.5-flash";

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export class GeminiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

interface GeminiOptions {
  system: string;
  prompt: string;
  /** OpenAPI-style schema; Gemini then returns JSON that matches it. */
  schema?: Record<string, unknown>;
  temperature?: number;
  timeoutMs?: number;
}

export async function callGemini({ system, prompt, schema, temperature = 0.2, timeoutMs = 25_000 }: GeminiOptions): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("GEMINI_API_KEY is not set");
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      ...(schema ? { responseMimeType: "application/json", responseSchema: schema } : {}),
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      // Do not echo the response body: it can include request details.
      const reason = res.status === 429 ? "rate limit reached on the free tier" : `HTTP ${res.status}`;
      throw new GeminiError(`Gemini request failed (${reason})`, res.status);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text) throw new GeminiError(`Gemini returned no text (${data.candidates?.[0]?.finishReason ?? "no candidates"})`);
    return text;
  } catch (err) {
    if (err instanceof GeminiError) throw err;
    if ((err as Error).name === "AbortError") throw new GeminiError("Gemini took too long to answer");
    throw new GeminiError("Could not reach Gemini");
  } finally {
    clearTimeout(timer);
  }
}

/** Parses JSON from a model reply, tolerating a ```json fence if the model adds one. */
export function parseJsonReply(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  return JSON.parse((fenced ? fenced[1] : text).trim());
}
