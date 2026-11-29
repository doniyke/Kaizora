import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { kickWorker } from "@/lib/agency/kick";
import { queueAutoListBacklog, queueReaudit, unlistAssets } from "@/lib/agency/library";

/**
 * PATCH /api/agency/settings — auto-list, audit and Private Vault settings.
 *
 * Turning Private Vault on also turns auto-list off and takes everything
 * already listed off the marketplace. Turning auto-list on (or lowering the
 * threshold) queues the files already in the library that now qualify.
 */
export async function PATCH(req: NextRequest) {
  // Settings are for the owner and admins.
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const updates: Record<string, unknown> = {};

  const vaultOn = body.vault_mode === true && !auth.account.vault_mode;
  if (typeof body.vault_mode === "boolean") updates.vault_mode = body.vault_mode;
  const vaultAfter = typeof body.vault_mode === "boolean" ? body.vault_mode : auth.account.vault_mode;

  if (typeof body.auto_list_enabled === "boolean") {
    if (body.auto_list_enabled && vaultAfter) {
      return NextResponse.json(
        { error: "Private Vault is on, so nothing can be listed. Turn it off first." },
        { status: 409 },
      );
    }
    updates.auto_list_enabled = body.auto_list_enabled;
  }
  if (vaultOn) updates.auto_list_enabled = false;

  if (body.auto_list_threshold !== undefined) {
    const threshold = Math.trunc(Number(body.auto_list_threshold));
    // Below 50 the Decision Layer itself says "not market ready".
    if (!Number.isFinite(threshold) || threshold < 50 || threshold > 100) {
      return NextResponse.json({ error: "The auto-list threshold must be between 50 and 100." }, { status: 400 });
    }
    updates.auto_list_threshold = threshold;
  }
  if (body.audit_interval_hours !== undefined) {
    const hours = Math.trunc(Number(body.audit_interval_hours));
    if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
      return NextResponse.json({ error: "The audit interval must be between 1 and 720 hours." }, { status: 400 });
    }
    updates.audit_interval_hours = hours;
  }
  if (typeof body.organization_name === "string") {
    updates.organization_name = body.organization_name.trim().slice(0, 160) || null;
  }
  if (body.min_resolution !== undefined) {
    if (!["none", "hd", "4k"].includes(body.min_resolution)) {
      return NextResponse.json({ error: "Minimum resolution must be none, hd or 4k." }, { status: 400 });
    }
    updates.min_resolution = body.min_resolution;
  }
  if (body.loudness_target !== undefined) {
    if (!["social", "broadcast", "off"].includes(body.loudness_target)) {
      return NextResponse.json({ error: "Loudness target must be social, broadcast or off." }, { status: 400 });
    }
    updates.loudness_target = body.loudness_target;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ account: auth.account });
  }

  const { data, error } = await supabaseAdmin
    .from("agency_accounts")
    .update(updates)
    .eq("user_id", auth.userId)
    .select("*")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
    action: "settings.changed",
    detail: { summary: Object.keys(updates).join(", ").replace(/_/g, " "), changes: updates },
    ip: requestIp(req),
  });

  let unlisted = 0;
  let queued = 0;
  try {
    if (vaultOn) {
      unlisted = await unlistAssets(auth.userId, "all", "Private Vault is on, so it was taken off the marketplace.");
    }
    const autoListTurnedOn = updates.auto_list_enabled === true && !auth.account.auto_list_enabled;
    const thresholdLowered =
      typeof updates.auto_list_threshold === "number" && updates.auto_list_threshold < auth.account.auto_list_threshold;
    if (data.auto_list_enabled && !data.vault_mode && (autoListTurnedOn || thresholdLowered)) {
      queued = await queueAutoListBacklog(auth.userId);
      if (queued > 0) kickWorker();
    }
    // New delivery specs: re-check the library against them now, not at each file's next daily audit.
    const specsChanged =
      (updates.min_resolution !== undefined && updates.min_resolution !== auth.account.min_resolution) ||
      (updates.loudness_target !== undefined && updates.loudness_target !== auth.account.loudness_target);
    if (specsChanged && (await queueReaudit(auth.userId)) > 0) kickWorker();
  } catch (followUpError) {
    // The setting is saved; say what didn't follow from it.
    return NextResponse.json({
      account: data,
      unlisted,
      queued_for_listing: queued,
      warning: `Saved, but ${(followUpError as Error).message}`,
    });
  }

  return NextResponse.json({ account: data, unlisted, queued_for_listing: queued });
}
