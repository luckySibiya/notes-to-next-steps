/**
 * Everything about "keeping you organised": merging duplicate tasks across
 * notes, sorting by what matters most, and building today's plan.
 * Pure functions so they are easy to test.
 */
import { daysBetween } from "./dates";
import { nextDueAfter } from "./recur";
import type { ActionItem, Priority } from "./types";
import { normaliseSpace } from "./validate";

export type Bucket = "overdue" | "today" | "tomorrow" | "week" | "later" | "nodate";

export const BUCKET_LABELS: Record<Bucket, string> = {
  overdue: "Overdue",
  today: "Due today",
  tomorrow: "Due tomorrow",
  week: "Next 7 days",
  later: "Later",
  nodate: "No due date",
};

export const BUCKET_ORDER: Bucket[] = ["overdue", "today", "tomorrow", "week", "later", "nodate"];

export function bucketOf(item: Pick<ActionItem, "dueDate">, todayISO: string): Bucket {
  if (!item.dueDate) return "nodate";
  const d = daysBetween(todayISO, item.dueDate);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d <= 7) return "week";
  return "later";
}

const PRIORITY_WEIGHT: Record<Priority, number> = { high: 3, medium: 2, low: 1 };
const URGENCY_WEIGHT: Record<Bucket, number> = { overdue: 4, today: 3.5, tomorrow: 2.5, week: 1.5, later: 0.5, nodate: 0.75 };

/** Higher score = do it sooner. Mine and unassigned work rank above other people's. */
export function score(item: ActionItem, todayISO: string): number {
  const mine = item.owner === "me" ? 1 : item.owner === null ? 0.5 : 0;
  return PRIORITY_WEIGHT[item.priority] + URGENCY_WEIGHT[bucketOf(item, todayISO)] + mine;
}

export function sortByImportance(items: ActionItem[], todayISO: string): ActionItem[] {
  return [...items].sort(
    (a, b) =>
      Number(a.status === "done") - Number(b.status === "done") ||
      score(b, todayISO) - score(a, todayISO) ||
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export interface DayPlan {
  focus: ActionItem[];
  waitingOnOthers: ActionItem[];
  needsDetails: ActionItem[];
}

/** Today's plan: up to `limit` open items for me (or nobody), plus what others owe me. */
export function planDay(items: ActionItem[], todayISO: string, limit = 5): DayPlan {
  const open = items.filter((i) => i.status === "open");
  const mineOrNobody = sortByImportance(open.filter((i) => i.owner === "me" || i.owner === null), todayISO);
  const others = sortByImportance(
    open.filter((i) => i.owner !== "me" && i.owner !== null && ["overdue", "today", "tomorrow"].includes(bucketOf(i, todayISO))),
    todayISO,
  );
  const focus = mineOrNobody.slice(0, limit);
  const waiting = others.slice(0, limit);
  const shown = new Set([...focus, ...waiting].map((i) => i.id));
  // Gaps to fill in: no owner, or something the AI said that could not be confirmed.
  const needsDetails = sortByImportance(
    open.filter((i) => !shown.has(i.id) && (i.owner === null || i.flags.length > 0)),
    todayISO,
  ).slice(0, 8);
  return { focus, waitingOnOthers: waiting, needsDetails };
}

function tokens(s: string): Set<string> {
  return new Set(normaliseSpace(s).split(" ").filter((w) => w.length > 2));
}

export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * Adds new items to the list, merging any that repeat an open task from an
 * earlier note (same owner, very similar wording). The merged item keeps the
 * earlier due date and the higher priority, and remembers which notes raised it.
 */
export function mergeItems(existing: ActionItem[], incoming: ActionItem[], threshold = 0.75): { items: ActionItem[]; merged: number } {
  const result = existing.map((i) => ({ ...i }));
  let merged = 0;
  for (const item of incoming) {
    const twin = result.find(
      (e) => e.status === "open" && (e.owner ?? "") === (item.owner ?? "") && similarity(e.task, item.task) >= threshold,
    );
    if (!twin) {
      result.push(item);
      continue;
    }
    merged++;
    if (item.dueDate && (!twin.dueDate || item.dueDate < twin.dueDate)) {
      twin.dueDate = item.dueDate;
      twin.dueText = item.dueText;
    }
    if (PRIORITY_WEIGHT[item.priority] > PRIORITY_WEIGHT[twin.priority]) twin.priority = item.priority;
    twin.alsoIn = Array.from(new Set([...(twin.alsoIn ?? []), item.noteId]));
  }
  return { items: result, merged };
}

/**
 * Ticking off a repeating item closes this occurrence and opens the next one,
 * so the obligation stays on the list without the completed one disappearing
 * from the "done this week" count. A one-off item just changes status.
 *
 * Returns the full new list plus the occurrence that was created, if any.
 */
export function completeItem(
  items: ActionItem[],
  id: string,
  todayISO: string,
  nowISO: string,
  makeId: () => string,
): { items: ActionItem[]; spawned: ActionItem | null } {
  const item = items.find((i) => i.id === id);
  if (!item) return { items, spawned: null };

  // Un-ticking is always just a status change; we never unwind a rolled-forward item.
  if (item.status === "done") {
    return { items: items.map((i) => (i.id === id ? { ...i, status: "open" as const, completedAt: undefined } : i)), spawned: null };
  }

  const done = { ...item, status: "done" as const, completedAt: nowISO };
  const next = item.repeat && item.dueDate ? nextDueAfter(item.dueDate, item.repeat, todayISO) : null;
  if (!next) return { items: items.map((i) => (i.id === id ? done : i)), spawned: null };

  const spawned: ActionItem = {
    ...item,
    id: makeId(),
    status: "open",
    completedAt: undefined,
    dueDate: next,
    // The words that set the original date ("by the 2nd") no longer describe this one.
    dueText: null,
    repeatOf: item.repeatOf ?? item.id,
    createdAt: nowISO,
  };
  return { items: [...items.map((i) => (i.id === id ? done : i)), spawned], spawned };
}

export function projectsOf(items: ActionItem[]): string[] {
  return Array.from(new Set(items.map((i) => i.project).filter((p): p is string => Boolean(p)))).sort();
}

export function ownersOf(items: ActionItem[]): string[] {
  return Array.from(new Set(items.map((i) => i.owner).filter((o): o is string => Boolean(o) && o !== "me"))).sort();
}
