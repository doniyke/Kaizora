"use client";

import { useEffect, useState } from "react";
import { Captions } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { CAPTION_LANGUAGES } from "@/lib/remix/captionRules";
import Hint from "./Hint";
import { OutputChips, ToolAction, openToolResult, type ToolOutput } from "./ToolKit";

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

/** Captions for a video result: transcribed by AI, as caption files and optionally burned into a copy shown on the canvas. */
export default function CaptionsBar({ projectId, versionId }: { projectId: string; versionId: string }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [language, setLanguage] = useState("auto");
  const [burn, setBurn] = useState(true);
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
  const output = (f: CaptionFile): ToolOutput => ({
    label: FILE_LABELS[f.file],
    url: f.url,
    // The burned-in copy plays on the canvas; the caption files only download.
    media: f.file === "captioned.mp4" ? "video" : null,
    fileName: `kaizora-remix-${versionId.slice(0, 8)}-${f.file}`,
  });

  async function run() {
    setBusy(true);
    try {
      const res = await remixFetch<{ files: CaptionFile[]; version_id?: string | null; charged: number }>(base, { body: { burn, language } });
      setData((d) => (d ? { ...d, files: res.files } : d));
      const video = res.files.find((f) => f.file === "captioned.mp4");
      if (video) openToolResult(res.version_id, output(video));
      const where = res.version_id ? "the captioned video is a new version" : video ? "the captioned video is on the canvas" : "download the caption files above";
      showGlobalToast("success", res.charged ? `Captions ready: ${where}. ${res.charged} credits used.` : `Captions ready: ${where}.`);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not make captions.");
    } finally {
      setBusy(false);
    }
  }

  const select = "bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1";
  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About captions">{data.note}</Hint>
      <OutputChips title="Caption files" outputs={data.files.map(output)} />
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="Spoken language" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)} className={select}>
          {CAPTION_LANGUAGES.map((l) => (
            <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-[11px] text-gray-300">
          <input type="checkbox" checked={burn} disabled={busy} onChange={(e) => setBurn(e.target.checked)} />
          Burn into the video
        </label>
        <ToolAction
          label={data.files.length ? "Make captions again" : "Add captions"}
          credits={data.credits}
          busy={busy}
          busyLabel="Making captions…"
          icon={<Captions className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
      </div>
    </div>
  );
}
