"use client";

import { useEffect, useState } from "react";
import { Download, Languages } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { DUB_LANGUAGES } from "@/lib/remix/dubRules";
import Hint from "./Hint";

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

/** Dubs the speech of an audio/video result or reference into another language, only with voice consent. */
export default function DubBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
  const [language, setLanguage] = useState<string>("es");
  const [consent, setConsent] = useState(false);
  const [confirming, setConfirming] = useState(false);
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

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ dubs: Dub[]; charged: number }>(endpoint, { body: { language, voiceConsent: true } });
      setData((d) => (d ? { ...d, dubs: res.dubs } : d));
      showGlobalToast("success", res.charged ? `Dub ready. ${res.charged} credits used.` : "Dub ready.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not make the dub.");
    } finally {
      setBusy(false);
    }
  }

  async function download(d: Dub) {
    try {
      const res = await fetch(d.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${fileTag}-dub-${d.language}.${data!.mediaType === "video" ? "mp4" : "mp3"}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  return (
    <div className="space-y-1" aria-busy={busy}>
      <Hint label="About dubbing">{data.note} Up to 5 minutes.</Hint>
      {data.dubs.length > 0 && (
        <div role="group" aria-label="Dubs" className="flex flex-wrap gap-1.5">
          {data.dubs.map((d) => (
            <button
              key={d.language}
              type="button"
              onClick={() => download(d)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-300"
            >
              <Download className="w-3 h-3" /> {LANGUAGE_NAMES[d.language] ?? d.language}
            </button>
          ))}
        </div>
      )}
      <label className="flex items-start gap-1.5 text-[11px] text-gray-300">
        <input type="checkbox" className="mt-0.5" checked={consent} disabled={busy} onChange={(e) => (setConsent(e.target.checked), setConfirming(false))} />
        <span>{data.consentText}</span>
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Dub into"
          value={language}
          disabled={busy}
          onChange={(e) => (setLanguage(e.target.value), setConfirming(false))}
          className="bg-black text-[11px] text-gray-200 px-1.5 py-1"
        >
          {DUB_LANGUAGES.map((l) => (
            <option key={l} value={l}>{LANGUAGE_NAMES[l] ?? l}</option>
          ))}
        </select>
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
            disabled={busy || !consent || done}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <Languages className="w-3 h-3" />}
            {busy ? "Dubbing… (up to a few minutes)" : done ? "Already dubbed" : `Dub · ${data.credits === 0 ? "Free" : `${data.credits} credits`}`}
          </button>
        )}
      </div>
    </div>
  );
}
