// A campaign's thread (rules in threadRules.ts): the team's messages, the creator's, the client's
// comments on the review link, the approval steps and the agents' moves, read as one conversation.
// Messages are campaign_events rows of kind "message": visible_to "brand" for the team only, "both"
// when the creator is in it. No table of its own.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { productionOf } from "@/lib/campaigns/remixRules";
import { createNotification } from "@/lib/notifications";
import { sendCampaignEmail } from "@/lib/email";
import { appUrl, emailOf, type CampaignRow } from "@/lib/campaigns/data";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { ROLE_LABELS, type WorkspaceRole } from "@/lib/enterprise/teamRules";
import {
  AUDIENCE_VISIBILITY,
  approvalEntry,
  canPost,
  cleanMessage,
  clientEntry,
  eventEntry,
  findMentions,
  mentionNotice,
  mergeThread,
  messageNotice,
  personName,
  type ApprovalEventRow,
  type EventRow,
  type FeedbackRow,
  type Teammate,
  type ThreadAudience,
  type ThreadEntry,
} from "@/lib/campaigns/threadRules";

export interface ThreadPerson {
  id: string;
  role: WorkspaceRole;
}

/** The workspace's people who can be @mentioned: the owner and every active teammate. */
export async function teammatesOf(ownerId: string): Promise<Teammate[]> {
  const { data: members } = await supabaseAdmin
    .from("enterprise_members")
    .select("user_id, email, role")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .not("user_id", "is", null);
  const rows = (members ?? []) as Array<{ user_id: string; email: string; role: WorkspaceRole }>;
  const ids = [ownerId, ...rows.map((row) => row.user_id)];
  const [{ data: profiles }, ownerEmail] = await Promise.all([
    supabaseAdmin.from("profiles").select("id, display_name").in("id", ids),
    emailOf(ownerId),
  ]);
  const names = new Map(((profiles ?? []) as Array<{ id: string; display_name: string | null }>).map((p) => [p.id, p.display_name]));
  return [
    { id: ownerId, name: personName(names.get(ownerId), ownerEmail), role: ROLE_LABELS.owner },
    ...rows.map((row) => ({ id: row.user_id, name: personName(names.get(row.user_id), row.email), role: ROLE_LABELS[row.role] ?? "Teammate" })),
  ];
}

async function creatorName(creatorId: string | null): Promise<string | null> {
  if (!creatorId) return null;
  const { data } = await supabaseAdmin.from("profiles").select("display_name").eq("id", creatorId).maybeSingle();
  return (data?.display_name as string | null) || "The creator";
}

/** The approvals filed for this campaign (by its name, in the same workspace), their steps and the client's notes. */
async function approvalAndClientEntries(campaign: CampaignRow, viewerId: string): Promise<ThreadEntry[]> {
  const { data: approvals } = await supabaseAdmin
    .from("enterprise_approvals")
    .select("id, title, steps")
    .eq("owner_id", campaign.owner_id)
    .eq("campaign_name", campaign.name)
    .order("created_at", { ascending: false })
    .limit(20);
  const list = (approvals ?? []) as Array<{ id: string; title: string; steps: Array<{ name?: string }> | null }>;
  if (list.length === 0) return [];
  const byId = new Map(list.map((a) => [a.id, a]));
  const approvalIds = list.map((a) => a.id);

  const [{ data: events }, { data: links }] = await Promise.all([
    supabaseAdmin
      .from("enterprise_approval_events")
      .select("id, approval_id, step, decision, actor_id, actor_label, note, created_at")
      .in("approval_id", approvalIds)
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin.from("library_share_links").select("id").eq("owner_id", campaign.owner_id).in("approval_id", approvalIds),
  ]);

  const entries: ThreadEntry[] = ((events ?? []) as Array<Omit<ApprovalEventRow, "step_name" | "title"> & { approval_id: string; step: number }>).map((row) => {
    const approval = byId.get(row.approval_id);
    return approvalEntry(
      { ...row, title: approval?.title ?? "Approval", step_name: approval?.steps?.[row.step]?.name ?? null },
      viewerId,
    );
  });

  const linkIds = ((links ?? []) as Array<{ id: string }>).map((l) => l.id);
  if (linkIds.length > 0) {
    const { data: feedback } = await supabaseAdmin
      .from("library_share_feedback")
      .select("id, kind, name, body, library_asset_id, created_at")
      .in("link_id", linkIds)
      .order("created_at", { ascending: false })
      .limit(100);
    const rows = (feedback ?? []) as Array<FeedbackRow & { library_asset_id: string | null }>;
    const assetIds = [...new Set(rows.map((r) => r.library_asset_id).filter((x): x is string => Boolean(x)))];
    const { data: assets } = assetIds.length
      ? await supabaseAdmin.from("library_assets").select("id, title, file_name").in("id", assetIds)
      : { data: [] };
    const titles = new Map(((assets ?? []) as Array<{ id: string; title: string | null; file_name: string }>).map((a) => [a.id, a.title || a.file_name]));
    for (const row of rows) entries.push(clientEntry({ ...row, file_title: row.library_asset_id ? titles.get(row.library_asset_id) ?? null : null }));
  }
  return entries;
}

export interface BrandThread {
  entries: ThreadEntry[];
  teammates: Teammate[];
  you: { id: string; can_post: boolean };
  /** The hired creator, who can be written to; null for agent-made campaigns or before hiring. */
  creator: { name: string } | null;
}

/** The thread as the brand's team reads it. */
export async function brandThread(campaign: CampaignRow, person: ThreadPerson): Promise<BrandThread> {
  const [{ data: events }, clientAndApprovals, teammates, creator] = await Promise.all([
    supabaseAdmin
      .from("campaign_events")
      .select("id, actor, actor_label, kind, message, visible_to, data, created_at")
      .eq("campaign_id", campaign.id)
      .in("visible_to", ["brand", "both"])
      .order("created_at", { ascending: false })
      .limit(150),
    approvalAndClientEntries(campaign, person.id),
    teammatesOf(campaign.owner_id),
    productionOf(campaign) !== "creator" ? Promise.resolve(null) : creatorName(campaign.creator_id),
  ]);
  const entries = [...((events ?? []) as EventRow[]).map((row) => eventEntry(row, person.id, "brand")), ...clientAndApprovals];
  return {
    entries: mergeThread(entries),
    teammates,
    you: { id: person.id, can_post: canPost(person.role) },
    creator: creator ? { name: creator } : null,
  };
}

async function notifyPerson(userId: string, notice: { title: string; body: string }, link: string, campaignId: string, email: boolean) {
  await createNotification({ user_id: userId, type: "campaign_update", title: notice.title, body: notice.body, link, metadata: { campaign_id: campaignId, thread: true } });
  if (!email) return;
  try {
    const to = await emailOf(userId);
    if (to) await sendCampaignEmail({ to, subject: notice.title, heading: notice.title, body: notice.body, actionLabel: "Open the thread", actionUrl: `${appUrl()}${link}` });
  } catch (error) {
    console.error("[campaigns/thread] email failed", (error as Error).message);
  }
}

/** A teammate writes in the thread: to the team, or to the team and the creator. */
export async function postBrandMessage(campaign: CampaignRow, person: ThreadPerson, input: { body?: unknown; audience?: unknown }) {
  if (!canPost(person.role)) throw new CampaignActionError("As a viewer you can read the thread, but not post in it.", 403);
  const body = cleanMessage(input.body);
  if (!body) throw new CampaignActionError("Write a message first.", 400);
  const audience: ThreadAudience = input.audience === "creator" ? "creator" : "team";
  if (audience === "creator" && (!campaign.creator_id || productionOf(campaign) !== "creator")) {
    throw new CampaignActionError("There's no creator on this campaign yet, so this message stays with your team.", 400);
  }
  if (campaign.status === "cancelled" && audience === "creator") {
    throw new CampaignActionError("This campaign is cancelled, so the creator can't be written to here.", 400);
  }

  const teammates = await teammatesOf(campaign.owner_id);
  const author = teammates.find((t) => t.id === person.id);
  const authorName = author?.name ?? "Your team";
  const mentions = findMentions(body, teammates).filter((id) => id !== person.id);

  const { error } = await supabaseAdmin.from("campaign_events").insert({
    campaign_id: campaign.id,
    actor: "brand",
    actor_label: authorName,
    kind: "message",
    message: body,
    visible_to: AUDIENCE_VISIBILITY[audience],
    data: { author_id: person.id, role_label: author?.role ?? ROLE_LABELS[person.role], mentions },
  });
  if (error) throw new Error(error.message);

  const link = `/campaigns/${campaign.id}#thread`;
  await Promise.all(
    mentions.map((id) => notifyPerson(id, mentionNotice(authorName, campaign.name, body), link, campaign.id, true)),
  );
  if (audience === "creator" && campaign.creator_id) {
    await notifyPerson(campaign.creator_id, messageNotice(authorName, campaign.name, body), `/creator/jobs/${campaign.id}#thread`, campaign.id, true);
  }
}

/** The creator writes to the brand's team: the owner and everyone who has written in the thread hear about it. */
export async function postCreatorMessage(campaign: CampaignRow, creatorId: string, input: { body?: unknown }) {
  const body = cleanMessage(input.body);
  if (!body) throw new CampaignActionError("Write a message first.", 400);
  if (campaign.status === "cancelled") throw new CampaignActionError("This job is cancelled, so messages are closed.", 400);
  const name = (await creatorName(creatorId)) ?? "The creator";

  const { error } = await supabaseAdmin.from("campaign_events").insert({
    campaign_id: campaign.id,
    actor: "creator",
    actor_label: name,
    kind: "message",
    message: body,
    visible_to: "both",
    data: { author_id: creatorId },
  });
  if (error) throw new Error(error.message);

  const { data: earlier } = await supabaseAdmin
    .from("campaign_events")
    .select("data")
    .eq("campaign_id", campaign.id)
    .eq("kind", "message")
    .eq("actor", "brand")
    .order("created_at", { ascending: false })
    .limit(50);
  const people = new Set<string>([campaign.owner_id]);
  for (const row of (earlier ?? []) as Array<{ data: { author_id?: unknown } | null }>) {
    if (typeof row.data?.author_id === "string") people.add(row.data.author_id);
  }
  const notice = messageNotice(name, campaign.name, body);
  await Promise.all([...people].map((id) => notifyPerson(id, notice, `/campaigns/${campaign.id}#thread`, campaign.id, id === campaign.owner_id)));
}
