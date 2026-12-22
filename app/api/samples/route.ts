import { NextResponse } from "next/server";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseSample } from "@/lib/frontmatter";

export const runtime = "nodejs";
export const dynamic = "force-static";

/** Serves the sample notes from /samples so reviewers can try the app in one click. */
export async function GET() {
  const dir = join(process.cwd(), "samples");
  const files = (await readdir(dir)).filter((f) => /\.(md|txt)$/.test(f) && f !== "README.md").sort();
  const samples = await Promise.all(files.map(async (f) => parseSample(f, await readFile(join(dir, f), "utf8"))));
  return NextResponse.json(samples);
}
