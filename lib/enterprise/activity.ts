// Writing to the Enterprise activity log (append-only, 20261130_enterprise_teams_control.sql).
// A log write never fails the action it records: errors are logged to the server console.

import { createHmac } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { derivedSigningKey } from "@/lib/agency/secrets";

export interface ActivityActor {
  id: string | null;
  label: string;
}

export interface ActivityEntry {
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  client?: string | null;
  /** `summary` is the short "what" shown beside the action; the rest is kept as is. */
  detail?: Record<string, unknown>;
  ip?: string | null;
}

/** The caller's address as the host passed it on (Railway sets x-forwarded-for). */
export function requestIp(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
}

function ipHash(ip: string | null | undefined): string | null {
  if (!ip) return null;
  try {
    return createHmac("sha256", derivedSigningKey("activity-ip")).update(ip).digest("hex").slice(0, 32);
  } catch {
    return null;
  }
}

export async function logActivity(ownerId: string, actor: ActivityActor, entry: ActivityEntry): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("enterprise_audit_log").insert({
      owner_id: ownerId,
      actor_id: actor.id,
      actor_label: actor.label.slice(0, 200),
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_id: entry.targetId ?? null,
      client_name: entry.client ?? null,
      detail: entry.detail ?? {},
      ip_hash: ipHash(entry.ip),
    });
    if (error) console.error("[enterprise] activity not logged", entry.action, error.message);
  } catch (error) {
    console.error("[enterprise] activity not logged", entry.action, error instanceof Error ? error.message : error);
  }
}
