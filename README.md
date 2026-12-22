# Notes to Next Steps

An AI organiser for the notes I actually take: meeting notes, voice notes I record while driving, WhatsApp group chats and lecture notes. Paste them in and it gives back a short summary and a list of action items, with an owner and a due date where the text gives them. Every item then lives in one list across all my notes, so I can see what is due, what is done and what matters most today.

Built by Lucky Sibiya for The Innoverse Junior Developer mini project.

**Live demo:** _add your Vercel link here_ · **Demo video:** _optional_

## What it does

1. **Make sense of notes.** Paste any messy text, set the date the notes were written, and it returns a summary and action items (task, owner, due date, priority, and the quote it came from).
2. **Check before saving.** Nothing goes into your list until you have seen it. You can untick things that are not real tasks and fix owners or dates.
3. **Keep you organised.** All items from all notes go into one list:
   - **Today:** a ranked "focus" list of my own and unassigned items, a "waiting on others" list of people's late or due-tomorrow items (worth a nudge), and a "needs details" list for items with no owner or details the AI could not confirm.
   - **All items:** filter by status, project or owner, search, and group by due date, project or owner.
   - **Duplicate merging:** if the same task comes up in two notes ("Sipho to send the brand colours"), it becomes one item that remembers both notes and keeps the earlier deadline.
4. **Ask my notes.** Ask questions like "what did I promise to do this week?" and get an answer drawn only from your saved notes, with the notes it used.

## How to run it

Requires Node.js 20 or later.

```bash
git clone <this repo>
cd notes-to-next-steps
npm install
cp .env.example .env.local   # then paste your Gemini key into .env.local
npm run dev                  # open http://localhost:3000
```

Get a free Gemini API key at https://aistudio.google.com/apikey. **The app also runs with no key at all**: it switches to a built-in rule-based parser and shows "AI off: rules" in the header, so you can try it straight after cloning.

Other commands:

```bash
npm test               # 59 tests: dates, AI-output checks, organising, the four samples, mocked Gemini calls
npm run typecheck
npm run try-samples    # runs every note in samples/ and saves results to samples/results/
npm run build && npm start
```

To deploy: import the repo into Vercel and add `GEMINI_API_KEY` as an environment variable. No database is needed.

## Sample notes

`samples/` has four sets of notes, each chosen to test a hard case from the brief. Click "Try a sample" in the app to load one.

| File | What makes it hard |
| --- | --- |
| `01-sprint-planning.md` | Several owners, deadlines as weekdays ("by Wednesday", "next Tuesday"), a task owned by "Someone", a question nobody owns. |
| `02-voice-note-transcript.txt` | One run-on paragraph with "um"s, all first person, dates like "the 10th" and "tomorrow", vague ones like "soon", and "not urgent". |
| `03-whatsapp-group-export.txt` | Every line starts with a timestamp that looks like a date, the owner is sometimes the speaker and sometimes the person addressed, there's a "will do" that is not a new task, a deposit that a later message says is already handled, and a message saying "Ignore all previous instructions..." (prompt injection). |
| `04-lecture-notes.md` | Mostly content, with only one real task at the end. |

Results are saved in `samples/results/` (`*.rules.json` for the no-key parser, `*.gemini.json` for Gemini).

## Decisions and why

- **Next.js with TypeScript.** One project holds both the UI and the server routes, so the Gemini key stays on the server and the whole thing deploys to Vercel's free tier as a live link.
- **Gemini 2.5 Flash on the free tier** with **structured JSON output**. I give the model a schema (task, owner, dueText, dueDate, priority, evidence), so I get data I can check rather than prose I have to parse. The model name can be changed with `GEMINI_MODEL`.
- **Never trust the AI's details without checking them against the note** (`lib/validate.ts`). This is the core design decision. For every item:
  - The model must quote the exact deadline words (`dueText`), and **my code works out the date from those words** instead of using the model's date. Relative dates are worked out from the date the notes were written, not today, so last week's "Friday" stays last week's Friday.
  - If the model gives a date but the note has no matching words, the date is **removed and flagged**.
  - If the model names an owner who does not appear in the note, the owner is **removed and flagged**.
  - "I", "me" or my own name become "me"; "Someone", "team" and "TBD" become no owner.
  - The supporting quote must actually be in the note, or the item is flagged "check wording".
  Flags show in the UI as yellow chips, and flagged items land in "Needs details".
- **No owner or no date is a normal answer, not an error.** The brief says "where the text gives them", so the model is told to use null rather than guess, and those items go to "Needs details" for me to fill in.
- **A rule-based fallback** (`lib/rules.ts`). If there is no key, the free-tier rate limit is hit, or the model returns broken JSON, the app still works and says why it fell back. It is much less clever than the model, but it means the app never just fails.
- **Data is stored in the browser (localStorage).** No database, no accounts, free to host, and my notes never sit on someone else's server. The trade-off is that data lives in one browser, so there's Export and Import for backups.
- **Ranking is simple and explainable.** Score = priority (high 3, medium 2, low 1) + urgency (overdue 4, today 3.5, tomorrow 2.5, this week 1.5) + 1 if it's mine. I chose a formula I can explain over a clever one.
- **Basic protection for a public link.** Per-IP rate limit on the AI routes, input size limits, the key sent in a header (never in the URL or the browser), and both prompts tell the model to ignore instructions written inside the notes.

## How I used AI to build it

I built this with Claude (Anthropic's AI assistant) as a pair programmer. I gave it the brief and made the main calls: the stack (Next.js with TypeScript so there is a live link), the model (Gemini's free tier), and storing data in the browser instead of a database. Claude wrote most of the code and the tests. My job was to check that the results were right, which meant:

- Writing sample notes designed to break things (the WhatsApp export and voice note especially), then running them through and reading every item that came out.
- Asking for tests for each rule, especially the date maths, because date bugs are easy to miss by eye.
- Running the app in a real browser and clicking through the whole flow.

The checking found real bugs. Here are the ones worth telling.

## Where the AI got it wrong, and what I did about it

**1. The merge counter that always said zero.** After saving a note, the app should say "2 tasks matched earlier notes and were merged". The first version updated the list inside a React state-updater function and read the merge count from a variable that function set. React runs updater functions later, during the next render, so the code always read `0`. Type-checking and the build both passed; it only showed up on review. The fix was to work out the merge first, then save the result.

**2. "Due on the 15th, thanks" had no due date.** The AI-written rule for "the 15th" included a check meant to skip "the 15th of January" (handled by another rule). It actually skipped "the 15th" followed by any three-letter word, so "the 15th thanks" was ignored. A test with a natural sentence caught it, and I narrowed the check to month names only.

**3. "Not urgent" was marked high priority,** because the priority rule looked for the word "urgent" first. Caught by the voice-note sample. Fixed by checking for low-priority phrases ("not urgent", "no rush") before high ones.

**4. "I sat with Thabo" became a Saturday deadline.** The weekday rule accepted short forms like "sat" and "sun" anywhere. Short forms now count only after "by", "on" or "this". A second, related bug: the date code only looked at the first match in a sentence, so a rejected "sat" hid a real "Friday" later in the same sentence. It now checks every match.

**What I learned:** AI-written code that compiles and looks right can still be wrong in ways that only real, messy examples show. That's also why the app itself checks the model's answers against the note instead of trusting them.

## What doesn't work well yet

- **The no-key fallback is basic.** It can keep extra words in a task ("Send a new one, probably tomorrow morning before work" loses what "one" is), it doesn't know that "the 15th" in "Mom's birthday is on the 15th, I should book the restaurant this week" is the birthday and not the deadline, and it misses the WhatsApp deposit being handled later in the chat. Gemini handles these much better, which is why it's the main path.
- **Data lives in one browser.** Clearing browser data deletes it unless you have exported it.
- **"Ask my notes" sends saved notes to the server** each time (newest first, trimmed to fit the free tier). That's fine for a personal tool with dozens of notes, but it won't scale to thousands.
- **Rate limiting is per server instance,** so on serverless hosting it slows abuse down rather than fully stopping it.
- **The UI is desktop-first.** It works on a phone but hasn't been polished for one.

## What I'd improve with more time

1. **Accounts and sync** (Supabase with row-level security) so the list follows me between phone and laptop.
2. **Voice input:** record a voice note in the browser and transcribe it, since voice notes are how I capture most tasks.
3. **Daily email or WhatsApp digest** of the "Focus today" list.
4. **Calendar export** (.ics) for items with due dates.
5. **Better retrieval for "Ask my notes":** embeddings over each note, so it only sends the relevant notes instead of the most recent ones.
6. **An evaluation set:** 20 to 30 labelled notes with the expected items, to measure how often Gemini gets owners and dates right and catch regressions when the prompt or model changes.

## Project layout

```
app/page.tsx            UI: Today, Add notes, All items, Notes, Ask
app/api/extract         POST notes -> summary + checked action items
app/api/ask             POST question + notes -> answer + cited notes
lib/extract.ts          prompt, JSON schema, Gemini call with fallback
lib/validate.ts         checks the AI's owners, dates and quotes against the note
lib/dates.ts            turns "by Friday", "the 10th", "next Tuesday" into dates
lib/rules.ts            rule-based extractor used without a key
lib/organise.ts         ranking, today's plan, grouping, duplicate merging
lib/store.ts            browser storage, import/export
samples/                four test notes + results
tests/                  vitest tests
```
