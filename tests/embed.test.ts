import { describe, expect, it } from "vitest";
import { cosine, fingerprint, rankByVector } from "@/lib/embed";

describe("cosine similarity", () => {
  it("is 1 for the same direction and 0 for perpendicular", () => {
    expect(cosine([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
    expect(cosine([1, 0, 0], [2, 0, 0])).toBeCloseTo(1); // magnitude does not matter
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1);
  });

  it("survives a zero vector without dividing by zero", () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(Number.isNaN(cosine([0, 0], [0, 0]))).toBe(false);
  });

  it("compares only the overlapping dimensions if lengths differ", () => {
    expect(cosine([1, 0, 0], [1, 0])).toBeCloseTo(1);
  });
});

describe("ranking notes against a question", () => {
  const vectors = {
    bills: [1, 0, 0],
    sprint: [0, 1, 0],
    stokvel: [0.8, 0.6, 0],
  };

  it("returns the closest notes, best first", () => {
    const ranked = rankByVector([1, 0, 0], vectors, 3, 0);
    expect(ranked.map((r) => r.id)).toEqual(["bills", "stokvel", "sprint"]);
    expect(ranked[0].score).toBeCloseTo(1);
  });

  it("honours the limit", () => {
    expect(rankByVector([1, 0, 0], vectors, 2, 0)).toHaveLength(2);
  });

  it("drops anything below the relevance floor", () => {
    // Only "bills" (1.0) and "stokvel" (0.8) clear 0.5; "sprint" scores 0.
    const ranked = rankByVector([1, 0, 0], vectors, 10, 0.5);
    expect(ranked.map((r) => r.id)).toEqual(["bills", "stokvel"]);
  });

  it("returns nothing when no note is relevant, so the caller can fall back", () => {
    expect(rankByVector([0, 0, 1], vectors, 10, 0.25)).toEqual([]);
  });
});

describe("note fingerprints", () => {
  it("is stable for the same text and differs for changed text", () => {
    expect(fingerprint("pay the rent")).toBe(fingerprint("pay the rent"));
    expect(fingerprint("pay the rent")).not.toBe(fingerprint("pay the rent "));
    expect(fingerprint("pay the rent")).not.toBe(fingerprint("pay the bill"));
  });

  it("separates texts that differ only by a transposition", () => {
    // A plain additive hash would collide here; the length suffix and mixing avoid it.
    expect(fingerprint("ab")).not.toBe(fingerprint("ba"));
    expect(fingerprint("stokvel R350")).not.toBe(fingerprint("stokvel R530"));
  });

  it("handles an empty string", () => {
    expect(typeof fingerprint("")).toBe("string");
  });
});
