"use client";

import { useEffect, useState } from "react";
import { Download, Maximize2 } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { upscaleFileName, type UpscaleOptions } from "@/lib/remix/upscaleRules";
import Hint from "./Hint";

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

/** Upscales an image or video result (paid, AI upscaling, labelled), then offers each as a download. */
export default function UpscaleBar({ projectId, versionId }: { projectId: string; versionId: string }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [video, setVideo] = useState<{ level: "standard" | "premium"; target: "1080p" | "4k" }>({ level: "standard", target: "4k" });
  const [factor, setFactor] = useState<2 | 4>(2);
  const [confirming, setConfirming] = useState(false);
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

  async function run() {
    setBusy(true);
    setConfirming(false);
    try {
      const res = await remixFetch<{ upscale: Upscale; charged: number }>(base, { body: options });
      setData((d) => (d ? { ...d, upscales: [...d.upscales.filter((u) => u.file !== res.upscale.file), res.upscale] } : d));
      showGlobalToast("success", res.charged ? `Upscaled. ${res.charged} credits used.` : "Upscaled.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not upscale.");
    } finally {
      setBusy(false);
    }
  }

  async function download(u: Upscale) {
    try {
      const res = await fetch(u.url);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaizora-remix-${versionId.slice(0, 8)}-${u.file}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  const select = "bg-white/[0.05] rounded-lg text-[11px] text-gray-200 px-2 py-1";
  return (
    <div className="space-y-1" aria-busy={busy}>
      <Hint label="About upscaling">{data.note} {price ? "Credits are refunded if it fails; video price is per 5 seconds. " : ""}Videos up to 15 seconds.</Hint>
      {data.upscales.length > 0 && (
        <div role="group" aria-label="Upscaled files" className="flex flex-wrap gap-1.5">
          {data.upscales.map((u) => (
            <button
              key={u.file}
              type="button"
              onClick={() => download(u)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-300"
            >
              <Download className="w-3 h-3" /> {nameOf(u.options)}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {data.mediaType === "image" ? (
          <select aria-label="Upscale size" value={factor} disabled={busy} onChange={(e) => (setFactor(Number(e.target.value) as 2 | 4), setConfirming(false))} className={select}>
            <option value={2}>2× larger</option>
            <option value={4}>4× larger</option>
          </select>
        ) : (
          <>
            <select aria-label="Upscale quality" value={video.level} disabled={busy} onChange={(e) => (setVideo((v) => ({ ...v, level: e.target.value as "standard" | "premium" })), setConfirming(false))} className={select}>
              <option value="standard">Standard (fast)</option>
              <option value="premium">Premium (most detail)</option>
            </select>
            <select aria-label="Upscale resolution" value={video.target} disabled={busy} onChange={(e) => (setVideo((v) => ({ ...v, target: e.target.value as "1080p" | "4k" })), setConfirming(false))} className={select}>
              <option value="1080p">1080p</option>
              <option value="4k">4K</option>
            </select>
          </>
        )}
        {done ? (
          <span className="text-[11px] text-gray-400">Already made: download it above.</span>
        ) : confirming ? (
          <>
            <button type="button" onClick={run} className="px-2 py-1 text-[11px] text-emerald-300">
              Confirm: use {price} credits
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            // Free (no price set by the superadmin): one click. Priced: confirm first.
            onClick={() => (price === 0 ? run() : setConfirming(true))}
            disabled={busy || price === undefined}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-gray-300 disabled:opacity-40"
          >
            {busy ? <Dots /> : <Maximize2 className="w-3 h-3" />}
            {busy ? "Upscaling… (up to a few minutes)" : `Upscale · ${price === 0 ? "Free" : `${price ?? "…"} credits`}`}
          </button>
        )}
      </div>
    </div>
  );
}
