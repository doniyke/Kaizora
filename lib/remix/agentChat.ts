import sharp from "sharp";
import { learnFromCorrection } from "@/lib/remix/creatorStyle";
import { isCorrection } from "@/lib/remix/creatorStyleRules";
import { recordPrompt } from "@/lib/remix/promptHistory";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { THINKING_MODEL_MAX_OUTPUT_TOKENS } from "@/lib/ai/gemini";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, loadProject } from "@/lib/remix/projects";
import { brandBriefFor } from "@/lib/enterprise/brandForAgents";
import { analyzeWithRetry } from "@/lib/remix/autoAnalysis";
import { NARRATION_LANGUAGES, NARRATION_VOICES } from "@/lib/remix/narrationRules";
import { adFormatLabel, detectAdFormats, isAdFormat } from "@/lib/remix/adFormatRules";
import { CAMPAIGN_MAX_VARIANTS } from "@/lib/remix/blueprintRules";
import { AUTO_SPEND_DEFAULT, MAX_MESSAGE_CHARS, PLAN_INSTRUCTION_MAX, isHandOffMessage, isLipSyncHandOff } from "@/lib/remix/agentChatRules";
import { randomUUID } from "node:crypto";
import { createBlueprint } from "@/lib/remix/blueprints";
import { getVersion } from "@/lib/remix/versions";
import { probeVideoSize } from "@/lib/remix/videoFrames";
import { remixVideoActionKey } from "@/lib/remix/pricing";
import type { QualityTier } from "@/lib/remix/modelCatalog";
import { LONG_VIDEO_DURATIONS, VIDEO_RESOLUTIONS } from "@/lib/remix/blueprintRules";
import { offeredVideoLengths } from "@/lib/remix/videoLengthRules";
import { VARIANT_RATIOS, keyframeFile, stillPath } from "@/lib/remix/variantRules";
import { CHECKED_FRAME_FRACTIONS } from "@/lib/remix/checkRules";
import { agentMakeStills, agentMakeVariant, agentRenameVersion } from "@/lib/remix/agentApi";
import { PRICERS, runPaidTool, startPlannedJob } from "@/lib/remix/agentActions";
import { JOB_LOCK_WINDOW_MS, UNFINISHED_JOB_STATUSES, runningJobNote } from "@/lib/remix/jobLockRules";
import { recentMemory, rememberPlan } from "@/lib/remix/agentMemory";
import { playbook, smallImage } from "@/lib/remix/agentContext";
import { briefPlanArgs, isFullBrief } from "@/lib/remix/promptEnhanceRules";
import { continueSource, typeInWords, wantsContinuation, type ContinueCandidate } from "@/lib/remix/continueRules";
import {
  AGENT_REPLY_BUDGET_MS,
  AGENT_ROUND_TIMEOUT_MS,
  MAX_TOOL_ROUNDS,
  STUDIO_AGENT_MODEL,
  buildPlanInput,
  buildStudioAgentSystemPrompt,
  planSummary,
  studioAgentTools,
  type ActionCard,
  type PaidTool,
  type StudioPrefs,
} from "@/lib/remix/studioAgentRules";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { addSubjectToProject, listSubjectNames } from "@/lib/remix/savedSubjects";
import { LIBRARY_NAMES_MAX, closestLibraryItem, elementName, libraryContextLine, namedInText } from "@/lib/remix/libraryMatchRules";
import { nameKey } from "@/lib/remix/sheetRules";
import { extractVideoFrames } from "@/lib/remix/videoFrames";
import { toolOutputFor } from "@/lib/remix/toolOutputRules";
import {
  AGENT_CHAT_ACTION_KEY,
  ATTACHED_IMAGE_WIDTH,
  MAX_REFERENCE_IMAGES,
  RESULT_VIDEO_FRAMES,
  agentChatSchema,
  buildProjectContext,
  isMakeRequest,
  mergeTurns,
  trimHistory,
  type ContextReference,
  type ContextVersion,
} from "@/lib/remix/agentChatRules";

const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

const jpegPart = (bytes: Buffer): Part => ({ inlineData: { mimeType: "image/jpeg", data: bytes.toString("base64") } });

/** The price of one message (0 until the superadmin sets one). */
export async function agentChatInfo() {
  return { credits: await getActionCost(AGENT_CHAT_ACTION_KEY) };
}

const busyUsers = new Set<string>();


type ProjectRef = Awaited<ReturnType<typeof loadProject>>["references"][number];

const ANALYSIS_WAIT_MS = 45_000;
/** Waits for running analyses and retries failed or missing ones (free). True when anything changed. */
async function settleAnalyses(userId: string, projectId: string, references: ProjectRef[]): Promise<boolean> {
  const open = references.filter((r) => r.dna_status !== "ready" && ["image", "video", "audio"].includes(r.media_type ?? ""));
  if (!open.length) return false;
  await Promise.allSettled(
    open.map(async (r) => {
      const t = Date.now();
      let status = r.dna_status;
      while (status === "analyzing" && Date.now() - t < ANALYSIS_WAIT_MS) {
        await new Promise((ok) => setTimeout(ok, 2000));
        const { data } = await supabaseAdmin.from("remix_references").select("dna_status").eq("id", r.id).maybeSingle();
        status = data?.dna_status ?? null;
      }
      if (status !== "ready" && status !== "analyzing") await analyzeWithRetry(userId, projectId, r.id);
    }),
  );
  return true;
}

/**
 * The agent's tools, bound to one creator, one project and the selected
 * result. Free ones run at once; paid ones only price and return a card.
 */
class AgentTools {
  cards: ActionCard[] = [];
  changed = false;
  /** A generation the agent started itself (the canvas follows it). */
  startedJob: Record<string, unknown> | null = null;
  /** Credits the agent has committed for this message, against the creator's limit. */
  private spent = 0;
  /** This message makes one video at most (a Decision Layer hand-off): never one per ad type. */
  oneVideo = false;
  /** What the last plan makes, and the version it continues from, for the reply when the model wrote none. */
  planned: { type: string; continues: number | null } | null = null;
  constructor(
    private userId: string,
    private projectId: string,
    private versionId: string | null,
    private refs: ProjectRef[],
    private limit: number,
    private quality?: QualityTier,
    private prefs?: StudioPrefs,
    /** The creator's own message: their words decide a picture vs a video. */
    private request?: string | null,
    /** References the creator left out of this generation. */
    private excludeReferenceIds: string[] = [],
  ) {}

  /** Within the limit (what is left of it for this message), the agent runs the step itself. */
  private canAutoSpend(credits: number) {
    return credits <= this.limit - this.spent;
  }

  async run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      switch (name) {
        case "plan_remix":
          return await this.plan(args);
        case "make_other_shapes":
          return await this.shapes(args);
        case "make_stills":
          return { ok: true, stills: (await agentMakeStills(this.userId, { project_id: this.projectId, version_id: this.needVersion() })).stills.length };
        case "rename_version": {
          await agentRenameVersion(this.userId, { project_id: this.projectId, version_id: this.needVersion(), label: String(args.name ?? "").slice(0, 80) });
          this.changed = true;
          return { ok: true };
        }
        case "price_tool":
          return await this.priceTool(args);
        case "add_from_library":
          return await this.addFromLibrary(args);
        default:
          return { ok: false, error: `Unknown tool ${name}.` };
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "That didn't work." };
    }
  }

  /**
   * The saved elements a written brief names, brought into the project before it is planned (Charles
   * 2026-11-27: "The agent is no longer able to pull in elements"). An Enhanced prompt is planned without
   * the model, so nothing called add_from_library and "Cleo" was made from words. The names added.
   */
  async pullNamed(text: string): Promise<string[]> {
    const items = await listSubjectNames(this.userId).catch(() => []);
    const added: string[] = [];
    for (const item of namedInText(text, items)) {
      if (this.refs.some((r) => nameKey(elementName(r.dna)) === nameKey(item.name))) continue;
      try {
        const out = await this.addFromLibrary({ name: item.name });
        if (out.ok && "added" in out) added.push(String(out.name ?? item.name));
      } catch (error) {
        console.warn("[remix/agent-chat] could not add a named library element", item.name, error instanceof Error ? error.message : error);
      }
    }
    return added;
  }

  /**
   * Free: a saved character, product, outfit or place from the creator's library into this project, by
   * the name they said (speech typing may mishear it: closestLibraryItem). Its pictures are analysed
   * before the plan reads them.
   */
  private async addFromLibrary(args: Record<string, unknown>) {
    const said = String(args.name ?? "").trim().slice(0, 80);
    const items = await listSubjectNames(this.userId);
    const match = closestLibraryItem(said, items);
    if (!match) {
      return { ok: false, error: `Nothing in the library is called "${said}".`, library: items.slice(0, LIBRARY_NAMES_MAX).map((i) => i.name) };
    }
    const misheard = nameKey(said) !== nameKey(match.name);
    if (this.refs.some((r) => nameKey(elementName(r.dna)) === nameKey(match.name))) {
      return { ok: true, already_in_project: true, name: match.name, ...(misheard ? { heard_as: said } : {}) };
    }
    const added = await addSubjectToProject(this.userId, this.projectId, match.id);
    await Promise.allSettled(added.pendingIds.map((id) => analyzeWithRetry(this.userId, this.projectId, id)));
    this.refs = (await loadProject(this.userId, this.projectId)).references;
    this.changed = true;
    return {
      ok: true,
      added: added.added,
      name: added.name,
      ...(misheard ? { heard_as: said } : {}),
      note: `${added.name} (${match.kind}) is in the project now: plan with it, and tell the creator you added it from their library${misheard ? ` (they said "${said}")` : ""}.`,
    };
  }

  private needVersion(): string {
    if (!this.versionId) throw new ProjectError(400, "No result is selected yet. Make one first.");
    return this.versionId;
  }

  /**
   * One plan per ad type asked for (from the same files); otherwise one plan. A full brief (Enhance, the
   * Decision Layer's studio brief) and a Decision Layer hand-off are ONE video: the ad types they name
   * describe that video (Charles 2026-11-19: "the remix studio made two videos" from one hand-off whose
   * brief said "UGC" and "testimonial").
   */
  private async plan(args: Record<string, unknown>) {
    const asked = Array.isArray(args.ad_formats) ? args.ad_formats.filter(isAdFormat) : [];
    const words = String(args.instruction ?? "");
    const most = this.oneVideo || isFullBrief(words) ? 1 : CAMPAIGN_MAX_VARIANTS;
    // A fallback when the model didn't pass them: the types named in the creator's own words.
    const formats = [...new Set(asked.length ? asked : args.revise_selected === true ? [] : detectAdFormats(words))].slice(0, most);
    if (formats.length <= 1) return this.planOne({ ...args, ad_format: formats[0] });
    const results = [];
    for (const [i, f] of formats.entries()) {
      const campaign = { name: "Ad types", index: i + 1, total: formats.length, vary: "ad_format", value: adFormatLabel(f) };
      results.push({ ad_type: adFormatLabel(f), ...(await this.planOne({ ...args, ad_format: f }, campaign)) });
    }
    return { ok: results.some((r) => r.ok), one_version_per_ad_type: results };
  }

  /**
   * The earlier video the next clip starts from, when the creator (or the agent) asks for one: its last
   * frame leads, in its own shape (Charles 2026-11-30: "pull in the previous video version"). Read from
   * the creator's words, so it also holds when the request is planned without the model.
   */
  private async continuing(args: Record<string, unknown>) {
    const words = this.request || String(args.instruction ?? "");
    if (typeInWords(words) === "image") return null;
    if (args.continue_video !== true && (args.revise_selected === true || !wantsContinuation(words))) return null;
    const { data, error } = await supabaseAdmin
      .from("remix_versions")
      .select("id, media_type, created_at, job_id, output_path, blueprint_id")
      .eq("project_id", this.projectId)
      .eq("owner_id", this.userId);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<ContinueCandidate & { output_path: string; blueprint_id: string | null }>;
    const source = continueSource(words, rows, this.versionId);
    if (!source) return null;
    const row = rows.find((r) => r.id === source.id)!;
    const { data: plan } = row.blueprint_id
      ? await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", row.blueprint_id).maybeSingle()
      : { data: null };
    const output = (plan?.blueprint as { output?: { type?: string; aspectRatio?: string; resolution?: string } } | undefined)?.output ?? null;
    return { versionId: source.id, number: source.number, output, shape: { storage_bucket: REMIX_OUTPUTS_BUCKET, storage_path: row.output_path, media_type: "video" } };
  }

  private async planOne(args: Record<string, unknown>, campaign?: Record<string, unknown>) {
    const source = this.prefs?.type === "image" ? null : await this.continuing(args);
    // The next clip is its own video, not a new version of the one before it.
    const revising = args.revise_selected === true && !source;
    const parentVersionId = revising ? this.needVersion() : null;
    const base = parentVersionId ? ((await getVersion(this.userId, this.projectId, parentVersionId)).refineInput as Record<string, unknown> | null) : null;
    const input = {
      ...buildPlanInput(args, {
        refs: this.refs
          .filter((r) => !source || r.media_type !== "video")
          .map((r) => ({ role: r.role, media_type: r.media_type, dna_status: r.dna_status ?? "pending", dna: r.dna, duration_seconds: r.duration_seconds })),
        mainShape: source ? await shapeOf(source.shape) : await mainShape(this.refs, args.output_type),
        offeredLengths: await offeredLengthsNow(),
        base,
        quality: this.quality,
        prefs: this.prefs,
        request: this.request ?? null,
        continueFrom: source ? { versionId: source.versionId, output: source.output } : null,
      }),
      ...(campaign ? { campaign } : {}),
      ...(this.excludeReferenceIds.length ? { excludeReferenceIds: this.excludeReferenceIds } : {}),
    };
    const result = await createBlueprint(this.userId, this.projectId, input);
    this.planned = { type: String(input.output.type), continues: source?.number ?? null };
    const from = source ? { continues_from: `version ${source.number}, at its last frame` } : {};
    if (!result.ok) {
      return { ok: false, blocking: result.conflicts.map((c: { message: string }) => c.message), next: "Explain the problem to the creator in plain words and what to add or change." };
    }
    const stored = result.blueprint as { id: string; blueprint: { conflicts?: Array<{ severity: string; message: string }> } };
    const card: ActionCard = {
      id: randomUUID(),
      kind: "generate",
      planId: stored.id,
      credits: result.estimate.reservedCredits,
      minimum: result.estimate.minimumCredits,
      summary: `${planSummary(input)}${source ? ` · continues from v${source.number}` : ""}`,
      warnings: (stored.blueprint.conflicts ?? []).filter((c) => c.severity === "warning").map((c) => c.message),
      parentVersionId,
    };
    this.cards.push(card);
    if (this.canAutoSpend(card.credits)) {
      try {
        const { job, created } = await startPlannedJob(this.userId, this.projectId, card.planId, card.credits, parentVersionId);
        if (created) await rememberPlan({ ownerId: this.userId, projectId: this.projectId, jobId: (job as { id: string }).id, planId: card.planId });
        this.spent += card.credits;
        this.startedJob = job as Record<string, unknown>;
        card.auto = { status: "started", note: `Started — up to ${card.credits} credits held, within your limit.` };
        return { ok: true, started_automatically: true, what: card.summary, ...from, up_to_credits: card.credits, if_first_passes: card.minimum, note: "Generation STARTED (within the creator's limit). Unused credits come back. The result appears on the canvas." };
      } catch (error) {
        card.auto = { status: "failed", note: error instanceof Error ? error.message : "It didn't start." };
        return { ok: true, started_automatically: false, needs_click: true, reason: card.auto.note, up_to_credits: card.credits, note: "It could not start by itself; the card with the price is shown for the creator to press." };
      }
    }
    return { ok: true, started_automatically: false, needs_click: true, what: card.summary, ...from, up_to_credits: card.credits, if_first_passes: card.minimum, note: `Above the creator's limit (${this.limit - this.spent} credits left): a Generate card with this price is shown. Nothing has started or been charged.` };
  }

  private async shapes(args: Record<string, unknown>) {
    const version_id = this.needVersion();
    const asked = Array.isArray(args.ratios) ? args.ratios.filter((r): r is string => (VARIANT_RATIOS as readonly string[]).includes(String(r))) : [];
    const made: string[] = [];
    for (const ratio of asked.length ? asked : VARIANT_RATIOS) {
      try {
        await agentMakeVariant(this.userId, { project_id: this.projectId, version_id, ratio });
        made.push(ratio);
      } catch {
        // The result's own shape, or a crop that failed: skipped.
      }
    }
    this.changed = made.length > 0;
    return { ok: true, made };
  }

  private async priceTool(args: Record<string, unknown>) {
    const tool = String(args.tool) as PaidTool;
    const refNo = Number(args.reference_number);
    // Lip sync works on a video clip; the audio tools on an audio file.
    const refMedia = tool === "lip_sync" ? "video" : "audio";
    let ref = Number.isInteger(refNo) ? this.refs.find((r) => r.position + 1 === refNo && r.media_type === refMedia) : undefined;
    // "Fix the sync of this clip" with nothing made yet: the project's one uploaded clip.
    if (!ref && tool === "lip_sync" && !this.versionId) {
      const clips = this.refs.filter((r) => r.media_type === "video");
      if (clips.length === 1) ref = clips[0];
    }
    // Narration makes a new audio file from words alone: no result or file is needed.
    const target = tool === "narration" ? {} : ref ? { reference_id: ref.id } : { version_id: this.needVersion() };
    const base = { project_id: this.projectId, ...target };
    let call: Record<string, unknown>;
    let label: string;
    switch (tool) {
      case "upscale":
        call = args.factor ? { ...base, factor: Number(args.factor) === 4 ? 4 : 2 } : { ...base, level: args.level === "premium" ? "premium" : "standard", target: args.target === "1080p" ? "1080p" : "4k" };
        // The size the creator asked for (it was always 4K, while the reply said 1080p: live test, 2026-11-05).
        label = args.factor ? `Upscale ×${call.factor}` : `Upscale to ${call.target === "1080p" ? "1080p" : "4K"} (${call.level})`;
        break;
      case "captions":
        call = { ...base, language: typeof args.language === "string" && args.language ? args.language : "auto", burn: args.burn !== false };
        label = call.burn ? "Captions, burned into the video" : "Captions file";
        break;
      case "stems":
        call = { ...base, mode: args.mode === "six" ? "six" : "four" };
        label = `Split into ${call.mode === "six" ? 6 : 4} stems`;
        break;
      case "voice_clean":
        call = base;
        label = "Clean up the voice";
        break;
      case "lip_sync":
        call = base;
        label = "Fix the lip sync (mouths follow the sound)";
        break;
      case "sfx":
        call = { ...base, sound: String(args.sound ?? "").slice(0, 80) };
        label = `Separate "${call.sound}"`;
        break;
      case "narration": {
        const voice = (NARRATION_VOICES as readonly string[]).includes(String(args.voice)) ? String(args.voice) : "Sarah";
        const language = (NARRATION_LANGUAGES as readonly string[]).includes(String(args.language)) ? String(args.language) : "auto";
        call = { ...base, script: String(args.script ?? "").trim().slice(0, 5000), voice, language };
        if (!call.script) return { ok: false, error: "Narration needs the words to read." };
        label = `Voiceover read by ${voice}`;
        break;
      }
      default:
        return { ok: false, error: "Unknown tool." };
    }
    const priced = (await PRICERS[tool](this.userId, call)) as { estimated_credits?: number; already_made?: boolean; already_split?: boolean };
    if (priced.already_made || priced.already_split) {
      // Already made: shown on the canvas again, nothing charged.
      this.cards.push({ id: randomUUID(), kind: "tool", tool, args: call, credits: 0, summary: label, auto: { status: "done", note: "Already made: it's on the canvas." }, output: toolOutputFor(tool, priced) });
      return { ok: true, already_done: true, note: "It already exists; it is shown on the canvas now." };
    }
    if (typeof priced.estimated_credits !== "number") return { ok: false, error: "No price came back." };
    const card: ActionCard = { id: randomUUID(), kind: "tool", tool, args: call, credits: priced.estimated_credits, summary: label };
    this.cards.push(card);
    if (this.canAutoSpend(card.credits)) {
      try {
        const result = await runPaidTool(this.userId, this.projectId, tool, call, card.credits);
        this.spent += card.credits;
        this.changed = true;
        // Still running (a lip sync takes minutes): the server finishes it and the canvas shows it then.
        if ((result as { running?: unknown } | null)?.running === true) {
          const note = String((result as { note?: unknown }).note ?? "Running: it appears on the canvas when it's done.");
          card.auto = { status: "started", note };
          return { ok: true, running: true, credits: card.credits, note: `It STARTED (within the creator's limit) and is still running: ${note} Say so; there is nothing for the creator to press.` };
        }
        card.output = toolOutputFor(tool, result);
        const where = card.output?.versionId ? " It's a new version, open on the canvas." : card.output ? " It's on the canvas." : "";
        card.auto = { status: "done", note: `${card.credits ? `Done — ${card.credits} credits, within your limit.` : "Done."}${where}` };
        return {
          ok: true,
          done_automatically: true,
          credits: card.credits,
          note: card.output
            ? card.output.versionId
              ? "It RAN (within the creator's limit) and the result was added as a NEW VERSION, open on the canvas now: say so."
              : "It RAN (within the creator's limit) and the result is shown on the canvas now: say so."
            : "It RAN (within the creator's limit). The files are in the result's Tools menu.",
        };
      } catch (error) {
        card.auto = { status: "failed", note: error instanceof Error ? error.message : "It didn't run." };
        return { ok: true, done_automatically: false, needs_click: true, reason: card.auto.note, note: "It could not run by itself; the card is shown for the creator to try." };
      }
    }
    // One way to approve (Charles 2026-11-21: "I was confused about the additional confirm credits button
    // and flow"): the card's button. A "yes" in the chat can't spend above the limit, so it isn't asked for.
    return { ok: true, done_automatically: false, needs_click: true, credits: card.credits, note: `Above the creator's limit of ${this.limit} credits for the agent to spend on its own: a card with this price is shown, and its button starts it. Nothing has been charged. Tell the creator to press the button on the card to start it; do not ask them to reply yes, and do not call this tool again for the same thing.` };
  }
}

const shapes = new Map<string, { width: number; height: number } | null>();

/** Width and height of the main picture or clip (a video for video output), or null. Remembered per file. */
async function mainShape(refs: ProjectRef[], outputType: unknown): Promise<{ width: number; height: number } | null> {
  const video = refs.find((r) => r.media_type === "video");
  const image = refs.find((r) => r.media_type === "image");
  const main = (outputType === "image" ? image : video ?? image) ?? null;
  return main ? shapeOf(main) : null;
}

type ShapeFile = { storage_bucket: string; storage_path: string; media_type: string | null };

async function shapeOf(main: ShapeFile): Promise<{ width: number; height: number } | null> {
  const key = `${main.storage_bucket}/${main.storage_path}`;
  if (!shapes.has(key)) {
    if (shapes.size > 500) shapes.clear();
    shapes.set(key, await readShape(main));
  }
  return shapes.get(key) ?? null;
}

async function readShape(main: ShapeFile): Promise<{ width: number; height: number } | null> {
  try {
    const { data } = await supabaseAdmin.storage.from(main.storage_bucket).download(main.storage_path);
    if (!data || data.size > MAX_VIDEO_BYTES) return null;
    const bytes = Buffer.from(await data.arrayBuffer());
    if (main.media_type === "video") return await probeVideoSize(bytes);
    const meta = await sharp(bytes).rotate().metadata();
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
  } catch {
    return null;
  }
}

/** Video lengths on sale now (20–30 s only once the superadmin priced them). */
async function offeredLengthsNow(): Promise<Record<string, number[]>> {
  const prices = new Map<string, number>();
  await Promise.all(
    VIDEO_RESOLUTIONS.flatMap((res) => LONG_VIDEO_DURATIONS.map(async (d) => prices.set(`${res}:${d}`, await getActionCost(remixVideoActionKey(res, d))))),
  );
  return offeredVideoLengths((res, d) => prices.get(`${res}:${d}`) ?? 0);
}

class TimeLimitError extends Error {}

/** The promise's result, or a TimeLimitError once the limit passes (the slow call is left behind). */
function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeLimitError("The assistant took too long.")), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * One assistant reply about the creator's own project. The project, its
 * references and the selected result are read here (owner-checked), and the
 * images it talks about are attached for real; anything not attached is
 * labelled so. It acts through tools: plans are priced and handed back as
 * cards, free follow-ups run at once; it never spends (the creator confirms).
 */
export async function agentChatReply(userId: string, projectId: string, raw: unknown) {
  const parsed = agentChatSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, `Write a message (up to ${MAX_MESSAGE_CHARS.toLocaleString("en-US")} characters).`);
  if (busyUsers.has(userId)) throw new ProjectError(429, "The assistant is still answering. Wait for the reply.");
  // The creator's prompt goes into their history (best-effort, never in the way).
  void recordPrompt(userId, projectId, parsed.data.messages.at(-1)?.content, "agent");
  // A change asked of a selected result teaches the agent what they meant (in the background).
  const said = parsed.data.messages.at(-1)?.content ?? "";
  if (isCorrection(said, parsed.data.versionId)) void learnFromCorrection(userId, parsed.data.versionId!, said);
  busyUsers.add(userId);
  try {
    let { project, references } = await loadProject(userId, projectId);
    // The creator may leave some references out of this generation (referenceSelection.ts in the studio).
    const leftOut = new Set(parsed.data.excludeReferenceIds ?? []);
    // Automatic: a file whose analysis failed or isn't finished is (re)analysed now, never handed back to the creator.
    if (await settleAnalyses(userId, projectId, references)) ({ project, references } = await loadProject(userId, projectId));
    // Only the chosen references are shown to the agent and planned with.
    const leftOutCount = references.filter((r) => leftOut.has(r.id)).length;
    if (leftOutCount) references = references.filter((r) => !leftOut.has(r.id));

    // A full brief (Enhance) is planned without the model, so nothing is prepared for it.
    const lastUser = [...parsed.data.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    // A Decision Layer clip whose lips were off: the lip sync tool runs on it at once, nothing is remade.
    const syncFirst = isHandOffMessage(project.source, project.initial_instruction, lastUser) && isLipSyncHandOff(lastUser);
    const direct = syncFirst || isFullBrief(lastUser);
    // References: the first image references are attached; others are described by their analysis.
    const parts: Part[] = [];
    const contextRefs: ContextReference[] = [];
    let attachedImages = 0;
    for (const r of references) {
      let attached = false;
      if (!direct && r.media_type === "image" && attachedImages < MAX_REFERENCE_IMAGES) {
        const img = await smallImage(r.storage_bucket, r.storage_path);
        if (img) {
          parts.push({ text: `Image ${r.position + 1} (reference #${r.position + 1}, role ${r.role}):` }, jpegPart(img));
          attachedImages += 1;
          attached = true;
        }
      }
      contextRefs.push({ position: r.position, role: r.role, media_type: r.media_type, dna_status: r.dna_status ?? null, dna: r.dna ?? null, attached });
    }

    // The selected result: an image as is, a video as 3 frames, audio by its checks only.
    let contextVersion: ContextVersion | null = null;
    if (parsed.data.versionId && !direct) {
      const { data: v, error } = await supabaseAdmin
        .from("remix_versions")
        .select("id, project_id, owner_id, media_type, output_path, validation, label, blueprint_id")
        .eq("id", parsed.data.versionId)
        .eq("project_id", project.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!v || v.owner_id !== userId) throw new ProjectError(404, "Version not found.");
      const { data: bp } = v.blueprint_id
        ? await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", v.blueprint_id).maybeSingle()
        : { data: null };
      let attached: ContextVersion["attached"] = "none";
      if (v.media_type === "image") {
        const img = await smallImage(REMIX_OUTPUTS_BUCKET, v.output_path);
        if (img) {
          parts.push({ text: "Selected result (generated image):" }, jpegPart(img));
          attached = "image";
        }
      } else if (v.media_type === "video") {
        const saved = (
          await Promise.all(CHECKED_FRAME_FRACTIONS.map((fr) => smallImage(REMIX_OUTPUTS_BUCKET, stillPath(v.owner_id, v.id, keyframeFile(fr)))))
        ).filter((b): b is Buffer => b !== null);
        let frames: Array<{ data: Buffer; mime: string }> = saved.map((data) => ({ data, mime: "image/jpeg" }));
        if (frames.length === 0) {
          const { data: blob } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(v.output_path);
          if (blob && blob.size <= MAX_VIDEO_BYTES) {
            const extracted = await extractVideoFrames(Buffer.from(await blob.arrayBuffer()), RESULT_VIDEO_FRAMES, ATTACHED_IMAGE_WIDTH).catch(() => []);
            frames = extracted.map((data) => ({ data, mime: "image/png" }));
          }
        }
        if (frames.length) {
          frames.forEach((fr, i) => parts.push({ text: `Selected result (generated video), frame ${i + 1} of ${frames.length}:` }, { inlineData: { mimeType: fr.mime, data: fr.data.toString("base64") } }));
          attached = "frames";
        }
      }
      contextVersion = {
        label: v.label,
        media_type: v.media_type,
        checks: (v.validation as ContextVersion["checks"]) ?? null,
        blueprint: (bp?.blueprint as ContextVersion["blueprint"]) ?? null,
        attached,
      };
    }
    // The creator's saved library: names the agent can add (add_from_library) when the creator says one.
    const library = await listSubjectNames(userId).catch(() => []);
    const libraryLine = libraryContextLine(library, contextRefs.map((r) => elementName(r.dna)).filter((n): n is string => n !== null));
    parts.push({ text: buildProjectContext(project.title ?? "Untitled", contextRefs, contextVersion, project.initial_plan ?? null, libraryLine) });
    if (leftOutCount) parts.push({ text: `The creator left ${leftOutCount} of the project's elements out of this generation on purpose: plan only with the references listed above, and don't ask about the others.` });
    // One generation at a time (Charles 2026-11-23): while one is being made, the agent plans but never starts.
    const { data: running } = await supabaseAdmin
      .from("remix_jobs")
      .select("status_detail")
      .eq("project_id", project.id)
      .in("status", [...UNFINISHED_JOB_STATUSES])
      .gte("created_at", new Date(Date.now() - JOB_LOCK_WINDOW_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (running) parts.push({ text: runningJobNote((running as { status_detail: string | null }).status_detail) });
    // What worked before for this creator (the agent learns from its own past work).
    const memory = await recentMemory(userId);
    if (memory) parts.push({ text: memory });
    // A project filed under an enterprise client: that client's brand kit (Enterprise workspace).
    const brand = await brandBriefFor(userId, (project as { client_name?: string | null }).client_name);
    if (brand) parts.push({ text: brand });

    const history = trimHistory(parsed.data.messages);
    const cost = await getActionCost(AGENT_CHAT_ACTION_KEY);
    const reservation = await reserveCredits(userId, AGENT_CHAT_ACTION_KEY, cost, "Remix assistant message");
    if (!reservation.success) throw new ProjectError(402, reservation.error);

    let reply: string;
    const actions: ActionCard[] = [];
    let changed = false;
    let startedJob: Record<string, unknown> | null = null;
    try {
      const model = getGoogleAiClient().getGenerativeModel({
        model: STUDIO_AGENT_MODEL,
        systemInstruction: `${buildStudioAgentSystemPrompt()}${playbook() ? `\n\n# Playbook (agents/kaizora-agent.md)\n${playbook()}` : ""}`,
        // Gemini schema JSON (type names as strings); same shape the SDK types describe.
        tools: studioAgentTools() as never,
      });
      const contents: Array<{ role: string; parts: unknown[] }> = [
        { role: "user", parts },
        { role: "model", parts: [{ text: "I have the project and the attached images. Tell me what to make or change." }] },
        ...mergeTurns(history).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      ];
      const tools = new AgentTools(userId, project.id, parsed.data.versionId ?? null, references, parsed.data.autoSpendLimit ?? AUTO_SPEND_DEFAULT, parsed.data.quality, parsed.data.prefs, parsed.data.messages.at(-1)?.content ?? null, [...leftOut]);
      tools.oneVideo = isHandOffMessage(project.source, project.initial_instruction, lastUser);
      reply = "";
      // A slow model must not hang the request until the host cuts it ("Request failed (502)", Charles 2026-11-11):
      // each step has a time limit, and once the whole reply runs long it ends with what is ready.
      const startedAt = Date.now();
      let slow = false;
      // A full brief (Enhance) needs no rewriting: if the model is slow or fails on it, it is planned
      // directly (Charles 2026-11-12: "Having this issue when using enhanced prompt").
      let asWritten = false;
      // A full brief is planned at once, without the model (seconds instead of ~50, never a time-out).
      for (let round = 0; !direct && round <= MAX_TOOL_ROUNDS; round++) {
        if (round > 0 && Date.now() - startedAt > AGENT_REPLY_BUDGET_MS) {
          slow = true;
          break;
        }
        const result = await withTimeLimit(
          model.generateContent({ contents, generationConfig: { temperature: 0.5, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS } } as never),
          AGENT_ROUND_TIMEOUT_MS,
        ).catch((error) => {
          // After a tool already ran, what it made (a priced card, a started video) is still returned.
          if (round > 0 && error instanceof TimeLimitError) return null;
          // The first answer failed or was too slow on a request to make something: planned as written.
          if (round === 0 && isMakeRequest(lastUser)) {
            console.warn("[remix/agent-chat] first answer failed, planning the request as written:", error instanceof Error ? error.message : error);
            asWritten = true;
            return null;
          }
          throw error;
        });
        if (!result) {
          slow = !asWritten;
          break;
        }
        logGeminiUsage(result, { feature: "remix_agent_chat", model: STUDIO_AGENT_MODEL });
        const modelParts: Array<Record<string, unknown>> = (result.response as { candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }> }).candidates?.[0]?.content?.parts ?? [];
        const calls = modelParts.filter((p) => p.functionCall) as Array<{ functionCall: { name: string; args?: Record<string, unknown> } }>;
        if (calls.length === 0 || round === MAX_TOOL_ROUNDS) {
          reply = result.response.text().trim();
          break;
        }
        // The model's turn is sent back as it came (Gemini needs its own call parts and signatures).
        contents.push({ role: "model", parts: modelParts });
        const responses = [];
        for (const { functionCall } of calls) {
          const output = await tools.run(functionCall.name, functionCall.args ?? {});
          responses.push({ functionResponse: { name: functionCall.name, response: output } });
        }
        contents.push({ role: "user", parts: responses });
      }
      if (syncFirst) {
        const out = await tools.run("price_tool", { tool: "lip_sync" });
        reply =
          out.ok === false
            ? `I couldn't fix the lip sync: ${String(out.error ?? "try again")}`
            : out.done_automatically
              ? "The Decision Layer found the lips out of sync, so I fixed the lip sync first: the mouths now follow your video's own sound. It's a new version on the canvas. Want me to carry out the rest of the Decision Layer plan too?"
              : out.already_done
                ? "This clip's lip sync was already fixed: it's on the canvas."
                : "The Decision Layer found the lips out of sync. Press the card to fix the lip sync: the mouths will follow your video's own sound.";
      } else if (direct || asWritten) {
        // The library elements the brief names come in first, as the agent would add them.
        const pulled = await tools.pullNamed(lastUser);
        const fromLibrary = pulled.length ? `Added ${pulled.join(" and ")} from your library. ` : "";
        const out = await tools.run("plan_remix", direct ? briefPlanArgs(lastUser) : { instruction: lastUser.slice(0, PLAN_INSTRUCTION_MAX) });
        reply = tools.startedJob
          ? `${fromLibrary}Started your ${tools.planned?.type === "image" ? "picture" : "video"} from your prompt${tools.planned?.continues ? `, continuing from the last frame of version ${tools.planned.continues}` : ""}. It appears on the canvas when ready.`
          : out.ok === false
            ? `I couldn't plan that: ${String(out.error ?? (out as { blocking?: string[] }).blocking?.join(" ") ?? "try again")}`
            : "";
      }
      actions.push(...tools.cards);
      changed = tools.changed;
      startedJob = tools.startedJob;
      if (!reply) reply = startedJob ? "Started — it appears on the canvas when ready." : actions.length ? "Ready — check the card below." : slow ? "That took too long to answer. Try again." : "Done.";
    } catch (error) {
      await refundCreditReservation(reservation.reservationId, "remix assistant failed");
      console.error("[remix/agent-chat] failed", { message: error instanceof Error ? error.message : String(error) });
      throw new ProjectError(502, `The assistant could not answer. Try again.${reservation.reservationId ? " Your credits were refunded." : ""}`);
    }
    await settleCreditReservation(reservation.reservationId);

    return {
      reply,
      actions,
      changed,
      job: startedJob,
      charged: reservation.reservationId ? cost : 0,
      sees: {
        referenceImages: attachedImages,
        result: contextVersion?.attached ?? "none",
        notSeen: contextRefs.filter((r) => !r.attached).length,
      },
    };
  } finally {
    busyUsers.delete(userId);
  }
}
