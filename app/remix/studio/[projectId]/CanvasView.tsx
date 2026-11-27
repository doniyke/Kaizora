"use client";

import { useEffect, useState } from "react";
import { Download, PencilLine, Columns2, SplitSquareHorizontal, Square, Check, AlertTriangle, CircleDashed, Save, Music, FileJson, ChevronDown } from "lucide-react";
import { friendlyFailure } from "@/lib/remix/friendlyFailure";
import Dots from "./Dots";
import { showGlobalToast } from "@/lib/globalToast";
import { authJsonHeaders } from "@/lib/remix/clientAuth";
import { AUDIO_PACKAGE_NOTE } from "@/lib/remix/blueprintRules";
import { overallFidelity, weakestElement } from "@/lib/remix/checkRules";
import MediaTimeline from "./MediaTimeline";
import VariantsBar from "./VariantsBar";
import StillsBar from "./StillsBar";
import StemsBar from "./StemsBar";
import VoiceCleanBar from "./VoiceCleanBar";
import SfxBar from "./SfxBar";
import DubBar from "./DubBar";
import UpscaleBar from "./UpscaleBar";
import CaptionsBar from "./CaptionsBar";
import type { Job, VersionDetail } from "./types";
import Hint from "./Hint";
import GeneratingCard from "./GeneratingCard";
import { AGENT_ASK_EVENT } from "./AgentChat";
import { REMAKE_WITH_OWN_VOICE, REMAKE_WITH_STUDIO_VOICE } from "@/lib/remix/agentChatRules";
import { autoVersionLabel } from "@/lib/remix/versionLabel";
import { SHOW_TOOL_OUTPUT_EVENT, ToolOutputView, type ToolOutput } from "./ToolKit";

type Mode = "single" | "side" | "split";

/** Another version of this project, offered as a compare target (§57: compare versions). */
export type CompareVersion = { id: string; number: number; label: string | null; preview_url: string | null; media_type?: string };

type Props = {
  projectId: string;
  /** The project's other versions, newest first. */
  versions?: CompareVersion[];
  job: Job | null;
  /** A lip sync hand-off's remake is having its lips fixed: the card stays up until the fixed copy is in (handOffSyncRules.ts). */
  fixingLips?: boolean;
  detail: VersionDetail | null;
  loadingDetail: boolean;
  onMakeChanges: () => void;
  onRename: (label: string | null) => Promise<void>;
  onSave: () => Promise<{ listable: boolean; blockReasons: string[]; stemsSaved?: number | null } | null>;
};

export default function CanvasView({ projectId, versions = [], job, fixingLips = false, detail, loadingDetail, onMakeChanges, onRename, onSave }: Props) {
  const [mode, setMode] = useState<Mode>("single");
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [split, setSplit] = useState(50);
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<{ versionId: string; listable: boolean; blockReasons: string[]; stemsSaved?: number | null } | null>(null);
  const [linked, setLinked] = useState(true);
  const [canvasEl, setCanvasEl] = useState<HTMLElement | null>(null);
  // The open tool under the result; the free, automatic ones open first.
  // Tools open on a click, so the result keeps the stage (their previews are still made automatically).
  const [tool, setTool] = useState<string | null>(null);
  // The per-element ratings are folded: the score and the weakest part say it in one line, a tap
  // on the score lists them all. The result stays the hero (2026-11-14: less on screen at once).
  const [showChecks, setShowChecks] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // A tool's output (an upscale, a dub, captions, a cleaned voice…) shown on the canvas like a
  // generation (Charles 2026-11-16). It belongs to the version it was made from: another version
  // shows its own result.
  const currentVersion = detail?.version.id ?? null;
  const [shown, setShown] = useState<{ output: ToolOutput; forVersion: string | null } | null>(null);
  useEffect(() => {
    const onShow = (e: Event) => {
      setShown({ output: (e as CustomEvent<ToolOutput>).detail, forVersion: currentVersion });
      setMode("single");
    };
    window.addEventListener(SHOW_TOOL_OUTPUT_EVENT, onShow);
    return () => window.removeEventListener(SHOW_TOOL_OUTPUT_EVENT, onShow);
  }, [currentVersion]);
  const visible = shown && shown.forVersion === currentVersion ? shown.output : null;

  const running = job && !["done", "failed", "cancelled"].includes(job.status);

  if (running) return <GeneratingCard job={job} />;
  if (fixingLips && job) return <GeneratingCard job={job} fixingLips />;

  if (job?.status === "failed" && !detail) {
    return (
      <div role="alert" className="h-full flex flex-col items-center justify-center gap-2 text-center p-6">
        <AlertTriangle className="w-7 h-7 text-red-400" />
        <p className="text-sm text-white">{friendlyFailure(job.status_detail)}</p>
        <p className="text-[11px] text-gray-400">Reserved credits were refunded.</p>
      </div>
    );
  }

  if (loadingDetail) {
    return <div className="h-full flex items-center justify-center"><Dots size="lg" /></div>;
  }

  if (!detail?.version.preview_url) {
    // A tool used on a reference before there is a result (a narration, a cleaned track).
    if (visible) {
      return (
        <div className="h-[56vh] lg:h-full flex items-center justify-center px-4 lg:px-6 py-4">
          <ToolOutputView output={visible} onBack={() => setShown(null)} />
        </div>
      );
    }
    return (
      // Empty: the question and the prompt sit centred on the stage (AgentPrompt).
      <div className="hidden lg:block h-full min-h-[200px]" aria-hidden />
    );
  }

  const output = detail.version.preview_url;
  const outputKind = detail.version.media_type ?? "image";
  const isVideo = outputKind === "video";
  const isAudio = outputKind === "audio";
  // Linked playback: the result's player drives the reference's (muted while comparing).
  const follow = (action: "play" | "pause" | "seek", out: HTMLMediaElement) => {
    const ref = out.closest("[data-canvas]")?.querySelector<HTMLMediaElement>('[data-player="reference"]');
    if (!linked || !ref || mode === "single") return;
    if (action === "seek" || Math.abs(ref.currentTime - out.currentTime) > 0.3) {
      ref.currentTime = Math.min(out.currentTime, Number.isFinite(ref.duration) ? ref.duration : out.currentTime);
    }
    if (action === "play") void ref.play().catch(() => {});
    if (action === "pause") ref.pause();
  };
  const media = (src: string, alt: string, className: string, kind: string, slot: "output" | "reference") => {
    const handlers =
      slot === "output"
        ? {
            onPlay: (e: React.SyntheticEvent<HTMLMediaElement>) => follow("play", e.currentTarget),
            onPause: (e: React.SyntheticEvent<HTMLMediaElement>) => follow("pause", e.currentTarget),
            onSeeked: (e: React.SyntheticEvent<HTMLMediaElement>) => follow("seek", e.currentTarget),
          }
        : {};
    const muted = slot === "reference" && linked && mode !== "single";
    return kind === "audio" ? (
      <figure className="w-full max-w-md mx-auto flex flex-col items-center gap-3 p-4">
        <Music className="w-10 h-10 text-red-500" aria-hidden />
        <audio data-player={slot} src={src} controls muted={muted} aria-label={alt} className="w-full" {...handlers} />
        <figcaption className="text-[10px] text-gray-400">{alt}</figcaption>
      </figure>
    ) : kind === "video" ? (
      <video data-player={slot} src={src} controls muted={muted} playsInline aria-label={alt} className={className} {...handlers} />
    ) : (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={alt} className={className} />
    );
  };
  // Compare like with like: pictures with pictures, sound with sound.
  const refs = detail.references.filter(
    (r) => r.preview_url && ((r.media_type ?? "image") === "audio") === isAudio,
  );
  const kindName = (m?: string) => (m === "video" ? "Video" : m === "audio" ? "Audio" : "Image");
  const outputAspect = detail.refineInput?.output && "aspectRatio" in detail.refineInput.output
    ? detail.refineInput.output.aspectRatio.replace(":", " / ")
    : "1 / 1";
  // Compare targets: the references, then earlier/other versions of the same kind of media.
  const targets = [
    ...refs.map((r) => ({
      key: `ref:${r.id}`, name: `${kindName(r.media_type)} ${r.position + 1} (${r.role})`, caption: "Reference",
      preview_url: r.preview_url, media_type: r.media_type,
    })),
    ...versions
      .filter((v) => v.id !== detail.version.id && v.preview_url && (v.media_type ?? "image") === outputKind)
      .map((v) => ({
        key: `ver:${v.id}`, name: `Version ${v.number}${v.label ? ` · ${v.label}` : ""}`, caption: `Version ${v.number}`,
        preview_url: v.preview_url, media_type: v.media_type,
      })),
  ];
  const reference = targets.find((t) => t.key === compareKey) ?? targets[0];
  const playable = isVideo || isAudio || reference?.media_type === "video";
  const tools: Array<{ key: string; label: string }> = isAudio
    ? [
        { key: "stems", label: "Stems" },
        { key: "voice", label: "Clean voice" },
        { key: "sfx", label: "Sound effects" },
        { key: "dub", label: "Dub" },
      ]
    : [
        { key: "shapes", label: "Other shapes" },
        { key: "frames", label: isVideo ? "Frames" : "Thumbnail" },
        { key: "upscale", label: "Upscale" },
        ...(isVideo ? [{ key: "captions", label: "Captions" }, { key: "dub", label: "Dub" }] : []),
      ];
  const fidelity = overallFidelity(detail.version.validation);
  // A video's voice can be remade where it is heard (Charles 2026-11-17: "I didn't see where to
  // manually add elevenlabs"): with a studio voice, or back to the video's own.
  const studioVoice = (detail.refineInput?.output as { voice?: string } | undefined)?.voice === "studio";
  const suggestions: string[] = [
    ...(weakestElement(detail.version.validation) ? ["Fix the weakest part"] : []),
    ...(isAudio
      ? ["Separate the stems", "Clean the voice"]
      : isVideo
        ? [studioVoice ? REMAKE_WITH_OWN_VOICE : REMAKE_WITH_STUDIO_VOICE, "Make all shapes and the poster", "Add captions", "Upscale to 4K", "Dub it into Spanish"]
        : ["Make all shapes", "Upscale to 4K"]),
  ];
  const weakest = weakestElement(detail.version.validation);
  const hasRatings = Object.keys(detail.version.validation || {}).length > 0;
  const checksOpen = showChecks && hasRatings;
  // A name saved from a full brief began with its "FORMAT:" label: shown without it.
  const versionName = (detail.version.label || autoVersionLabel(detail.refineInput?.instruction) || "").replace(/^FORMAT:\s*/i, "").trim() || "Name this version";

  function saveBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadMetadata() {
    try {
      const res = await fetch(`/api/remix/projects/${projectId}/versions/${detail!.version.id}/metadata`, {
        headers: await authJsonHeaders(),
      });
      if (!res.ok) throw new Error(String(res.status));
      saveBlob(await res.blob(), `kaizora-remix-${detail!.version.id.slice(0, 8)}-metadata.json`);
    } catch {
      showGlobalToast("error", "Could not download the metadata.");
    }
  }

  async function download() {
    try {
      const res = await fetch(output);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      // The stored file's real type decides the extension.
      const ext = blob.type.split("/")[1]?.replace("mpeg", "mp3").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "")
        || (isVideo ? "mp4" : isAudio ? "mp3" : "png");
      saveBlob(blob, `kaizora-remix-${detail!.version.label || detail!.version.id.slice(0, 8)}.${ext}`);
    } catch {
      showGlobalToast("error", "Download failed.");
    }
  }

  return (
    <div className="lg:h-full flex flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <div role="group" aria-label="View" className="flex p-0.5 rounded-lg border border-white/10">
          {([
            ["single", Square, "Result"],
            ["side", Columns2, "Side by side"],
            ["split", SplitSquareHorizontal, "Split compare"],
          ] as const).map(([m, Icon, text]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              disabled={(m !== "single" && !reference) || (m === "split" && isAudio)}
              onClick={() => setMode(m)}
              aria-label={text}
              title={text}
              className={`flex items-center justify-center w-8 h-7 rounded-md transition-colors duration-200 ${mode === m ? "bg-white/[0.12] text-white" : "text-gray-300 hover:text-white"} disabled:opacity-30`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden />
            </button>
          ))}
        </div>
        {mode !== "single" && targets.length > 1 && (
          <label className="flex items-center gap-1 text-[11px] text-gray-400">
            vs
            <select
              value={reference?.key}
              onChange={(e) => setCompareKey(e.target.value)}
              className="bg-white/[0.04] rounded-full px-2 py-1 text-xs text-gray-200"
            >
              {targets.some((t) => t.key.startsWith("ref:")) && (
                <optgroup label="References">
                  {targets.filter((t) => t.key.startsWith("ref:")).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                </optgroup>
              )}
              {targets.some((t) => t.key.startsWith("ver:")) && (
                <optgroup label="Versions">
                  {targets.filter((t) => t.key.startsWith("ver:")).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {mode !== "single" && playable && (
          <label className="flex items-center gap-1 text-[11px] text-gray-400">
            <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} className="accent-red-600" />
            Link playback
          </label>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={download} aria-label="Download" title="Download" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-gray-200 bg-white/[0.04] hover:bg-white/[0.08] hover:text-white transition-colors">
            <Download className="w-3.5 h-3.5" aria-hidden /> <span className="hidden 2xl:inline">Download</span>
          </button>
          <button
            type="button"
            onClick={downloadMetadata}
            aria-label="Download metadata"
            title="Metadata: what this version was made from, how, and how it was checked"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-gray-200 bg-white/[0.04] hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <FileJson className="w-3.5 h-3.5" aria-hidden />
          </button>
          {detail.version.saved_asset_id ? (
            <a href="/library" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs bg-emerald-500/10 text-emerald-300">
              <Check className="w-3.5 h-3.5" /> Saved — view in Library
            </a>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                const result = await onSave();
                if (result) setSaveNote({ versionId: detail.version.id, ...result });
                setSaving(false);
              }}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40"
            >
              {saving ? <Dots /> : <Save className="w-3.5 h-3.5" />} Save to Library
            </button>
          )}
        </div>
      </div>

      {/* Image area */}
      <div data-canvas ref={setCanvasEl} className="h-[56vh] lg:h-auto lg:flex-1 lg:min-h-[200px] flex items-center justify-center px-4 lg:px-6 pb-4 overflow-hidden">
        {visible ? (
          <ToolOutputView output={visible} onBack={() => setShown(null)} />
        ) : mode === "single" || !reference ? (
          // A new result rises into view.
          <div key={detail.version.id} className="kz-rise w-full h-full flex items-center justify-center">{media(output, "Remix result", "max-w-full max-h-full object-contain rounded-3xl", outputKind, "output")}</div>
        ) : mode === "side" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full h-full min-h-0">
            <figure className="min-h-0 flex flex-col items-center gap-1.5">
              <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                {media(reference.preview_url!, reference.caption, "max-w-full max-h-full object-contain rounded-3xl", reference.media_type ?? "image", "reference")}
              </div>
              <figcaption className="text-[10px] uppercase tracking-[0.2em] text-gray-300">{reference.caption}</figcaption>
            </figure>
            <figure className="min-h-0 flex flex-col items-center gap-1.5">
              <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                {media(output, "Remix result", "max-w-full max-h-full object-contain rounded-3xl", outputKind, "output")}
              </div>
              <figcaption className="text-[10px] uppercase tracking-[0.2em] text-gray-300">Remix</figcaption>
            </figure>
          </div>
        ) : (
          <div className="relative h-full max-w-full max-h-full select-none" style={{ aspectRatio: outputAspect }}>
            {media(reference.preview_url!, reference.caption, "absolute inset-0 w-full h-full object-contain", reference.media_type ?? "image", "reference")}
            <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
              {media(output, "Remix result", "absolute inset-0 w-full h-full object-contain", outputKind, "output")}
            </div>
            <div className="absolute top-0 bottom-0 w-px bg-red-500 pointer-events-none" style={{ left: `${split}%` }} />
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              aria-label={`Compare ${reference.caption.toLowerCase()} and this version`}
              className="absolute bottom-2 left-4 right-4 accent-red-600"
            />
            <span className="absolute top-2 left-2 text-[10px] rounded-full bg-black/70 px-2 py-0.5">{reference.caption}</span>
            <span className="absolute top-2 right-2 text-[10px] rounded-full bg-black/70 px-2 py-0.5">Remix</span>
          </div>
        )}
      </div>

      {(isVideo || isAudio) && !visible && (
        <MediaTimeline key={`${output}-${mode}`} kind={isVideo ? "video" : "audio"} src={output} canvas={canvasEl} />
      )}

      {/* Label + checks */}
      <div className="shrink-0 lg:max-h-[38%] overflow-y-auto bg-[#111114] px-5 py-2.5 space-y-2" data-lenis-prevent>
        {/* One line: the version's name, its score with the weakest part, what it cost. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {editingLabel ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await onRename(labelDraft.trim() || null);
                setEditingLabel(false);
              }}
              className="flex gap-1.5 flex-1"
            >
              <input
                autoFocus
                value={labelDraft}
                maxLength={80}
                onChange={(e) => setLabelDraft(e.target.value)}
                aria-label="Version name"
                className="flex-1 bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1 focus:outline-none"
              />
              <button type="submit" className="px-2 text-xs">Save</button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLabelDraft(detail.version.label ?? "");
                setEditingLabel(true);
              }}
              title="Rename this version"
              className="min-w-0 flex-1 basis-40 truncate text-left text-sm font-medium text-white hover:text-gray-200"
            >
              {versionName}
            </button>
          )}
        {fidelity !== null && (
          <p className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-300">
            <button
              type="button"
              aria-expanded={checksOpen}
              disabled={!hasRatings}
              onClick={() => setShowChecks((v) => !v)}
              title={checksOpen ? "Hide the ratings" : "Show every rating"}
              className="flex items-center gap-1.5 text-gray-300 enabled:hover:text-white transition-colors"
            >
              <span className={`text-lg font-semibold tabular-nums ${fidelity >= 90 ? "text-emerald-300" : fidelity >= 80 ? "text-amber-200" : "text-gray-200"}`}>{fidelity}</span>
              Fidelity <span className="sr-only">{fidelity}</span>
              {hasRatings && <ChevronDown className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${checksOpen ? "rotate-180" : ""}`} aria-hidden />}
            </button>
            {weakest && (weakest.weak || (fidelity != null && fidelity - weakest.score >= 5)) && (
              <span className={weakest.weak ? "text-yellow-300" : "text-gray-200"}>
                {" "}· weakest: {weakest.element.replace(/_/g, " ")} <span className="font-semibold tabular-nums">{weakest.score}</span>
                {weakest.weak ? " (below your minimum)" : ""}
              </span>
            )}
            {" "}
            <Hint label="About these ratings">
              The overall number is the average of AI ratings, not a measurement. Ratings come from an AI {isAudio ? "listening" : "visual"} check
              (0–100). Below your minimum counts as weak. Nothing is made again automatically: you see the result and its ratings, and
              choose whether to pay for another try.
            </Hint>
          </p>
        )}
          {job?.status === "done" && job.charged_credits > 0 && (
            <span className="shrink-0 text-[11px] tabular-nums text-gray-400">
              {job.charged_credits} credits{job.auto_retries_used > 0 ? ` · ${job.auto_retries_used} automatic retr${job.auto_retries_used === 1 ? "y" : "ies"}` : ""}
            </span>
          )}
        </div>

        {detail.generation?.note && <p className="text-[11px] text-amber-200">{detail.generation.note}</p>}
        {/* Which pictures the model was given (Charles 2026-11-14: "How do we know which image Wan gets"). */}
        {detail.generation?.pictureIds?.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-400">
            <span>{detail.generation.pictureIds.length === 1 ? "Picture used:" : "Pictures used:"}</span>
            {detail.generation.pictureIds.map((id) => {
              const r = detail.references.find((x) => x.id === id);
              return r?.preview_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={id} src={r.preview_url} alt={`Reference ${r.position + 1} (${r.role})`} title={`#${r.position + 1} · ${r.role}`} className="h-7 w-7 rounded object-cover border border-white/10" />
              ) : (
                <span key={id}>a picture since removed</span>
              );
            })}
          </div>
        ) : null}
        {checksOpen && (
          <ul aria-label="What you asked to keep" className="flex flex-wrap gap-1.5">
            {Object.entries(detail.version.validation).map(([element, r]) => (
              <li
                key={element}
                title={[r.reason, r.faceMatch === "not_configured" ? "Face-match not configured: AI visual check only." : ""].filter(Boolean).join(" ")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px]  ${
                  r.verdict === "pass"
                    ? "text-emerald-300"
                    : r.verdict === "weak"
                      ? "text-yellow-300"
                      : "text-gray-400"
                }`}
              >
                {r.verdict === "pass" ? <Check className="w-3 h-3" /> : r.verdict === "weak" ? <AlertTriangle className="w-3 h-3" /> : <CircleDashed className="w-3 h-3" />}
                {element.replace(/_/g, " ")}
                {typeof r.score === "number" && <span className="tabular-nums opacity-80">{r.score}</span>}
                <span className="sr-only">: {r.verdict === "not_evaluated" ? "not evaluated" : r.verdict}</span>
              </li>
            ))}
          </ul>
        )}
        {/* The agent finishes the work: one tap asks it; it plans, prices and runs it. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div role="group" aria-label="Ask the agent" className="flex flex-wrap gap-1.5">
          {suggestions.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(AGENT_ASK_EVENT, { detail: q }))}
              className="h-7 px-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] text-[12px] text-gray-300 hover:text-white transition-colors duration-200"
            >
              {q}
            </button>
          ))}
        </div>
          <button
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((v) => !v)}
            className="ml-auto text-[11px] text-gray-400 hover:text-white transition-colors duration-200"
          >
            {isAudio ? "Tools: stems, clean voice, sounds, dub" : isVideo ? "Tools: upscale, captions, dub, shapes" : "Tools: upscale, shapes, thumbnail"} <span className={`inline-block transition-transform duration-200 ${toolsOpen ? "rotate-45" : ""}`} aria-hidden>+</span>
          </button>
        </div>
        {toolsOpen && (
          <div className="space-y-2">
        <button type="button" onClick={onMakeChanges} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-gray-200 bg-white/[0.04] hover:bg-white/[0.08] hover:text-white transition-colors duration-200">
          <PencilLine className="w-3.5 h-3.5" aria-hidden /> Edit the settings by hand
        </button>
        <div role="tablist" aria-label="Tools for this result" className="flex flex-wrap gap-1 p-1 rounded-full bg-white/[0.04] w-fit">
          {tools.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tool === t.key}
              onClick={() => setTool(tool === t.key ? null : t.key)}
              className={`px-3.5 py-1.5 rounded-full text-xs transition-colors ${tool === t.key ? "bg-rose-600 text-white" : "text-gray-300 hover:text-white"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tool && (
          <div role="tabpanel" aria-label={tools.find((t) => t.key === tool)?.label} className="pt-1">
            {tool === "shapes" && (
              <VariantsBar
                key={detail.version.id}
                projectId={projectId}
                versionId={detail.version.id}
                kind={isVideo ? "video" : "image"}
                currentRatio={detail.refineInput?.output && "aspectRatio" in detail.refineInput.output ? detail.refineInput.output.aspectRatio : null}
              />
            )}
            {tool === "frames" && (
              <StillsBar key={`stills-${detail.version.id}`} projectId={projectId} versionId={detail.version.id} kind={isVideo ? "video" : "image"} />
            )}
            {tool === "upscale" && <UpscaleBar key={`upscale-${detail.version.id}`} projectId={projectId} versionId={detail.version.id} />}
            {tool === "captions" && <CaptionsBar key={`captions-${detail.version.id}`} projectId={projectId} versionId={detail.version.id} />}
            {tool === "stems" && (
              <div className="space-y-2">
                <Hint label="What an audio result includes">Package: full mix + metadata. {AUDIO_PACKAGE_NOTE.replace("Delivered as one full mix. ", "")}</Hint>
                <StemsBar
                  key={`stems-${detail.version.id}`}
                  endpoint={`/api/remix/projects/${projectId}/versions/${detail.version.id}/stems`}
                  fileTag={detail.version.id.slice(0, 8)}
                  savedWithLibrary
                />
              </div>
            )}
            {tool === "voice" && (
              <VoiceCleanBar
                key={`voice-${detail.version.id}`}
                endpoint={`/api/remix/projects/${projectId}/versions/${detail.version.id}/voice-clean`}
                fileTag={detail.version.id.slice(0, 8)}
              />
            )}
            {tool === "sfx" && (
              <SfxBar
                key={`sfx-${detail.version.id}`}
                endpoint={`/api/remix/projects/${projectId}/versions/${detail.version.id}/sfx`}
                fileTag={detail.version.id.slice(0, 8)}
              />
            )}
            {tool === "dub" && (
              <DubBar
                key={`dub-${detail.version.id}`}
                endpoint={`/api/remix/projects/${projectId}/versions/${detail.version.id}/dub`}
                fileTag={detail.version.id.slice(0, 8)}
              />
            )}
          </div>
        )}
          </div>
        )}
        {saveNote?.versionId === detail.version.id && (
          <div role="status" className={`text-[10px] px-2 py-1.5  ${saveNote.listable ? "text-emerald-300" : "text-yellow-300"}`}>
            {saveNote.listable
              ? "Saved privately. This remix can be listed on the marketplace from your Library."
              : saveNote.blockReasons.join(" ")}
            {saveNote.stemsSaved ? ` Its ${saveNote.stemsSaved} stems were saved with it.` : ""}
            {saveNote.stemsSaved === null ? " The stems could not be copied; save again to retry." : ""}
          </div>
        )}
      </div>
    </div>
  );
}
