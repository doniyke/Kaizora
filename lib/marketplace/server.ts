// Server core for marketplace projects: who may do what, status changes with
// history, and the project thread. Every route goes through these helpers.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { canTransition, roleOn, type ProjectRole, type ProjectStatus } from "@/lib/marketplace/rules";

export class MarketError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertId(id: unknown, what: string): string {
  if (typeof id !== "string" || !UUID.test(id)) throw new MarketError(400, `Invalid ${what}.`);
  return id;
}

/** Turns any error into a safe JSON response (internals are logged, never sent). */
export function marketErrorResponse(error: unknown) {
  if (error instanceof MarketError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  console.error("[marketplace] failed", { message: error instanceof Error ? error.message : String(error) });
  return NextResponse.json({ success: false, error: "Something went wrong. Please try again." }, { status: 500 });
}

export type ProjectRow = {
  id: string;
  brand_id: string;
  creator_id: string | null;
  title: string;
  status: ProjectStatus;
  intake: Record<string, unknown>;
  budget_min_cents: number | null;
  budget_max_cents: number | null;
  due_date: string | null;
  approved_brief_id: string | null;
  accepted_quote_id: string | null;
  remix_project_id: string | null;
  payment_status: string;
  rights_status: string;
  distribution_status: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

/**
 * Loads a project and the caller's role on it. `allowed` lists the roles that
 * may continue; anyone else gets a 404 (no hint that the project exists).
 */
export async function projectFor(
  userId: string,
  projectId: string,
  allowed: Array<Exclude<ProjectRole, null>> = ["brand", "creator", "candidate"],
): Promise<{ project: ProjectRow; role: Exclude<ProjectRole, null> }> {
  const id = assertId(projectId, "project id");
  const { data: project, error } = await supabaseAdmin.from("mp_projects").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!project) throw new MarketError(404, "Project not found.");

  let matches: Array<{ creator_id: string; status: string }> = [];
  if (project.brand_id !== userId && project.creator_id !== userId) {
    const { data } = await supabaseAdmin
      .from("mp_matches")
      .select("creator_id, status")
      .eq("project_id", id)
      .eq("creator_id", userId);
    matches = data ?? [];
  }
  const role = roleOn(project, userId, matches);
  if (!role || !allowed.includes(role)) throw new MarketError(404, "Project not found.");
  return { project: project as ProjectRow, role };
}

/** Moves the project to a new status, recording who did it and why. */
export async function moveStatus(
  project: ProjectRow,
  to: ProjectStatus,
  actorId: string | null,
  note?: string,
  extra: Partial<ProjectRow> = {},
): Promise<ProjectRow> {
  if (project.status !== to && !canTransition(project.status, to)) {
    throw new MarketError(409, `This project can't move from "${project.status}" to "${to}".`);
  }
  // Only update if nobody else changed the status meanwhile.
  const { data, error } = await supabaseAdmin
    .from("mp_projects")
    .update({ ...extra, status: to, updated_at: new Date().toISOString() })
    .eq("id", project.id)
    .eq("status", project.status)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new MarketError(409, "This project was just updated by someone else. Refresh and try again.");
  if (project.status !== to) {
    await supabaseAdmin.from("mp_status_events").insert({
      project_id: project.id, from_status: project.status, to_status: to, actor_id: actorId, note: note ?? null,
    });
  }
  return data as ProjectRow;
}

/** Adds a message to the project thread (§18). Decisions are flagged so they can be listed. */
export async function postMessage(
  projectId: string,
  senderRole: "brand" | "creator" | "brand_agent" | "creator_agent" | "system",
  body: string,
  opts: { senderId?: string | null; decision?: boolean } = {},
) {
  const { data, error } = await supabaseAdmin
    .from("mp_messages")
    .insert({
      project_id: projectId,
      sender_id: opts.senderId ?? null,
      sender_role: senderRole,
      body: body.slice(0, 8000),
      is_decision: opts.decision ?? false,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function displayNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", unique);
  return new Map((data ?? []).map((p) => [p.id, p.display_name || "Creator"]));
}
