"use client";

import { useEffect, useState } from "react";
import { AudioLines, Download } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";

type Result = { sound: string; soundUrl: string; restUrl: string } | null;
type State = { result: Result; credits: number; note: string };

type Props = {
  /** The sfx API of a result (.../versions/<id>/sfx) or a track (.../references/<id>/sfx). */
  endpoint: string;
  /** Short id put in download file names. */
  fileTag: string;
};

/** Separates a named sound from an audio result or track (AI separation): the sound alone and the rest. */
export default function SfxBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
  const [sound, setSound] = useState("");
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
  const valid = sound.trim().length >= 2;

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ result: Result; charged: number }>(endpoint, { body: { sound } });
      setData((d) => (d ? { ...d, result: res.result } : d));
      showGlobalToast("success", res.charged ? `Sound separated. ${res.charged} credits used.` : "Sound separated.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not separate the sound.");
    } finally {
      setBusy(false);
    }
  }

  async function download(src: string, part: string) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${fileTag}-${part}.mp3`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  const r = data.result;
  const chip = "flex items-center gap-1 px-2 py-1 text-[11px] rounded-lg bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20";
  return (
    <div className="space-y-1" aria-busy={busy}>
      {r && (
        <div className="space-y-1">
          <p className="text-[10px] text-gray-300">Separated: “{r.sound}”</p>
          <audio src={r.soundUrl} controls preload="none" className="w-full h-8" aria-label="Play the separated sound" />
          <div role="group" aria-label="Separated files" className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => download(r.soundUrl, "sound")} className={chip}>
              <Download className="w-3 h-3" /> The sound only
            </button>
            <button type="button" onClick={() => download(r.restUrl, "without-sound")} className={chip}>
              <Download className="w-3 h-3" /> Track without it
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          value={sound}
          maxLength={80}
          disabled={busy}
          onChange={(e) => (setSound(e.target.value), setConfirming(false))}
          placeholder='Sound to separate, e.g. "dog barking"'
          aria-label="Sound to separate"
          className="flex-1 min-w-[10rem] bg-black text-[11px] text-gray-200 px-1.5 py-1"
        />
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
            disabled={busy || !valid}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <AudioLines className="w-3 h-3" />}
            {busy ? "Separating…" : `Separate sound · ${data.credits === 0 ? "Free" : `${data.credits} credits`}`}
          </button>
        )}
      </div>
      <Hint label="About sound separation">{data.note} Up to 6 minutes.</Hint>
    </div>
  );
}
