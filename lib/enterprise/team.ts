// Team seats for an Enterprise workspace: invites, roles, client limits, removal. Rules in teamRules.ts.

import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { sendWorkspaceInviteEmail } from "@/lib/email";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { EnterpriseError } from "@/lib/enterprise/errors";
import type { SessionUser, WorkspaceActor } from "@/lib/enterprise/workspace";
import {
  INVITE_DAYS,
  ROLE_LABELS,
  can,
  cleanClientList,
  cleanInvite,
  isRole,
  seatsUsed,
  type Role,
} from "@/lib/enterprise/teamRules";

const MEMBER_COLUMNS = "id, user_id, email, role, client_names, status, joined_via, created_at, accepted_at, last_seen_at, invite_expires_at";

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://kaizora.ai").replace(/\/$/, "");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const actorOf = (actor: WorkspaceActor) => ({ id: actor.userId, label: actor.label });

async function clientNames(ownerId: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from("campaign_brands").select("name").eq("owner_id", ownerId);
  return (data ?? []).map((row) => row.name as string);
}

async function ownerEmail(ownerId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.auth.admin.getUserById(ownerId);
  return data?.user?.email?.toLowerCase() ?? null;
}

export async function listTeam(actor: WorkspaceActor) {
  const [{ data, error }, owner] = await Promise.all([
    supabaseAdmin
      .from("enterprise_members")
      .select(MEMBER_COLUMNS)
      .eq("owner_id", actor.ownerId)
      .neq("status", "removed")
      .order("created_at"),
    ownerEmail(actor.ownerId),
  ]);
  if (error) throw new Error(error.message);
  const members = (data ?? []) as Array<{ status: string; invite_expires_at: string | null }>;
  return {
    owner: { email: owner },
    members: members.map((m) => ({ ...m, expired: m.status === "invited" && (!m.invite_expires_at || Date.parse(m.invite_expires_at) < Date.now()) })),
    seats: { used: seatsUsed(members), limit: actor.account.seat_limit },
    me: { user_id: actor.userId, role: actor.role },
  };
}

async function sendInvite(actor: WorkspaceActor, email: string, role: Role, token: string) {
  await sendWorkspaceInviteEmail({
    to: email,
    organizationName: actor.account.organization_name,
    invitedBy: actor.email,
    roleLabel: ROLE_LABELS[role],
    acceptUrl: `${appUrl()}/join?token=${encodeURIComponent(token)}`,
    expiresDays: INVITE_DAYS,
  });
}

/** { emails | email, role, clients? } → invites sent, and the addresses skipped with why. */
export async function inviteMembers(actor: WorkspaceActor, input: unknown, req: Request) {
  const request = cleanInvite(input, { inviteDomains: actor.account.invite_domains ?? [], existingClients: await clientNames(actor.ownerId) });
  if (!request.ok) throw new EnterpriseError(400, request.error);

  const [{ data: rows }, owner] = await Promise.all([
    supabaseAdmin.from("enterprise_members").select("id, email, status").eq("owner_id", actor.ownerId),
    ownerEmail(actor.ownerId),
  ]);
  const existing = new Map((rows ?? []).map((r) => [r.email as string, r as { id: string; email: string; status: string }]));
  const used = seatsUsed((rows ?? []) as Array<{ status: string }>);
  const newSeats = request.emails.filter((e) => {
    const row = existing.get(e);
    return e !== owner && (!row || row.status === "removed");
  }).length;
  if (used + newSeats > actor.account.seat_limit) {
    throw new EnterpriseError(
      409,
      `This workspace has ${actor.account.seat_limit} seats and ${used} are taken, so ${newSeats} more won't fit. Remove someone, or ask KAIZORA for more seats.`,
      "SEATS_FULL",
    );
  }

  const invited: string[] = [];
  const skipped: Array<{ email: string; reason: string }> = [];
  for (const email of request.emails) {
    if (email === owner) {
      skipped.push({ email, reason: "That's the account owner." });
      continue;
    }
    const row = existing.get(email);
    if (row?.status === "active") {
      skipped.push({ email, reason: "Already a member." });
      continue;
    }
    const token = randomBytes(24).toString("base64url");
    const fields = {
      role: request.role,
      client_names: request.clients,
      status: "invited",
      user_id: null,
      invite_token_hash: hashToken(token),
      invite_expires_at: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(),
      invited_by: actor.userId,
      removed_at: null,
      joined_via: "invite",
    };
    const { error } = row
      ? await supabaseAdmin.from("enterprise_members").update(fields).eq("id", row.id)
      : await supabaseAdmin.from("enterprise_members").insert({ owner_id: actor.ownerId, email, ...fields });
    if (error) {
      skipped.push({ email, reason: "Couldn't save the invite." });
      continue;
    }
    await sendInvite(actor, email, request.role, token);
    invited.push(email);
    await logActivity(actor.ownerId, actorOf(actor), {
      action: "team.invited",
      targetType: "member",
      detail: { summary: `${email} as ${ROLE_LABELS[request.role]}${request.clients ? ` (${request.clients.join(", ")})` : ""}` },
      ip: requestIp(req),
    });
  }
  return { invited, skipped };
}

async function loadMember(ownerId: string, memberId: string) {
  const { data } = await supabaseAdmin
    .from("enterprise_members")
    .select(MEMBER_COLUMNS)
    .eq("id", memberId)
    .eq("owner_id", ownerId)
    .neq("status", "removed")
    .maybeSingle();
  if (!data) throw new EnterpriseError(404, "That person isn't in this workspace.");
  return data as { id: string; user_id: string | null; email: string; role: Role; client_names: string[] | null; status: string };
}

/** { role?, clients? } for someone in the workspace (admins only; nobody changes their own role). */
export async function updateMember(actor: WorkspaceActor, memberId: string, input: Record<string, unknown>, req: Request) {
  const member = await loadMember(actor.ownerId, memberId);
  if (member.user_id && member.user_id === actor.userId) throw new EnterpriseError(409, "Ask another admin (or the owner) to change your own role.");
  const update: Record<string, unknown> = {};
  if (input.role !== undefined) {
    if (!isRole(input.role)) throw new EnterpriseError(400, "Choose a role: admin, producer, reviewer or viewer.");
    update.role = input.role;
  }
  if (input.clients !== undefined) {
    const clients = cleanClientList(input.clients, await clientNames(actor.ownerId));
    if (!clients.ok) throw new EnterpriseError(400, clients.error);
    update.client_names = clients.clients;
  }
  if (Object.keys(update).length === 0) return { ok: true };
  const { error } = await supabaseAdmin.from("enterprise_members").update(update).eq("id", member.id).eq("owner_id", actor.ownerId);
  if (error) throw new Error(error.message);
  await logActivity(actor.ownerId, actorOf(actor), {
    action: "team.role_changed",
    targetType: "member",
    targetId: member.id,
    detail: {
      summary: `${member.email}: ${ROLE_LABELS[(update.role as Role) ?? member.role]}${update.client_names !== undefined ? (update.client_names ? ` (${(update.client_names as string[]).join(", ")})` : " (every client)") : ""}`,
    },
    ip: requestIp(req),
  });
  return { ok: true };
}

/** Remove someone (admins), or leave the workspace yourself. Their access ends at once. */
export async function removeMember(actor: WorkspaceActor, memberId: string, req: Request) {
  const member = await loadMember(actor.ownerId, memberId);
  const leaving = member.user_id === actor.userId;
  if (!leaving && !can(actor.role, "manage")) throw new EnterpriseError(403, "Only admins can remove people.", "ROLE_FORBIDDEN");
  const { error } = await supabaseAdmin
    .from("enterprise_members")
    .update({ status: "removed", removed_at: new Date().toISOString(), invite_token_hash: null })
    .eq("id", member.id)
    .eq("owner_id", actor.ownerId);
  if (error) throw new Error(error.message);
  await logActivity(actor.ownerId, actorOf(actor), {
    action: member.status === "invited" ? "team.invite_cancelled" : "team.removed",
    targetType: "member",
    targetId: member.id,
    detail: { summary: leaving ? `${member.email} left` : member.email },
    ip: requestIp(req),
  });
  return { ok: true, left: leaving };
}

export async function resendInvite(actor: WorkspaceActor, memberId: string, req: Request) {
  const member = await loadMember(actor.ownerId, memberId);
  if (member.status !== "invited") throw new EnterpriseError(409, "They've already joined.");
  const token = randomBytes(24).toString("base64url");
  const { error } = await supabaseAdmin
    .from("enterprise_members")
    .update({ invite_token_hash: hashToken(token), invite_expires_at: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString() })
    .eq("id", member.id);
  if (error) throw new Error(error.message);
  await sendInvite(actor, member.email, member.role, token);
  await logActivity(actor.ownerId, actorOf(actor), { action: "team.invite_resent", targetType: "member", targetId: member.id, detail: { summary: member.email }, ip: requestIp(req) });
  return { ok: true };
}

/**
 * Accept an invite, by the emailed token or (signed in with the invited address) by its id. The
 * signed-in address must be the invited one: an invite link forwarded to someone else doesn't work.
 */
export async function acceptInvite(user: SessionUser, input: { token?: unknown; id?: unknown }, req: Request) {
  if (!user.email) throw new EnterpriseError(400, "Your account has no email address to match the invite.");
  // The invited address must be proven theirs, not only typed in at sign-up.
  if (user.emailConfirmed === false) throw new EnterpriseError(403, "Confirm your email address first (check your inbox), then open the invite again.", "EMAIL_UNCONFIRMED");
  const email = user.email.toLowerCase();
  let query = supabaseAdmin.from("enterprise_members").select("id, owner_id, email, role, status, invite_expires_at");
  if (typeof input.token === "string" && input.token.length >= 20 && input.token.length <= 100) {
    query = query.eq("invite_token_hash", hashToken(input.token));
  } else if (typeof input.id === "string" && /^[0-9a-f-]{36}$/i.test(input.id)) {
    query = query.eq("id", input.id).eq("email", email);
  } else {
    throw new EnterpriseError(400, "That invite link isn't complete. Open it from the email again.");
  }
  const { data } = await query.maybeSingle();
  const invite = data as { id: string; owner_id: string; email: string; role: Role; status: string; invite_expires_at: string | null } | null;
  if (!invite || invite.status !== "invited") throw new EnterpriseError(404, "This invite has been used, cancelled or replaced. Ask for a new one.");
  if (!invite.invite_expires_at || Date.parse(invite.invite_expires_at) < Date.now()) throw new EnterpriseError(410, "This invite has expired. Ask for a new one.");
  if (invite.email !== email) {
    throw new EnterpriseError(403, `This invite is for ${invite.email}. Sign in with that address to accept it.`, "WRONG_ACCOUNT");
  }
  if (invite.owner_id === user.id) throw new EnterpriseError(409, "That's your own workspace.");
  const { data: account } = await supabaseAdmin.from("agency_accounts").select("status, organization_name").eq("user_id", invite.owner_id).maybeSingle();
  if (!account || account.status !== "active") throw new EnterpriseError(403, "This workspace is paused. Contact its owner.");

  const { error } = await supabaseAdmin
    .from("enterprise_members")
    .update({ user_id: user.id, status: "active", accepted_at: new Date().toISOString(), invite_token_hash: null })
    .eq("id", invite.id)
    .eq("status", "invited");
  if (error) throw new Error(error.message);
  await logActivity(invite.owner_id, { id: user.id, label: email }, {
    action: "access.joined",
    targetType: "member",
    targetId: invite.id,
    detail: { summary: `${email} as ${ROLE_LABELS[invite.role]}` },
    ip: requestIp(req),
  });
  return { owner_id: invite.owner_id, organization: (account.organization_name as string | null) ?? "Enterprise workspace", role: invite.role };
}
