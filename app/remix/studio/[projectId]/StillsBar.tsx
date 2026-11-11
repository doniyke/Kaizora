"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";

type Still = { file: string; kind: "thumbnail" | "poster" | "keyframe"; url: string; method: "extracted" };

const stillLabel = (s: Still) =>
  s.kind === "thumbnail" ? "Thumbnail" : s.kind === "poster" ? "Poster" : `Frame ${s.file.match(/\d+/)?.[0]}%`;

// Stills are made automatically after each result; this follows them until they're in.
const POLL_MS = 4000;
// Still none after this many looks (an older result): the studio makes them itself. Free.
const AUTO_FILL_AFTER = 3;

/** Thumbnail, poster and keyframes of a result (frames of it, not new images), shown as previews. */
export default function StillsBar({ projectId, versionId, kind = "video" }: { projectId: string; versionId: string; kind?: "image" | "video" }) {
  const [stills, setStills] = useState<Still[] | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/remix/projects/${projectId}/versions/${versionId}/stills`;

  useEffect(() => {
    let cancelled = false;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      remixFetch<{ stills: Still[] }>(base)
        .then((res) => {
          if (cancelled) return;
          setStills(res.stills);
          if (res.stills.length > 0) return;
          polls += 1;
          if (polls < AUTO_FILL_AFTER) {
            timer = setTimeout(load, POLL_MS);
            return;
          }
          // Still none: make them now, quietly (a failure leaves the "Make them now" link).
          setBusy(true);
          remixFetch<{ stills: Still[] }>(base, { body: {} })
            .then((made) => !cancelled && setStills(made.stills))
            .catch(() => undefined)
            .finally(() => !cancelled && setBusy(false));
        })
        .catch(() => !cancelled && setStills((s) => s ?? []));
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [base]);

  async function extract() {
    setBusy(true);
    try {
      setStills((await remixFetch<{ stills: Still[] }>(base, { body: {} })).stills);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not extract frames.");
    } finally {
      setBusy(false);
    }
  }

  async function download(s: Still) {
    try {
      const res = await fetch(s.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${versionId.slice(0, 8)}-${s.file}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  return (
    <div className="space-y-2" aria-busy={busy || stills === null}>
      <p className="flex items-center gap-1.5 text-[11px] text-gray-400">
        <Hint label="About stills">
          {kind === "video"
            ? "Frames taken from this video, not new images. Free."
            : "A smaller copy of this image for listings and previews. Free."}
        </Hint>
      </p>
      {stills && stills.length > 0 ? (
        <div role="group" aria-label="Poster and keyframes" className="flex flex-wrap items-end gap-3">
          {stills.map((s) => (
            <figure key={s.file} className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={() => download(s)}
                aria-label={`Download the ${stillLabel(s).toLowerCase()}`}
                className="group relative h-24 overflow-hidden rounded-md bg-black"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.url} alt="" className="h-full w-auto object-contain" />
                <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/50 transition-colors">
                  <Download className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" />
                </span>
              </button>
              <figcaption className="text-[10px] text-gray-300">{stillLabel(s)}</figcaption>
            </figure>
          ))}
        </div>
      ) : stills === null || stills.length === 0 ? (
        <div className="flex items-center gap-2 text-[11px] text-gray-400">
          <Dots /> Preparing…
          <button type="button" onClick={() => void extract()} disabled={busy} className="underline hover:text-white disabled:opacity-40">
            Make them now
          </button>
        </div>
      ) : null}
    </div>
  );
}
