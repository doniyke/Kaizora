"use client";

import { useEffect, useState } from "react";
import { Captions, Download } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { CAPTION_LANGUAGES } from "@/lib/remix/captionRules";
import Hint from "./Hint";

type CaptionFile = { file: "captions.srt" | "captions.vtt" | "captioned.mp4"; url: string };
type ListResponse = { files: CaptionFile[]; credits: number; note: string };

const LANGUAGE_NAMES: Record<string, string> = {
  auto: "Detect language", en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese",
  nl: "Dutch", hi: "Hindi", ar: "Arabic", ja: "Japanese", ko: "Korean", zh: "Chinese",
};
const FILE_LABELS: Record<CaptionFile["file"], string> = {
  "captioned.mp4": "Video with captions",
  "captions.srt": "Captions (SRT)",
  "captions.vtt": "Captions (VTT)",
};

/** Captions for a video result: transcribed by AI, as caption files and optionally burned into a copy. */
export default function CaptionsBar({ projectId, versionId }: { projectId: string; versionId: string }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [language, setLanguage] = useState("auto");
  const [burn, setBurn] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/api/remix/projects/${projectId}/versions/${versionId}/captions`;

  useEffect(() => {
    let cancelled = false;
    remixFetch<ListResponse>(base)
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setData(null));
    return () => {
      cancelled = true;
    };
  }, [base]);

  if (!data) return null;

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ files: CaptionFile[]; charged: number }>(base, { body: { burn, language } });
      setData((d) => (d ? { ...d, files: res.files } : d));
      showGlobalToast("success", res.charged ? `Captions ready. ${res.charged} credits used.` : "Captions ready.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not make captions.");
    } finally {
      setBusy(false);
    }
  }

  async function download(f: CaptionFile) {
    try {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${versionId.slice(0, 8)}-${f.file}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  const select = "bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1";
  return (
    <div className="space-y-1" aria-busy={busy}>
      <Hint label="About captions">{data.note}</Hint>
      {data.files.length > 0 && (
        <div role="group" aria-label="Caption files" className="flex flex-wrap gap-1.5">
          {data.files.map((f) => (
            <button
              key={f.file}
              type="button"
              onClick={() => download(f)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-300"
            >
              <Download className="w-3 h-3" /> {FILE_LABELS[f.file]}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="Spoken language" value={language} disabled={busy} onChange={(e) => (setLanguage(e.target.value), setConfirming(false))} className={select}>
          {CAPTION_LANGUAGES.map((l) => (
            <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-[11px] text-gray-300">
          <input type="checkbox" checked={burn} disabled={busy} onChange={(e) => (setBurn(e.target.checked), setConfirming(false))} />
          Burn into the video
        </label>
        {confirming ? (
          <>
            <button type="button" onClick={run} className="px-2 py-1 text-[11px] text-emerald-300">
              Confirm: use {data.credits} credits
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            // Free (no price set by the superadmin): one click. Priced: confirm first.
            onClick={() => (data.credits === 0 ? run() : setConfirming(true))}
            disabled={busy}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <Captions className="w-3 h-3" />}
            {busy ? "Making captions…" : `${data.files.length ? "Make captions again" : "Make captions"} · ${data.credits === 0 ? "Free" : `${data.credits} credits`}`}
          </button>
        )}
      </div>
    </div>
  );
}
