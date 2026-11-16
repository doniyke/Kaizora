"use client";

import { useEffect, useState } from "react";
import { Languages } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { DUB_LANGUAGES } from "@/lib/remix/dubRules";
import Hint from "./Hint";
import { OutputChips, ToolAction, openToolResult, type ToolOutput } from "./ToolKit";

type Dub = { language: string; url: string };
type State = { dubs: Dub[]; credits: number; note: string; consentText: string; mediaType: "audio" | "video" };

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", nl: "Dutch", pl: "Polish",
  tr: "Turkish", ru: "Russian", uk: "Ukrainian", ar: "Arabic", hi: "Hindi", ta: "Tamil", id: "Indonesian", ja: "Japanese",
  ko: "Korean", zh: "Chinese",
};

type Props = {
  /** The dub API of a result (.../versions/<id>/dub) or a reference (.../references/<id>/dub). */
  endpoint: string;
  /** Short id put in download file names. */
  fileTag: string;
};

/** Dubs the speech of an audio/video result or reference into another language, only with voice consent; each dub shows on the canvas. */
export default function DubBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
  const [language, setLanguage] = useState<string>("es");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    remixFetch<State>(endpoint)
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setData(null));
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  if (!data) return null;
  const done = data.dubs.some((d) => d.language === language);
  const name = LANGUAGE_NAMES[language] ?? language;
  const output = (d: Dub): ToolOutput => ({
    label: `${LANGUAGE_NAMES[d.language] ?? d.language} dub`,
    url: d.url,
    media: data.mediaType,
    fileName: `kaizora-remix-${fileTag}-dub-${d.language}.${data.mediaType === "video" ? "mp4" : "mp3"}`,
  });

  async function run() {
    setBusy(true);
    try {
      const res = await remixFetch<{ dubs: Dub[]; version_id?: string | null; charged: number }>(endpoint, { body: { language, voiceConsent: true } });
      setData((d) => (d ? { ...d, dubs: res.dubs } : d));
      const made = res.dubs.find((d) => d.language === language);
      if (made) openToolResult(res.version_id, output(made));
      const where = res.version_id ? "it's a new version" : "it's on the canvas";
      showGlobalToast("success", res.charged ? `${name} dub ready: ${where}. ${res.charged} credits used.` : `${name} dub ready: ${where}.`);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not make the dub.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About dubbing">{data.note} Up to 5 minutes.</Hint>
      <OutputChips title="Dubs" outputs={data.dubs.map(output)} />
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label="Dub into" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)} className="bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1">
          {DUB_LANGUAGES.map((l) => (
            <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>
          ))}
        </select>
        <ToolAction
          key={language}
          label={`Dub into ${name}`}
          credits={data.credits}
          busy={busy}
          busyLabel="Dubbing… (up to a few minutes)"
          disabled={!consent || done}
          blockedReason={done ? "Already dubbed: show it with its chip above." : !consent ? "First tick the box below to confirm the voice." : null}
          icon={<Languages className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
      </div>
      <label className="flex items-start gap-1.5 text-[11px] text-gray-300">
        <input type="checkbox" className="mt-0.5" checked={consent} disabled={busy} onChange={(e) => setConsent(e.target.checked)} />
        <span>{data.consentText}</span>
      </label>
    </div>
  );
}
