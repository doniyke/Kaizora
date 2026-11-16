import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/superadminServer";
import { requireRemixUser } from "@/lib/remix/auth";
import {
  CANCELLATION_SETTING_RANGES,
  listCancellationsForAdmin,
  loadCancellationSettings,
  resolveDispute,
  saveCancellationSettings,
} from "@/lib/campaigns/cancellations";
import { CampaignActionError } from "@/lib/campaigns/hiring";

/** GET /api/admin/campaign-disputes — cancellation requests (disputes first) and the settings. Superadmin only. */
export async function GET(req: Request) {
  const denied = await requireSuperadmin(req);
  if (denied) return denied;
  const [items, settings] = await Promise.all([listCancellationsForAdmin(), loadCancellationSettings()]);
  return NextResponse.json({ items, settings, ranges: CANCELLATION_SETTING_RANGES });
}

/**
 * POST /api/admin/campaign-disputes — superadmin only.
 *   { action: "resolve", id, creator_share_bps, note? }  decides a dispute and moves the money
 *   { action: "settings", settings: { responseHours, graceHours, killFeePercent, inProgressPercent, autoApproveDays } }
 */
export async function POST(req: Request) {
  const denied = await requireSuperadmin(req);
  if (denied) return denied;
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "resolve") {
      const id = String(body.id ?? "");
      const share = Number(body.creator_share_bps);
      if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Choose a dispute." }, { status: 400 });
      if (!Number.isFinite(share) || share < 0 || share > 10000) return NextResponse.json({ error: "Set the creator's share." }, { status: 400 });
      await resolveDispute(id, auth.userId, share, typeof body.note === "string" ? body.note : null);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "settings") {
      return NextResponse.json({ settings: await saveCancellationSettings(body.settings ?? {}) });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    if (error instanceof CampaignActionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[admin/campaign-disputes]", error);
    return NextResponse.json({ error: "That didn't work." }, { status: 500 });
  }
}
