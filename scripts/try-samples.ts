/**
 * Runs every file in samples/ through the extractor and saves the output to
 * samples/results/<name>.<gemini|rules>.json so the results can be checked.
 *
 *   npm run try-samples            # uses Gemini if GEMINI_API_KEY is set, else the rules
 *   npm run try-samples -- --rules # force the rule-based extractor
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { extract } from "../lib/extract";
import { extractWithRules } from "../lib/rules";
import { parseSample } from "../lib/frontmatter";

// Load .env.local without adding a dependency.
const envFile = join(process.cwd(), ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const forceRules = process.argv.includes("--rules");
const myName = process.env.MY_NAME || "Lucky";
const dir = join(process.cwd(), "samples");
const outDir = join(dir, "results");
mkdirSync(outDir, { recursive: true });

async function main() {
  for (const file of readdirSync(dir).filter((f) => /\.(md|txt)$/.test(f) && f !== "README.md").sort()) {
    const s = parseSample(file, readFileSync(join(dir, file), "utf8"));
    const result = forceRules ? extractWithRules(s.text, s.noteDate, myName) : await extract(s.text, s.noteDate, myName);
    const name = file.replace(/\.(md|txt)$/, "");
    writeFileSync(join(outDir, `${name}.${result.source}.json`), JSON.stringify({ noteDate: s.noteDate, ...result }, null, 2) + "\n");
    console.log(`\n=== ${s.title} (${s.noteDate}) via ${result.source}${result.warning ? ` (${result.warning})` : ""}`);
    console.log(`Summary: ${result.summary}`);
    for (const i of result.items) {
      const flags = i.flags.length ? `  [${i.flags.join(", ")}]` : "";
      console.log(`  - ${i.task} | owner: ${i.owner ?? "-"} | due: ${i.dueDate ?? "-"}${i.dueText ? ` ("${i.dueText}")` : ""} | ${i.priority}${flags}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
