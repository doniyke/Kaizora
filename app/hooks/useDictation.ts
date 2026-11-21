"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// Speak to the agent: the browser turns speech into words in the box (free, nothing is uploaded by us).
// One hook for every agent box, so the Remix Studio and the Decision Layer talk the same way
// (Charles 2026-11-19: "When I think about Talk through it I think how the remix studio allows you to
// speak to the agent. This should be similar or the same").

type SpeechCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechWindow = { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };

function speechCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as SpeechWindow;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

// Speech typing support never changes while the page is open: nothing to subscribe to.
const noSubscribe = () => () => undefined;

/** What was in the box, then what was said (one space between). */
export function withSpoken(before: string, spoken: string): string {
  return `${before}${before && !before.endsWith(" ") ? " " : ""}${spoken}`;
}

/** The mic's problem in plain words, or null when there is nothing to say (the creator stopped it). */
export function dictationProblem(code: string): string | null {
  if (code === "not-allowed" || code === "service-not-allowed") return "The microphone is blocked. Allow it for this site in the browser's address bar, then try again.";
  if (code === "no-speech") return "Didn't catch that. Tap the mic and speak again.";
  if (code === "audio-capture") return "No microphone found.";
  if (code === "network") return "Speech typing needs an internet connection. Type instead, or try again.";
  if (code === "aborted") return null;
  return "Speech typing stopped. Tap the mic to try again.";
}

/**
 * The mic of an agent box. `onText` gets everything said so far in this turn (it updates as the
 * creator speaks); `supported` is false where the browser has no speech typing (the mic is hidden).
 */
export function useDictation(onText: (t: string) => void) {
  const [listening, setListening] = useState(false);
  // False on the server and while hydrating, then the browser's answer (no hydration mismatch).
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(speechCtor()), () => false);
  // Said in plain words when it does not work, so the mic never fails silently.
  const [problem, setProblem] = useState<string | null>(null);
  const rec = useRef<InstanceType<SpeechCtor> | null>(null);
  const latest = useRef(onText);
  useEffect(() => {
    latest.current = onText;
  }, [onText]);
  useEffect(() => () => rec.current?.stop(), []);

  const toggle = () => {
    if (listening && rec.current) {
      rec.current.stop();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => latest.current(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onend = () => setListening(false);
    r.onerror = (e) => {
      setListening(false);
      setProblem(dictationProblem(e?.error ?? ""));
    };
    rec.current = r;
    setProblem(null);
    setListening(true);
    r.start();
  };
  return { supported, listening, toggle, problem };
}
