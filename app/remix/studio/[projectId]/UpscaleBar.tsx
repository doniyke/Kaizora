"use client";

import { useEffect, useState } from "react";
import { Maximize2 } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { upscaleFileName, type UpscaleOptions } from "@/lib/remix/upscaleRules";
import Hint from "./Hint";
import { OutputChips, ToolAction, openToolResult, type ToolOutput } from "./ToolKit";

type Options = UpscaleOptions;
type Upscale = { options: Options; file: string; url: string; method: "ai_upscale"; note: string };
type ListResponse = {
  mediaType: "image" | "video";
  upscales: Upscale[];
  prices: { image?: number; standard?: number; premium?: number };
  note: string;
};

const nameOf = (o: Options) =>
  o.kind === "image" ? `${o.factor}× image` : `${o.level === "premium" ? "Premium" : "Standard"} ${o.target === "4k" ? "4K" : "1080p"}`;

/** Upscales an image or video result (paid, AI upscaling, labelled); each one shows on the canvas. */
export default function UpscaleBar({ projectId, versionId }: { projectId: string; versionId: string }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [video, setVideo] = useState<{ level: "standard" | "premium"; target: "1080p" | "4k" }>({ level: "standard", target: "4k" });
  const [factor, setFactor] = useState<2 | 4>(2);
  const [busy, setBusy] = useState(false);
  const base = `/api/remix/projects/${projectId}/versions/${versionId}/upscale`;

  useEffect(() => {
    let cancelled = false;
    remixFetch<ListResponse>(base)
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setData(null));
    return () => {
      cancelled = true;
    };
  }, [base]);

  if (!data) return null;
  const options: Options = data.mediaType === "image" ? { kind: "image", factor } : { kind: "video", ...video };
  const price = data.mediaType === "image" ? data.prices.image : video.level === "premium" ? data.prices.premium : data.prices.standard;
  const done = data.upscales.find((u) => u.file === upscaleFileName(options));
  const output = (u: Upscale): ToolOutput => ({
    label: `Upscaled ${nameOf(u.options)}`,
    url: u.url,
    media: data.mediaType,
    fileName: `kaizora-remix-${versionId.slice(0, 8)}-${u.file}`,
  });

  async function run() {
    setBusy(true);
    try {
      const res = await remixFetch<{ upscale: Upscale; version_id?: string | null; charged: number }>(base, { body: options });
      setData((d) => (d ? { ...d, upscales: [...d.upscales.filter((u) => u.file !== res.upscale.file), res.upscale] } : d));
      openToolResult(res.version_id, output(res.upscale));
      const where = res.version_id ? "it's a new version" : "it's on the canvas";
      showGlobalToast("success", res.charged ? `Upscaled: ${where}. ${res.charged} credits used.` : `Upscaled: ${where}.`);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not upscale.");
    } finally {
      setBusy(false);
    }
  }

  const select = "bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1";
  return (
    <div className="space-y-2" aria-busy={busy}>
      <Hint label="About upscaling">{data.note} {price ? "Credits are refunded if it fails; video price is per 5 seconds. " : ""}Videos up to 15 seconds.</Hint>
      <OutputChips title="Upscaled files" outputs={data.upscales.map(output)} />
      <div className="flex flex-wrap items-center gap-1.5">
        {data.mediaType === "image" ? (
          <select aria-label="Upscale size" value={factor} disabled={busy} onChange={(e) => setFactor(Number(e.target.value) as 2 | 4)} className={select}>
            <option value={2}>2× larger</option>
            <option value={4}>4× larger</option>
          </select>
        ) : (
          <>
            <select aria-label="Upscale quality" value={video.level} disabled={busy} onChange={(e) => setVideo((v) => ({ ...v, level: e.target.value as "standard" | "premium" }))} className={select}>
              <option value="standard">Standard (fast)</option>
              <option value="premium">Premium (most detail)</option>
            </select>
            <select aria-label="Upscale resolution" value={video.target} disabled={busy} onChange={(e) => setVideo((v) => ({ ...v, target: e.target.value as "1080p" | "4k" }))} className={select}>
              <option value="1080p">1080p</option>
              <option value="4k">4K</option>
            </select>
          </>
        )}
        <ToolAction
          key={upscaleFileName(options)}
          label={`Upscale to ${nameOf(options)}`}
          credits={price}
          busy={busy}
          busyLabel="Upscaling… (up to a few minutes)"
          disabled={Boolean(done)}
          blockedReason={done ? "Already made: show it with its chip above." : null}
          icon={<Maximize2 className="w-3.5 h-3.5" aria-hidden />}
          onRun={run}
        />
      </div>
    </div>
  );
}
