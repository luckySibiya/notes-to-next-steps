import { describe, expect, it } from "vitest";
import { cleanItems, quoteInText } from "@/lib/validate";

const NOTE = `Sprint planning. Thabo to fix the Android payment crash by Wednesday.
Naledi will write the migration plan. I'll update the API docs.
Someone has to renew the SSL certificate.`;
const DATE = "2027-01-04"; // Monday

describe("cleanItems: checking the AI's answer against the note", () => {
  it("keeps details that the note supports and recomputes the date itself", () => {
    const [item] = cleanItems(
      [{ task: "fix the Android payment crash", owner: "Thabo", dueText: "by Wednesday", dueDate: "2027-01-13", priority: "high", evidence: "Thabo to fix the Android payment crash by Wednesday" }],
      NOTE, DATE,
    );
    // The model said the 13th (a week late); "by Wednesday" from a Monday is the 6th.
    expect(item.dueDate).toBe("2027-01-06");
    expect(item.owner).toBe("Thabo");
    expect(item.task).toBe("Fix the Android payment crash");
    expect(item.flags).toEqual([]);
  });

  it("removes an owner the note never mentions", () => {
    const [item] = cleanItems([{ task: "Renew the SSL certificate", owner: "Sipho", dueText: null, dueDate: null, priority: "medium", evidence: "Someone has to renew the SSL certificate" }], NOTE, DATE);
    expect(item.owner).toBeNull();
    expect(item.flags).toContain("owner-not-in-note");
  });

  it("removes a due date the note never gives", () => {
    const [item] = cleanItems([{ task: "Write the migration plan", owner: "Naledi", dueText: null, dueDate: "2027-01-08", priority: "medium", evidence: "Naledi will write the migration plan" }], NOTE, DATE);
    expect(item.dueDate).toBeNull();
    expect(item.flags).toContain("date-not-in-note");
  });

  it("removes a deadline phrase the AI made up", () => {
    const [item] = cleanItems([{ task: "Write the migration plan", owner: "Naledi", dueText: "by Thursday", dueDate: "2027-01-07", priority: "medium", evidence: "Naledi will write the migration plan" }], NOTE, DATE);
    expect(item.dueDate).toBeNull();
    expect(item.flags).toContain("date-not-in-note");
  });

  it("maps first person and the user's own name to 'me'", () => {
    const items = cleanItems(
      [
        { task: "Update the API docs", owner: "I", dueText: null, dueDate: null, priority: "medium", evidence: "I'll update the API docs" },
        { task: "Update the API docs again", owner: "Lucky", dueText: null, dueDate: null, priority: "medium", evidence: "I'll update the API docs" },
      ],
      NOTE, DATE, "Lucky",
    );
    expect(items.map((i) => i.owner)).toEqual(["me", "me"]);
  });

  it("treats placeholder owners as no owner", () => {
    const [item] = cleanItems([{ task: "Renew the SSL certificate", owner: "Someone", dueText: null, dueDate: null, priority: "medium", evidence: "renew the SSL certificate" }], NOTE, DATE);
    expect(item.owner).toBeNull();
  });

  it("flags evidence that is not in the note", () => {
    const [item] = cleanItems([{ task: "Book flights", owner: null, dueText: null, dueDate: null, priority: "low", evidence: "We should book flights to Cape Town" }], NOTE, DATE);
    expect(item.flags).toContain("evidence-not-found");
  });

  it("drops junk, bad priorities and duplicates", () => {
    const items = cleanItems(
      [null, "text", { task: "" }, { task: "Update the API docs", priority: "URGENT!!" }, { task: "update the API docs." }],
      NOTE, DATE,
    );
    expect(items).toHaveLength(1);
    expect(items[0].priority).toBe("medium");
  });

  it("returns an empty list when the model sends something that is not a list", () => {
    expect(cleanItems({ task: "x" }, NOTE, DATE)).toEqual([]);
  });
});

describe("quoteInText", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(quoteInText("thabo to fix the android payment crash", NOTE)).toBe(true);
    expect(quoteInText("Thabo  to fix the Android payment-crash by Wednesday", NOTE)).toBe(true);
  });
  it("accepts a lightly trimmed long quote but not an invented one", () => {
    expect(quoteInText("Thabo to fix Android payment crash by Wednesday", NOTE)).toBe(true);
    expect(quoteInText("Sipho will design the new onboarding screens", NOTE)).toBe(false);
  });
});

describe("matching a quote against the note it came from", () => {
  const note = [
    "Sprint planning, delivery app",
    "",
    "- Thabo to fix the Android payment crash by Wednesday.",
    "- Naledi will write the migration plan before Thursday\u2019s check-in.",
    "- Pay the internet bill, it's due on the 10th.",
  ].join("\n");

  it("accepts the model's quote however it decorates it", () => {
    // Each of these is the same line, written the way a model actually returns it.
    expect(quoteInText("- Thabo to fix the Android payment crash by Wednesday.", note)).toBe(true);
    expect(quoteInText("Thabo to fix the Android payment crash by Wednesday.", note)).toBe(true);
    expect(quoteInText("THABO TO FIX THE ANDROID PAYMENT CRASH BY WEDNESDAY.", note)).toBe(true);
    expect(quoteInText("Thabo  to   fix the Android payment  crash by Wednesday.", note)).toBe(true);
    expect(quoteInText("Thabo to fix the Android payment crash...", note)).toBe(true);
  });

  it("accepts a quote the model wrapped in quotation marks", () => {
    // This is the one that broke in use: the surrounding quotes stayed in the
    // normalised text, so a verbatim quote was reported as unverifiable and a
    // correct answer came back marked "couldn't be matched to your notes".
    expect(quoteInText('"Thabo to fix the Android payment crash by Wednesday."', note)).toBe(true);
    expect(quoteInText("\u201cThabo to fix the Android payment crash by Wednesday.\u201d", note)).toBe(true);
  });

  it("treats curly and straight apostrophes as the same character", () => {
    expect(quoteInText("Naledi will write the migration plan before Thursday's check-in.", note)).toBe(true);
    expect(quoteInText("Naledi will write the migration plan before Thursday\u2019s check-in.", note)).toBe(true);
  });

  it("still refuses something the note does not say", () => {
    expect(quoteInText("Thabo to fix the iOS payment crash by Friday and call the bank.", note)).toBe(false);
    expect(quoteInText("Rent of R4,500 is due to the landlord.", note)).toBe(false);
  });

  it("refuses a reordering, because that is a paraphrase and not a quote", () => {
    expect(quoteInText("Fix by Wednesday the Android payment crash", note)).toBe(false);
  });
});
