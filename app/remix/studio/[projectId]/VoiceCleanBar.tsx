"use client";

import { useEffect, useState } from "react";
import { Download, Mic } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";

type State = { url: string | null; credits: number; note: string };

type Props = {
  /** The voice-clean API of a result (.../versions/<id>/voice-clean) or a track (.../references/<id>/voice-clean). */
  endpoint: string;
  /** Short id put in the download file name. */
  fileTag: string;
};

/** Cleans the voice of an audio result or track (AI voice isolation), then offers it to play and download. */
export default function VoiceCleanBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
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

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ url: string | null; charged: number }>(endpoint, { body: {} });
      setData((d) => (d ? { ...d, url: res.url } : d));
      showGlobalToast("success", res.charged ? `Voice cleaned. ${res.charged} credits used.` : "Voice cleaned.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not clean the voice.");
    } finally {
      setBusy(false);
    }
  }

  async function download(src: string) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${fileTag}-voice-clean.mp3`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  if (data.url) {
    const src = data.url;
    return (
      <div className="space-y-1">
        <Hint label="About voice cleanup">{data.note}</Hint>
        <audio src={src} controls preload="none" className="w-full h-8" aria-label="Play cleaned voice" />
        <button
          type="button"
          onClick={() => download(src)}
          className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-300"
        >
          <Download className="w-3 h-3" /> Cleaned voice
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-1.5">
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
            {busy ? <Dots /> : <Mic className="w-3 h-3" />}
            {busy ? "Cleaning voice…" : `Clean voice · ${data.credits === 0 ? "Free" : `${data.credits} credits`}`}
          </button>
        )}
      </div>
      <Hint label="About voice cleanup">{data.note} Up to 6 minutes.</Hint>
    </div>
  );
}
