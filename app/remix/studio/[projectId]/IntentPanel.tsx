"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkles, AlertTriangle, X, Plus } from "lucide-react";
import Dots from "./Dots";
import { remixFetch, RemixApiError } from "@/lib/remix/clientApi";
import type { QualityTier } from "@/lib/remix/modelCatalog";
import { showGlobalToast } from "@/lib/globalToast";
import {
  AUDIO_CHANGE_ELEMENTS,
  AUDIO_KEEP_ELEMENTS,
  VISUAL_CHANGE_ELEMENTS,
  VISUAL_KEEP_ELEMENTS,
  IMAGE_ASPECT_RATIOS,
  IMAGE_RESOLUTIONS,
  VIDEO_ASPECT_RATIOS,
  VIDEO_DURATIONS,
  VIDEO_RESOLUTIONS,
  INSTRUCTION_MAX,
  type KeepElement,
} from "@/lib/remix/blueprintRules";
import { PRESETS, getPreset, presetStartingInput, type OutputKind } from "@/lib/remix/presets";
import { REMIX_WORKFLOWS, suggestOutputType, workflowFor } from "@/lib/remix/workflowRules";
import { suggestedKeeps } from "@/lib/remix/keepSuggestions";
import { autoVideoLength, nearestAspect, lengthInText } from "@/lib/remix/autoOutput";
import { promptIdeas } from "@/lib/remix/promptIdeas";
import { BROLL_NOTE, BROLL_PACK, CAMPAIGN_AXES, CAMPAIGN_SUGGESTIONS, campaignJobKey, expandCampaign } from "@/lib/remix/campaignRules";
import { CAMPAIGN_MAX_VARIANTS } from "@/lib/remix/blueprintRules";
import type { BlueprintInput, Conflict, Job, Reference, RemixEstimate, StoredBlueprint } from "./types";
import ShotControls from "./ShotControls";
import Hint from "./Hint";
import { readLeftOut } from "./referenceSelection";
import { useCreditBalance } from "./StudioCredits";

const EMPTY_INPUT: BlueprintInput = {
  keep: [],
  change: {},
  add: [],
  texts: [],
  instruction: "",
  fidelity: 70,
  threshold: 80,
  output: { type: "image", aspectRatio: "1:1", resolution: "1K" },
};

const label = (s: string) => s.replace(/_/g, " ");

const BASE_OUTPUT: Record<OutputKind, BlueprintInput["output"]> = {
  image: { type: "image", aspectRatio: "1:1", resolution: "1K" },
  video: { type: "video", aspectRatio: "16:9", resolution: "720p", duration: 5, audio: true },
  audio: { type: "audio" },
};

/** The same plan for another output type: drops keeps/changes that don't fit it. */
function retarget(input: BlueprintInput, t: OutputKind): BlueprintInput {
  const preset = getPreset(input.preset);
  return {
    ...input,
    keep: input.keep.filter((k) => AUDIO_KEEP_ELEMENTS.includes(k) === (t === "audio")),
    change: Object.fromEntries(
      Object.entries(input.change).filter(([k]) =>
        AUDIO_CHANGE_ELEMENTS.includes(k as (typeof AUDIO_CHANGE_ELEMENTS)[number]) === (t === "audio"),
      ),
    ),
    output: { ...BASE_OUTPUT[t], ...(preset?.outputDefaults?.[t] ?? {}) } as BlueprintInput["output"],
  };
}

/** The creator's own output picks for a project, kept across reloads (this device only). */
type SavedOutput = { type?: OutputKind; aspectRatio?: string; duration?: number; instruction?: string };
const outputKey = (projectId: string) => `kaizora_remix_output_${projectId}`;
function readSavedOutput(projectId: string): SavedOutput {
  try {
    const value = JSON.parse(window.localStorage.getItem(outputKey(projectId)) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
function saveOutput(projectId: string, patch: SavedOutput) {
  try {
    window.localStorage.setItem(outputKey(projectId), JSON.stringify({ ...readSavedOutput(projectId), ...patch }));
  } catch {
    // Storage blocked: the pick just isn't remembered.
  }
}

type Props = {
  projectId: string;
  userId: string;
  /** Pre-fill (Decision Layer instruction or a version's "Make changes"). */
  seed: { input: Partial<BlueprintInput>; parentVersionId: string | null; key: number } | null;
  busy: boolean;
  /** The project's references: the output type follows them until the creator picks one. */
  references: Reference[];
  onJobStarted: (job: Job) => void;
  /** Rarely used extras (e.g. narration), shown inside More controls. */
  extra?: ReactNode;
  /** The Budget / Standard / Premium switch next to the prompt. */
  quality?: QualityTier;
};

export default function IntentPanel({ projectId, userId, seed, busy, references, onJobStarted, extra, quality }: Props) {
  // A pre-fill brings its own output; otherwise the creator's last picks for this project come back.
  const [saved] = useState<SavedOutput>(() => (seed ? {} : readSavedOutput(projectId)));
  // The parent remounts this panel (key) for each new pre-fill.
  const [draft, setInput] = useState<BlueprintInput>(() => {
    if (seed) return { ...EMPTY_INPUT, ...seed.input, output: (seed.input.output ?? EMPTY_INPUT.output) as BlueprintInput["output"] };
    const instruction = typeof saved.instruction === "string" ? saved.instruction.slice(0, 2000) : "";
    if (!saved.type || !(saved.type in BASE_OUTPUT)) return { ...EMPTY_INPUT, instruction };
    const output = { ...BASE_OUTPUT[saved.type] } as Record<string, unknown>;
    if (saved.type !== "audio" && saved.aspectRatio) output.aspectRatio = saved.aspectRatio;
    if (saved.type === "video" && saved.duration) output.duration = saved.duration;
    return { ...EMPTY_INPUT, instruction, output: output as BlueprintInput["output"] };
  });
  const balance = useCreditBalance(userId);
  // Why generation could not start; stays on screen until the plan changes.
  const [startError, setStartError] = useState<string | null>(null);
  const [parentVersionId, setParentVersionId] = useState<string | null>(seed?.parentVersionId ?? null);
  const [newAdd, setNewAdd] = useState("");
  const [newText, setNewText] = useState({ label: "", content: "" });
  const [showAllChanges, setShowAllChanges] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [plan, setPlan] = useState<{ blueprint: StoredBlueprint; estimate: RemixEstimate; key: string } | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  // Campaign set: the same plan run once per value of ONE setting.
  // Video lengths offered now per resolution (20–30 s only once priced by the superadmin).
  const [offeredLengths, setOfferedLengths] = useState<Record<string, number[]> | null>(null);
  useEffect(() => {
    let cancelled = false;
    remixFetch<{ lengths: Record<string, number[]> }>("/api/remix/video-lengths")
      .then((r) => !cancelled && setOfferedLengths(r.lengths))
      .catch(() => !cancelled && setOfferedLengths(null));
    return () => {
      cancelled = true;
    };
  }, []);
  const [campaignOn, setCampaignOn] = useState(false);
  const [campaign, setCampaign] = useState({ name: "", vary: "camera", values: "" });
  const [variants, setVariants] = useState<Array<{ blueprint: StoredBlueprint; estimate: RemixEstimate; value: string }> | null>(null);
  // A pre-fill (Make changes, Decision Layer) or the creator's own pick fixes the output type;
  // until then it follows the uploaded references.
  const [outputChosen, setOutputChosen] = useState(Boolean(seed?.input.output) || Boolean(saved.type));
  const suggested = suggestOutputType(references);
  const autoType = !outputChosen && suggested && suggested !== draft.output.type ? suggested : null;
  const typed: BlueprintInput = autoType ? retarget(draft, autoType) : draft;

  // Shape and length follow the references too, until the creator picks them.
  const [shapeChosen, setShapeChosen] = useState(Boolean(seed?.input.output) || Boolean(saved.aspectRatio));
  const [lengthChosen, setLengthChosen] = useState(Boolean(seed?.input.output) || Boolean(saved.duration));
  const [lengthPicked, setLengthPicked] = useState(false);
  const mainRef =
    (typed.output.type === "video" ? references.find((r) => r.media_type === "video" && r.preview_url) : null) ??
    references.find((r) => r.media_type === "image" && r.preview_url) ??
    references.find((r) => r.media_type === "video" && r.preview_url);
  const [refSize, setRefSize] = useState<{ url: string; w: number; h: number } | null>(null);
  const mainUrl = mainRef?.preview_url ?? null;
  const mainIsVideo = mainRef?.media_type === "video";
  useEffect(() => {
    if (!mainUrl) return;
    let cancelled = false;
    const done = (w: number, h: number) => !cancelled && setRefSize({ url: mainUrl, w, h });
    if (mainIsVideo) {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight);
      v.src = mainUrl;
    } else {
      const img = new Image();
      img.onload = () => done(img.naturalWidth, img.naturalHeight);
      img.src = mainUrl;
    }
    return () => {
      cancelled = true;
    };
  }, [mainUrl, mainIsVideo]);
  const shapePending = !shapeChosen && Boolean(mainUrl) && !(refSize && refSize.url === mainUrl);
  const videoSeconds = references.filter((r) => r.media_type === "video").reduce((n, r) => n + (r.duration_seconds ?? 0), 0);
  let input: BlueprintInput = typed;
  if (typed.output.type !== "audio") {
    const out = { ...typed.output };
    if (!shapeChosen && refSize && refSize.url === mainUrl) {
      const ratio = nearestAspect(refSize.w, refSize.h, out.type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS);
      if (ratio) out.aspectRatio = ratio;
    }
    if (out.type === "video") {
      const offered = VIDEO_DURATIONS.filter((d) => d <= 15 || (offeredLengths?.[out.resolution] ?? []).includes(d));
      // The length written in the request wins ("a 10-second ad") unless the Length was picked here by hand;
      // a last pick remembered from before, or a version's old length, never overrides it (Charles 2026-11-12).
      const said = !lengthPicked && out.sound !== "original" ? lengthInText(typed.instruction, offered) : null;
      if (said) out.duration = said;
      else if (!lengthChosen) out.duration = autoVideoLength(videoSeconds, offered) ?? out.duration;
    }
    if (out.aspectRatio !== typed.output.aspectRatio || (out.type === "video" && typed.output.type === "video" && out.duration !== typed.output.duration)) {
      input = { ...typed, output: out as BlueprintInput["output"] };
    }
  }
  // The switch next to the prompt sets the quality here too (Premium = left out, as before).
  if (quality && quality !== "premium" && input.output.type !== "audio") {
    input = { ...input, output: { ...input.output, quality } as BlueprintInput["output"] };
  }

  // Keep is pre-ticked from each reference's role once its analysis is ready, once per
  // reference (an untick sticks). A pre-fill keeps its own choices for the references it came with.
  const keepApplied = useRef<Set<string> | null>(null);
  if (keepApplied.current === null) {
    keepApplied.current = new Set(seed ? references.flatMap((r) => [`${r.id}:visual`, `${r.id}:audio`]) : []);
  }
  const outputType = input.output.type;
  useEffect(() => {
    const kind = outputType === "audio" ? "audio" : "visual";
    const fresh = references.filter((r) => r.dna_status === "ready" && !keepApplied.current!.has(`${r.id}:${kind}`));
    if (fresh.length === 0) return;
    for (const r of fresh) keepApplied.current!.add(`${r.id}:${kind}`);
    const add = suggestedKeeps(fresh, outputType);
    if (add.length === 0) return;
    setInput((d) => {
      const missing = add.filter((k) => !d.keep.includes(k));
      return missing.length ? { ...d, keep: [...d.keep, ...missing] } : d;
    });
    setPlan(null);
    setVariants(null);
  }, [references, outputType]);

  // Any edit invalidates a reviewed plan, so what is generated is what was reviewed.
  // Edits apply to the plan as shown (including an auto-picked output type).
  function edit(patch: Partial<BlueprintInput>) {
    setInput({ ...input, ...patch });
    setStartError(null);
    setPlan(null);
    setVariants(null);
    setConflicts([]);
  }

  function editCampaign(patch: Partial<typeof campaign>) {
    setCampaign((c) => ({ ...c, ...patch }));
    setPlan(null);
    setVariants(null);
  }

  function campaignValues() {
    return campaign.values.split("\n").map((v) => v.trim()).filter(Boolean);
  }

  function toggleKeep(element: KeepElement) {
    edit({ keep: input.keep.includes(element) ? input.keep.filter((k) => k !== element) : [...input.keep, element] });
  }

  function setChange(key: string, value: string) {
    const change = { ...input.change } as Record<string, string>;
    if (value.trim()) change[key] = value;
    else delete change[key];
    edit({ change });
  }

  /** Works out the plan and its price; a result for an older version of the plan is dropped. */
  async function review(key: string) {
    if (campaignOn) return reviewCampaign(key);
    setReviewing(true);
    setConflicts([]);
    try {
      const res = await remixFetch<{ blueprint: StoredBlueprint; estimate: RemixEstimate }>(
        `/api/remix/projects/${projectId}/blueprints`,
        // The elements left out of this generation (the eye on each element) don't go into the plan.
        { body: readLeftOut(projectId).length ? { ...input, excludeReferenceIds: readLeftOut(projectId) } : input },
      );
      if (latestKey.current !== key) return;
      setPlan({ ...res, key: crypto.randomUUID().replace(/-/g, "") });
      setConflicts(res.blueprint.blueprint.conflicts ?? []);
    } catch (err) {
      if (latestKey.current !== key) return;
      if (err instanceof RemixApiError && Array.isArray(err.data?.conflicts)) {
        setConflicts(err.data.conflicts as Conflict[]);
      } else {
        showGlobalToast("error", err instanceof Error ? err.message : "Could not prepare the plan.");
      }
    } finally {
      setReviewing(false);
    }
  }

  /** One blueprint (and estimate) per variant; any blocking problem stops the set. */
  async function reviewCampaign(key: string) {
    const expanded = expandCampaign(input, { name: campaign.name.trim() || "Campaign", vary: campaign.vary, values: campaignValues() });
    if (!expanded.ok) {
      showGlobalToast("error", expanded.error);
      return;
    }
    setReviewing(true);
    setConflicts([]);
    const planned: Array<{ blueprint: StoredBlueprint; estimate: RemixEstimate; value: string }> = [];
    try {
      for (const variant of expanded.inputs) {
        try {
          const res = await remixFetch<{ blueprint: StoredBlueprint; estimate: RemixEstimate }>(
            `/api/remix/projects/${projectId}/blueprints`,
            { body: readLeftOut(projectId).length ? { ...variant, excludeReferenceIds: readLeftOut(projectId) } : variant },
          );
          planned.push({ ...res, value: variant.campaign!.value });
        } catch (err) {
          if (err instanceof RemixApiError && Array.isArray(err.data?.conflicts)) {
            setConflicts((err.data.conflicts as Conflict[]).map((c) => ({ ...c, message: `${variant.campaign!.value}: ${c.message}` })));
            return;
          }
          throw err;
        }
      }
      if (latestKey.current !== key) return;
      setVariants(planned);
      setPlan({ ...planned[0], key: crypto.randomUUID().replace(/-/g, "") });
      setConflicts(planned[0].blueprint.blueprint.conflicts ?? []);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not prepare the campaign.");
    } finally {
      setReviewing(false);
    }
  }

  /** Starts every variant; each reserves its own credits. Stops at the first refusal. */
  async function generateCampaign() {
    if (!plan || !variants) return;
    setStarting(true);
    let started = 0;
    try {
      for (const [i, v] of variants.entries()) {
        const res = await remixFetch<{ job: Job }>(`/api/remix/projects/${projectId}/jobs`, {
          // One key per variant of this reviewed set: a double click cannot charge twice.
          body: { blueprintId: v.blueprint.id, idempotencyKey: campaignJobKey(plan.key, i + 1), parentVersionId },
        });
        if (started === 0) onJobStarted(res.job);
        started += 1;
        window.dispatchEvent(new Event("credits-updated"));
      }
      showGlobalToast("success", `Started all ${started} variants.`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Could not start generation.";
      setStartError(started ? `Started ${started} of ${variants.length}. The rest did not start: ${reason}` : reason);
    } finally {
      setStarting(false);
    }
  }

  async function generate() {
    if (variants) return generateCampaign();
    if (!plan) return;
    setStarting(true);
    try {
      const res = await remixFetch<{ job: Job }>(`/api/remix/projects/${projectId}/jobs`, {
        // The same key for the same reviewed plan: a double click cannot charge twice.
        body: { blueprintId: plan.blueprint.id, idempotencyKey: plan.key, parentVersionId },
      });
      onJobStarted(res.job);
      // Credits are held now: the balance updates without a reload.
      window.dispatchEvent(new Event("credits-updated"));
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Could not start generation.");
    } finally {
      setStarting(false);
    }
  }

  /** Output settings for a type: the engine defaults, then the preset's. */
  function outputFor(t: OutputKind, presetId = input.preset): BlueprintInput["output"] {
    const preset = getPreset(presetId);
    return { ...BASE_OUTPUT[t], ...(preset?.outputDefaults?.[t] ?? {}) } as BlueprintInput["output"];
  }

  function choosePreset(id: string) {
    const preset = getPreset(id);
    if (!preset) {
      edit({ preset: undefined });
      return;
    }
    const type = preset.outputs.includes(input.output.type as OutputKind) ? (input.output.type as OutputKind) : preset.outputs[0];
    const start = presetStartingInput(preset, type);
    setOutputChosen(true);
    edit({
      preset: preset.id,
      keep: start.keep,
      fidelity: start.fidelity,
      output: outputFor(type, preset.id),
      // Keep the creator's words; drop changes this preset's output can't use.
      change: Object.fromEntries(
        Object.entries(input.change).filter(([k]) =>
          AUDIO_CHANGE_ELEMENTS.includes(k as (typeof AUDIO_CHANGE_ELEMENTS)[number]) === (type === "audio"),
        ),
      ),
    });
    setShowAllChanges(false);
  }

  const preset = getPreset(input.preset);
  const isAudioOut = input.output.type === "audio";
  const allKeeps = isAudioOut ? AUDIO_KEEP_ELEMENTS : VISUAL_KEEP_ELEMENTS;
  const allChanges = isAudioOut ? AUDIO_CHANGE_ELEMENTS : VISUAL_CHANGE_ELEMENTS;
  // A preset shows its own controls first; anything already chosen stays visible.
  const presetKeeps = preset?.keep.shown.filter((k) => allKeeps.includes(k)) ?? [];
  const keepChoices = presetKeeps.length
    ? allKeeps.filter((k) => presetKeeps.includes(k) || input.keep.includes(k))
    : allKeeps;
  const presetChanges = preset?.change.shown.filter((c) => allChanges.includes(c)) ?? [];
  const leadChanges = presetChanges.length ? presetChanges : allChanges.slice(0, 5);
  const changeChoices = [
    ...leadChanges,
    ...allChanges.filter((c) => !leadChanges.includes(c) && (input.change as Record<string, string>)[c]),
  ];
  const changeKeys = showAllChanges ? [...changeChoices, ...allChanges.filter((c) => !changeChoices.includes(c))] : changeChoices;
  const hint = (k: string) => (preset?.change.hints as Record<string, string> | undefined)?.[k];
  const visualOutput = input.output.type === "audio" ? null : input.output;
  const blocking = conflicts.filter((c) => c.severity === "blocking");
  const ideas = promptIdeas(references, input.output.type);
  // Up to this many credits are held when Generate is clicked; with less, it can't start.
  const need = plan ? (variants ? variants.reduce((n, v) => n + v.estimate.reservedCredits, 0) : plan.estimate.reservedCredits) : 0;
  const short = plan !== null && balance !== null && Number.isFinite(balance) && balance < need;
  const [showOutput, setShowOutput] = useState(false);

  // The price is worked out by itself a moment after the last change (no AI runs for it and
  // nothing is charged). Generate shows that exact price; clicking it is the creator's approval.
  const planKey = JSON.stringify([input, campaignOn, campaign, parentVersionId]);
  const latestKey = useRef(planKey);
  const [pricedKey, setPricedKey] = useState<string | null>(null);
  const hasPrompt = input.instruction.trim().length >= 3;
  const canPrice = hasPrompt && !references.some((r) => r.dna_status === "pending" || r.dna_status === "analyzing");
  function price() {
    setPricedKey(planKey);
    void review(planKey);
  }
  useEffect(() => {
    latestKey.current = planKey;
    if (plan || !canPrice || busy || pricedKey === planKey) return;
    const timer = setTimeout(price, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- price() reads the plan as it is now
  }, [planKey, plan, canPrice, busy, pricedKey]);
  const warnings = conflicts.filter((c) => c.severity === "warning");

  return (
    <section aria-labelledby="intent-heading" className="space-y-4">
      <h2 id="intent-heading" className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">
        Direct the remix
      </h2>

      {parentVersionId && (
        <p className="flex items-center justify-between text-[10px] text-gray-400 px-2 py-1.5">
          Making changes to a version — it stays as is.
          <button type="button" onClick={() => setParentVersionId(null)} aria-label="Start fresh instead">
            <X className="w-3 h-3" />
          </button>
        </p>
      )}

      <label className="block">
        <span className="sr-only">What should it make?</span>
        <textarea
          value={input.instruction}
          onChange={(e) => {
            edit({ instruction: e.target.value });
            saveOutput(projectId, { instruction: e.target.value });
          }}
          maxLength={INSTRUCTION_MAX}
          rows={4}
          placeholder="What should it make? e.g. She walks through a neon street at night holding the product"
          className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-sm px-3 py-2 resize-y placeholder-gray-500 focus:outline-none"
        />
        {input.instruction.length > INSTRUCTION_MAX - 1000 && (
          <span className={`mt-1 block text-right text-[11px] ${input.instruction.length >= INSTRUCTION_MAX ? "text-amber-300" : "text-gray-400"}`}>
            {input.instruction.length.toLocaleString("en-US")} / {INSTRUCTION_MAX.toLocaleString("en-US")}
          </span>
        )}
      </label>
      {!input.instruction.trim() && ideas.length > 0 && (
        <div role="group" aria-label="Prompt ideas" className="-mt-2 flex flex-col gap-1">
          {ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => {
                edit({ instruction: idea });
                saveOutput(projectId, { instruction: idea });
              }}
              className="text-left px-2 py-1.5 text-[11px] text-gray-300 hover:text-white"
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <button
          type="button"
          aria-expanded={showOutput}
          onClick={() => setShowOutput((v) => !v)}
          className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-gray-300"
        >
          <span>
            {[
              input.output.type.charAt(0).toUpperCase() + input.output.type.slice(1),
              shapePending ? "shape from your file…" : visualOutput?.aspectRatio,
              input.output.type === "video" ? `${input.output.duration} s` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="text-gray-400">{outputChosen || shapeChosen || lengthChosen ? "Change" : "Auto · change"}</span>
        </button>
        {showOutput && (
          <div className="space-y-2">
              <div role="group" aria-label="Output type" className="grid grid-cols-3">
                {(["image", "video", "audio"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={input.output.type === t}
                    disabled={!!preset && !preset.outputs.includes(t)}
                    title={preset && !preset.outputs.includes(t) ? `The ${preset.label} preset doesn't make ${t}` : undefined}
                    onClick={() => {
                      // The creator's pick wins from now on, even if it matches the suggestion.
                      setOutputChosen(true);
                      saveOutput(projectId, { type: t });
                      if (input.output.type !== t) edit(retarget(input, t));
                      else if (autoType) edit({ output: input.output });
                    }}
                    className={`py-1.5 text-xs capitalize disabled:opacity-30 disabled:cursor-not-allowed ${input.output.type === t ? "bg-red-600 text-white" : "text-gray-400 hover:text-white"}`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {visualOutput && (
                <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] uppercase tracking-wider text-gray-400">Aspect ratio</span>
                  <select
                    value={visualOutput.aspectRatio}
                    onChange={(e) => {
                      setShapeChosen(true);
                      saveOutput(projectId, { type: input.output.type, aspectRatio: e.target.value });
                      edit({ output: { ...visualOutput, aspectRatio: e.target.value } as BlueprintInput["output"] });
                    }}
                    className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
                  >
                    {(input.output.type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS).map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </label>
                  {input.output.type === "video" && (
                    <label className="block">
                      <span className="text-[10px] uppercase tracking-wider text-gray-400">Length</span>
                      <select
                        value={input.output.duration}
                        onChange={(e) => {
                          setLengthChosen(true);
                          setLengthPicked(true);
                          saveOutput(projectId, { type: "video", duration: Number(e.target.value) });
                          if (input.output.type === "video") edit({ output: { ...input.output, duration: Number(e.target.value) } });
                        }}
                        className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
                      >
                        {/* Only lengths on sale are listed: 20–30 s appear once the superadmin prices them. */}
                        {VIDEO_DURATIONS.filter(
                          (d) =>
                            d <= 15 ||
                            (input.output.type === "video" && d === input.output.duration) ||
                            (offeredLengths?.[input.output.type === "video" ? input.output.resolution : "720p"] ?? []).includes(d),
                        ).map((d) => (
                          <option key={d} value={d}>
                            {d} seconds
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}
          </div>
        )}
      </div>

      {/* Set automatically from the references and the prompt; open only to fine-tune. */}
      <details className="group">
        <summary className="cursor-pointer list-none px-2 py-1.5 text-[11px] text-gray-400 hover:text-white flex items-center justify-between">
          More controls
          <span className="text-gray-400 group-open:rotate-45 transition-transform" aria-hidden>+</span>
        </summary>
        <div className="p-2 space-y-4">
          {references.length > 0 && (
            <p role="status" className="text-[10px] text-gray-400">
              Workflow: <span className="text-gray-200">{REMIX_WORKFLOWS[workflowFor(references, input.output.type)]}</span>
              {!outputChosen && suggested === input.output.type ? " · picked from your references" : ""}
            </p>
          )}

      <div className="space-y-1.5">
        <label className="block">
          <span className="text-[10px] uppercase tracking-wider text-gray-400">Preset</span>
          <select
            value={input.preset ?? ""}
            onChange={(e) => choosePreset(e.target.value)}
            className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
          >
            <option value="">No preset (all controls)</option>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        {preset && (
          <div className="bg-white/[0.02] px-2 py-1.5 space-y-1">
            <p className="text-[10px] text-gray-300">{preset.description}</p>
            <Hint label="This preset's roles and limits">
              {preset.roles.length > 0 && <span className="block">Suggested reference roles: {preset.roles.join(", ")}</span>}
              {preset.unsupported.map((u) => (
                <span key={u} className="block">· {u}</span>
              ))}
            </Hint>
          </div>
        )}
      </div>

      <fieldset>
        <legend className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Keep</legend>
        <div className="flex flex-wrap gap-1.5">
          {keepChoices.map((k) => {
            const on = input.keep.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => toggleKeep(k)}
                className={`px-2 py-1 text-[11px]  transition-colors ${
                  on ? "bg-red-600/20 text-white" : "text-gray-400"
                }`}
              >
                {label(k)}
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-1.5">
        <legend className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Change</legend>
        {changeKeys.map((k) => (
          <label key={k} className="flex items-center gap-2">
            <span className="w-20 flex-shrink-0 text-[11px] text-gray-400 capitalize">{label(k)}</span>
            <input
              value={(input.change as Record<string, string>)[k] ?? ""}
              onChange={(e) => setChange(k, e.target.value)}
              maxLength={300}
              placeholder={hint(k) ?? "leave empty to keep as is"}
              className="flex-1 min-w-0 bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 placeholder-gray-500 focus:outline-none"
            />
          </label>
        ))}
        {changeChoices.length < allChanges.length && (
          <button type="button" onClick={() => setShowAllChanges((v) => !v)} className="text-[10px] text-gray-400 hover:text-white">
            {showAllChanges ? "Fewer options" : "More options"}
          </button>
        )}
      </fieldset>

      {!isAudioOut && (
        // Remounts per output type so a video-only camera move never lingers on an image plan.
        <ShotControls
          key={input.output.type}
          target={input.output.type === "video" ? "video" : "image"}
          onChange={(key, value) => {
            setChange(key, value);
            if (value && !showAllChanges && !changeChoices.includes(key)) setShowAllChanges(true);
          }}
        />
      )}

      <fieldset>
        <legend className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Add</legend>
        <div className="flex flex-wrap gap-1.5 mb-1.5">
          {input.add.map((item, i) => (
            <span key={`${item}-${i}`} className="flex items-center gap-1 px-2 py-0.5 text-[11px]">
              {item}
              <button type="button" aria-label={`Remove ${item}`} onClick={() => edit({ add: input.add.filter((_, j) => j !== i) })}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newAdd.trim() && input.add.length < 10) {
              edit({ add: [...input.add, newAdd.trim().slice(0, 200)] });
              setNewAdd("");
            }
          }}
          className="flex gap-1.5"
        >
          <input
            value={newAdd}
            onChange={(e) => setNewAdd(e.target.value)}
            placeholder="e.g. light rain, neon signs"
            aria-label="Add an element"
            className="flex-1 min-w-0 bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 placeholder-gray-500 focus:outline-none"
          />
          <button type="submit" aria-label="Add" disabled={input.add.length >= 10} className="px-2 disabled:opacity-40">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>
      </fieldset>

      <fieldset>
        <legend className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Text references</legend>
        {(input.texts ?? []).length > 0 && (
          <ul className="space-y-1 mb-1.5">
            {(input.texts ?? []).map((t, i) => (
              <li key={`${t.label}-${i}`} className="flex items-start gap-1.5 text-[11px] px-2 py-1">
                <span className="text-gray-400 flex-shrink-0">{t.label}:</span>
                <span className="flex-1 min-w-0 break-words text-gray-200">{t.content}</span>
                <button type="button" aria-label={`Remove ${t.label}`} onClick={() => edit({ texts: (input.texts ?? []).filter((_, j) => j !== i) })}>
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const texts = input.texts ?? [];
            if (newText.label.trim() && newText.content.trim() && texts.length < 5) {
              edit({ texts: [...texts, { label: newText.label.trim().slice(0, 60), content: newText.content.trim().slice(0, 1500) }] });
              setNewText({ label: "", content: "" });
            }
          }}
          className="space-y-1.5"
        >
          <input
            id="text-ref-label"
            value={newText.label}
            onChange={(e) => setNewText((t) => ({ ...t, label: e.target.value }))}
            placeholder="Label, e.g. Slogan, Voiceover, Product facts"
            aria-label="Text reference label"
            maxLength={60}
            className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 placeholder-gray-500 focus:outline-none"
          />
          <div className="flex gap-1.5">
            <textarea
              id="text-ref-content"
              value={newText.content}
              onChange={(e) => setNewText((t) => ({ ...t, content: e.target.value }))}
              placeholder="The exact wording to use"
              aria-label="Text reference content"
              maxLength={1500}
              rows={2}
              className="flex-1 min-w-0 bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 resize-none placeholder-gray-500 focus:outline-none"
            />
            <button type="submit" aria-label="Add text reference" disabled={(input.texts ?? []).length >= 5} className="px-2 disabled:opacity-40">
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </fieldset>

      <label className="block">
        <span className="flex justify-between text-[10px] uppercase tracking-wider text-gray-400">
          <span>Creative</span><span>Reference fidelity</span><span>Faithful</span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={input.fidelity}
          onChange={(e) => edit({ fidelity: Number(e.target.value) })}
          className="w-full accent-red-600"
        />
      </label>

      <label className="block">
        <span className="flex justify-between text-[10px] uppercase tracking-wider text-gray-400">
          <span>Minimum consistency</span>
          <span className="tabular-nums text-gray-200">{input.threshold ?? 80}</span>
        </span>
        <input
          type="range"
          min={50}
          max={100}
          step={5}
          value={input.threshold ?? 80}
          onChange={(e) => edit({ threshold: Number(e.target.value) })}
          aria-describedby="threshold-help"
          className="w-full accent-red-600"
        />
        <span id="threshold-help" className="sr-only">Kept elements rated below this (by the AI check) are marked weak. Nothing is made again automatically.</span>
        <Hint label="About the minimum">Kept elements rated below this (by the AI check) are marked weak. Nothing is made again automatically: you see the result and its ratings, then choose whether to pay for another try.</Hint>
      </label>

          {visualOutput && (
            <div className="grid grid-cols-2 gap-2 items-end">
        <label className="block">
          <span className="text-[10px] uppercase tracking-wider text-gray-400">Resolution</span>
          <select
            value={visualOutput.resolution}
            onChange={(e) => edit({ output: { ...visualOutput, resolution: e.target.value } as BlueprintInput["output"] })}
            className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
          >
            {(input.output.type === "video" ? VIDEO_RESOLUTIONS : IMAGE_RESOLUTIONS).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
              {input.output.type === "video" && (
          <label className="flex items-center gap-2 text-xs text-gray-300 py-1.5">
            <input
              type="checkbox"
              checked={input.output.audio}
              onChange={(e) => input.output.type === "video" && edit({ output: { ...input.output, audio: e.target.checked } })}
              className="accent-red-600"
            />
            Generate sound
          </label>
              )}
              {input.output.type === "video" && references.some((r) => r.media_type === "video") && (
        <label className="block col-span-2">
          <span className="text-[10px] uppercase tracking-wider text-gray-400">Sound of your clip</span>
          <select
            value={input.output.sound ?? ""}
            onChange={(e) => {
              if (input.output.type !== "video") return;
              const sound = e.target.value === "original" || e.target.value === "new" ? e.target.value : undefined;
              edit({ output: { ...input.output, sound, ...(sound === "new" ? { audio: true } : {}) } });
            }}
            className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
          >
            <option value="">Auto</option>
            <option value="original">Keep original sound (same length as the clip)</option>
            <option value="new">Generate new sound</option>
          </select>
        </label>
              )}
            </div>
          )}

      {input.output.type !== "audio" && (
        <fieldset className="p-2 space-y-1.5">
          <label className="flex items-center gap-2 text-xs text-gray-300">
            <input
              type="checkbox"
              checked={campaignOn}
              onChange={(e) => {
                const on = e.target.checked;
                setCampaignOn(on);
                const suggestion = CAMPAIGN_SUGGESTIONS[input.preset ?? ""];
                if (on && !campaign.values.trim() && suggestion) {
                  editCampaign({ vary: suggestion.vary, values: suggestion.values.join("\n") });
                } else editCampaign({});
              }}
              className="accent-red-600"
            />
            Campaign set (several variants at once)
          </label>
          {campaignOn && (
            <>
              <input
                value={campaign.name}
                onChange={(e) => editCampaign({ name: e.target.value.slice(0, 60) })}
                placeholder="Set name, e.g. Spring drop"
                aria-label="Campaign set name"
                className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-[11px] px-2 py-1 focus:outline-none"
              />
              <label className="block">
                <span className="text-[10px] uppercase tracking-wider text-gray-400">Vary</span>
                <select
                  value={campaign.vary}
                  onChange={(e) => editCampaign({ vary: e.target.value })}
                  className="mt-1 w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
                >
                  {CAMPAIGN_AXES.map((a) => <option key={a} value={a}>{a === "ad_format" ? "ad type" : label(a)}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-wider text-gray-400">
                  One variant per line (2–{CAMPAIGN_MAX_VARIANTS})
                </span>
                <textarea
                  value={campaign.values}
                  onChange={(e) => editCampaign({ values: e.target.value })}
                  rows={4}
                  placeholder={
                    campaign.vary === "aspect_ratio" ? "9:16\n1:1\n16:9"
                    : campaign.vary === "ad_format" ? "UGC\nDTC\nTestimonial\nUnboxing\nProblem → Solution\nBefore / After"
                    : "close-up\nback view\nwalking towards camera"
                  }
                  className="w-full bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-[11px] px-2 py-1 focus:outline-none"
                />
              </label>
              {input.output.type === "video" && (
                <button
                  type="button"
                  onClick={() => editCampaign({ name: BROLL_PACK.name, vary: BROLL_PACK.vary, values: BROLL_PACK.values.join("\n") })}
                  className="px-2 py-1 text-[11px] text-gray-300"
                >
                  Fill with a B-roll pack
                </button>
              )}
              <Hint label="About campaign sets">
                {campaign.name === BROLL_PACK.name && <span className="block">{BROLL_NOTE}</span>}
                Everything else stays as set above. Each variant is its own run, checked and charged separately.
              </Hint>
            </>
          )}
        </fieldset>
      )}
          {extra}
        </div>
      </details>

      {blocking.length > 0 && (
        <ul role="alert" className="space-y-1">
          {blocking.map((c) => (
            <li key={c.code} className="flex gap-1.5 text-[11px] text-red-300 bg-red-500/[0.06] px-2 py-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" /> {c.message}
            </li>
          ))}
        </ul>
      )}

      {plan ? (
        <div className="bg-white/[0.02] p-3 space-y-2">
          {variants && (
            <div className="space-y-1">
              <p className="text-xs text-white">
                {variants.length} variants · <strong>{variants.reduce((n, v) => n + v.estimate.reservedCredits, 0)}</strong> credits in total
              </p>
              <ul aria-label="Campaign variants" className="space-y-0.5">
                {variants.map((v) => (
                  <li key={v.blueprint.id} className="flex justify-between gap-2 text-[10px] text-gray-300">
                    <span className="truncate">{v.value}</span>
                    <span className="tabular-nums text-gray-400">{v.estimate.reservedCredits}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[10px] text-gray-400">Each variant:</p>
            </div>
          )}
          {/* The price is on the button; how it splits, and the plan's notes, sit behind the ⓘ. */}
          <Hint label="About this price and plan">
            {plan.estimate.reservedCredits > plan.estimate.minimumCredits && (
              <span className="block mb-1">
                {plan.estimate.minimumCredits} credits if the first result passes its checks; up to {plan.estimate.reservedCredits} with{" "}
                {plan.estimate.maxRetries === 1 ? "an automatic retry" : `${plan.estimate.maxRetries} automatic retries`}. Unused credits are refunded.
              </span>
            )}
            {warnings.map((c) => (
              <span key={c.code} className="block mb-1">{c.message}</span>
            ))}
            {plan.blueprint.blueprint.sources?.map((s) => (
              <span key={s.referenceId} className="block capitalize">
                {s.media} {s.position + 1} · {s.role}{s.priority ? ` · ${s.priority === "primary" ? "leads" : "supports"}` : ""}
              </span>
            ))}
            {plan.blueprint.blueprint.limitations.map((l) => (
              <span key={l} className="block mt-1">{l}</span>
            ))}
          </Hint>
          {short && (
            <p role="alert" className="flex gap-1.5 text-[11px] text-red-300 bg-red-500/[0.06] px-2 py-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
              <span>
                You have {balance} credits; this needs {need}.{" "}
                <a href="/credits" className="underline hover:text-white">Top up</a>, or pick a shorter length.
              </span>
            </p>
          )}
          <button
            type="button"
            onClick={generate}
            disabled={starting || busy || short}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-red-600 hover:bg-red-700 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {starting ? <Dots /> : <Sparkles className="w-4 h-4" />}
            {variants
              ? `Generate ${variants.length} variants · up to ${variants.reduce((n, v) => n + v.estimate.reservedCredits, 0)} credits`
              : `Generate · ${plan.estimate.reservedCredits > plan.estimate.minimumCredits ? "up to " : ""}${plan.estimate.reservedCredits} credits`}
          </button>
          {startError && (
            <p role="alert" className="flex gap-1.5 text-[11px] text-red-300 bg-red-500/[0.06] px-2 py-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" /> {startError}
            </p>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={price}
          disabled={reviewing || busy || !canPrice || blocking.length > 0 || pricedKey !== planKey}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-red-600 hover:bg-red-700 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {reviewing || (hasPrompt && pricedKey !== planKey) ? <Dots /> : <Sparkles className="w-4 h-4" />}
          {!hasPrompt
            ? "Describe what to make"
            : !canPrice
              ? "Reading your references…"
              : blocking.length > 0
                ? "Fix the issue above"
                : reviewing || pricedKey !== planKey
                  ? "Working out the price…"
                  : "Try again"}
        </button>
      )}
    </section>
  );
}
