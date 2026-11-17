// Campaign work made by the Remix Studio agent.
//
// The studio has one door for automated requests: receiveRemixRequest()
// (lib/remix/intake.ts, also POST /api/remix/intake). A campaign sends it the
// person's own assets and what the deliverable has to be; the studio agent
// plans, prices and starts by itself within the spend limit. This file is the
// campaign's side of that door:
//
//   1. startRemixRun     — send one deliverable to the studio, remember the run
//   2. syncRemixRun      — follow the studio job; when it's done, hand the
//                          result to the normal delivery flow (check agent →
//                          brand review), so nothing downstream is special
//   3. reviseRemixRun    — on an agent-made campaign, the brand's change
//                          request goes back to the agent
//
// Whose studio and credits: the hired creator's, or the brand's own on a
// campaign with no creator (production = 'agent'). The studio's project, job,
// version, rights checks and billing stay the studio's.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid } from "@/lib/agency/access";
import { agentChatReply } from "@/lib/remix/agentChat";
import { friendlyFailure } from "@/lib/remix/friendlyFailure";
import { receiveRemixRequest } from "@/lib/remix/intake";
import { INTAKE_MAX_SUBJECTS, intakeOutcome, type IntakeOutcome } from "@/lib/remix/intakeRules";
import { ProjectError } from "@/lib/remix/projects";
import { saveVersionToLibrary } from "@/lib/remix/saveVersion";
import { formatFor } from "@/lib/campaigns/catalog";
import {
  loadBrand,
  loadCampaign,
  type BrandRow,
  type CampaignRow,
  type DeliverableRow,
} from "@/lib/campaigns/data";
import { assertOpenForWork, loadDeliverable, submitAsset } from "@/lib/campaigns/deliveries";
import { AGENT_LABELS, brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import {
  approvalDetail,
  isBorrowedAsset,
  jobProgress,
  OPEN_RUN_STATUSES,
  productionOf,
  REMIX_INSTRUCTION_MAX,
  REMIX_MAX_ASSETS,
  REMIX_SPEND_CHOICES,
  REMIX_SPEND_DEFAULT,
  remixFormatProblem,
  remixInstruction,
  remixPrefs,
  revisionInstruction,
  runStatusForOutcome,
  spendLimitFrom,
  withElements,
  type InstructionElement,
  type RemixRunStatus,
} from "@/lib/campaigns/remixRules";

const RUNS = "campaign_remix_runs";

export interface RemixRunRow {
  id: string;
  campaign_id: string;
  deliverable_id: string;
  user_id: string;
  made_for: "creator" | "brand";
  remix_project_id: string;
  remix_job_id: string | null;
  remix_version_id: string | null;
  status: RemixRunStatus;
  detail: string | null;
  instruction: string;
  asset_ids: string[];
  spend_limit: number;
  auto_submit: boolean;
  revises_submission_id: string | null;
  submission_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Whose studio the campaign's work is made in, or null before anyone is working on it. */
function workerFor(campaign: CampaignRow): { userId: string; madeFor: "creator" | "brand" } | null {
  if (productionOf(campaign) === "agent") return { userId: campaign.owner_id, madeFor: "brand" };
  return campaign.creator_id ? { userId: campaign.creator_id, madeFor: "creator" } : null;
}

const agentLabel = (madeFor: "creator" | "brand") => (madeFor === "brand" ? AGENT_LABELS.studio : AGENT_LABELS.creatorAgent);
const linkFor = (run: Pick<RemixRunRow, "made_for" | "campaign_id">) =>
  run.made_for === "brand" ? brandLink(run.campaign_id) : creatorJobLink(run.campaign_id);

/** Studio errors a person can act on keep their words; the rest stay errors. */
async function askStudio<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ProjectError) {
      throw new CampaignActionError(
        error.status === 429 ? "The agent is still working on your last request. Try again in a minute." : error.message,
        error.status,
      );
    }
    throw error;
  }
}

interface StudioAnswer {
  projectId: string;
  jobId: string | null;
  outcome: IntakeOutcome;
  reply: string | null;
  cards: Array<{ credits?: number; auto?: { status?: string; note?: string } | null }>;
  skipped: number;
}

/** What the agent did with a message in a project: started a job, priced one, or only answered. */
async function askAgent(
  userId: string,
  projectId: string,
  message: string,
  options: { spendLimit: number; prefs: ReturnType<typeof remixPrefs>; versionId?: string | null },
): Promise<StudioAnswer> {
  const answer = await askStudio(() =>
    agentChatReply(userId, projectId, {
      messages: [{ role: "user", content: message }],
      autoSpendLimit: options.spendLimit,
      ...(options.versionId ? { versionId: options.versionId } : {}),
      ...(options.prefs ? { prefs: options.prefs } : {}),
    }),
  );
  const job = (answer.job as { id?: string } | null) ?? null;
  const waiting = answer.actions.filter((card) => card.auto?.status !== "started");
  return {
    projectId,
    jobId: job?.id ?? null,
    outcome: intakeOutcome(job, waiting),
    reply: answer.reply ?? null,
    cards: waiting,
    skipped: 0,
  };
}

async function recordRun(
  campaign: CampaignRow,
  deliverable: DeliverableRow,
  worker: { userId: string; madeFor: "creator" | "brand" },
  answer: StudioAnswer,
  fields: Pick<RemixRunRow, "instruction" | "asset_ids" | "spend_limit" | "auto_submit" | "revises_submission_id">,
): Promise<RemixRunRow> {
  const status = runStatusForOutcome(answer.outcome);
  const detail =
    status === "needs_approval"
      ? approvalDetail(answer.cards, fields.spend_limit)
      : status === "needs_input"
        ? (answer.reply ?? "").trim().slice(0, 600) || "The agent didn't start anything. Open the project in the Remix Studio to continue."
        : answer.skipped > 0
          ? `${answer.skipped} of your files couldn't be used; the agent is working from the rest.`
          : null;

  const { data, error } = await supabaseAdmin
    .from(RUNS)
    .insert({
      campaign_id: campaign.id,
      deliverable_id: deliverable.id,
      user_id: worker.userId,
      made_for: worker.madeFor,
      remix_project_id: answer.projectId,
      remix_job_id: answer.jobId,
      status,
      detail,
      ...fields,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Could not record the Remix Studio run: ${error?.message}`);

  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: agentLabel(worker.madeFor),
    kind: status === "working" ? "remix_started" : "remix_waiting",
    message:
      status === "working"
        ? `${fields.revises_submission_id ? "Making a new version of" : "Started making"} ${deliverable.title} in the Remix Studio.`
        : status === "needs_approval"
          ? `Priced ${deliverable.title}, and it needs approval before it starts.`
          : `Looked at ${deliverable.title} but didn't start anything yet.`,
    visibleTo: worker.madeFor,
    data: { deliverable_id: deliverable.id, run_id: data.id },
  });
  return data as RemixRunRow;
}

/** Saved elements picked from the Elements library (the studio checks they are the person's own). */
function subjectIdsFrom(raw: unknown): string[] {
  const ids = Array.from(new Set((Array.isArray(raw) ? raw : []).filter((id): id is string => isUuid(id)).map((id) => id.toLowerCase())));
  if (ids.length > INTAKE_MAX_SUBJECTS) throw new CampaignActionError(`Pick up to ${INTAKE_MAX_SUBJECTS} saved elements.`);
  return ids;
}

/** The person's own assets, in the order they picked them. Anything borrowed or missing is refused before the studio is asked. */
async function ownAssetIds(userId: string, raw: unknown, elements = 0): Promise<string[]> {
  const ids = Array.from(new Set((Array.isArray(raw) ? raw : []).filter((id): id is string => isUuid(id)).map((id) => id.toLowerCase())));
  if (ids.length === 0 && elements > 0) return ids;
  if (ids.length === 0) throw new CampaignActionError("Pick at least one of your files or saved elements for the agent to work from.");
  if (ids.length > REMIX_MAX_ASSETS) throw new CampaignActionError(`Pick up to ${REMIX_MAX_ASSETS} assets.`);

  const { data } = await supabaseAdmin
    .from("assets")
    .select("id, owner_id, content_type, storage_path, origin_creator_id, root_creator_id, upstream_royalty_required")
    .in("id", ids);
  const byId = new Map((data ?? []).map((asset) => [String(asset.id).toLowerCase(), asset]));
  for (const id of ids) {
    const asset = byId.get(id);
    if (!asset || asset.owner_id !== userId || !asset.storage_path) throw new CampaignActionError("Pick from your own assets.", 404);
    if (!["image", "video", "audio"].includes(String(asset.content_type))) {
      throw new CampaignActionError("The agent works from photos, videos and audio.");
    }
    // The result has to be the maker's own to deliver, so its sources have to be too.
    if (isBorrowedAsset(asset, userId)) {
      throw new CampaignActionError("One of these is built on another creator's work, so campaign work can't be made from it.");
    }
  }
  return ids;
}

function defaultInstruction(campaign: CampaignRow, brand: BrandRow | null, deliverable: DeliverableRow, elements: InstructionElement[] = []): string {
  return remixInstruction({
    campaignName: campaign.name,
    brandName: brand?.name ?? null,
    product: campaign.product,
    brief: campaign.brief,
    deliverable,
    elements,
  });
}

/**
 * The saved elements picked for a piece, named, with what their pictures show: face, hair, clothes
 * and accessories (from each picture's analysis), so the agent keeps them in every shot.
 */
async function pickedElements(userId: string, subjectIds: string[]): Promise<InstructionElement[]> {
  if (subjectIds.length === 0) return [];
  const { data, error } = await supabaseAdmin.from("remix_saved_subjects").select("id, name, kind, files").eq("owner_id", userId).in("id", subjectIds);
  if (error) {
    console.error("[campaigns/remix] could not read the picked elements", error.message);
    return [];
  }
  const byId = new Map((data ?? []).map((row) => [row.id as string, row]));
  return subjectIds.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    type Dna = { subject?: string; identity?: { face?: string; hair?: string; build?: string }; wardrobe?: string[]; accessories?: string[] };
    const dnas = ((row.files as Array<{ dna?: Dna | null }> | null) ?? []).map((file) => file.dna ?? {});
    // The picture that shows the most of the outfit leads (a sheet or a close-up shows less).
    const best = [...dnas].sort((a, b) => (b.wardrobe?.length ?? 0) - (a.wardrobe?.length ?? 0))[0] ?? {};
    return [{
      name: String(row.name),
      kind: String(row.kind),
      face: best.identity?.face || undefined,
      hair: best.identity?.hair || undefined,
      build: best.identity?.build || undefined,
      wardrobe: best.wardrobe?.length ? best.wardrobe : undefined,
      accessories: best.accessories?.length ? best.accessories : undefined,
      subject: best.subject || undefined,
    }];
  });
}

function formatProblem(deliverable: DeliverableRow): string | null {
  const format = formatFor(deliverable.format);
  return remixFormatProblem(format ?? { label: deliverable.title, modality: deliverable.modality, minSeconds: deliverable.min_seconds });
}

/**
 * Send one deliverable to the Remix Studio agent. Runs inside the request:
 * the studio reads the files and plans before it answers, which can take a
 * minute or two.
 */
export async function startRemixRun(
  campaign: CampaignRow,
  userId: string,
  input: { deliverableId: string; assetIds: unknown; subjectIds?: unknown; instruction: string | null; spendLimit: unknown; autoSubmit: boolean },
): Promise<RemixRunRow> {
  const worker = workerFor(campaign);
  if (!worker || worker.userId !== userId) throw new CampaignActionError("This campaign's work isn't yours to make.", 403);
  const deliverable = await loadDeliverable(campaign.id, input.deliverableId);
  assertOpenForWork(campaign, deliverable);
  const problem = formatProblem(deliverable);
  if (problem) throw new CampaignActionError(problem);

  const { data: open, error: openError } = await supabaseAdmin
    .from(RUNS)
    .select("id, status")
    .eq("deliverable_id", deliverable.id)
    .neq("status", "submitted");
  if (openError) throw new Error(`Could not read the Remix Studio runs: ${openError.message}`);
  if ((open ?? []).some((run) => run.status === "working")) {
    throw new CampaignActionError("The agent is already making this one. Wait for it to finish.", 409);
  }

  const subjectIds = subjectIdsFrom(input.subjectIds);
  const assetIds = await ownAssetIds(userId, input.assetIds, subjectIds.length);
  const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
  // The picked elements by name, with the look and clothes to keep (Charles 2026-11-16).
  const elements = await pickedElements(userId, subjectIds);
  const own = input.instruction?.trim().slice(0, REMIX_INSTRUCTION_MAX);
  const instruction = own ? withElements(own, elements) : defaultInstruction(campaign, brand, deliverable, elements);
  const spendLimit = spendLimitFrom(input.spendLimit);
  const prefs = remixPrefs(deliverable);

  const received = await askStudio(() =>
    receiveRemixRequest(userId, {
      origin: "campaign",
      ...(assetIds.length ? { assetIds } : {}),
      ...(subjectIds.length ? { subjectIds } : {}),
      instruction,
      title: `${campaign.name} · ${deliverable.title}`.slice(0, 200),
      autoSpendLimit: spendLimit,
      ...(prefs ? { prefs } : {}),
    }),
  );
  const projectId = String((received.project as { id: string }).id);
  const job = (received.job as { id?: string } | null) ?? null;

  // The studio answers a request it saw in the last ten minutes with the first
  // project and starts nothing. Sent again on purpose (a higher limit, credits
  // topped up), the request continues in that project instead.
  const answer: StudioAnswer =
    received.repeated && !job
      ? await askAgent(userId, projectId, instruction, { spendLimit, prefs })
      : {
          projectId,
          jobId: job?.id ?? null,
          outcome: received.outcome,
          reply: received.reply ?? null,
          cards: received.needsApproval,
          skipped: "skipped" in received ? received.skipped.length : 0,
        };

  // One current run per deliverable: earlier ones that never reached the brand make way.
  const stale = (open ?? []).map((run) => run.id);
  if (stale.length > 0) await supabaseAdmin.from(RUNS).delete().in("id", stale);

  const run = await recordRun(campaign, deliverable, worker, answer, {
    instruction,
    asset_ids: assetIds,
    spend_limit: spendLimit,
    // On an agent-made campaign the brand's review is the checkpoint, so results always go to it.
    auto_submit: worker.madeFor === "brand" ? true : input.autoSubmit,
    revises_submission_id: null,
  });
  console.info("[campaigns/remix] sent to the studio", { campaignId: campaign.id, deliverableId: deliverable.id, runId: run.id, outcome: answer.outcome });
  return run;
}

/**
 * The brand asked for changes to a version the agent made: the agent gets the
 * notes with that version selected and makes a new one, within the same limit.
 * Null when that version didn't come from a studio run.
 */
export async function reviseRemixRun(campaign: CampaignRow, submissionId: string, notes: string): Promise<RemixRunRow | null> {
  const worker = workerFor(campaign);
  if (!worker || worker.madeFor !== "brand") return null;
  const { data: prior } = await supabaseAdmin.from(RUNS).select("*").eq("submission_id", submissionId).maybeSingle();
  if (!prior) return null;
  const earlier = prior as RemixRunRow;
  const deliverable = await loadDeliverable(campaign.id, earlier.deliverable_id);

  const instruction = revisionInstruction(deliverable.title, notes);
  const answer = await askAgent(worker.userId, earlier.remix_project_id, instruction, {
    spendLimit: earlier.spend_limit,
    prefs: remixPrefs(deliverable),
    versionId: earlier.remix_version_id,
  });
  return recordRun(campaign, deliverable, worker, answer, {
    instruction,
    asset_ids: earlier.asset_ids,
    spend_limit: earlier.spend_limit,
    auto_submit: true,
    revises_submission_id: submissionId,
  });
}

/** Change a run only if it is still where the caller saw it (the page and the scheduler both follow runs). */
async function moveRun(run: RemixRunRow, patch: Partial<RemixRunRow>): Promise<RemixRunRow | null> {
  const { data, error } = await supabaseAdmin
    .from(RUNS)
    .update(patch)
    .eq("id", run.id)
    .eq("status", run.status)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`Could not update the Remix Studio run: ${error.message}`);
  return (data as RemixRunRow | null) ?? null;
}

/**
 * Hand a finished result to the delivery flow: saved to the maker's vault as
 * a private asset (the studio's own save, with its rights checks), then sent
 * for the deliverable like anything else made on KAIZORA.
 */
async function submitRun(campaign: CampaignRow, run: RemixRunRow): Promise<RemixRunRow> {
  if (!run.remix_version_id) return run;
  try {
    const saved = await saveVersionToLibrary(run.user_id, run.remix_project_id, run.remix_version_id);
    const submission = await submitAsset(
      campaign,
      run.user_id,
      { deliverableId: run.deliverable_id, assetId: saved.assetId, note: null },
      { madeBy: agentLabel(run.made_for) },
    );
    return (await moveRun(run, { status: "submitted", submission_id: submission.id, detail: null })) ?? run;
  } catch (error) {
    // The result stays in their studio, and the run stays "ready": they can fix what's in the way and send it by hand.
    const known = error instanceof CampaignActionError || error instanceof ProjectError;
    if (!known) console.error("[campaigns/remix] sending the result failed", run.id, error);
    const reason = known ? (error as Error).message : "It couldn't be sent automatically.";
    return (await moveRun(run, { auto_submit: false, detail: `Not sent yet: ${reason}` })) ?? run;
  }
}

/** The studio job a run is waiting on: the newest in its project that is this run's. */
async function jobFor(run: RemixRunRow) {
  const columns = "id, status, status_detail, error, created_at";
  const { data: newest } = await supabaseAdmin
    .from("remix_jobs")
    .select(columns)
    .eq("project_id", run.remix_project_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // A project reused for a second try still holds the first try's jobs.
  if (newest && (newest.id === run.remix_job_id || Date.parse(newest.created_at) > Date.parse(run.created_at))) return newest;
  if (!run.remix_job_id) return null;
  const { data: tracked } = await supabaseAdmin.from("remix_jobs").select(columns).eq("id", run.remix_job_id).maybeSingle();
  return tracked ?? null;
}

/** Bring a run up to date with the studio. Safe to call from the page and the scheduler at once. */
export async function syncRemixRun(campaign: CampaignRow, run: RemixRunRow, options: { quiet?: boolean } = {}): Promise<RemixRunRow> {
  if (!OPEN_RUN_STATUSES.includes(run.status)) return run;
  const job = await jobFor(run);
  if (!job) return run;

  const progress = jobProgress(job.status);
  if (progress === "working") {
    const detail = (job.status_detail as string | null) ?? null;
    if (run.status === "working" && run.remix_job_id === job.id && run.detail === detail) return run;
    return (await moveRun(run, { status: "working", remix_job_id: job.id, detail })) ?? run;
  }

  const { data: deliverable } = await supabaseAdmin.from("campaign_deliverables").select("title").eq("id", run.deliverable_id).maybeSingle();
  const title = (deliverable?.title as string | undefined) ?? "the deliverable";

  if (progress === "failed") {
    const failed = await moveRun(run, {
      status: "failed",
      remix_job_id: job.id,
      detail: `${friendlyFailure(job.error as string | null)} The studio returns the credits of a job that fails.`,
    });
    if (failed && !options.quiet) {
      await notify({
        userId: run.user_id,
        campaignId: run.campaign_id,
        title: `The agent couldn't make ${title}`,
        body: `${failed.detail} Send it again, or change the request.`,
        link: linkFor(run),
      });
    }
    return failed ?? run;
  }

  // Every try is a version; the studio saves the best one last.
  const { data: version } = await supabaseAdmin
    .from("remix_versions")
    .select("id")
    .eq("job_id", job.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!version) {
    return (await moveRun(run, { status: "failed", remix_job_id: job.id, detail: "The studio finished without a result. Send it again." })) ?? run;
  }

  // Only the caller that makes this move sends the result on.
  const ready = await moveRun(run, { status: "ready", remix_job_id: job.id, remix_version_id: version.id as string, detail: null });
  if (!ready) return run;
  if (ready.auto_submit) return submitRun(campaign, ready);
  if (!options.quiet) {
    await notify({
      userId: run.user_id,
      campaignId: run.campaign_id,
      title: `${title} is ready to look at`,
      body: "Your agent finished it in the Remix Studio. Look at it, then send it to the brand.",
      link: linkFor(run),
    });
  }
  return ready;
}

/** The maker sends a finished result themselves (they chose to look first, or sending it automatically didn't work). */
export async function submitRemixRun(campaign: CampaignRow, userId: string, runId: string): Promise<RemixRunRow> {
  const { data } = await supabaseAdmin.from(RUNS).select("*").eq("id", runId).eq("campaign_id", campaign.id).eq("user_id", userId).maybeSingle();
  const run = data as RemixRunRow | null;
  if (!run) throw new CampaignActionError("That result isn't here anymore.", 404);
  if (run.status !== "ready") throw new CampaignActionError("There's no finished result to send yet.");

  // Whatever they refined in the studio since counts: the project's newest version goes.
  const { data: newest } = await supabaseAdmin
    .from("remix_versions")
    .select("id")
    .eq("project_id", run.remix_project_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const current = { ...run, remix_version_id: (newest?.id as string | undefined) ?? run.remix_version_id };
  const sent = await submitRun(campaign, current);
  if (sent.status !== "submitted") throw new CampaignActionError(sent.detail?.replace(/^Not sent yet: /, "") ?? "It couldn't be sent. Try again.");
  if (current.remix_version_id !== run.remix_version_id) {
    await supabaseAdmin.from(RUNS).update({ remix_version_id: current.remix_version_id }).eq("id", run.id);
  }
  return sent;
}

export interface RemixRunView {
  id: string;
  deliverable_id: string;
  status: RemixRunStatus;
  detail: string | null;
  spend_limit: number;
  asset_ids: string[];
  auto_submit: boolean;
  revision: boolean;
  studio_url: string;
  created_at: string;
}

export interface RemixWorkView {
  /** False until 20261118_campaign_remix_runs.sql is run: the pages then leave the agent out. */
  available: boolean;
  /** The studio's own limits, so the page offers what the studio accepts. */
  spend_choices: readonly number[];
  spend_default: number;
  max_assets: number;
  /** The newest run per deliverable. */
  runs: RemixRunView[];
  /** Per deliverable: what the agent would be asked, or why it can't make it. */
  deliverables: Array<{ deliverable_id: string; problem: string | null; instruction: string }>;
  /**
   * A run moved while this view was made (a finished result went to delivery): the caller reads its
   * deliverables again, or the page shows them as they were and stops following (Charles 2026-11-16:
   * "I have to refresh for it to render to the campaigns").
   */
  moved?: boolean;
}

/**
 * What the maker sees of the agent's work on a campaign, brought up to date
 * first — so a page that is open while the agent works doesn't wait for the
 * scheduler's next minute.
 */
export async function remixWorkView(campaign: CampaignRow, userId: string, brand: BrandRow | null, deliverables: DeliverableRow[]): Promise<RemixWorkView> {
  const { data, error } = await supabaseAdmin
    .from(RUNS)
    .select("*")
    .eq("campaign_id", campaign.id)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    console.error("[campaigns/remix] runs not readable (is 20261118_campaign_remix_runs.sql run?)", error.message);
    return { available: false, ...STUDIO_LIMITS, runs: [], deliverables: [] };
  }

  const latest = new Map<string, RemixRunRow>();
  for (const row of (data ?? []) as RemixRunRow[]) {
    if (!latest.has(row.deliverable_id)) latest.set(row.deliverable_id, row);
  }
  const runs: RemixRunRow[] = [];
  let moved = false;
  for (const run of latest.values()) {
    // The person is looking at the page, so no notification about what they can see.
    const synced = await syncRemixRun(campaign, run, { quiet: true }).catch((syncError) => {
      console.error("[campaigns/remix] sync failed", run.id, syncError);
      return run;
    });
    if (synced.status !== run.status) moved = true;
    runs.push(synced);
  }

  return {
    available: true,
    moved,
    ...STUDIO_LIMITS,
    runs: runs.map((run) => ({
      id: run.id,
      deliverable_id: run.deliverable_id,
      status: run.status,
      detail: run.detail,
      spend_limit: run.spend_limit,
      asset_ids: run.asset_ids,
      auto_submit: run.auto_submit,
      revision: Boolean(run.revises_submission_id),
      studio_url: `/remix/studio/${run.remix_project_id}`,
      created_at: run.created_at,
    })),
    deliverables: deliverables.map((deliverable) => ({
      deliverable_id: deliverable.id,
      problem: formatProblem(deliverable),
      instruction: defaultInstruction(campaign, brand, deliverable),
    })),
  };
}

const STUDIO_LIMITS = { spend_choices: REMIX_SPEND_CHOICES, spend_default: REMIX_SPEND_DEFAULT, max_assets: REMIX_MAX_ASSETS };

const DAY = 86_400_000;

/** The scheduler's pass: follow every open run, so work arrives even when nobody has the page open. */
export async function sweepRemixRuns(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from(RUNS)
    .select("*")
    .in("status", OPEN_RUN_STATUSES)
    .gte("updated_at", new Date(Date.now() - 3 * DAY).toISOString())
    .order("created_at", { ascending: false })
    .limit(60);
  // Before the migration there is nothing to follow.
  if (error) return 0;

  let moved = 0;
  const campaigns = new Map<string, CampaignRow | null>();
  for (const run of (data ?? []) as RemixRunRow[]) {
    try {
      if (!campaigns.has(run.campaign_id)) campaigns.set(run.campaign_id, await loadCampaign(run.campaign_id));
      const campaign = campaigns.get(run.campaign_id);
      if (!campaign || campaign.status !== "in_production") {
        await moveRun(run, { status: "failed", detail: "The campaign is no longer in production. The result, if there is one, is in your Remix Studio." });
        moved += 1;
        continue;
      }
      const after = await syncRemixRun(campaign, run);
      if (after.status !== run.status) moved += 1;
    } catch (sweepError) {
      console.error("[campaigns/remix] sweep failed for run", run.id, sweepError);
    }
  }
  return moved;
}

let tableReady = false;

/** Whether 20261118_campaign_remix_runs.sql has been run (so the pages can offer the agent). */
export async function remixAvailable(): Promise<boolean> {
  if (tableReady) return true;
  const { error } = await supabaseAdmin.from(RUNS).select("id", { head: true, count: "exact" }).limit(1);
  tableReady = !error;
  return tableReady;
}
