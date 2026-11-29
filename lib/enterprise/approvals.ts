// Approvals in several steps over library files. Team steps are decided in the workspace by the roles
// each step names; client steps through a review link where the client approves or asks for changes.
// The files' library review status follows the approval. Rules in approvalRules.ts.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { createNotification } from "@/lib/notifications";
import { addToCollection, createCollection, createShareLink, shareUrlFor } from "@/lib/agency/collections";
import { assetsInClientScope } from "@/lib/agency/clientScope";
import { signedUrls } from "@/lib/agency/storage";
import { logActivity, requestIp, type ActivityActor } from "@/lib/enterprise/activity";
import { EnterpriseError } from "@/lib/enterprise/errors";
import type { WorkspaceActor } from "@/lib/enterprise/workspace";
import { can } from "@/lib/enterprise/teamRules";
import {
  STATUS_LABELS,
  advance,
  canDecide,
  reviewStatusFor,
  selfApprovalBlocked,
  stepsFrom,
  type ApprovalStatus,
  type ApprovalStep,
  type Decision,
} from "@/lib/enterprise/approvalRules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 200;
const APPROVAL_COLUMNS =
  "id, owner_id, client_name, campaign_name, title, note, status, steps, current_step, collection_id, created_by, created_by_label, created_at, updated_at, decided_at";

interface ApprovalRow {
  id: string;
  owner_id: string;
  client_name: string | null;
  campaign_name: string | null;
  title: string;
  note: string | null;
  status: ApprovalStatus;
  steps: ApprovalStep[];
  current_step: number;
  collection_id: string | null;
  created_by: string | null;
  created_by_label: string;
  created_at: string;
  updated_at: string;
  decided_at: string | null;
}

const who = (actor: WorkspaceActor): ActivityActor => ({ id: actor.userId, label: actor.label });

function cleanText(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) || null : null;
}

async function setReviewStatus(approvalId: string, ownerId: string, status: ApprovalStatus) {
  const { data } = await supabaseAdmin.from("enterprise_approval_items").select("library_asset_id").eq("approval_id", approvalId);
  const ids = (data ?? []).map((r) => r.library_asset_id as string);
  if (ids.length) {
    await supabaseAdmin.from("library_assets").update({ review_status: reviewStatusFor(status) }).eq("owner_id", ownerId).in("id", ids);
  }
}

async function event(approvalId: string, step: number, decision: string, actor: ActivityActor, note: string | null) {
  await supabaseAdmin.from("enterprise_approval_events").insert({ approval_id: approvalId, step, decision, actor_id: actor.id, actor_label: actor.label, note });
}

/** Everyone who may decide this step (owner and the step's roles), told in the app. */
async function notifyDeciders(approval: ApprovalRow, step: ApprovalStep, exceptUserId: string | null) {
  const { data } = step.kind === "team"
    ? await supabaseAdmin.from("enterprise_members").select("user_id, role").eq("owner_id", approval.owner_id).eq("status", "active").in("role", step.roles)
    : { data: [] as Array<{ user_id: string; role: string }> };
  const people = new Set([approval.owner_id, ...(data ?? []).map((r) => r.user_id as string)].filter((id) => id && id !== exceptUserId));
  await Promise.all(
    [...people].map((userId) =>
      createNotification({
        user_id: userId,
        type: "enterprise_update",
        title: step.kind === "client" ? `Ready for the client: ${approval.title}` : `Waiting for your approval: ${approval.title}`,
        body: step.kind === "client" ? "Send the client their review link from the approval." : `Step: ${step.name}`,
        link: `/agency/approvals/${approval.id}`,
      }),
    ),
  );
}

/** The client's review link for a client step: a collection of the files with a link that takes feedback. */
async function ensureClientLink(approval: ApprovalRow, step: ApprovalStep): Promise<void> {
  if (approval.collection_id) return;
  const { data } = await supabaseAdmin.from("enterprise_approval_items").select("library_asset_id").eq("approval_id", approval.id);
  const ids = (data ?? []).map((r) => r.library_asset_id as string);
  const collection = await createCollection(approval.owner_id, {
    name: `${approval.title} (for approval)`,
    description: `Review link for "${step.name}".`,
    clientName: approval.client_name,
  });
  if (ids.length) await addToCollection(approval.owner_id, collection.id as string, ids);
  await createShareLink(approval.owner_id, collection.id as string, {
    label: approval.client_name ? `${approval.client_name}: ${step.name}` : step.name,
    allowDownload: false,
    expiresInDays: 30,
    allowFeedback: true,
    approvalId: approval.id,
  });
  await supabaseAdmin.from("enterprise_approvals").update({ collection_id: collection.id }).eq("id", approval.id);
}

async function loadApproval(ownerId: string, id: string): Promise<ApprovalRow> {
  if (!UUID.test(id)) throw new EnterpriseError(404, "Approval not found.");
  const { data } = await supabaseAdmin.from("enterprise_approvals").select(APPROVAL_COLUMNS).eq("id", id).eq("owner_id", ownerId).maybeSingle();
  if (!data) throw new EnterpriseError(404, "Approval not found.");
  const row = data as ApprovalRow;
  return { ...row, steps: stepsFrom(row.steps) };
}

function inScope(actor: WorkspaceActor, approval: ApprovalRow): boolean {
  return !actor.clientScope.limited || (approval.client_name !== null && actor.clientScope.clients.includes(approval.client_name));
}

/** { title, note?, asset_ids, client?, campaign? } — send library files for approval along the client's (or the workspace's) chain. */
export async function createApproval(actor: WorkspaceActor, input: Record<string, unknown>, req: Request) {
  const title = cleanText(input.title, 160);
  if (!title) throw new EnterpriseError(400, "Give the approval a title, e.g. Summer launch: cut 2.");
  const ids = Array.from(new Set(Array.isArray(input.asset_ids) ? input.asset_ids.filter((v): v is string => typeof v === "string" && UUID.test(v)) : []));
  if (ids.length === 0) throw new EnterpriseError(400, "Choose the files to approve.");
  if (ids.length > MAX_ITEMS) throw new EnterpriseError(400, `Send up to ${MAX_ITEMS} files at a time.`);

  const { data: assets } = await supabaseAdmin.from("library_assets").select("id, client_name, campaign_name").eq("owner_id", actor.ownerId).in("id", ids);
  if ((assets ?? []).length !== ids.length) throw new EnterpriseError(404, "Some of those files aren't in this library.");
  if (actor.clientScope.limited && !(await assetsInClientScope(actor.ownerId, actor.clientScope, ids))) {
    throw new EnterpriseError(403, "Some of these files aren't in your clients.", "CLIENT_LIMITED");
  }
  // The client and campaign: as given, or the one every file shares.
  const shared = (key: "client_name" | "campaign_name") => {
    const values = new Set((assets ?? []).map((a) => a[key] as string | null));
    return values.size === 1 ? [...values][0] : null;
  };
  const client = cleanText(input.client, 80) ?? shared("client_name");
  const campaign = cleanText(input.campaign, 80) ?? shared("campaign_name");

  const { data: brand } = client
    ? await supabaseAdmin.from("campaign_brands").select("approval_steps").eq("owner_id", actor.ownerId).eq("name", client).limit(1).maybeSingle()
    : { data: null };
  const steps = stepsFrom((brand?.approval_steps as unknown) ?? actor.account.approval_steps);

  const { data, error } = await supabaseAdmin
    .from("enterprise_approvals")
    .insert({
      owner_id: actor.ownerId,
      client_name: client,
      campaign_name: campaign,
      title,
      note: cleanText(input.note, 2000),
      steps,
      current_step: 0,
      created_by: actor.userId,
      created_by_label: actor.label,
    })
    .select(APPROVAL_COLUMNS)
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create the approval.");
  const approval = { ...(data as ApprovalRow), steps };

  const { error: itemsError } = await supabaseAdmin
    .from("enterprise_approval_items")
    .insert(ids.map((assetId) => ({ approval_id: approval.id, library_asset_id: assetId, owner_id: actor.ownerId })));
  if (itemsError) throw new Error(itemsError.message);
  await setReviewStatus(approval.id, actor.ownerId, "in_review");
  await event(approval.id, 0, "submitted", who(actor), approval.note);
  if (steps[0].kind === "client") await ensureClientLink(approval, steps[0]);
  await notifyDeciders(approval, steps[0], actor.userId);
  await logActivity(actor.ownerId, who(actor), {
    action: "approvals.requested",
    targetType: "approval",
    targetId: approval.id,
    client,
    detail: { summary: `${title} (${ids.length} files)` },
    ip: requestIp(req),
  });
  return { id: approval.id };
}

/** Approvals, newest activity first, with whether each one is waiting for this person. */
export async function listApprovals(actor: WorkspaceActor, filters: { status?: string | null; client?: string | null }) {
  let query = supabaseAdmin.from("enterprise_approvals").select(APPROVAL_COLUMNS).eq("owner_id", actor.ownerId).order("updated_at", { ascending: false }).limit(200);
  if (filters.status && filters.status in STATUS_LABELS) query = query.eq("status", filters.status);
  if (filters.client) query = query.eq("client_name", filters.client);
  if (actor.clientScope.limited) query = query.in("client_name", [...actor.clientScope.clients]);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as ApprovalRow[]).map((r) => ({ ...r, steps: stepsFrom(r.steps) }));
  const { data: items } = rows.length
    ? await supabaseAdmin.from("enterprise_approval_items").select("approval_id").in("approval_id", rows.map((r) => r.id))
    : { data: [] as Array<{ approval_id: string }> };
  const counts = new Map<string, number>();
  for (const item of items ?? []) counts.set(item.approval_id, (counts.get(item.approval_id) ?? 0) + 1);
  return rows.map((r) => {
    const step = r.steps[r.current_step];
    return {
      id: r.id,
      title: r.title,
      client_name: r.client_name,
      campaign_name: r.campaign_name,
      status: r.status,
      step: step ? { index: r.current_step, name: step.name, kind: step.kind } : null,
      steps: r.steps.length,
      files: counts.get(r.id) ?? 0,
      created_by_label: r.created_by_label,
      created_at: r.created_at,
      updated_at: r.updated_at,
      waiting_for_me: r.status === "in_review" && canDecide(step, actor.role) && !selfApprovalBlocked(r.created_by, actor.userId, actor.role),
    };
  });
}

/** One approval: its files, chain, history, the client's link and feedback, and what this person may do. */
export async function getApproval(actor: WorkspaceActor, id: string) {
  const approval = await loadApproval(actor.ownerId, id);
  if (!inScope(actor, approval)) throw new EnterpriseError(404, "Approval not found.");
  const [{ data: items }, { data: events }, links] = await Promise.all([
    supabaseAdmin
      .from("enterprise_approval_items")
      .select("library_asset_id, library_assets(id, title, file_name, modality, thumbnail_path, score, review_status)")
      .eq("approval_id", approval.id),
    supabaseAdmin.from("enterprise_approval_events").select("id, step, decision, actor_label, note, created_at").eq("approval_id", approval.id).order("created_at"),
    supabaseAdmin.from("library_share_links").select("id, label, token_encrypted, revoked_at, expires_at, view_count").eq("approval_id", approval.id).order("created_at", { ascending: false }),
  ]);
  const files = ((items ?? []) as unknown as Array<{ library_assets: { id: string; title: string | null; file_name: string | null; modality: string; thumbnail_path: string | null; score: number | null; review_status: string } | null }>)
    .map((i) => i.library_assets)
    .filter((a): a is NonNullable<typeof a> => a !== null);
  const thumbs = await signedUrls(files.map((f) => f.thumbnail_path ?? "").filter(Boolean));
  const linkIds = (links.data ?? []).map((l) => l.id as string);
  const { data: feedback } = linkIds.length
    ? await supabaseAdmin.from("library_share_feedback").select("id, library_asset_id, kind, name, body, created_at").in("link_id", linkIds).order("created_at")
    : { data: [] };
  const step = approval.steps[approval.current_step];
  return {
    approval: {
      ...approval,
      created_by: undefined,
    },
    files: files.map((f) => ({ ...f, thumbnail_url: f.thumbnail_path ? thumbs.get(f.thumbnail_path) ?? null : null, thumbnail_path: undefined })),
    events: events ?? [],
    client_link: (links.data ?? [])[0]
      ? {
          id: (links.data ?? [])[0].id,
          label: (links.data ?? [])[0].label,
          url: shareUrlFor((links.data ?? [])[0].token_encrypted as string),
          revoked: Boolean((links.data ?? [])[0].revoked_at),
          expires_at: (links.data ?? [])[0].expires_at,
          views: (links.data ?? [])[0].view_count,
        }
      : null,
    feedback: feedback ?? [],
    can: {
      decide: approval.status === "in_review" && canDecide(step, actor.role) && !selfApprovalBlocked(approval.created_by, actor.userId, actor.role),
      self_blocked: approval.status === "in_review" && canDecide(step, actor.role) && selfApprovalBlocked(approval.created_by, actor.userId, actor.role),
      resubmit: approval.status === "changes_requested" && can(actor.role, "edit"),
      cancel: (approval.status === "in_review" || approval.status === "changes_requested") && (can(actor.role, "manage") || approval.created_by === actor.userId),
      comment: true,
    },
  };
}

async function applyDecision(approval: ApprovalRow, decision: Decision, actor: ActivityActor, note: string | null, req: Request | null) {
  const next = advance(approval, decision);
  const { data: updated } = await supabaseAdmin
    .from("enterprise_approvals")
    .update({ status: next.status, current_step: next.current_step, decided_at: next.done ? new Date().toISOString() : null })
    .eq("id", approval.id)
    .eq("status", "in_review")
    .eq("current_step", approval.current_step)
    .select("id")
    .maybeSingle();
  // Someone else decided this step a moment ago.
  if (!updated) throw new EnterpriseError(409, "This step was just decided by someone else. Reload to see where it is.");
  await event(approval.id, approval.current_step, decision, actor, note);
  await setReviewStatus(approval.id, approval.owner_id, next.status);
  await logActivity(approval.owner_id, actor, {
    action: decision === "approved" ? (next.done ? "approvals.completed" : "approvals.approved") : "approvals.changes_requested",
    targetType: "approval",
    targetId: approval.id,
    client: approval.client_name,
    detail: { summary: `${approval.title}: ${approval.steps[approval.current_step]?.name ?? ""}${note ? ` (“${note.slice(0, 120)}”)` : ""}` },
    ip: req ? requestIp(req) : null,
  });
  const after = { ...approval, status: next.status, current_step: next.current_step };
  if (next.status === "in_review" && !next.done) {
    const step = approval.steps[next.current_step];
    if (step.kind === "client") await ensureClientLink(after, step);
    await notifyDeciders(after, step, actor.id);
  } else if (approval.created_by && approval.created_by !== actor.id) {
    await createNotification({
      user_id: approval.created_by,
      type: "enterprise_update",
      title: next.done ? `Approved: ${approval.title}` : `Changes requested: ${approval.title}`,
      body: note ?? undefined,
      link: `/agency/approvals/${approval.id}`,
    });
  }
  return { status: next.status, current_step: next.current_step };
}

/** { decision: approved | changes_requested, note? } on the current team step. */
export async function decideApproval(actor: WorkspaceActor, id: string, input: Record<string, unknown>, req: Request) {
  const approval = await loadApproval(actor.ownerId, id);
  if (!inScope(actor, approval)) throw new EnterpriseError(404, "Approval not found.");
  if (approval.status !== "in_review") throw new EnterpriseError(409, `This is ${STATUS_LABELS[approval.status].toLowerCase()}, so there's nothing to decide.`);
  const step = approval.steps[approval.current_step];
  if (step?.kind === "client") throw new EnterpriseError(409, "This step is the client's: they decide on their review link.");
  if (!canDecide(step, actor.role)) throw new EnterpriseError(403, `"${step?.name}" is decided by ${step?.roles.join(" or ")}.`, "ROLE_FORBIDDEN");
  if (selfApprovalBlocked(approval.created_by, actor.userId, actor.role)) {
    throw new EnterpriseError(403, "You sent this for approval, so someone else decides it.", "SELF_APPROVAL");
  }
  const decision = input.decision === "approved" ? "approved" : input.decision === "changes_requested" ? "changes_requested" : null;
  if (!decision) throw new EnterpriseError(400, "Approve, or ask for changes.");
  const note = cleanText(input.note, 2000);
  if (decision === "changes_requested" && !note) throw new EnterpriseError(400, "Say what should change.");
  return applyDecision(approval, decision, who(actor), note, req);
}

export async function commentOnApproval(actor: WorkspaceActor, id: string, input: Record<string, unknown>) {
  const approval = await loadApproval(actor.ownerId, id);
  if (!inScope(actor, approval)) throw new EnterpriseError(404, "Approval not found.");
  const note = cleanText(input.note, 2000);
  if (!note) throw new EnterpriseError(400, "Write a comment.");
  await event(approval.id, approval.current_step, "comment", who(actor), note);
  return { ok: true };
}

/** Changes made: back to the step that asked for them. */
export async function resubmitApproval(actor: WorkspaceActor, id: string, input: Record<string, unknown>, req: Request) {
  const approval = await loadApproval(actor.ownerId, id);
  if (!inScope(actor, approval)) throw new EnterpriseError(404, "Approval not found.");
  if (approval.status !== "changes_requested") throw new EnterpriseError(409, "Only work with changes requested can be sent back.");
  const note = cleanText(input.note, 2000);
  await supabaseAdmin.from("enterprise_approvals").update({ status: "in_review" }).eq("id", approval.id).eq("status", "changes_requested");
  await event(approval.id, approval.current_step, "resubmitted", who(actor), note);
  await setReviewStatus(approval.id, approval.owner_id, "in_review");
  await logActivity(actor.ownerId, who(actor), { action: "approvals.resubmitted", targetType: "approval", targetId: approval.id, client: approval.client_name, detail: { summary: approval.title }, ip: requestIp(req) });
  await notifyDeciders({ ...approval, status: "in_review" }, approval.steps[approval.current_step], actor.userId);
  return { ok: true };
}

export async function cancelApproval(actor: WorkspaceActor, id: string, req: Request) {
  const approval = await loadApproval(actor.ownerId, id);
  if (!inScope(actor, approval)) throw new EnterpriseError(404, "Approval not found.");
  if (!(can(actor.role, "manage") || approval.created_by === actor.userId)) throw new EnterpriseError(403, "Only the person who sent it, or an admin, can cancel it.", "ROLE_FORBIDDEN");
  if (approval.status === "approved" || approval.status === "cancelled") throw new EnterpriseError(409, "It's already decided.");
  await supabaseAdmin.from("enterprise_approvals").update({ status: "cancelled", decided_at: new Date().toISOString() }).eq("id", approval.id);
  await supabaseAdmin.from("library_share_links").update({ revoked_at: new Date().toISOString() }).eq("approval_id", approval.id).is("revoked_at", null);
  await event(approval.id, approval.current_step, "cancelled", who(actor), null);
  await setReviewStatus(approval.id, approval.owner_id, "cancelled");
  await logActivity(actor.ownerId, who(actor), { action: "approvals.cancelled", targetType: "approval", targetId: approval.id, client: approval.client_name, detail: { summary: approval.title }, ip: requestIp(req) });
  return { ok: true };
}

/**
 * The client decided on their review link. Applies only while the approval is at a client step; the
 * client is named by what they typed on the link.
 */
export async function clientDecision(approvalId: string, link: { id: string; label: string }, decision: Decision, name: string, note: string | null) {
  const { data } = await supabaseAdmin.from("enterprise_approvals").select(APPROVAL_COLUMNS).eq("id", approvalId).maybeSingle();
  if (!data) return { applied: false };
  const approval = { ...(data as ApprovalRow), steps: stepsFrom((data as ApprovalRow).steps) };
  const step = approval.steps[approval.current_step];
  if (approval.status !== "in_review" || step?.kind !== "client") return { applied: false };
  const result = await applyDecision(approval, decision, { id: null, label: `${name} (client link: ${link.label})` }, note, null);
  return { applied: true, ...result };
}
