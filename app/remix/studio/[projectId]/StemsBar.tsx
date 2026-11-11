"use client";

import { useEffect, useState } from "react";
import { Download, SplitSquareVertical } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { STEMS_NOTE, type StemMode } from "@/lib/remix/stemRules";
import Hint from "./Hint";

type Stem = { stem: string; url: string; method: "ai_separation" };

const stemLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Props = {
  /** The stems API of a result (.../versions/<id>/stems) or an uploaded track (.../references/<id>/stems). */
  endpoint: string;
  /** Short id put in download file names. */
  fileTag: string;
  /** Results only: stems are saved with the Library copy. */
  savedWithLibrary?: boolean;
};

/** Splits an audio result or track into stems (paid, AI separation), then offers each as a download. */
export default function StemsBar({ endpoint, fileTag, savedWithLibrary = false }: Props) {
  const [stems, setStems] = useState<Stem[] | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [mode, setMode] = useState<StemMode>("four");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = endpoint;

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ stems: Stem[]; credits: number }>(base)
      .then((res) => {
        if (cancelled) return;
        setStems(res.stems);
        setCredits(res.credits);
      })
      .catch(() => !cancelled && setStems([]));
    return () => {
      cancelled = true;
    };
  }, [base]);

  async function split() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ stems: Stem[]; charged: number }>(base, { body: { mode } });
      setStems(res.stems);
      showGlobalToast("success", res.charged ? `Stems ready. ${res.charged} credits used.` : "Stems ready.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not split stems.");
    } finally {
      setBusy(false);
    }
  }

  async function download(s: Stem) {
    try {
      const res = await fetch(s.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${fileTag}-${s.stem}.mp3`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  if (stems && stems.length > 0) {
    return (
      <div className="space-y-1">
        <Hint label="About stems">{STEMS_NOTE}{savedWithLibrary ? " Saving this result to your Library saves its stems with it." : ""}</Hint>
        <div role="group" aria-label="Stems" className="flex flex-wrap gap-1.5">
          {stems.map((s) => (
            <button
              key={s.stem}
              type="button"
              onClick={() => download(s)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-300"
            >
              <Download className="w-3 h-3" /> {stemLabel(s.stem)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const ready = stems !== null && credits !== null && !busy;
  return (
    <div className="space-y-1" aria-busy={busy}>
      <Hint label="About stems">{STEMS_NOTE} {credits ? "Credits are refunded if the split fails. " : ""}Results up to 6 minutes.</Hint>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Number of stems"
          value={mode}
          onChange={(e) => {
            setMode(e.target.value as StemMode);
            setConfirming(false);
          }}
          disabled={!ready}
          className="bg-black text-[11px] text-gray-200 px-1.5 py-1"
        >
          <option value="four">4 stems: vocals, drums, bass, other</option>
          <option value="six">6 stems: + guitar, piano</option>
        </select>
        {confirming ? (
          <>
            <button
              type="button"
              onClick={split}
              className="px-2 py-1 text-[11px] text-emerald-300"
            >
              Confirm: use {credits} credits
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            // Free (no price set by the superadmin): one click. Priced: confirm first.
            onClick={() => (credits === 0 ? split() : setConfirming(true))}
            disabled={!ready}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <SplitSquareVertical className="w-3 h-3" />}
            {busy ? "Splitting… (up to a few minutes)" : `Split into stems · ${credits === 0 ? "Free" : `${credits ?? "…"} credits`}`}
          </button>
        )}
      </div>
    </div>
  );
}
