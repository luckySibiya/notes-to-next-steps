import { NextResponse } from "next/server";
import { extract, MAX_NOTE_CHARS } from "@/lib/extract";
import { isValidISO } from "@/lib/dates";
import { clientKey, rateLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (rateLimited(`extract:${clientKey(req)}`)) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with text and noteDate." }, { status: 400 });
  }
  const { text, noteDate, myName } = (body ?? {}) as Record<string, unknown>;
  if (typeof text !== "string" || !text.trim()) {
    return NextResponse.json({ error: "Paste some notes first." }, { status: 400 });
  }
  if (text.length > MAX_NOTE_CHARS) {
    return NextResponse.json({ error: `Notes are limited to ${MAX_NOTE_CHARS.toLocaleString()} characters.` }, { status: 413 });
  }
  if (!isValidISO(noteDate)) {
    return NextResponse.json({ error: "noteDate must be a date like 2027-01-08." }, { status: 400 });
  }
  const name = typeof myName === "string" && myName.trim() ? myName.trim().slice(0, 40) : undefined;
  const result = await extract(text, noteDate, name);
  return NextResponse.json(result);
}
