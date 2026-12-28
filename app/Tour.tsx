"use client";

/**
 * A short tour for someone opening the app for the first time.
 *
 * Hand-rolled rather than pulling in a tour library: it is a few hundred lines
 * against ~40KB of dependency, and the awkward parts here are specific to this
 * app anyway — some steps live on tabs that have to be switched to first, and
 * the elements they point at do not exist until that happens.
 *
 * It is a real dialog: focus moves into it, Escape leaves, arrow keys move
 * between steps, and the page behind is inert while it is open. Anything that
 * cannot be found is skipped rather than pointing at empty space.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type TourTab = "today" | "add" | "items" | "notes" | "ask";

export interface TourStep {
  /** Element to point at. Omitted means a plain centred card. */
  target?: string;
  /** Tab to switch to before this step; its elements only exist once it renders. */
  tab?: TourTab;
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    tab: "add",
    title: "Start with a mess",
    body: "Meeting notes, a voice note you typed up, a WhatsApp export, lecture notes. It doesn't need tidying first — that's the point.",
    target: "#notes",
  },
  {
    tab: "add",
    title: "Set the date the notes were written",
    body: "\"By Friday\" means different days depending on when it was said. Deadlines are worked out from this date, not from today, so an old note keeps the right ones.",
    target: "#notedate",
  },
  {
    tab: "add",
    title: "Nothing is saved until you've seen it",
    body: "You get a summary and a list of tasks with owners and dates. Untick anything that isn't real and fix what's wrong, then save. Anything the AI couldn't confirm from your note is flagged rather than quietly kept.",
    target: "#find-items",
  },
  {
    tab: "today",
    title: "Today is the short list",
    body: "What's yours and urgent, what you're waiting on from other people, and anything missing an owner or a date.",
    target: "#tab-today",
  },
  {
    tab: "ask",
    title: "Ask your notes a question",
    body: "\"What did I promise to do this week?\" Answers come only from notes you've saved, and the lines they're based on are shown underneath so you can check them.",
    target: "#tab-ask",
  },
];

const PAD = 8;
const CARD_W = 340;

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function Tour({ steps, onClose, setTab }: { steps: TourStep[]; onClose: () => void; setTab: (t: TourTab) => void }) {
  const [index, setIndex] = useState(0);
  const [spot, setSpot] = useState<Box | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  // The card is hidden until it has been placed, so it never flashes in the
  // wrong spot. Tracked separately from the position, because top: 0 is a
  // perfectly valid place to put it.
  const [placed, setPlaced] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  const finish = useCallback(() => onClose(), [onClose]);

  // Switching tab and measuring are separate passes: the target does not exist
  // until the new tab has rendered.
  useEffect(() => {
    if (step?.tab) setTab(step.tab);
  }, [step, setTab]);

  useLayoutEffect(() => {
    let raf = 0;
    /** Reads the target's position. Never scrolls: scrolling here and measuring
     *  in the same pass is what put the outline in the wrong place. */
    function measure() {
      const el = step?.target ? document.querySelector(step.target) : null;
      if (!el) {
        setSpot(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setSpot({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
    }
    // Scroll first, let the browser settle, then measure. The tab switch needs a
    // frame of its own before the target even exists.
    raf = requestAnimationFrame(() => {
      const el = step?.target ? document.querySelector(step.target) : null;
      el?.scrollIntoView({ block: "center", behavior: "auto" });
      raf = requestAnimationFrame(measure);
    });
    // A step that switches tab re-renders the whole panel underneath, which can
    // settle after those two frames and move the target without firing scroll.
    // Two late passes cost nothing and catch it.
    const settle = [setTimeout(measure, 140), setTimeout(measure, 320)];
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    // The three faces load with display:swap, so layout shifts once they arrive.
    // Measuring before that leaves the outline cutting through the element it
    // is supposed to be framing.
    let live = true;
    if (typeof document !== "undefined" && "fonts" in document) {
      document.fonts.ready.then(() => {
        if (live) measure();
      });
    }
    // Anything that resizes the target itself — a textarea growing, a panel
    // opening — moves it without firing resize or scroll.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
    const watched = step?.target ? document.querySelector(step.target) : null;
    if (ro && watched) ro.observe(watched);
    return () => {
      live = false;
      settle.forEach(clearTimeout);
      ro?.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step]);

  /** Places the card using its real height, always fully inside the viewport. */
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const h = card.offsetHeight;
    // On a phone the tabs are a fixed bar along the bottom. Measure it rather
    // than hard-coding a height, so the card never ends up underneath it.
    const nav = document.querySelector("nav.tabs");
    const navFixed = nav && getComputedStyle(nav).position === "fixed";
    const bottomInset = navFixed ? vh - nav.getBoundingClientRect().top + 12 : 12;
    if (!spot) {
      setPos({ top: Math.max(12, (vh - bottomInset - h) / 2), left: Math.max(12, (vw - CARD_W) / 2) });
      setPlaced(true);
      return;
    }
    const below = spot.top + spot.height + 12;
    const above = spot.top - 12 - h;
    const top = below + h + bottomInset <= vh ? below : above >= 12 ? above : Math.max(12, Math.min(below, vh - h - bottomInset));
    setPos({
      top: Math.max(12, Math.min(top, vh - h - bottomInset)),
      left: Math.min(Math.max(12, spot.left), Math.max(12, vw - CARD_W - 12)),
    });
    setPlaced(true);
  }, [spot, index]);

  useEffect(() => {
    setPlaced(false);
  }, [index]);

  useEffect(() => {
    // preventScroll matters: focusing without it scrolls the page to reveal the
    // card, which moves the element the spotlight was just measured against and
    // leaves the outline floating about 100px above its target.
    if (placed) cardRef.current?.focus({ preventScroll: true });
  }, [placed, index]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        finish();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        if (last) finish();
        else setIndex((i) => i + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [last, finish]);

  if (!step) return null;

  return (
    <div className="tour" role="presentation">
      {/* Swallows clicks on the page underneath, so a stray click cannot change
          tabs or edit a field halfway through the tour. */}
      <div className="tour-block" onClick={finish} />
      {spot ? (
        <div className="tour-spot" style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />
      ) : (
        <div className="tour-dim" />
      )}

      <div
        className="tour-card"
        style={{ top: pos.top, left: pos.left, visibility: placed ? "visible" : "hidden" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        ref={cardRef}
      >
        <p className="tour-count">{index + 1} of {steps.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-body">{step.body}</p>
        <div className="tour-actions">
          <button className="link" onClick={finish}>{last ? "Close" : "Skip"}</button>
          <div className="tour-nav">
            {index > 0 && <button onClick={() => setIndex((i) => i - 1)}>Back</button>}
            <button className="primary" onClick={() => (last ? finish() : setIndex((i) => i + 1))}>
              {last ? "Start using it" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
