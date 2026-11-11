import { supabaseAdmin } from "@/lib/supabaseServer";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { retentionDays } from "@/lib/remix/retentionRules";

const RUN_EVERY_MS = 60 * 60 * 1000;
const BATCH = 200;
let lastRun = 0;

/**
 * Deletes remix results older than the retention window that are not a saved
 * version. Runs at most once an hour per server process; safe to call often.
 */
export async function maybeRunOutputRetention(): Promise<{ deletedFiles: number; deletedVersions: number } | null> {
  if (Date.now() - lastRun < RUN_EVERY_MS) return null;
  lastRun = Date.now();

  const { data: setting } = await supabaseAdmin
    .from("platform_settings")
    .select("value_number")
    .eq("key", "remix_output_retention_days")
    .maybeSingle();
  const days = retentionDays(setting?.value_number);

  const { data, error } = await supabaseAdmin.rpc("remix_expired_outputs", {
    p_retention_days: days,
    p_limit: BATCH,
  });
  if (error) {
    console.error("[remix/retention] lookup failed", error.message);
    return null;
  }

  const rows = (data || []) as Array<{ path: string; version_id: string | null }>;
  if (rows.length === 0) return { deletedFiles: 0, deletedVersions: 0 };

  const { error: removeError } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .remove(rows.map((r) => r.path));
  if (removeError) {
    console.error("[remix/retention] file delete failed", removeError.message);
    return null;
  }

  // Only unsaved versions are removed (saved ones are never returned; double-checked here).
  const versionIds = rows.map((r) => r.version_id).filter((id): id is string => Boolean(id));
  let deletedVersions = 0;
  if (versionIds.length > 0) {
    const { data: deleted } = await supabaseAdmin
      .from("remix_versions")
      .delete()
      .in("id", versionIds)
      .is("saved_asset_id", null)
      .select("id");
    deletedVersions = deleted?.length ?? 0;
  }

  console.info("[remix/retention] cleaned", { days, deletedFiles: rows.length, deletedVersions });
  return { deletedFiles: rows.length, deletedVersions };
}
