"use client";

import { useEffect, useState } from "react";
import { Download, Crop } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { VARIANT_RATIOS, ratioSlug, type VariantRatio } from "@/lib/remix/variantRules";
import Hint from "./Hint";

type Variant = { ratio: VariantRatio; url: string; method: "crop" };

type Props = {
  projectId: string;
  versionId: string;
  kind: "image" | "video";
  /** The result's own shape (no crop offered for it). */
  currentRatio: string | null;
};

// Shapes are made automatically after each result; this follows them until they're in.
const POLL_MS = 5000;
const POLL_TIMES = 36;
// Still missing after this many looks (an older result, or the automatic run was skipped):
// the studio makes the missing shapes itself. They are free.
const AUTO_FILL_AFTER = 3;

/** Free centre crops of the result into other shapes (no AI generation), shown as previews. */
export default function VariantsBar({ projectId, versionId, kind, currentRatio }: Props) {
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [busy, setBusy] = useState<VariantRatio | null>(null);
  const base = `/api/remix/projects/${projectId}/versions/${versionId}/variants`;
  const wanted = VARIANT_RATIOS.filter((r) => r !== currentRatio);
  const missing = variants === null || wanted.some((r) => !variants.some((v) => v.ratio === r));

  useEffect(() => {
    let cancelled = false;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Makes the missing shapes one after another, quietly (a failure leaves that tile to click).
    const fill = async (ratios: VariantRatio[]) => {
      for (const ratio of ratios) {
        if (cancelled) return;
        setBusy(ratio);
        try {
          const res = await remixFetch<{ variant: Variant }>(base, { body: { ratio } });
          if (!cancelled) setVariants((list) => [...(list ?? []).filter((v) => v.ratio !== ratio), res.variant]);
        } catch {
          // Left as a tile to click.
        } finally {
          if (!cancelled) setBusy(null);
        }
      }
    };
    const load = () =>
      remixFetch<{ variants: Variant[] }>(base)
        .then((res) => {
          if (cancelled) return;
          setVariants(res.variants);
          const missingNow = wanted.filter((r) => !res.variants.some((v) => v.ratio === r));
          if (missingNow.length === 0) return;
          polls += 1;
          if (polls >= AUTO_FILL_AFTER) void fill(missingNow);
          else if (polls < POLL_TIMES) timer = setTimeout(load, POLL_MS);
        })
        .catch(() => !cancelled && setVariants((v) => v ?? []));
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- wanted follows currentRatio
  }, [base, currentRatio]);

  async function crop(ratio: VariantRatio) {
    setBusy(ratio);
    try {
      const res = await remixFetch<{ variant: Variant }>(base, { body: { ratio } });
      setVariants((list) => [...(list ?? []).filter((v) => v.ratio !== ratio), res.variant]);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not reframe this result.");
    } finally {
      setBusy(null);
    }
  }

  async function download(v: Variant) {
    try {
      const res = await fetch(v.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${versionId.slice(0, 8)}-${ratioSlug(v.ratio)}.${kind === "video" ? "mp4" : "png"}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] text-gray-400">
        <Hint label="About other shapes">
          Cropped from this result, not regenerated, so nothing new is invented. Free.
          {kind === "video" && " Video crops take up to a minute after the result is ready."}
        </Hint>
      </p>
      <div role="group" aria-label="Other shapes" aria-busy={busy !== null || missing} className="flex flex-wrap items-end gap-3">
        {wanted.map((ratio) => {
          const made = variants?.find((v) => v.ratio === ratio);
          const [w, h] = ratio.split(":").map(Number);
          return (
            <figure key={ratio} className="flex flex-col items-center gap-1">
              {made ? (
                <button
                  type="button"
                  onClick={() => download(made)}
                  aria-label={`Download the ${ratio} version`}
                  className="group relative h-24 overflow-hidden rounded-md bg-black"
                  style={{ aspectRatio: `${w} / ${h}` }}
                >
                  {kind === "video" ? (
                    <video src={made.url} muted playsInline preload="metadata" className="h-full w-full object-cover" aria-hidden />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={made.url} alt="" className="h-full w-full object-cover" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/50 transition-colors">
                    <Download className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" />
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => crop(ratio)}
                  aria-label={`Make the ${ratio} version now`}
                  className="h-24 flex items-center justify-center rounded-md text-gray-400 disabled:opacity-40"
                  style={{ aspectRatio: `${w} / ${h}` }}
                >
                  {busy === ratio || variants === null ? <Dots /> : <Crop className="w-4 h-4" />}
                </button>
              )}
              <figcaption className="text-[10px] text-gray-300 tabular-nums">{ratio}</figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}
