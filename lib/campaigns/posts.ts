// The posting agent: puts delivered work on the brand's social accounts.
//
//   auto   → published through a connected account at the scheduled time
//            (campaign_post job, queued to run then).
//   manual → for a platform without a connected account (or one whose API
//            access isn't approved yet): the brand is reminded when it's due,
//            downloads the file, posts it, and pastes the link back.
//
// Captions are drafted by the agent from the brief, and the brand can edit
// them until the post goes out.

import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { generateText, loadModelConnection } from "@/lib/ai/modelGateway";
import { extractJsonObject } from "@/lib/agency/classification";
import { PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { downloadBuffer, signedUrl, uploadBuffer } from "@/lib/agency/storage";
import { PLATFORMS, type Platform } from "@/lib/campaigns/catalog";
import {
  DELIVERIES_BUCKET,
  listDeliverables,
  listPosts,
  listSubmissions,
  loadBrand,
  loadCampaign,
  transitionCampaign,
  type CampaignRow,
  type DeliverableRow,
  type PostRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, brandLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { normalizeCaption, postTimes } from "@/lib/campaigns/posting";
import { queueCampaignJob } from "@/lib/campaigns/queue";
import {
  freshCredentials,
  listConnections,
  loadConnection,
  markConnectionBroken,
  SOCIAL_PROVIDERS,
  type ConnectionRow,
} from "@/lib/campaigns/social";
import { SocialAuthError, SocialRejectedError, StillProcessingError } from "@/lib/campaigns/social/types";

const POSTABLE_STATUSES = new Set(["delivered", "completed"]);

/** Plain caption from the brief: the hook, a key message. */
function plainCaption(campaign: CampaignRow, deliverable: DeliverableRow): string {
  const brief = campaign.brief;
  const lines = [brief?.hook_ideas?.[0] ?? brief?.title ?? campaign.name, brief?.key_messages?.[0] ?? null];
  if (deliverable.notes && lines.filter(Boolean).length < 2) lines.push(deliverable.notes);
  return lines.filter(Boolean).join("\n\n");
}

/** One call for all the captions a campaign needs; plain ones fill any gap. */
export async function draftCaptions(
  campaign: CampaignRow,
  items: Array<{ deliverable: DeliverableRow; platform: Platform }>,
): Promise<string[]> {
  const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
  const prompt = [
    "You are KAIZORA's posting agent. Write a social caption for each post below, in the brand's voice.",
    `Brand: ${brand?.name ?? "the brand"}${brand?.voice ? ` — voice: ${brand.voice}` : ""}`,
    campaign.brief?.summary ? `Campaign: ${campaign.brief.summary}` : `Campaign: ${campaign.name}`,
    campaign.brief?.key_messages?.length ? `Key messages: ${campaign.brief.key_messages.join("; ")}` : null,
    campaign.brief?.mandatories?.length ? `Must include: ${campaign.brief.mandatories.join("; ")}` : null,
    "",
    "POSTS",
    ...items.map((item, index) => `${index + 1}. ${PLATFORMS[item.platform].label} — ${item.deliverable.title}${item.deliverable.notes ? `: ${item.deliverable.notes}` : ""}`),
    "",
    "RULES",
    "- 1-3 short lines and up to 5 relevant hashtags. Instagram and TikTok can be playful; YouTube's first line is the title.",
    "- Never invent offers, prices, discount codes, links or claims the brand didn't give.",
    "- American English.",
    "",
    'Reply with only this JSON: {"captions": ["caption for post 1", "..."]}',
  ]
    .filter((line) => line !== null)
    .join("\n");

  let drafted: string[] = [];
  try {
    const reply = await generateText(
      { prompt, feature: "campaign_captions", tier: "fast", userId: campaign.owner_id },
      await loadModelConnection(campaign.owner_id),
    );
    const parsed = extractJsonObject(reply.text) as { captions?: unknown } | null;
    drafted = Array.isArray(parsed?.captions) ? parsed!.captions.map((caption) => (typeof caption === "string" ? caption : "")) : [];
  } catch (error) {
    console.error("[campaigns/posts] caption drafting failed", error);
  }
  return items.map((item, index) =>
    normalizeCaption(item.platform, drafted[index]?.trim() || plainCaption(campaign, item.deliverable)),
  );
}

/** The platform a deliverable posts to: its own, or the brand's pick for platform-free formats. */
function platformFor(deliverable: DeliverableRow, requested: unknown): Platform | null {
  if (deliverable.platform) return deliverable.platform;
  return typeof requested === "string" && requested in PLATFORMS ? (requested as Platform) : null;
}

export interface NewPost {
  deliverable_id: string;
  platform?: string;
  /** A connected account to publish through; none means the brand posts it. */
  connection_id?: string | null;
  caption?: string;
  title?: string | null;
  scheduled_for: string;
}

export async function schedulePost(campaign: CampaignRow, input: NewPost): Promise<PostRow> {
  if (!POSTABLE_STATUSES.has(campaign.status)) throw new CampaignActionError("Posts can be scheduled once the files are delivered.");
  const deliverable = (await listDeliverables(campaign.id)).find((row) => row.id === input.deliverable_id);
  if (!deliverable || deliverable.status !== "approved") throw new CampaignActionError("Choose an approved deliverable.");
  const platform = platformFor(deliverable, input.platform);
  if (!platform) throw new CampaignActionError("Choose where to post it.");

  const when = new Date(input.scheduled_for);
  if (Number.isNaN(when.getTime())) throw new CampaignActionError("Choose a date and time.");
  const scheduledFor = when.getTime() < Date.now() ? new Date() : when;

  let connection: ConnectionRow | null = null;
  if (input.connection_id) {
    connection = await loadConnection(campaign.owner_id, input.connection_id);
    if (!connection || connection.platform !== platform || connection.status === "revoked") {
      throw new CampaignActionError(`Choose a connected ${PLATFORMS[platform].label} account.`);
    }
    if (!SOCIAL_PROVIDERS[platform].supports(deliverable.modality, deliverable.format)) {
      throw new CampaignActionError(`${PLATFORMS[platform].label} can't publish this kind of file automatically — post it yourself.`);
    }
  }

  const caption = normalizeCaption(
    platform,
    input.caption?.trim() || (await draftCaptions(campaign, [{ deliverable, platform }]))[0],
  );
  const { data, error } = await supabaseAdmin
    .from("campaign_posts")
    .insert({
      campaign_id: campaign.id,
      deliverable_id: deliverable.id,
      owner_id: campaign.owner_id,
      platform,
      method: connection ? "auto" : "manual",
      connection_id: connection?.id ?? null,
      caption,
      title: input.title?.trim().slice(0, 100) || null,
      scheduled_for: scheduledFor.toISOString(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Could not schedule the post: ${error?.message}`);
  const post = data as PostRow;

  if (post.method === "auto") await queuePostJob(post);
  await logEvent(campaign.id, {
    actor: "brand",
    kind: "post_scheduled",
    message: `Scheduled ${deliverable.title} on ${PLATFORMS[platform].label}${connection ? ` (${connection.account_name})` : " to post yourself"} for ${scheduledFor.toUTCString()}.`,
    visibleTo: "brand",
  });
  return post;
}

/**
 * The job that publishes a post. `reschedule` moves a waiting job to the
 * post's new time (earlier or later); without it an existing job — say one
 * backing off after a network error — is left alone.
 */
async function queuePostJob(post: PostRow, options: { reschedule?: boolean } = {}): Promise<void> {
  if (options.reschedule) {
    const { data: moved } = await supabaseAdmin
      .from("library_jobs")
      .update({ run_after: post.scheduled_for })
      .eq("kind", "campaign_post")
      .eq("dedupe_key", post.id)
      .eq("status", "queued")
      .select("id");
    if (moved && moved.length > 0) return;
  }
  await queueCampaignJob({
    kind: "campaign_post",
    ownerId: post.owner_id,
    campaignId: post.campaign_id,
    dedupeKey: post.id,
    payload: { post_id: post.id },
    runAfter: new Date(post.scheduled_for),
    maxAttempts: 6,
  });
}

/** After delivery on autopilot: one post per platform deliverable, on the brand's schedule. */
export async function scheduleAutopilotPosts(campaign: CampaignRow): Promise<number> {
  const existing = await listPosts(campaign.id);
  const posted = new Set(existing.filter((post) => post.status !== "cancelled").map((post) => post.deliverable_id));
  const deliverables = (await listDeliverables(campaign.id)).filter(
    (row) => row.status === "approved" && row.platform && !posted.has(row.id),
  );
  if (deliverables.length === 0) return 0;

  const connections = (await listConnections(campaign.owner_id)).filter((row) => row.status === "active");
  const items = deliverables.map((deliverable) => ({ deliverable, platform: deliverable.platform! }));
  const captions = await draftCaptions(campaign, items);
  const times = postTimes(campaign.posting, items.length, new Date(Date.now() + 30 * 60_000));

  const rows = items.map((item, index) => {
    const connection = connections.find(
      (row) => row.platform === item.platform && SOCIAL_PROVIDERS[item.platform].supports(item.deliverable.modality, item.deliverable.format),
    );
    return {
      campaign_id: campaign.id,
      deliverable_id: item.deliverable.id,
      owner_id: campaign.owner_id,
      platform: item.platform,
      method: connection ? "auto" : "manual",
      connection_id: connection?.id ?? null,
      caption: captions[index],
      scheduled_for: times[index].toISOString(),
    };
  });
  const { data, error } = await supabaseAdmin.from("campaign_posts").insert(rows).select("*");
  if (error) throw new Error(`Could not schedule the posts: ${error.message}`);
  for (const post of (data ?? []) as PostRow[]) if (post.method === "auto") await queuePostJob(post);

  const manual = rows.filter((row) => row.method === "manual").length;
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.posting,
    kind: "posts_scheduled",
    message: `Scheduled ${rows.length} post${rows.length === 1 ? "" : "s"}${manual ? `; ${manual} to post yourself (no connected account)` : ""}.`,
    visibleTo: "brand",
  });
  return rows.length;
}

export async function updatePost(
  campaign: CampaignRow,
  postId: string,
  input: { caption?: string; title?: string | null; scheduled_for?: string; cancel?: boolean; posted_url?: string },
): Promise<PostRow> {
  const post = (await listPosts(campaign.id)).find((row) => row.id === postId);
  if (!post) throw new CampaignActionError("Post not found.", 404);

  if (input.posted_url !== undefined) {
    // The brand posted it themselves and tells us where.
    if (post.status !== "scheduled" && post.status !== "failed") throw new CampaignActionError("This post is already done.");
    const url = input.posted_url.trim();
    if (url && !/^https:\/\//i.test(url)) throw new CampaignActionError("Paste the post's https:// link.");
    const { data } = await supabaseAdmin
      .from("campaign_posts")
      .update({ status: "posted", permalink: url || null, posted_at: new Date().toISOString(), error: null })
      .eq("id", post.id)
      .select("*")
      .single();
    await logEvent(campaign.id, { actor: "brand", kind: "posted_manually", message: `Marked a ${PLATFORMS[post.platform].label} post as posted.`, visibleTo: "brand" });
    await maybeComplete(campaign.id);
    return data as PostRow;
  }

  if (post.status !== "scheduled" && post.status !== "failed") throw new CampaignActionError("This post can't be changed now.");
  if (input.cancel) {
    const { data } = await supabaseAdmin.from("campaign_posts").update({ status: "cancelled" }).eq("id", post.id).select("*").single();
    await maybeComplete(campaign.id);
    return data as PostRow;
  }

  const patch: Partial<PostRow> = {};
  if (input.caption !== undefined) patch.caption = normalizeCaption(post.platform, input.caption);
  if (input.title !== undefined) patch.title = input.title?.trim().slice(0, 100) || null;
  if (input.scheduled_for !== undefined) {
    const when = new Date(input.scheduled_for);
    if (Number.isNaN(when.getTime())) throw new CampaignActionError("Choose a date and time.");
    patch.scheduled_for = (when.getTime() < Date.now() ? new Date() : when).toISOString();
    patch.status = "scheduled";
    patch.error = null;
    patch.reminded_at = null;
  }
  const { data } = await supabaseAdmin.from("campaign_posts").update(patch).eq("id", post.id).select("*").single();
  const updated = data as PostRow;
  if (updated.method === "auto" && patch.scheduled_for) await queuePostJob(updated, { reschedule: true });
  return updated;
}

/** All posts done (or cancelled) after delivery: the campaign is complete. */
async function maybeComplete(campaignId: string): Promise<void> {
  const posts = await listPosts(campaignId);
  if (posts.length === 0) return;
  if (posts.some((post) => post.status === "scheduled" || post.status === "posting")) return;
  const done = await transitionCampaign(campaignId, "delivered", { status: "completed", completed_at: new Date().toISOString() });
  if (done) {
    await logEvent(campaignId, {
      actor: "agent",
      actorLabel: AGENT_LABELS.posting,
      kind: "completed",
      message: "Every scheduled post is done. Campaign complete.",
    });
  }
}

/** What the platform gets: the original, or a JPEG copy for photos Instagram can't take as they are. */
async function mediaFor(platform: Platform, storagePath: string, mimeType: string): Promise<{ url: string; mimeType: string; sizeBytes: number | null }> {
  if (platform === "instagram" && mimeType.startsWith("image/") && mimeType !== "image/jpeg") {
    const jpegPath = `${storagePath}.post.jpg`;
    const original = await downloadBuffer(storagePath, 200 * 1024 * 1024, DELIVERIES_BUCKET);
    const jpeg = await sharp(original, { failOn: "none" }).rotate().jpeg({ quality: 92 }).toBuffer();
    await uploadBuffer(jpegPath, jpeg, "image/jpeg", DELIVERIES_BUCKET);
    return { url: await signedUrl(jpegPath, 6 * 3600, DELIVERIES_BUCKET), mimeType: "image/jpeg", sizeBytes: jpeg.length };
  }
  return { url: await signedUrl(storagePath, 6 * 3600, DELIVERIES_BUCKET), mimeType, sizeBytes: null };
}

export async function runPostJob(job: LibraryJob): Promise<Record<string, unknown>> {
  const postId = String(job.payload.post_id ?? "");
  const { data: row } = await supabaseAdmin.from("campaign_posts").select("*").eq("id", postId).maybeSingle();
  const post = row as PostRow | null;
  if (!post || post.method !== "auto") return { skipped: "no automatic post" };
  if (post.status !== "scheduled" && post.status !== "posting") return { skipped: `post is ${post.status}` };
  // Rescheduled for later since this job was queued.
  if (Date.parse(post.scheduled_for) > Date.now() + 60_000) {
    await queuePostJob(post);
    return { skipped: "rescheduled" };
  }

  const campaign = await loadCampaign(post.campaign_id);
  if (!campaign || !POSTABLE_STATUSES.has(campaign.status)) return { skipped: "campaign not delivered" };
  const [deliverables, submissions] = await Promise.all([listDeliverables(campaign.id), listSubmissions(campaign.id)]);
  const deliverable = deliverables.find((item) => item.id === post.deliverable_id);
  const submission = submissions.find((item) => item.id === deliverable?.approved_submission_id);
  if (!deliverable || !submission) throw new PermanentJobError("The approved file is missing.");

  const connection = post.connection_id ? await loadConnection(campaign.owner_id, post.connection_id) : null;
  const provider = SOCIAL_PROVIDERS[post.platform];
  const fail = async (message: string) => {
    await supabaseAdmin.from("campaign_posts").update({ status: "failed", error: message.slice(0, 500) }).eq("id", post.id);
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.posting,
      kind: "post_failed",
      message: `Couldn't post ${deliverable.title} to ${provider.label}: ${message}`,
      visibleTo: "brand",
    });
    await notify({
      userId: campaign.owner_id,
      campaignId: campaign.id,
      title: `${deliverable.title} didn't post to ${provider.label}`,
      body: `${message}\n\nYou can reschedule it, or download the file and post it yourself.`,
      link: brandLink(campaign.id),
      email: { subject: `A post for ${campaign.name} didn't go out`, action: "Open the campaign" },
    });
    return { failed: message };
  };

  if (!connection || connection.status !== "active") return fail("The account isn't connected any more. Reconnect it.");
  if (!provider.configured()) return fail(`${provider.label} posting isn't set up on KAIZORA yet.`);

  await supabaseAdmin.from("campaign_posts").update({ status: "posting" }).eq("id", post.id);
  const resumeId = post.external_id?.startsWith("pending:") ? post.external_id.slice("pending:".length) : null;

  try {
    const credentials = await freshCredentials(connection);
    const media = await mediaFor(post.platform, submission.storage_path, submission.mime_type || "application/octet-stream");
    const result = await provider.publish(credentials, connection, {
      mediaUrl: media.url,
      storagePath: submission.storage_path,
      modality: deliverable.modality === "image" ? "image" : "video",
      mimeType: media.mimeType,
      sizeBytes: media.sizeBytes ?? submission.size_bytes,
      caption: post.caption,
      title: post.title,
      format: deliverable.format,
      resumeId,
    });
    await supabaseAdmin
      .from("campaign_posts")
      .update({
        status: "posted",
        external_id: result.externalId,
        permalink: result.permalink,
        visibility_note: result.visibilityNote,
        posted_at: new Date().toISOString(),
        error: null,
      })
      .eq("id", post.id);
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.posting,
      kind: "posted",
      message: `Posted ${deliverable.title} to ${provider.label} (${connection.account_name}).${result.visibilityNote ? ` ${result.visibilityNote}` : ""}`,
      data: { permalink: result.permalink },
    });
    await notify({
      userId: campaign.owner_id,
      campaignId: campaign.id,
      title: `${deliverable.title} is live on ${provider.label}`,
      body: result.visibilityNote ?? (result.permalink ? `See it: ${result.permalink}` : "It's posted."),
      link: brandLink(campaign.id),
    });
    await maybeComplete(campaign.id);
    return { posted: result.externalId };
  } catch (error) {
    if (error instanceof StillProcessingError) {
      // Keep what the platform already has, and look again in a few minutes.
      await supabaseAdmin.from("campaign_posts").update({ external_id: `pending:${error.resumeId}` }).eq("id", post.id);
      throw error;
    }
    if (error instanceof SocialAuthError) {
      await markConnectionBroken(connection.id, error.message);
      return fail(`${provider.label} access expired or was revoked. Reconnect the account.`);
    }
    if (error instanceof SocialRejectedError || job.attempts >= job.max_attempts) {
      return fail((error as Error).message);
    }
    // Network trouble: the queue retries with backoff.
    await supabaseAdmin.from("campaign_posts").update({ status: "scheduled" }).eq("id", post.id);
    throw error;
  }
}

/** Manual posts that are due: remind the brand once. Auto posts whose job went missing: queue them. */
export async function sweepDuePosts(): Promise<number> {
  const now = new Date().toISOString();
  const { data } = await supabaseAdmin
    .from("campaign_posts")
    .select("*")
    .eq("status", "scheduled")
    .lte("scheduled_for", now)
    .limit(100);
  let handled = 0;
  for (const post of (data ?? []) as PostRow[]) {
    if (post.method === "auto") {
      await queuePostJob(post);
      handled += 1;
      continue;
    }
    if (post.reminded_at) continue;
    const campaign = await loadCampaign(post.campaign_id);
    if (!campaign) continue;
    const deliverable = (await listDeliverables(campaign.id)).find((row) => row.id === post.deliverable_id);
    await supabaseAdmin.from("campaign_posts").update({ reminded_at: now }).eq("id", post.id);
    await notify({
      userId: campaign.owner_id,
      campaignId: campaign.id,
      title: `Time to post ${deliverable?.title ?? "your content"} on ${PLATFORMS[post.platform].label}`,
      body: "Download the file and copy the caption from the campaign page, post it, then paste the link back so the campaign can close.",
      link: brandLink(campaign.id),
      email: { subject: `Time to post: ${campaign.name}`, action: "Open the campaign" },
    });
    handled += 1;
  }
  return handled;
}
