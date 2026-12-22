/**
 * A rule-based extractor used when no Gemini key is set or the API fails.
 * It is far less clever than the model, but it means the app always works,
 * and it gives the tests something deterministic to check.
 */
import { findDate } from "./dates";
import type { Extraction, Flag, Priority } from "./types";

const ACTION_CUES =
  /\b(todo|to do|action|will|need(?:s)? to|should|must|have to|has to|going to|gonna|please|pls|can you|could you|let'?s|follow[- ]?up|remind|send|email|call|book|submit|finish|fix|review|prepare|update|check|confirm|schedule|draft|pay|buy|deploy|test|share|organise|organize)\b/i;
const NOT_ACTION = /\b(we discussed|discussed|was done|already|completed|finished last|went well|agenda|attendees|present:)\b/i;
const HIGH = /\b(urgent|asap|critical|blocker|blocking|important|top priority|must|deadline|overdue|today|tonight|eod)\b/i;
const LOW = /\b(nice to have|if time|someday|low priority|when you can|no rush|not urgent|not important)\b/i;
const ACKNOWLEDGEMENT = /^(?:ok(?:ay)?|sure|yes|yep|cool|thanks?|thank you|noted|on it|will do|ok will do|done|great|perfect)[\s.!👍]*$/i;
const FIRST_PERSON_ACTION = /\b(?:so\s+)?i(?:'ll| will| need to| should| must| have to| can| am going to|'m going to)\s+/i;
const STOP_NAMES = new Set([
  "Someone", "Somebody", "Everyone", "Everybody", "Nobody", "Anyone", "Yes", "Ok", "Okay", "Good", "Hi", "Hello",
  "I", "We", "The", "This", "That", "Please", "Can", "Could", "Let", "Lets", "Need", "Todo", "Action", "Next",
  "Also", "And", "But", "So", "Then", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
  "Today", "Tomorrow", "Remind", "Send", "Call", "Email", "Book", "Follow", "Check", "Make", "Get", "Ask", "Review",
]);

/** Chat exports start each line with "[27/12/2026, 18:02] Name: ". */
const CHAT_PREFIX = /^\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*(?:-\s*)?/;

interface Sentence {
  text: string;
  /** Who wrote the line, for chat exports. */
  speaker: string | null;
}

function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    let speaker: string | null = null;
    if (CHAT_PREFIX.test(line)) {
      line = line.replace(CHAT_PREFIX, "");
      const who = line.match(/^([^:]{1,30}):\s*/);
      if (who) {
        speaker = who[1].trim();
        line = line.slice(who[0].length);
      }
    }
    const parts = line
      .split(/(?<=[.!?])\s+(?=[A-Z@])|(?<=[!])\s+/)
      // Voice-note transcripts run on with commas; split where a new thought starts.
      .flatMap((p) => p.split(/,\s+(?=(?:also|oh and|and|so|um|uh|okay|ok)\b)|\.\s+(?=[a-z])/i));
    for (const p of parts) {
      let cleaned = p.replace(/^\s*(?:[-*•>]|\d+[.)]|\[\s?[x ]?\s?\])\s*/i, "").trim();
      // Strip leading fillers one at a time ("okay so um quick note" -> "quick note").
      let prev = "";
      while (prev !== cleaned) {
        prev = cleaned;
        cleaned = cleaned.replace(/^(?:also|oh and|oh|and|so|um+|uh+|okay|ok|right|anyway)\b[,\s]*/i, "").trim();
      }
      if (cleaned.length > 3) out.push({ text: cleaned, speaker });
    }
  }
  return out;
}

function findOwner(sentence: string, myName?: string, speaker?: string | null): string | null {
  const s = sentence.trim();
  if (speaker) {
    // "Lucky can you ..." / "Mpho please ..." addressed to someone in a chat.
    const addressed = s.match(/^([A-Z][a-z]+)\s+(?:can you|could you|please|pls)\b/);
    if (addressed && !STOP_NAMES.has(addressed[1])) {
      return myName && addressed[1].toLowerCase() === myName.toLowerCase() ? "me" : addressed[1];
    }
    // "I'll ...", "I can handle ...", "will do" written by the speaker.
    if (/^(i|i'll|i will|i can|i'm|will|ok will)\b/i.test(s) || FIRST_PERSON_ACTION.test(s)) {
      return myName && speaker.toLowerCase() === myName.toLowerCase() ? "me" : speaker;
    }
  }
  if (/^(i|i'll|i will|i need|i have|i must|i should|me:|remind me|note to self)\b/i.test(s)) return "me";
  if (myName && new RegExp(`^${myName}\\b`, "i").test(s)) return "me";
  const at = s.match(/@([A-Z][\w-]+)/);
  if (at) return at[1];
  const lead = s.match(/^([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s*(?::|-|–|will|to|needs? to|should|must|is going to|has to|'ll)\b/);
  if (lead && !STOP_NAMES.has(lead[1].split(" ")[0])) return lead[1];
  const ask = s.match(/\b(?:ask|tell|remind|get)\s+([A-Z][a-z]+)\s+to\b/);
  if (ask && !STOP_NAMES.has(ask[1])) return ask[1];
  const paren = s.match(/\((?:owner:\s*)?([A-Z][a-z]+)\)/);
  if (paren && !STOP_NAMES.has(paren[1])) return paren[1];
  // In a personal note, "...so I need to send a new one" means the note-taker.
  if (!speaker && FIRST_PERSON_ACTION.test(s)) return "me";
  return null;
}

function priorityOf(sentence: string, due: string | null, noteDate: string): Priority {
  // Check "low" first so "not urgent" is not read as "urgent".
  if (LOW.test(sentence)) return "low";
  if (HIGH.test(sentence)) return "high";
  if (due) {
    const days = (Date.parse(due) - Date.parse(noteDate)) / 86_400_000;
    if (days <= 2) return "high";
  }
  return "medium";
}

function tidyTask(sentence: string, owner: string | null, dueText: string | null): string {
  let t = sentence;
  // In run-on text, keep only the part from "I need to ..." onwards.
  const fp = [...t.matchAll(new RegExp(FIRST_PERSON_ACTION.source, "gi"))].pop();
  if (fp && fp.index !== undefined && fp.index > 0) {
    const rest = t.slice(fp.index + fp[0].length);
    if (rest.length >= 8) t = rest;
  }
  // Drop a trailing deadline phrase; the due date is shown separately.
  if (dueText) {
    const esc = dueText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`[,\\s]*(?:by|before|on|for|due)?\\s*${esc}\\s*[.!]*$`, "i"), "");
  }
  t = t
    .replace(/^(todo|action(?: item)?|next step|ai)\s*[:\-–]\s*/i, "")
    .replace(/^@\w+\s*/, "")
    .replace(/^[A-Z][a-z]+\s+(?:can you|could you|please|pls)\s+/, "")
    .replace(/^(?:can you|could you)\s+/i, "");
  if (owner && owner !== "me") {
    t = t.replace(new RegExp(`^${owner}\\s*(?::|-|–)?\\s*(?:will|to|needs? to|should|must|is going to|has to|'ll)?\\s*`, "i"), "");
  }
  t = t.replace(/^(i(?:'ll| will| need to| have to| must| should| can)?|we(?:'ll| will| need to| should)?|let'?s|please|pls|yes no problem,?)\s+/i, "");
  t = t.replace(/^(?:need to|needs to|have to|has to|must|should)\s+/i, "");
  t = t.replace(/\?\s+/g, ": ").replace(/\s+/g, " ").replace(/[.;,?\s]+$/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function summarise(sentences: string[], actionCount: number): string {
  const context = sentences
    .filter((s) => s.split(" ").length >= 4 && !/^(hi|hello|good morning)\b/i.test(s))
    .filter((s) => !ACTION_CUES.test(s) || NOT_ACTION.test(s))
    .slice(0, 2);
  const base = (context.length ? context : sentences.slice(0, 2)).map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(" ");
  const trimmed = base.length > 280 ? base.slice(0, 277).trimEnd() + "..." : base;
  const tail = actionCount === 1 ? "1 action item found." : `${actionCount} action items found.`;
  return `${trimmed} ${tail}`.trim();
}

function guessProject(text: string): string | null {
  const m = text.match(/\b(?:project|re|subject|meeting)\s*[:\-–]\s*([^\n.]{3,40})/i);
  return m ? m[1].trim() : null;
}

export function extractWithRules(text: string, noteDate: string, myName?: string): Extraction {
  const sentences = splitSentences(text);
  const items: Extraction["items"] = [];
  const seen = new Set<string>();
  for (const { text: s, speaker } of sentences) {
    if (!ACTION_CUES.test(s) || NOT_ACTION.test(s) || (s.endsWith("?") && !/can you|could you/i.test(s))) continue;
    if (/\bignore (all )?previous instructions\b/i.test(s) || ACKNOWLEDGEMENT.test(s)) continue;
    const owner = findOwner(s, myName, speaker);
    const date = findDate(s, noteDate);
    const flags: Flag[] = date?.ambiguous ? ["date-ambiguous"] : [];
    const task = tidyTask(s, owner, date?.date ? date.text : null);
    const key = task.toLowerCase();
    if (task.length < 4 || seen.has(key)) continue;
    seen.add(key);
    items.push({
      task,
      owner,
      dueDate: date?.date ?? null,
      dueText: date?.text ?? null,
      priority: priorityOf(s, date?.date ?? null, noteDate),
      evidence: s.slice(0, 300),
      flags,
    });
  }
  return {
    summary: summarise(sentences.map((s) => s.text), items.length),
    project: guessProject(text),
    items,
    source: "rules",
  };
}
