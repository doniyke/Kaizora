import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost } from "@/lib/credits";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { blueprintInputSchema, buildBlueprint, type BlueprintReference } from "@/lib/remix/blueprintRules";
import { estimateRemixCredits } from "@/lib/remix/billingRules";
import { candidateCount } from "@/lib/remix/candidateRules";
import { loadRetryBilling } from "@/lib/remix/billingSettings";
import { remixOutputActionKey } from "@/lib/remix/pricing";
import { longVideoPriceProblem } from "@/lib/remix/videoLengthRules";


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

  // Only the references the creator chose for this generation (the plan's `sources`, which the worker follows).
  const leftOut = new Set(parsedInput.data.excludeReferenceIds ?? []);
  const chosen = (refs || []).filter((r) => !leftOut.has(r.id));
  if (leftOut.size > 0 && chosen.length === 0) {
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
  // The price covers every version the request makes (images: two, best shown first).
  const candidates = candidateCount(built.blueprint.output);
  const estimate = { ...estimateRemixCredits(cost * candidates, settings), candidates };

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
