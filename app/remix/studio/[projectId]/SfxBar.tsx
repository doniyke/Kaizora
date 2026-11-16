"use client";

import { useEffect, useState } from "react";
import { AudioLines } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";
import { OutputChips, ToolAction, showOnCanvas, type ToolOutput } from "./ToolKit";

type Result = { sound: string; soundUrl: string; restUrl: string } | null;
type State = { result: Result; credits: number; note: string };

type Props = {
  /** The sfx API of a result (.../versions/<id>/sfx) or a track (.../references/<id>/sfx). */
  endpoint: string;
  /** Short id put in download file names. */
  fileTag: string;
};

/** Separates a named sound from an audio result or track (AI separation): the sound alone and the rest, each on the canvas. */
export default function SfxBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
  const [sound, setSound] = useState("");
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
  const valid = sound.trim().length >= 2;
  const outputs = (r: NonNullable<Result>): ToolOutput[] => [
    { label: `“${r.sound}” only`, url: r.soundUrl, media: "audio", fileName: `kaizora-remix-${fileTag}-sound.mp3` },
    { label: `Without “${r.sound}”`, url: r.restUrl, media: "audio", fileName: `kaizora-remix-${fileTag}-without-sound.mp3` },
  ];

  async function run() {
    setBusy(true);
    try {
      const res = await remixFetch<{ result: Result; charged: number }>(endpoint, { body: { sound } });
      setData((d) => (d ? { ...d, result: res.result } : d));
      if (res.result) showOnCanvas(outputs(res.result)[0]);
      showGlobalToast("success", res.charged ? `Sound separated: it's on the canvas. ${res.charged} credits used.` : "Sound separated: it's on the canvas.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not separate the sound.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About sound separation">{data.note} Up to 6 minutes.</Hint>
      {data.result && <OutputChips title="Separated files" outputs={outputs(data.result)} />}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          value={sound}
          maxLength={80}
          disabled={busy}
          onChange={(e) => setSound(e.target.value)}
          placeholder='The sound, e.g. "dog barking"'
          aria-label="Sound to separate"
          className="flex-1 min-w-[10rem] bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1.5"
        />
        <ToolAction
          label="Separate it"
          credits={data.credits}
          busy={busy}
          busyLabel="Separating…"
          disabled={!valid}
          blockedReason={!valid ? "First type the sound to separate." : null}
          icon={<AudioLines className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
      </div>
    </div>
  );
}
