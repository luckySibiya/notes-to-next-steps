/**
 * Scores the extractor against a labelled set of notes.
 *
 * The point is to turn "it looked right when I tried it" into a number that
 * moves when the prompt, the model or the rules change. Reading twenty items
 * by eye catches the obvious break; it does not catch owners quietly getting
 * worse by five percent after a prompt tweak.
 *
 * Predicted items are matched to expected ones by task wording, then the
 * matched pairs are checked for owner and due date. Precision and recall are
 * reported separately because they fail differently: low recall means missed
 * tasks, low precision means invented ones, and the fixes are opposite.
 */
import { similarity } from "./organise";
import type { Extraction } from "./types";

export interface ExpectedItem {
  /** Roughly how the task should read; matched loosely, not word for word. */
  task: string;
  /** "me", a name, or null for no owner. */
  owner: string | null;
  /** ISO date or null. */
  dueDate: string | null;
}

export interface EvalCase {
  id: string;
  /** What this case is designed to catch, shown in the report. */
  tests: string;
  text: string;
  noteDate: string;
  myName?: string;
  expected: ExpectedItem[];
}

export interface CaseResult {
  id: string;
  tests: string;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  ownersRight: number;
  ownersWrong: number;
  datesRight: number;
  datesWrong: number;
  /** Human-readable lines for whatever went wrong, for the report. */
  problems: string[];
}

export interface Report {
  cases: CaseResult[];
  precision: number;
  recall: number;
  f1: number;
  ownerAccuracy: number;
  dateAccuracy: number;
  totals: { tp: number; fp: number; fn: number; owners: number; dates: number };
}

const MATCH_THRESHOLD = 0.4;

/**
 * Greedy best-first pairing of predicted to expected items. Greedy is enough
 * here: a note has a handful of items and their wordings are distinct, so the
 * optimal assignment and the greedy one agree in practice.
 */
export function matchItems(
  predicted: Array<{ task: string }>,
  expected: ExpectedItem[],
): { pairs: Array<[number, number]>; unmatchedPredicted: number[]; unmatchedExpected: number[] } {
  const scores: Array<{ p: number; e: number; s: number }> = [];
  predicted.forEach((p, pi) =>
    expected.forEach((e, ei) => {
      const s = similarity(p.task, e.task);
      if (s >= MATCH_THRESHOLD) scores.push({ p: pi, e: ei, s });
    }),
  );
  scores.sort((a, b) => b.s - a.s);

  const usedP = new Set<number>();
  const usedE = new Set<number>();
  const pairs: Array<[number, number]> = [];
  for (const { p, e } of scores) {
    if (usedP.has(p) || usedE.has(e)) continue;
    usedP.add(p);
    usedE.add(e);
    pairs.push([p, e]);
  }
  return {
    pairs,
    unmatchedPredicted: predicted.map((_, i) => i).filter((i) => !usedP.has(i)),
    unmatchedExpected: expected.map((_, i) => i).filter((i) => !usedE.has(i)),
  };
}

function sameOwner(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function scoreCase(c: EvalCase, result: Extraction): CaseResult {
  const { pairs, unmatchedPredicted, unmatchedExpected } = matchItems(result.items, c.expected);
  const out: CaseResult = {
    id: c.id,
    tests: c.tests,
    truePositives: pairs.length,
    falsePositives: unmatchedPredicted.length,
    falseNegatives: unmatchedExpected.length,
    ownersRight: 0,
    ownersWrong: 0,
    datesRight: 0,
    datesWrong: 0,
    problems: [],
  };

  for (const i of unmatchedExpected) out.problems.push(`missed: "${c.expected[i].task}"`);
  for (const i of unmatchedPredicted) out.problems.push(`extra: "${result.items[i].task}"`);

  for (const [pi, ei] of pairs) {
    const got = result.items[pi];
    const want = c.expected[ei];
    if (sameOwner(got.owner, want.owner)) out.ownersRight++;
    else {
      out.ownersWrong++;
      out.problems.push(`owner for "${want.task}": got ${got.owner ?? "none"}, wanted ${want.owner ?? "none"}`);
    }
    if ((got.dueDate ?? null) === (want.dueDate ?? null)) out.datesRight++;
    else {
      out.datesWrong++;
      out.problems.push(`date for "${want.task}": got ${got.dueDate ?? "none"}, wanted ${want.dueDate ?? "none"}`);
    }
  }
  return out;
}

export function summarise(cases: CaseResult[]): Report {
  const t = cases.reduce(
    (a, c) => ({
      tp: a.tp + c.truePositives,
      fp: a.fp + c.falsePositives,
      fn: a.fn + c.falseNegatives,
      ownersRight: a.ownersRight + c.ownersRight,
      owners: a.owners + c.ownersRight + c.ownersWrong,
      datesRight: a.datesRight + c.datesRight,
      dates: a.dates + c.datesRight + c.datesWrong,
    }),
    { tp: 0, fp: 0, fn: 0, ownersRight: 0, owners: 0, datesRight: 0, dates: 0 },
  );
  const ratio = (num: number, den: number) => (den === 0 ? 1 : num / den);
  const precision = ratio(t.tp, t.tp + t.fp);
  const recall = ratio(t.tp, t.tp + t.fn);
  return {
    cases,
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    ownerAccuracy: ratio(t.ownersRight, t.owners),
    dateAccuracy: ratio(t.datesRight, t.dates),
    totals: { tp: t.tp, fp: t.fp, fn: t.fn, owners: t.owners, dates: t.dates },
  };
}

export function formatReport(r: Report): string {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const lines = [
    `Items     precision ${pct(r.precision)}  recall ${pct(r.recall)}  F1 ${pct(r.f1)}   (${r.totals.tp} found, ${r.totals.fp} extra, ${r.totals.fn} missed)`,
    `Owners    ${pct(r.ownerAccuracy)} of ${r.totals.owners} matched items`,
    `Dates     ${pct(r.dateAccuracy)} of ${r.totals.dates} matched items`,
  ];
  const bad = r.cases.filter((c) => c.problems.length);
  if (bad.length) {
    lines.push("", `${bad.length} case${bad.length === 1 ? "" : "s"} with problems:`);
    for (const c of bad) {
      lines.push(`  ${c.id} (${c.tests})`);
      for (const p of c.problems) lines.push(`    - ${p}`);
    }
  }
  return lines.join("\n");
}
