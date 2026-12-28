/**
 * Tests the Gemini path without calling Google: fetch is replaced with a fake
 * that returns what Gemini would, including the mistakes models really make.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extract } from "@/lib/extract";
import { ask, buildContext, keywordSearch } from "@/lib/ask";

const NOTE = "Monday sync. Thabo to fix the Android payment crash by Wednesday. Someone has to renew the SSL certificate.";
const DATE = "2027-01-04";

function geminiReply(obj: unknown, wrapInFence = false) {
  const text = wrapInFence ? "```json\n" + JSON.stringify(obj) + "\n```" : JSON.stringify(obj);
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
}

describe("extract with Gemini (mocked)", () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    vi.unstubAllGlobals();
  });

  it("sends the key in a header, not the URL, and checks the model's answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      geminiReply({
        summary: "Weekly sync about the Android release.",
        project: "Delivery app",
        actionItems: [
          { task: "Fix the Android payment crash", owner: "Thabo", dueText: "by Wednesday", dueDate: "2027-01-13", priority: "high", evidence: "Thabo to fix the Android payment crash by Wednesday" },
          { task: "Renew the SSL certificate", owner: "Sipho", dueText: null, dueDate: "2027-01-08", priority: "medium", evidence: "Someone has to renew the SSL certificate" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const r = await extract(NOTE, DATE, "Lucky");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).not.toContain("test-key");
    expect((init as RequestInit).headers).toMatchObject({ "x-goog-api-key": "test-key" });
    expect(JSON.parse((init as RequestInit).body as string).contents[0].parts[0].text).toContain("Note date: 2027-01-04 (Monday)");

    expect(r.source).toBe("gemini");
    expect(r.project).toBe("Delivery app");
    expect(r.items[0].dueDate).toBe("2027-01-06"); // corrected from the model's 13th
    expect(r.items[1].owner).toBeNull(); // "Sipho" is not in the note
    expect(r.items[1].dueDate).toBeNull(); // invented date removed
    expect(r.items[1].flags).toEqual(expect.arrayContaining(["owner-not-in-note", "date-not-in-note"]));
  });

  it("accepts JSON wrapped in a code fence", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiReply({ summary: "s", project: null, actionItems: [] }, true)));
    const r = await extract(NOTE, DATE);
    expect(r.source).toBe("gemini");
  });

  it("falls back to the rules, with a reason, when Gemini fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429 })));
    const r = await extract(NOTE, DATE);
    expect(r.source).toBe("rules");
    expect(r.warning).toMatch(/rate limit/);
    expect(r.items.length).toBeGreaterThan(0);
  });

  it("passes on Google's reason for a failure, with anything key-shaped removed", async () => {
    const body = {
      error: { code: 404, message: "This model models/gemini-2.5-flash is no longer available to new users. key=AIzaFAKE123" },
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 404 })));
    const r = await extract(NOTE, DATE);
    expect(r.source).toBe("rules");
    expect(r.warning).toContain("no longer available to new users");
    expect(r.warning).not.toContain("AIzaFAKE123");
  });

  it("still reports a status code when the error body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>gateway error</html>", { status: 502 })));
    const r = await extract(NOTE, DATE);
    expect(r.warning).toContain("502");
    expect(r.warning).not.toContain("<html>");
  });

  it("falls back when the model returns broken JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{not json" }] } }] }))));
    const r = await extract(NOTE, DATE);
    expect(r.source).toBe("rules");
    expect(r.warning).toBeDefined();
  });

  it("uses the rules with no key set and never calls the network", async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await extract(NOTE, DATE);
    expect(r.source).toBe("rules");
    expect(r.warning).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ask", () => {
  const notes = [
    { id: "a", title: "Bills", noteDate: "2027-01-06", summary: "Household admin", text: "Pay the internet bill by the 10th.", items: [{ task: "Pay the internet bill", owner: "me", dueDate: "2027-01-10", status: "open" }] },
    { id: "b", title: "Sprint", noteDate: "2027-01-04", summary: "Release planning", text: "Thabo fixes the crash.", items: [] },
  ];

  /** Answers the question the way Gemini would, with whatever support we hand it. */
  async function askWithReply(reply: Record<string, unknown>) {
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiReply(reply)));
    try {
      return await ask("When is the internet bill due?", notes, "2027-01-06");
    } finally {
      delete process.env.GEMINI_API_KEY;
      vi.unstubAllGlobals();
    }
  }

  it("finds the right note by keyword without AI", async () => {
    expect(keywordSearch("when is the internet bill due", notes)[0].id).toBe("a");
    const r = await ask("internet bill", notes, "2027-01-06");
    expect(r.source).toBe("search");
    expect(r.noteIds[0]).toBe("a");
    expect(r.grounded).toBe(true);
  });

  it("drops note ids the model invents and cites only what it could confirm", async () => {
    const r = await askWithReply({
      answer: "Due on 10 January.",
      answered: true,
      noteIds: ["a", "zzz"],
      support: [{ noteId: "a", quote: "Pay the internet bill by the 10th." }],
    });
    expect(r.answer).toBe("Due on 10 January.");
    expect(r.noteIds).toEqual(["a"]);
    expect(r.grounded).toBe(true);
    expect(r.support).toEqual([{ noteId: "a", noteTitle: "Bills", quote: "Pay the internet bill by the 10th." }]);
  });

  it("flags an answer whose supporting quote is not in the notes", async () => {
    const r = await askWithReply({
      answer: "You owe R4,500 to the landlord.",
      answered: true,
      noteIds: ["a"],
      support: [{ noteId: "a", quote: "Rent of R4,500 is due to the landlord." }],
    });
    // The answer is still shown, but nothing backed it up, so it is not passed off as fact.
    expect(r.answer).toBe("You owe R4,500 to the landlord.");
    expect(r.grounded).toBe(false);
    expect(r.support).toEqual([]);
    expect(r.noteIds).toEqual([]);
    expect(r.warning).toMatch(/check it/i);
  });

  it("rejects a real quote credited to the wrong note", async () => {
    const r = await askWithReply({
      answer: "Due on 10 January.",
      answered: true,
      noteIds: ["b"],
      support: [{ noteId: "b", quote: "Pay the internet bill by the 10th." }],
    });
    expect(r.grounded).toBe(false);
    expect(r.support).toEqual([]);
  });

  it("accepts 'not in your notes' with no quotes, without flagging it", async () => {
    const r = await askWithReply({ answer: "Your notes don't mention that.", answered: false, noteIds: [], support: [] });
    expect(r.grounded).toBe(true);
    expect(r.warning).toBeUndefined();
  });

  it("skips one oversized note instead of hiding every older one behind it", () => {
    const big = { id: "big", title: "Big", noteDate: "2027-02-01", summary: "x".repeat(40_000), text: "x", items: [] };
    const small = { id: "small", title: "Small", noteDate: "2027-01-01", summary: "s", text: "s", items: [] };
    const { context, used, skipped } = buildContext([big, small]);
    expect(skipped).toBe(1);
    expect(used).toBe(1);
    expect(context).toContain("id=small");
  });
});
