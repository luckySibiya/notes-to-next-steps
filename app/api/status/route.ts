import { NextResponse } from "next/server";
import { geminiConfigured, geminiModel } from "@/lib/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Tells the UI whether Gemini is set up, without revealing anything about the key. */
export async function GET() {
  return NextResponse.json({ ai: geminiConfigured() ? "gemini" : "rules", model: geminiConfigured() ? geminiModel() : null });
}
