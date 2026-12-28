/**
 * Runs the labelled set through the extractor and prints a score.
 *
 *   npm run eval                 # Gemini if a key is set, otherwise the rules
 *   npm run eval -- --rules      # force the no-key rules engine
 *   npm run eval -- --rpm 15     # requests per minute (default 10, the free tier)
 *
 * Two things this script is careful about, because both would quietly produce a
 * wrong number rather than an error:
 *
 *   1. `extract()` falls back to the rule-based parser whenever Gemini fails,
 *      rate limits included. Without checking `source` per case, a run that hit
 *      a 429 halfway would report the rules engine's score under Gemini's name.
 *      Every case is checked, retried, and any that still fell back is counted
 *      and called out.
 *   2. A bare `tsx` script does not load `.env.local` — only `next dev` and
 *      `next build` do that. So a key sitting in `.env.local` would be ignored
 *      and the whole run would silently be the rules engine.
 */
import { readFileSync } from "node:fs";
import { extract } from "@/lib/extract";
import { geminiModel } from "@/lib/gemini";
import { extractWithRules } from "@/lib/rules";
import { formatReport, scoreCase, summarise, type CaseResult } from "@/lib/evaluate";
import { CASES } from "@/eval/cases";

/** Minimal .env reader: enough for KEY=value, without adding a dependency. */
function loadEnvFile(path: string): void {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/i);
    if (!m) continue;
    const key = m[1];
    let value = m[2].trim();
    if (!value || value.startsWith("#")) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    // A real environment variable always wins over a file.
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  loadEnvFile(".env.local");
  loadEnvFile(".env");

  const forceRules = process.argv.includes("--rules");
  const hasKey = Boolean(process.env.GEMINI_API_KEY);
  const usingGemini = !forceRules && hasKey;
  // Read from the library, never a second copy of the default: this printed the
  // wrong model name for a whole run because the two had drifted apart.
  const model = geminiModel();
  const rpm = Math.max(1, Number(arg("rpm") ?? 10));
  const gapMs = usingGemini ? Math.ceil(60_000 / rpm) : 0;

  if (!forceRules && !hasKey) {
    console.log("No GEMINI_API_KEY found (checked the environment, .env.local and .env).");
    console.log("Running the built-in rules instead. Add a key to compare the two.\n");
  }
  console.log(
    `Evaluating ${CASES.length} cases with ${usingGemini ? `${model} at ~${rpm} requests/minute` : "the built-in rules"}.`,
  );
  if (usingGemini) {
    const mins = Math.ceil((CASES.length * gapMs) / 60_000);
    console.log(`Paced to stay inside the free tier, so this takes roughly ${mins} minute${mins === 1 ? "" : "s"}.\n`);
  } else {
    console.log("");
  }

  const results: CaseResult[] = [];
  const fellBack: Array<{ id: string; why: string }> = [];
  // What validate.ts stripped or flagged — the model over-reaching, caught.
  const caught: Array<{ id: string; task: string; flags: string[] }> = [];

  for (const [index, c] of CASES.entries()) {
    let result = forceRules ? extractWithRules(c.text, c.noteDate, c.myName) : await extract(c.text, c.noteDate, c.myName);

    // A rules result while a key is set means Gemini failed. Retry before
    // accepting it, so one rate limit does not quietly change what is measured.
    if (usingGemini) {
      for (let attempt = 1; attempt <= 3 && result.source !== "gemini"; attempt++) {
        process.stdout.write("r");
        await sleep(gapMs * attempt * 2);
        result = await extract(c.text, c.noteDate, c.myName);
      }
      if (result.source !== "gemini") fellBack.push({ id: c.id, why: result.warning ?? "unknown reason" });
    }

    for (const item of result.items) {
      if (item.flags.length) caught.push({ id: c.id, task: item.task, flags: item.flags });
    }
    results.push(scoreCase(c, result));
    // "!" means a case did not run on the engine we asked for.
    process.stdout.write(!usingGemini || result.source === "gemini" ? "." : "!");
    if (usingGemini && index < CASES.length - 1) await sleep(gapMs);
  }
  console.log("\n");

  if (fellBack.length) {
    console.log(
      `WARNING: ${fellBack.length} of ${CASES.length} cases fell back to the rule-based parser, so the score below is a mix of both engines, not Gemini's.`,
    );
    for (const f of fellBack) console.log(`  ${f.id}: ${f.why}`);
    console.log("Re-run with a lower --rpm to stay inside the rate limit.\n");
  } else if (usingGemini) {
    console.log(`All ${CASES.length} cases were answered by ${model}.\n`);
  }

  if (caught.length) {
    console.log(`The validator corrected ${caught.length} item${caught.length === 1 ? "" : "s"} the model returned:`);
    for (const c of caught) console.log(`  ${c.id}: "${c.task}" -> ${c.flags.join(", ")}`);
    console.log("");
  } else if (usingGemini) {
    console.log("The validator did not have to correct anything.\n");
  }

  console.log(formatReport(summarise(results)));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
