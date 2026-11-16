"use client";

import { useEffect, useState } from "react";
import { SplitSquareVertical } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { STEMS_NOTE, type StemMode } from "@/lib/remix/stemRules";
import Hint from "./Hint";
import { OutputChips, ToolAction, showOnCanvas, type ToolOutput } from "./ToolKit";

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

/** Splits an audio result or track into stems (paid, AI separation); each stem plays on the canvas. */
export default function StemsBar({ endpoint, fileTag, savedWithLibrary = false }: Props) {
  const [stems, setStems] = useState<Stem[] | null>(null);
  const [credits, setCredits] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<StemMode>("four");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ stems: Stem[]; credits: number }>(endpoint)
      .then((res) => {
        if (cancelled) return;
        setStems(res.stems);
        setCredits(res.credits);
      })
      .catch(() => !cancelled && setStems([]));
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  const output = (s: Stem): ToolOutput => ({ label: stemLabel(s.stem), url: s.url, media: "audio", fileName: `kaizora-remix-${fileTag}-${s.stem}.mp3` });

  async function split() {
    setBusy(true);
    try {
      const res = await remixFetch<{ stems: Stem[]; charged: number }>(endpoint, { body: { mode } });
      setStems(res.stems);
      const first = res.stems.find((s) => s.stem === "vocals") ?? res.stems[0];
      if (first) showOnCanvas(output(first));
      showGlobalToast("success", res.charged ? `Stems ready: play each from its chip. ${res.charged} credits used.` : "Stems ready: play each from its chip.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not split stems.");
    } finally {
      setBusy(false);
    }
  }

  if (stems && stems.length > 0) {
    return (
      <div className="space-y-2">
        <Hint label="About stems">{STEMS_NOTE}{savedWithLibrary ? " Saving this result to your Library saves its stems with it." : ""}</Hint>
        <OutputChips title="Stems" outputs={stems.map(output)} />
      </div>
    );
  }

  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About stems">{STEMS_NOTE} {credits ? "Credits are refunded if the split fails. " : ""}Results up to 6 minutes.</Hint>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Number of stems"
          value={mode}
          onChange={(e) => setMode(e.target.value as StemMode)}
          disabled={stems === null || busy}
          className="bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1"
        >
          <option value="four">4 stems: vocals, drums, bass, other</option>
          <option value="six">6 stems: + guitar, piano</option>
        </select>
        <ToolAction
          label="Split into stems"
          credits={stems === null ? undefined : credits}
          busy={busy}
          busyLabel="Splitting… (up to a few minutes)"
          icon={<SplitSquareVertical className="w-3.5 h-3.5" aria-hidden />}
          onRun={split}
        />
      </div>
    </div>
  );
}
