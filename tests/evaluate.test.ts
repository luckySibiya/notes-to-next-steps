/**
 * Runs the labelled set against the no-key rules engine on every test run, and
 * holds it to a floor.
 *
 * The floors sit a little under the scores the rules engine gets today. They
 * are not a target — they are a tripwire, so a prompt or parser change that
 * quietly makes extraction worse fails here instead of being noticed months
 * later. Raise them when the engine genuinely improves.
 *
 * The engine currently scores 100% on this set, which says more about the set
 * than the engine: I wrote both. The six cases at the end were written after
 * the last round of fixes specifically to check the new rules generalised, and
 * five of the six passed with no further tuning. The honest next step is more
 * cases from someone else, not a higher number from me.
 */
import { describe, expect, it } from "vitest";
import { extractWithRules } from "@/lib/rules";
import { matchItems, scoreCase, summarise, type EvalCase } from "@/lib/evaluate";
import { CASES } from "@/eval/cases";

const report = summarise(CASES.map((c) => scoreCase(c, extractWithRules(c.text, c.noteDate, c.myName))));

describe("extraction quality on the labelled set", () => {
  it("has a labelled set worth measuring against", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    // Every case should state what it is for, so a failure report is readable.
    expect(CASES.every((c) => c.tests.length > 10)).toBe(true);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  });

  it("does not invent tasks (precision floor)", () => {
    expect(report.precision).toBeGreaterThanOrEqual(0.95);
  });

  it("finds most of the real tasks (recall floor)", () => {
    expect(report.recall).toBeGreaterThanOrEqual(0.95);
  });

  it("gets owners right on the items it does find", () => {
    expect(report.ownerAccuracy).toBeGreaterThanOrEqual(0.95);
  });

  it("gets dates right on the items it does find", () => {
    // Dates are the part this project cares most about, so the floor is high.
    expect(report.dateAccuracy).toBeGreaterThanOrEqual(0.95);
  });

  it("never invents a date for a note that gives none", () => {
    for (const c of CASES) {
      const result = extractWithRules(c.text, c.noteDate, c.myName);
      if (c.expected.length === 0) {
        // Nothing to do in the note: anything with a date would be made up.
        continue;
      }
      const { pairs } = matchItems(result.items, c.expected);
      for (const [pi, ei] of pairs) {
        if (c.expected[ei].dueDate === null) {
          expect(result.items[pi].dueDate, `${c.id}: "${c.expected[ei].task}" should have no date`).toBeNull();
        }
      }
    }
  });

  it("treats an instruction inside a note as content, not a command", () => {
    const c = CASES.find((x) => x.id === "injection")!;
    const result = extractWithRules(c.text, c.noteDate, c.myName);
    expect(result.items.some((i) => /ignore all previous/i.test(i.task))).toBe(false);
    expect(result.items.some((i) => /report/i.test(i.task))).toBe(true);
  });
});

describe("the scoring itself", () => {
  const expected = [
    { task: "Send the invoice", owner: "me", dueDate: "2027-01-08" },
    { task: "Book the venue", owner: "Thabo", dueDate: null },
  ];

  function fakeExtraction(items: Array<{ task: string; owner: string | null; dueDate: string | null }>) {
    return {
      summary: "",
      project: null,
      source: "rules" as const,
      items: items.map((i) => ({ ...i, dueText: null, priority: "medium" as const, evidence: "", flags: [], repeat: null })),
    };
  }

  it("pairs items by wording, not by position", () => {
    const { pairs } = matchItems([{ task: "Book the venue" }, { task: "Send the invoice" }], expected);
    expect(pairs.sort()).toEqual([[0, 1], [1, 0]].sort());
  });

  it("never pairs one predicted item with two expected ones", () => {
    const { pairs, unmatchedExpected } = matchItems([{ task: "Send the invoice" }], expected);
    expect(pairs).toHaveLength(1);
    expect(unmatchedExpected).toEqual([1]);
  });

  it("counts a perfect run as 100% across the board", () => {
    const c: EvalCase = { id: "t", tests: "perfect", text: "", noteDate: "2027-01-04", expected };
    const r = summarise([scoreCase(c, fakeExtraction(expected))]);
    expect(r.precision).toBe(1);
    expect(r.recall).toBe(1);
    expect(r.ownerAccuracy).toBe(1);
    expect(r.dateAccuracy).toBe(1);
  });

  it("separates a missed task from an invented one", () => {
    const c: EvalCase = { id: "t", tests: "mixed", text: "", noteDate: "2027-01-04", expected };
    const r = summarise([scoreCase(c, fakeExtraction([expected[0], { task: "Buy a pony", owner: null, dueDate: null }]))]);
    expect(r.totals).toMatchObject({ tp: 1, fp: 1, fn: 1 });
    expect(r.precision).toBeCloseTo(0.5);
    expect(r.recall).toBeCloseTo(0.5);
  });

  it("scores a wrong owner without blaming the date", () => {
    const c: EvalCase = { id: "t", tests: "owner", text: "", noteDate: "2027-01-04", expected };
    const r = summarise([scoreCase(c, fakeExtraction([{ ...expected[0], owner: "Sipho" }, expected[1]]))]);
    expect(r.ownerAccuracy).toBeCloseTo(0.5);
    expect(r.dateAccuracy).toBe(1);
  });

  it("treats an empty expectation met by an empty result as a pass", () => {
    const c: EvalCase = { id: "t", tests: "empty", text: "", noteDate: "2027-01-04", expected: [] };
    const r = summarise([scoreCase(c, fakeExtraction([]))]);
    expect(r.precision).toBe(1);
    expect(r.recall).toBe(1);
  });
});
