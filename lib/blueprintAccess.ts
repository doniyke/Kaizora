import { supabaseAdmin } from "@/lib/supabaseServer";
import type { Blueprint, BlueprintAccess } from "@/lib/blueprints";

/**
 * Server-side entitlement for a blueprint.
 *
 * Blueprint steps never leave the server without passing through here, because
 * `blueprint_steps` is closed to everyone but its creator under RLS.
 *
 *   included → unlocks with the parent asset / bundle purchase
 *   paid     → needs its own paid row in blueprint_purchases
 */
export async function resolveBlueprintAccess(
  blueprint: Pick<
    Blueprint,
    "id" | "creator_id" | "asset_id" | "bundle_id" | "access_mode"
  >,
  userId?: string | null,
): Promise<BlueprintAccess> {
  if (!userId) return "locked";
  if (blueprint.creator_id === userId) return "owner";

  if (blueprint.access_mode === "paid") {
    const { data: purchase } = await supabaseAdmin
      .from("blueprint_purchases")
      .select("id")
      .eq("blueprint_id", blueprint.id)
      .eq("buyer_id", userId)
      .eq("status", "paid")
      .maybeSingle();

    return purchase ? "unlocked" : "locked";
  }

  // Included: ownership of the parent listing carries the blueprint.
  if (blueprint.asset_id) {
    const { data: owned } = await supabaseAdmin
      .from("purchased_assets")
      .select("id")
      .eq("buyer_id", userId)
      .eq("asset_id", blueprint.asset_id)
      .maybeSingle();

    return owned ? "unlocked" : "locked";
  }

  if (blueprint.bundle_id) {
    const { data: bundlePurchase } = await supabaseAdmin
      .from("bundle_purchases")
      .select("id")
      .eq("bundle_id", blueprint.bundle_id)
      .eq("buyer_id", userId)
      .eq("status", "paid")
      .maybeSingle();

    if (bundlePurchase) return "unlocked";

    // Buying the bundle's assets one by one is the same outcome for the buyer,
    // so it grants the blueprint too — otherwise the cheapest path to a bundle
    // silently loses the part the card advertised.
    const { data: bundle } = await supabaseAdmin
      .from("bundles")
      .select("asset_ids")
      .eq("id", blueprint.bundle_id)
      .maybeSingle();

    const assetIds: string[] = bundle?.asset_ids || [];
    if (assetIds.length === 0) return "locked";

    const { data: owned } = await supabaseAdmin
      .from("purchased_assets")
      .select("asset_id")
      .eq("buyer_id", userId)
      .in("asset_id", assetIds);

    const ownedIds = new Set((owned || []).map((row) => row.asset_id));
    return assetIds.every((id) => ownedIds.has(id)) ? "unlocked" : "locked";
  }

  return "locked";
}

/** Resolves the bearer token on a request to a user id, or null. */
export async function userIdFromRequest(
  authHeader: string | null,
): Promise<string | null> {
  const token = authHeader?.replace("Bearer ", "");
  if (!token) return null;

  const { data } = await supabaseAdmin.auth.getUser(token);
  return data?.user?.id ?? null;
}

/**
 * The blueprint as the given viewer may see it. Locked viewers get the header
 * plus step titles — enough for a teaser, nothing that replaces buying it.
 */
export async function loadBlueprintForViewer(
  blueprintId: string,
  userId: string | null,
) {
  const { data: blueprint, error } = await supabaseAdmin
    .from("blueprints")
    .select("*")
    .eq("id", blueprintId)
    .maybeSingle();

  if (error || !blueprint) return null;

  const access = await resolveBlueprintAccess(blueprint as Blueprint, userId);

  if (!blueprint.is_published && access !== "owner") return null;

  const { data: steps } = await supabaseAdmin
    .from("blueprint_steps")
    .select("*")
    .eq("blueprint_id", blueprintId)
    .order("position", { ascending: true });

  const allSteps = steps || [];
  const visibleSteps =
    access === "locked"
      ? allSteps.map((step) => ({
          id: step.id,
          position: step.position,
          title: step.title,
          tool_name: step.tool_name,
        }))
      : allSteps;

  return {
    ...blueprint,
    // The file is the other half of the product — withhold its path until the
    // viewer is entitled, since the storage bucket is public.
    file_path: access === "locked" ? null : blueprint.file_path,
    access,
    step_count: allSteps.length,
    steps: visibleSteps,
  };
}
