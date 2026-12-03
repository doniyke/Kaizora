import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost } from "@/lib/credits";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { blueprintInputSchema, buildBlueprint, type BlueprintReference } from "@/lib/remix/blueprintRules";
import { estimateRemixCredits } from "@/lib/remix/billingRules";
import { candidateCount } from "@/lib/remix/candidateRules";
import { loadRetryBilling } from "@/lib/remix/billingSettings";
import { remixOutputActionKey } from "@/lib/remix/pricing";
import { longVideoPriceProblem } from "@/lib/remix/videoLengthRules";
import { referenceVideoActionKey, referenceVideoNote, referenceVideoSeconds } from "@/lib/remix/referenceVideoPricing";


/**
 * Validates the creator's Keep / Change / Add input, builds the blueprint
 * from the project's references, prices it under the current retry rules and
 * stores it. Blocking conflicts are returned instead of a blueprint.
 */
export async function createBlueprint(userId: string, projectId: string, rawInput: unknown) {
  const id = assertUuid(projectId, "project id");
  const { data: project, error: projectError } = await supabaseAdmin
    .from("remix_projects")
    .select("id, owner_id")
    .eq("id", id)
    .maybeSingle();
  if (projectError) throw new Error(projectError.message);
  if (!project || project.owner_id !== userId) throw new ProjectError(404, "Project not found.");

  const parsedInput = blueprintInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    const issue = parsedInput.error.issues[0];
    throw new ProjectError(400, `Invalid ${issue?.path.join(".") || "input"}: ${issue?.message || "invalid"}`);
  }

  const { data: refs, error: refsError } = await supabaseAdmin
    .from("remix_references")
    // voice_consent: a voice reference is usable only with consent, so the check needs it (was missing: every voice was blocked).
    .select("id, role, position, media_type, duration_seconds, dna_status, dna, voice_consent")
    .eq("project_id", id)
    .order("position", { ascending: true });
  if (refsError) throw new Error(refsError.message);

  // The clip to continue from: a video of this project.
  const continueId = parsedInput.data.output.type === "video" ? parsedInput.data.continueFromVersionId : undefined;
  if (continueId) {
    const { data: source, error: sourceError } = await supabaseAdmin
      .from("remix_versions")
      .select("id, project_id, owner_id, media_type")
      .eq("id", continueId)
      .maybeSingle();
    if (sourceError) throw new Error(sourceError.message);
    if (!source || source.owner_id !== userId || source.project_id !== id) throw new ProjectError(404, "The clip to continue from isn't in this project.");
    if (source.media_type !== "video") throw new ProjectError(400, "Only a video can be continued.");
  }

  // Only the references the creator chose for this generation (the plan's `sources`, which the worker follows).
  const leftOut = new Set(parsedInput.data.excludeReferenceIds ?? []);
  // A clip that continues a video starts from that video, not from the project's source clips (nor their price).
  const chosen = (refs || []).filter((r) => !leftOut.has(r.id) && !(continueId && r.media_type === "video"));
  if (leftOut.size > 0 && chosen.length === 0 && !continueId) {
    return { ok: false as const, conflicts: [{ code: "no_references_chosen", severity: "blocking" as const, message: "Every element is left out of this generation. Tap the eye on at least one to use it." }] };
  }
  const built = buildBlueprint(parsedInput.data, chosen as BlueprintReference[]);
  if (!built.ok) return { ok: false as const, conflicts: built.conflicts };

  // Priced per output resolution (superadmin-editable rows in credit_action_costs).
  const actionKey = remixOutputActionKey(built.blueprint.output);
  const cost = await getActionCost(actionKey);
  // Long videos (20–30 s) are offered only once priced: 0 means "not offered yet", never free.
  const longVideoRefusal = longVideoPriceProblem(built.blueprint.output, cost);
  if (longVideoRefusal) return { ok: false as const, conflicts: [longVideoRefusal] };
  // No automatic retries (Charles 2026-11-13): one paid generation per request. The result comes
  // back with its fidelity score, and the creator decides whether to pay for another try ("Fix" or
  // Generate again). Automatic retries made fal bill several renders for one paid request.
  const settings = { ...(await loadRetryBilling()), maxRetries: 0 };
  // Reference videos sent with a new video are billed by fal too (input + output): their seconds
  // are priced per quality, and the plan says so (referenceVideoPricing.ts).
  const planned = new Set(built.blueprint.sources.map((s) => s.referenceId));
  const sent = chosen
    .filter((r) => planned.has(r.id))
    .map((r) => ({ role: r.role, media: r.media_type, position: r.position, durationSeconds: r.duration_seconds }));
  const referenceVideoSecs = referenceVideoSeconds(built.blueprint, sent);
  const videoQuality = built.blueprint.output.type === "video" ? built.blueprint.output.quality : undefined;
  const referenceVideoCredits = referenceVideoSecs
    ? Math.ceil(referenceVideoSecs * (await getActionCost(referenceVideoActionKey(videoQuality))))
    : 0;
  if (referenceVideoCredits > 0) {
    const videos = sent.filter((r) => r.media === "video").length;
    built.blueprint.conflicts = [
      ...built.blueprint.conflicts,
      { code: "reference_video_seconds", severity: "warning", message: referenceVideoNote(referenceVideoSecs, referenceVideoCredits, videos) },
    ];
  }
  // The price covers every version the request makes (images: two, best shown first).
  const candidates = candidateCount(built.blueprint.output);
  const estimate = {
    ...estimateRemixCredits((cost + referenceVideoCredits) * candidates, settings),
    candidates,
    referenceVideoSeconds: referenceVideoSecs,
    referenceVideoCredits,
  };

  const { data: row, error } = await supabaseAdmin
    .from("remix_blueprints")
    .insert({
      project_id: id,
      owner_id: userId,
      blueprint: built.blueprint,
      estimated_credits: estimate.reservedCredits,
      billing_snapshot: { ...estimate, actionKey },
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  return { ok: true as const, blueprint: row, estimate };
}
