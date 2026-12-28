"use client";

/**
 * Dictation for the Add notes box, using the browser's own speech recognition.
 * Voice notes are how most of these tasks get captured in the first place, so
 * being able to talk at the box rather than type into it matters.
 *
 * This uses the Web Speech API: no key, no upload to us, nothing to deploy.
 * The trade-off is support — Chrome and Safari have it, Firefox does not — so
 * the button only appears where it will actually work.
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** The slice of the Web Speech API we use; the DOM lib does not declare it. */
interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: { length: number; [i: number]: SpeechRecognitionResultLike };
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERROR_TEXT: Record<string, string> = {
  "not-allowed": "Microphone access was blocked. Allow it in your browser settings to dictate.",
  "service-not-allowed": "Microphone access was blocked. Allow it in your browser settings to dictate.",
  "no-speech": "Didn't catch anything. Try again, a bit closer to the mic.",
  network: "Speech recognition needs a connection and couldn't reach the service.",
  aborted: "",
};

export interface Speech {
  supported: boolean;
  listening: boolean;
  /** Words recognised but not yet finalised, shown greyed so you can see it working. */
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
}

/** `onText` receives each finalised chunk, ready to append to the note. */
export function useSpeech(onText: (chunk: string) => void): Speech {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  // Kept in a ref so restarting mid-session never rebinds a stale callback.
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    setSupported(getCtor() !== null);
    return () => recRef.current?.abort();
  }, []);

  const start = useCallback(() => {
    const Ctor = getCtor();
    if (!Ctor || recRef.current) return;
    const rec = new Ctor();
    rec.lang = typeof navigator !== "undefined" ? navigator.language || "en-ZA" : "en-ZA";
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (e) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const text = result[0].transcript;
        if (result.isFinal) onTextRef.current(text.trim());
        else pending += text;
      }
      setInterim(pending);
    };
    rec.onerror = (e) => {
      const message = ERROR_TEXT[e.error] ?? `Dictation stopped: ${e.error}.`;
      if (message) setError(message);
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      setInterim("");
    };

    setError(null);
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      // start() throws if called twice in quick succession; treat it as a no-op.
      recRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    recRef.current?.stop();
  }, []);

  return { supported, listening, interim, error, start, stop };
}
