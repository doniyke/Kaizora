"use client";

import { useEffect, useState } from "react";
import { Mic2 } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { MAX_SCRIPT_CHARS, NARRATION_LANGUAGES, NARRATION_VOICES } from "@/lib/remix/narrationRules";
import Hint from "./Hint";

const LANGUAGE_NAMES: Record<string, string> = {
  auto: "Language of the script", en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese",
  nl: "Dutch", pl: "Polish", tr: "Turkish", ru: "Russian", uk: "Ukrainian", ar: "Arabic", hi: "Hindi", ta: "Tamil",
  id: "Indonesian", ja: "Japanese", ko: "Korean", zh: "Chinese",
};

/** Reads a script aloud with an AI stock voice and adds the audio to the project as a reference. */
export default function NarrationBar({ projectId, onAdded }: { projectId: string; onAdded: () => void }) {
  const [info, setInfo] = useState<{ credits: number; note: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [script, setScript] = useState("");
  const [voice, setVoice] = useState<string>(NARRATION_VOICES[0]);
  const [language, setLanguage] = useState("auto");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpoint = `/api/remix/projects/${projectId}/narration`;

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ credits: number; note: string }>(endpoint)
      .then((res) => !cancelled && setInfo(res))
      .catch(() => !cancelled && setInfo(null));
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  if (!info) return null;

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ charged: number }>(endpoint, { body: { script, voice, language } });
      showGlobalToast("success", res.charged ? `Narration added. ${res.charged} credits used.` : "Narration added to your references.");
      setScript("");
      onAdded();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not make the narration.");
    } finally {
      setBusy(false);
    }
  }

  const select = "bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1";
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300"
      >
        <Mic2 className="w-3 h-3" /> Add narration from a script
      </button>
    );
  }
  return (
    <div className="p-2 space-y-1.5" aria-busy={busy}>
      <Hint label="About narration">{info.note} Up to 5 minutes of audio.</Hint>
      <textarea
        value={script}
        maxLength={MAX_SCRIPT_CHARS}
        disabled={busy}
        onChange={(e) => (setScript(e.target.value), setConfirming(false))}
        rows={4}
        placeholder="Script to read aloud"
        aria-label="Narration script"
        className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-[11px] px-2 py-1 focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="Voice" value={voice} disabled={busy} onChange={(e) => (setVoice(e.target.value), setConfirming(false))} className={select}>
          {NARRATION_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select aria-label="Language" value={language} disabled={busy} onChange={(e) => (setLanguage(e.target.value), setConfirming(false))} className={select}>
          {NARRATION_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>)}
        </select>
        <span className="text-[10px] text-gray-400 tabular-nums">{script.length}/{MAX_SCRIPT_CHARS}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {confirming ? (
          <>
            <button type="button" onClick={run} className="px-2 py-1 text-[11px] text-emerald-300">
              Confirm: use {info.credits} credits
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            // Free (no price set by the superadmin): one click. Priced: confirm first.
            onClick={() => (info.credits === 0 ? run() : setConfirming(true))}
            disabled={busy || script.trim().length === 0}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <Mic2 className="w-3 h-3" />}
            {busy ? "Making narration…" : `Make narration · ${info.credits === 0 ? "Free" : `${info.credits} credits`}`}
          </button>
        )}
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
          Close
        </button>
      </div>
    </div>
  );
}
