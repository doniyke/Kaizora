import { supabaseAdmin } from "@/lib/supabaseServer";
import { ProjectError, addReference, createProject } from "@/lib/remix/projects";
import { agentChatReply } from "@/lib/remix/agentChat";
import { addSubjectToProject } from "@/lib/remix/savedSubjects";
import {
  INTAKE_REPEAT_WINDOW_MS,
  intakeMessage,
  intakeOutcome,
  intakeProjectSource,
  intakeSchema,
  intakeSpendLimit,
  uniqueAssetIds,
  type IntakeInput,
} from "@/lib/remix/intakeRules";

const ACTIVE = ["queued", "running", "checking", "correcting"];

async function activeJob(projectId: string) {
  const { data } = await supabaseAdmin
    .from("remix_jobs")
    .select("id, status, status_detail, reserved_credits, created_at")
    .eq("project_id", projectId)
    .in("status", ACTIVE)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

/** The project an identical request made a moment ago (a double send must not pay twice). */
async function repeatedProject(userId: string, input: IntakeInput, message: string, firstAssetId: string | null) {
  let query = supabaseAdmin
    .from("remix_projects")
    .select("*")
    .eq("owner_id", userId)
    .eq("source", intakeProjectSource(input))
    .eq("initial_instruction", message)
    .gte("created_at", new Date(Date.now() - INTAKE_REPEAT_WINDOW_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  if (firstAssetId) query = query.eq("source_asset_id", firstAssetId);
  const { data } = await query.maybeSingle();
  return data ?? null;
}

const links = (projectId: string, jobId: string | null) => ({
  studioUrl: `/remix/studio/${projectId}`,
  statusUrl: jobId ? `/api/remix/jobs/${jobId}` : `/api/remix/projects/${projectId}`,
});

/**
 * One automated request into the Remix Studio, for a campaign, the Decision
 * Layer, or the agent of a creator who just bought an asset. It opens a
 * project with the files, lets the Kaizora Agent read them and plan, and the
 * agent starts the work by itself when the price is within the spend limit
 * (and the balance); otherwise the price comes back to be approved.
 *
 * `userId` is the creator the work (and the credits) belong to: the caller
 * must have verified it. Rights are checked for every asset as in the studio.
 * Call it inside a request (the first worker run is scheduled after the response).
 */
export async function receiveRemixRequest(userId: string, raw: unknown) {
  const parsed = intakeSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, parsed.error.issues[0]?.message || "Invalid request.");
  const input = parsed.data;
  const message = intakeMessage(input);
  const assetIds = input.assetIds ? uniqueAssetIds(input.assetIds) : [];

  const repeat = await repeatedProject(userId, input, message, assetIds[0] ?? null);
  if (repeat) {
    const job = await activeJob(repeat.id);
    return { repeated: true, outcome: job ? ("started" as const) : ("no_action" as const), project: repeat, job, reply: null, needsApproval: [], ...links(repeat.id, job?.id ?? null) };
  }

  const created = input.decisionLayer
    ? await createProject(userId, { source: "decision_layer", title: input.title, rightsConfirmed: true, decisionLayer: input.decisionLayer })
    : assetIds.length
      ? await createProject(userId, { source: "library", sourceAssetId: assetIds[0], title: input.title })
      : await createProject(userId, { source: "upload", title: input.title });
  const project = created.project;

  // Further assets; one that can't be used (no rights, wrong type) is reported, not fatal.
  const skipped: Array<{ assetId: string | null; reason: string }> = created.skipped.map((s) => ({ assetId: null, reason: s.reason }));
  for (const assetId of assetIds.slice(1)) {
    try {
      await addReference(userId, project.id, { assetId });
    } catch (error) {
      skipped.push({ assetId, reason: error instanceof Error ? error.message : "Could not be added." });
    }
  }

  // Saved elements, before the agent plans: every picture of each (the sheet and angles keep it consistent).
  for (const subjectId of Array.from(new Set((input.subjectIds ?? []).map((id) => id.toLowerCase())))) {
    try {
      await addSubjectToProject(userId, project.id, subjectId);
    } catch (error) {
      skipped.push({ assetId: null, reason: error instanceof Error ? error.message : "A saved element could not be added." });
    }
  }

  // Kept on the project: the studio shows it, and a repeated request finds it.
  if (project.initial_instruction !== message) {
    await supabaseAdmin.from("remix_projects").update({ initial_instruction: message }).eq("id", project.id);
    project.initial_instruction = message;
  }
  console.info("[remix/intake] received", { origin: input.origin, projectId: project.id, assets: assetIds.length, elements: input.subjectIds?.length ?? 0, decisionLayer: Boolean(input.decisionLayer) });

  // The agent analyses the files itself (free), plans, prices, and starts within the limit.
  const answer = await agentChatReply(userId, project.id, {
    messages: [{ role: "user", content: message }],
    autoSpendLimit: intakeSpendLimit(input),
    ...(input.quality ? { quality: input.quality } : {}),
    ...(input.prefs ? { prefs: input.prefs } : {}),
  });
  const job = (answer.job as { id?: string } | null) ?? null;
  const waiting = answer.actions.filter((a) => a.auto?.status !== "started");
  return {
    repeated: false,
    outcome: intakeOutcome(job, waiting),
    project,
    job,
    reply: answer.reply,
    /** Prices above the limit (or the balance): confirm with POST /api/remix/projects/<id>/agent/confirm. */
    needsApproval: waiting,
    skipped,
    ...links(project.id, job?.id ?? null),
  };
}
