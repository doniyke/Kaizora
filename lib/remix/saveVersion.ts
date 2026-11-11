import { supabaseAdmin } from "@/lib/supabaseServer";
import { rememberKept } from "@/lib/remix/agentMemory";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { lookupRemixRights } from "@/lib/remix/rights";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { remixLineageFor } from "@/lib/remix/sourceAccess";
import { decideListing, type ListingReference } from "@/lib/remix/listingRules";
import { ensureCommercialLicense, rollbackSavedAsset } from "@/lib/remix/assetSave";
import { saveStemsToAsset } from "@/lib/remix/stems";
import { saveUpscalesToAsset } from "@/lib/remix/upscale";

/** Audio stems join the Library copy. Never fails the save: the count says what was copied, or null if it failed. */
async function withStems(mediaType: string, ownerId: string, versionId: string, assetId: string): Promise<number | null> {
  if (mediaType !== "audio") {
    // Image and video results bring their upscales instead (never failing the save).
    await saveUpscalesToAsset(ownerId, versionId, assetId).catch((error) =>
      console.error("[remix/save] upscales copy failed", { message: error instanceof Error ? error.message : String(error) }),
    );
    return 0;
  }
  try {
    return await saveStemsToAsset(ownerId, versionId, assetId);
  } catch (error) {
    console.error("[remix/save] stems copy failed", { message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * Saves a project version to the creator's library as a private remix asset,
 * with lineage, the Commercial lock and the remix link applied server-side.
 * Saving twice returns the same asset. Listing eligibility is decided here and
 * recorded on the asset (remix_data.listingBlocked / listingBlockReasons).
 */
export async function saveVersionToLibrary(userId: string, projectId: string, versionId: string) {
  const pid = assertUuid(projectId, "project id");
  const vid = assertUuid(versionId, "version id");

  const { data: project, error: projectError } = await supabaseAdmin
    .from("remix_projects")
    .select("*")
    .eq("id", pid)
    .maybeSingle();
  if (projectError) throw new Error(projectError.message);
  if (!project || project.owner_id !== userId) throw new ProjectError(404, "Project not found.");

  const { data: version, error: versionError } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, owner_id, output_path, media_type, label, saved_asset_id, validation, created_at")
    .eq("id", vid)
    .eq("project_id", pid)
    .maybeSingle();
  if (versionError) throw new Error(versionError.message);
  if (!version || version.owner_id !== userId) throw new ProjectError(404, "Version not found.");

  if (version.saved_asset_id) {
    const { data: existing } = await supabaseAdmin
      .from("assets")
      .select("id, remix_data")
      .eq("id", version.saved_asset_id)
      .maybeSingle();
    if (existing) {
      const data = (existing.remix_data || {}) as { listingBlocked?: boolean; listingBlockReasons?: string[]; stems?: unknown[] };
      // Stems split after an earlier save that missed them are added now.
      const stemsSaved = data.stems?.length ? data.stems.length : await withStems(version.media_type, userId, version.id, existing.id);
      return {
        assetId: existing.id,
        alreadySaved: true,
        listable: !data.listingBlocked,
        blockReasons: data.listingBlockReasons ?? [],
        stemsSaved,
      };
    }
  }

  // Re-check rights on every library reference at save time.
  const { data: refs, error: refsError } = await supabaseAdmin
    .from("remix_references")
    .select("id, role, position, ownership, source_asset_id")
    .eq("project_id", pid)
    .order("position", { ascending: true });
  if (refsError) throw new Error(refsError.message);

  const listingRefs: ListingReference[] = [];
  const assetInfo = new Map<string, { ownerId: string; originCreatorId: string | null; originLicense: string | null }>();
  for (const ref of refs || []) {
    let isOwner = false;
    let heldLicense: ListingReference["heldLicense"] = null;
    let assetOriginLicense: string | null = null;
    if (ref.source_asset_id) {
      const lookup = await lookupRemixRights(userId, ref.source_asset_id);
      if (!lookup.found || !lookup.rights.canRemix) {
        throw new ProjectError(403, "You no longer have remix rights to one of the references.");
      }
      isOwner = lookup.rights.isOwner;
      heldLicense = lookup.rights.heldLicense;
      assetOriginLicense = lookup.asset.origin_license;
      assetInfo.set(ref.source_asset_id, {
        ownerId: lookup.asset.owner_id,
        originCreatorId: lookup.asset.origin_creator_id,
        originLicense: lookup.asset.origin_license,
      });
    }
    listingRefs.push({
      position: ref.position,
      ownership: ref.ownership,
      sourceAssetId: ref.source_asset_id,
      isOwner,
      heldLicense,
      assetOriginLicense,
    });
  }

  const listing = decideListing(listingRefs);
  const parentInfo = listing.parentAssetId ? assetInfo.get(listing.parentAssetId) ?? null : null;
  const lineage = remixLineageFor({
    userId,
    source: parentInfo,
    isOwner: listing.parent?.isOwner ?? false,
    heldLicense: listing.parent?.heldLicense ?? null,
  });

  // A project whose listing is blocked still keeps a Commercial obligation
  // locked when one exists (the first Commercial reference is the parent).
  let storagePath: string | null = null;
  let assetId: string | null = null;
  try {
    const { data: blob, error: downloadError } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .download(version.output_path);
    if (downloadError || !blob) throw new Error("The version file could not be read.");

    const ext = (version.output_path.split(".").pop() || "png").toLowerCase();
    storagePath = `remixed/${userId}/${Date.now()}_${version.id}.${ext}`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from("assets")
      .upload(storagePath, Buffer.from(await blob.arrayBuffer()), { contentType: blob.type || "image/png" });
    if (uploadError) {
      storagePath = null;
      throw new Error(`Upload failed: ${uploadError.message}`);
    }

    const title = `${project.title}${version.label ? ` — ${version.label}` : ""} (Remix)`.slice(0, 200);
    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("assets")
      .insert({
        owner_id: userId,
        title,
        description: "Created in Kaizora Remix Canvas.",
        content_type: version.media_type,
        storage_path: storagePath,
        thumbnail_path: version.media_type === "image" ? storagePath : null,
        is_public: false,
        is_remix: true,
        remix_type: "ai_project",
        remix_data: {
          ...(listing.parentAssetId ? { originalAssetId: listing.parentAssetId } : {}),
          projectId: pid,
          versionId: version.id,
          // Decision Layer's suggested listing price (USD), when the project came from it. Never a charge.
          ...(project.decision_layer_pricing ? { decisionLayerPricing: project.decision_layer_pricing } : {}),
          references: (refs || []).map((r) => ({
            assetId: r.source_asset_id,
            role: r.role,
            ownership: r.ownership,
          })),
          checks: version.validation,
          listingBlocked: !listing.listable,
          listingBlockReasons: listing.blockReasons,
        },
        origin_creator_id: lineage.originCreatorId,
        origin_license: lineage.originLicense,
      })
      .select("id")
      .single();
    if (insertError || !inserted?.id) throw new Error(`Asset insert failed: ${insertError?.message}`);
    assetId = inserted.id;

    if (lineage.originLicense === "commercial") await ensureCommercialLicense(inserted.id);

    if (listing.parentAssetId) {
      const { error: relationError } = await supabaseAdmin.from("remix_relations").insert({
        original_asset_id: listing.parentAssetId,
        derived_asset_id: inserted.id,
      });
      if (relationError) throw new Error(`Remix relation failed: ${relationError.message}`);
    }

    const { error: linkError } = await supabaseAdmin
      .from("remix_versions")
      .update({ saved_asset_id: inserted.id })
      .eq("id", version.id);
    if (linkError) throw new Error(`Version link failed: ${linkError.message}`);

  } catch (error) {
    await rollbackSavedAsset(assetId, storagePath);
    throw error;
  }

  // After the save is complete, so a stems problem can't undo it.
  if (!assetId) throw new Error("Asset insert failed.");
  const stemsSaved = await withStems(version.media_type, userId, version.id, assetId);
  await rememberKept(version.id);
  return { assetId, alreadySaved: false, listable: listing.listable, blockReasons: listing.blockReasons, stemsSaved };
}
