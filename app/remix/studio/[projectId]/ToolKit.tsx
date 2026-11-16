"use client";

// What every Studio tool (upscale, captions, dubbing, voice cleanup, sound separation, stems,
// narration) shares (Charles 2026-11-16): "It would be nice if it rendered on the canvas like
// upscale" and "I wasn't sure how the flow worked or what to press to generate".
//   - A finished output is shown on the canvas, like a generation, and can be shown again or
//     downloaded from its chip.
//   - One clear button runs the tool and says what it costs; a priced run asks once, inline.

import { useState } from "react";
import { Download, Play } from "lucide-react";
import Dots from "./Dots";
import { showGlobalToast } from "@/lib/globalToast";

export type ToolOutput = {
  /** What it is, e.g. "Spanish dub", "Upscaled 4K". */
  label: string;
  url: string;
  /** How it plays on the canvas; null for a file that only downloads (an SRT). */
  media: "image" | "video" | "audio" | null;
  /** The name it downloads as. */
  fileName: string;
};

export const SHOW_TOOL_OUTPUT_EVENT = "kaizora-remix-show-output";

/** Puts a tool's output on the canvas (the canvas listens; "Back to the result" returns). */
export function showOnCanvas(output: ToolOutput) {
  if (!output.media) return;
  window.dispatchEvent(new CustomEvent<ToolOutput>(SHOW_TOOL_OUTPUT_EVENT, { detail: output }));
}

export const SELECT_VERSION_EVENT = "kaizora-remix-select-version";

/**
 * Opens what a tool just made. Captions burned in, an upscale, a result's dub or cleaned voice is a
 * new version (Charles 2026-11-16: "it doesn't became a version in the canvas"): the page reloads
 * the versions and selects it, like a generation. Anything else is shown on the canvas.
 */
export function openToolResult(versionId: string | null | undefined, output: ToolOutput | null | undefined) {
  if (versionId) window.dispatchEvent(new CustomEvent<string>(SELECT_VERSION_EVENT, { detail: versionId }));
  else if (output) showOnCanvas(output);
}

export async function downloadFile(url: string, fileName: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(href);
  } catch {
    showGlobalToast("error", "Download failed.");
  }
}

/** The outputs a tool made: show each on the canvas, or download it. */
export function OutputChips({ outputs, title }: { outputs: ToolOutput[]; title: string }) {
  if (!outputs.length) return null;
  return (
    <div role="group" aria-label={title} className="flex flex-wrap gap-1.5">
      {outputs.map((o) => (
        <span key={o.url} className="inline-flex items-center overflow-hidden rounded-full bg-emerald-500/10 text-[11px] text-emerald-200">
          {o.media ? (
            <button type="button" onClick={() => showOnCanvas(o)} className="flex items-center gap-1 py-1 pl-2.5 pr-2 hover:bg-emerald-500/15" title={`Show ${o.label} on the canvas`}>
              <Play className="h-3 w-3" aria-hidden /> {o.label}
            </button>
          ) : (
            <span className="py-1 pl-2.5 pr-2">{o.label}</span>
          )}
          <button type="button" onClick={() => void downloadFile(o.url, o.fileName)} className="border-l border-emerald-500/20 px-2 py-1 hover:bg-emerald-500/15" aria-label={`Download ${o.label}`} title="Download">
            <Download className="h-3 w-3" aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
}

type ActionProps = {
  /** What the button does, e.g. "Dub into Spanish". */
  label: string;
  /** The price; 0 runs at once, more asks once. Undefined while it loads. */
  credits: number | undefined;
  busy: boolean;
  /** Shown while it runs, e.g. "Dubbing… (up to a few minutes)". */
  busyLabel: string;
  disabled?: boolean;
  /** Why it can't run yet (shown under the button). */
  blockedReason?: string | null;
  icon?: React.ReactNode;
  onRun: () => void;
};

/** The one button that runs a tool: what it does and what it costs, then a single inline confirm. */
export function ToolAction({ label, credits, busy, busyLabel, disabled, blockedReason, icon, onRun }: ActionProps) {
  const [confirming, setConfirming] = useState(false);
  const price = credits === undefined ? "…" : credits === 0 ? "Free" : `${credits} credits`;
  if (confirming && !busy) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px] text-gray-200">
        Use {credits} credits?
        <button type="button" onClick={() => (setConfirming(false), onRun())} className="h-8 rounded-full bg-rose-600 px-3.5 text-xs font-medium text-white hover:bg-rose-500">
          Yes, {label.charAt(0).toLowerCase() + label.slice(1)}
        </button>
        <button type="button" onClick={() => setConfirming(false)} className="h-8 px-2 text-xs text-gray-400 hover:text-white">
          Cancel
        </button>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy || disabled || credits === undefined}
        onClick={() => (credits === 0 ? onRun() : setConfirming(true))}
        className="flex h-8 items-center gap-1.5 rounded-full bg-rose-600 px-3.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
      >
        {busy ? <Dots /> : icon}
        {busy ? busyLabel : `${label} · ${price}`}
      </button>
      {blockedReason && !busy ? <span className="text-[11px] text-gray-400">{blockedReason}</span> : null}
    </span>
  );
}

/** A tool's output on the canvas: what it is, a way back to the result, and the player. */
export function ToolOutputView({ output, onBack }: { output: ToolOutput; onBack: () => void }) {
  return (
    <div className="kz-rise flex h-full w-full flex-col items-center justify-center gap-3">
      <div role="status" className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-100">
        <span className="truncate">
          Showing: <strong className="font-medium text-white">{output.label}</strong>
        </span>
        <button type="button" onClick={() => void downloadFile(output.url, output.fileName)} className="flex items-center gap-1 text-emerald-200 hover:text-white">
          <Download className="h-3 w-3" aria-hidden /> Download
        </button>
        <button type="button" onClick={onBack} className="rounded-full bg-white/10 px-2.5 py-0.5 text-white hover:bg-white/20">
          Back to the result
        </button>
      </div>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center">
        {output.media === "audio" ? (
          <audio key={output.url} src={output.url} controls autoPlay aria-label={output.label} className="w-full max-w-md" />
        ) : output.media === "video" ? (
          <video key={output.url} src={output.url} controls autoPlay playsInline aria-label={output.label} className="max-h-full max-w-full rounded-3xl object-contain" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a signed storage link
          <img key={output.url} src={output.url} alt={output.label} className="max-h-full max-w-full rounded-3xl object-contain" />
        )}
      </div>
    </div>
  );
}
