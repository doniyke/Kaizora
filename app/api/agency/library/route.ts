import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { searchLibrary } from "@/lib/agency/library";
import { searchClientFilter } from "@/lib/agency/clientScopeRules";
import { supabaseAdmin } from "@/lib/supabaseServer";

const REVIEW = new Set(["in_review", "changes_requested", "approved", "none"]);

function numberParam(value: string | null): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * GET /api/agency/library
 *
 * q, modality, content_type, tag, rights (any|none|<flag>), folder,
 * min_score, max_score, health, listing, status, import, visibility
 * (private|listable), client, campaign (a name, or __unassigned__), format
 * (motion|still|audio|9:16|16:9|1:1|4:5|4k|1080p…), sort (newest|score|name),
 * limit, offset.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const params = new URL(req.url).searchParams;
  const sort = params.get("sort");
  const importId = params.get("import");
  const visibility = params.get("visibility");
  // Someone limited to some clients: only those clients' files (a client outside them finds nothing).
  const scoped = searchClientFilter(auth.actor.clientScope, params.get("client"));
  if (!scoped.ok) return NextResponse.json({ assets: [], total: 0, limit: 0, offset: 0 });
  const review = params.get("review");

  try {
    const result = await searchLibrary(auth.userId, {
      q: params.get("q"),
      modality: params.get("modality"),
      contentType: params.get("content_type"),
      tag: params.get("tag"),
      rightsFlag: params.get("rights"),
      folder: params.get("folder"),
      minScore: numberParam(params.get("min_score")),
      maxScore: numberParam(params.get("max_score")),
      health: params.get("health"),
      listingStatus: params.get("listing"),
      status: params.get("status"),
      importId: isUuid(importId) ? importId : null,
      visibility: visibility === "private" || visibility === "listable" ? visibility : null,
      client: scoped.client ?? (auth.actor.clientScope.limited ? null : params.get("client")),
      clients: scoped.clients ?? null,
      review: review && REVIEW.has(review) ? review : null,
      campaign: params.get("campaign"),
      format: params.get("format"),
      sort: sort === "score" || sort === "name" ? sort : "newest",
      limit: numberParam(params.get("limit")),
      offset: numberParam(params.get("offset")),
    });
    // Approval status of each file (20261130); left out if that update isn't run yet.
    const assets = result.assets as unknown as Array<{ id: string; review_status?: string }>;
    const ids = assets.map((a) => a.id);
    if (ids.length) {
      const { data } = await supabaseAdmin.from("library_assets").select("id, review_status").in("id", ids).eq("owner_id", auth.userId);
      const status = new Map((data ?? []).map((r) => [r.id as string, r.review_status as string]));
      for (const asset of assets) asset.review_status = status.get(asset.id) ?? "none";
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
