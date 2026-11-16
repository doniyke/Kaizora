"use client";

import { useEffect, useState } from "react";
import { Mic2 } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { MAX_SCRIPT_CHARS, NARRATION_LANGUAGES, NARRATION_VOICES } from "@/lib/remix/narrationRules";
import Hint from "./Hint";
import { ToolAction, showOnCanvas } from "./ToolKit";

const LANGUAGE_NAMES: Record<string, string> = {
  auto: "Language of the script", en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese",
  nl: "Dutch", pl: "Polish", tr: "Turkish", ru: "Russian", uk: "Ukrainian", ar: "Arabic", hi: "Hindi", ta: "Tamil",
  id: "Indonesian", ja: "Japanese", ko: "Korean", zh: "Chinese",
};

/** Reads a script aloud with an AI stock voice, adds the audio to the project as a reference, and plays it on the canvas. */
export default function NarrationBar({ projectId, onAdded }: { projectId: string; onAdded: () => void }) {
  const [info, setInfo] = useState<{ credits: number; note: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [script, setScript] = useState("");
  const [voice, setVoice] = useState<string>(NARRATION_VOICES[0]);
  const [language, setLanguage] = useState("auto");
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
    try {
      const res = await remixFetch<{ charged: number; url?: string | null }>(endpoint, { body: { script, voice, language } });
      if (res.url) showOnCanvas({ label: `Narration · ${voice}`, url: res.url, media: "audio", fileName: `kaizora-narration-${voice.toLowerCase()}.mp3` });
      showGlobalToast("success", `Narration ready: it's on the canvas and in your references.${res.charged ? ` ${res.charged} credits used.` : ""}`);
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
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 hover:text-white">
        <Mic2 className="w-3 h-3" /> Add narration from a script
      </button>
    );
  }
  return (
    <div className="p-2 space-y-2" aria-busy={busy}>
      <Hint label="About narration">{info.note} Up to 5 minutes of audio.</Hint>
      <textarea
        value={script}
        maxLength={MAX_SCRIPT_CHARS}
        disabled={busy}
        onChange={(e) => setScript(e.target.value)}
        rows={4}
        placeholder="1. Write the script to read aloud"
        aria-label="Narration script"
        className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-[11px] px-2 py-1 focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-gray-400">2. Pick a voice</span>
        <select aria-label="Voice" value={voice} disabled={busy} onChange={(e) => setVoice(e.target.value)} className={select}>
          {NARRATION_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select aria-label="Language" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)} className={select}>
          {NARRATION_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>)}
        </select>
        <span className="text-[10px] text-gray-400 tabular-nums">{script.length}/{MAX_SCRIPT_CHARS}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ToolAction
          label="Make the narration"
          credits={info.credits}
          busy={busy}
          busyLabel="Making the narration…"
          disabled={script.trim().length === 0}
          blockedReason={script.trim().length === 0 ? "First write the script." : null}
          icon={<Mic2 className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="h-8 px-2 text-[11px] text-gray-400 hover:text-gray-200">
          Close
        </button>
      </div>
    </div>
  );
}
