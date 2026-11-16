"use client";

import { useEffect, useState } from "react";
import { Mic } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";
import { OutputChips, ToolAction, openToolResult, type ToolOutput } from "./ToolKit";

type State = { url: string | null; credits: number; note: string };

type Props = {
  /** The voice-clean API of a result (.../versions/<id>/voice-clean) or a track (.../references/<id>/voice-clean). */
  endpoint: string;
  /** Short id put in the download file name. */
  fileTag: string;
};

/** Cleans the voice of an audio result or track (AI voice isolation); the cleaned voice plays on the canvas. */
export default function VoiceCleanBar({ endpoint, fileTag }: Props) {
  const [data, setData] = useState<State | null>(null);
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
  const output = (url: string): ToolOutput => ({ label: "Cleaned voice", url, media: "audio", fileName: `kaizora-remix-${fileTag}-voice-clean.mp3` });

  async function run() {
    setBusy(true);
    try {
      const res = await remixFetch<{ url: string | null; version_id?: string | null; charged: number }>(endpoint, { body: {} });
      setData((d) => (d ? { ...d, url: res.url } : d));
      if (res.url) openToolResult(res.version_id, output(res.url));
      const where = res.version_id ? "it's a new version" : "it's on the canvas";
      showGlobalToast("success", res.charged ? `Voice cleaned: ${where}. ${res.charged} credits used.` : `Voice cleaned: ${where}.`);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not clean the voice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About voice cleanup">{data.note} Up to 6 minutes.</Hint>
      {data.url ? (
        <OutputChips title="Cleaned voice" outputs={[output(data.url)]} />
      ) : (
        <ToolAction
          label="Clean the voice"
          credits={data.credits}
          busy={busy}
          busyLabel="Cleaning the voice…"
          icon={<Mic className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
      )}
    </div>
  );
}
