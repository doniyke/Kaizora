import { supabaseAdmin } from "@/lib/supabaseServer";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { groupByAdFormat, type ShowcaseItem } from "@/lib/remix/adShowcaseRules";
import type { AdFormat } from "@/lib/remix/adFormatRules";

/** The creator's own latest versions per ad type, with short-lived preview links. Only their own work. */
export async function listAdShowcase(userId: string): Promise<Partial<Record<AdFormat, ShowcaseItem[]>>> {
  const { data: rows, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, media_type, output_path, blueprint_id")
    .eq("owner_id", userId)
    .not("output_path", "is", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const ids = [...new Set((rows ?? []).map((r) => r.blueprint_id).filter((x): x is string => Boolean(x)))];
  const formats = new Map<string, unknown>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error: bpError } = await supabaseAdmin.from("remix_blueprints").select("id, blueprint").in("id", ids.slice(i, i + 100));
    if (bpError) throw new Error(bpError.message);
    for (const b of data ?? []) formats.set(b.id, (b.blueprint as { adFormat?: unknown } | null)?.adFormat);
  }
  const grouped = groupByAdFormat(rows ?? [], (id) => formats.get(id));
  const out: Partial<Record<AdFormat, ShowcaseItem[]>> = {};
  for (const [format, list] of Object.entries(grouped) as [AdFormat, NonNullable<(typeof grouped)[AdFormat]>][]) {
    const items = await Promise.all(
      list.map(async (r) => {
        const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, r.output_path!).catch(() => null);
        return url ? { versionId: r.id, projectId: r.project_id, mediaType: r.media_type as "image" | "video", url } : null;
      }),
    );
    const ok = items.filter((x): x is ShowcaseItem => x !== null);
    if (ok.length) out[format] = ok;
  }
  return out;
}
