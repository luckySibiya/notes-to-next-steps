import { NextResponse } from "next/server";
import { ask, type AskNote } from "@/lib/ask";
import { isValidISO } from "@/lib/dates";
import { clientKey, rateLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";

const MAX_NOTES = 200;

export async function POST(req: Request) {
  if (rateLimited(`ask:${clientKey(req)}`)) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with question and notes." }, { status: 400 });
  }
  const { question, notes, today } = (body ?? {}) as Record<string, unknown>;
  if (typeof question !== "string" || !question.trim() || question.length > 500) {
    return NextResponse.json({ error: "Ask a question of up to 500 characters." }, { status: 400 });
  }
  if (!Array.isArray(notes) || notes.length > MAX_NOTES) {
    return NextResponse.json({ error: "notes must be a list." }, { status: 400 });
  }
  const safe: AskNote[] = notes
    .filter((n): n is Record<string, unknown> => Boolean(n) && typeof n === "object")
    .map((n) => ({
      id: String(n.id ?? ""),
      title: String(n.title ?? "").slice(0, 120),
      noteDate: String(n.noteDate ?? ""),
      summary: String(n.summary ?? "").slice(0, 1500),
      text: String(n.text ?? "").slice(0, 20_000),
      items: Array.isArray(n.items)
        ? n.items.slice(0, 50).map((i: Record<string, unknown>) => ({
            task: String(i?.task ?? "").slice(0, 300),
            owner: typeof i?.owner === "string" ? i.owner.slice(0, 60) : null,
            dueDate: typeof i?.dueDate === "string" ? i.dueDate : null,
            status: i?.status === "done" ? "done" : "open",
          }))
        : [],
    }));
  const todayISO = isValidISO(today) ? today : new Date().toISOString().slice(0, 10);
  return NextResponse.json(await ask(question.trim(), safe, todayISO));
}
