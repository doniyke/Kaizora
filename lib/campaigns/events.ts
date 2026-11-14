// What happened on a campaign — the activity feed both sides read — and the
// notifications and emails that go with the moments that need someone.
// Never throws: a lost feed line must not undo the step it describes.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { createNotification } from "@/lib/notifications";
import { sendCampaignEmail } from "@/lib/email";
import { appUrl, emailOf } from "@/lib/campaigns/data";

export type EventActor = "brand" | "creator" | "agent" | "system";

export interface CampaignEvent {
  actor: EventActor;
  actorLabel?: string | null;
  kind: string;
  message: string;
  visibleTo?: "brand" | "creator" | "both";
  data?: Record<string, unknown>;
}

export async function logEvent(campaignId: string, event: CampaignEvent): Promise<void> {
  const { error } = await supabaseAdmin.from("campaign_events").insert({
    campaign_id: campaignId,
    actor: event.actor,
    actor_label: event.actorLabel ?? null,
    kind: event.kind,
    message: event.message.slice(0, 1000),
    visible_to: event.visibleTo ?? "both",
    data: event.data ?? {},
  });
  if (error) console.error("[campaigns/events] could not log", event.kind, error.message);
}

export interface CampaignNotice {
  userId: string;
  title: string;
  body: string;
  /** In-app path, e.g. /campaigns/<id> or /creator/jobs/<id>. */
  link: string;
  campaignId: string;
  /** Also email it — for the moments someone has to act. */
  email?: { subject: string; action: string };
}

export async function notify(notice: CampaignNotice): Promise<void> {
  await createNotification({
    user_id: notice.userId,
    type: "campaign_update",
    title: notice.title,
    body: notice.body,
    link: notice.link,
    metadata: { campaign_id: notice.campaignId },
  });

  if (!notice.email) return;
  try {
    const to = await emailOf(notice.userId);
    if (!to) return;
    await sendCampaignEmail({
      to,
      subject: notice.email.subject,
      heading: notice.title,
      body: notice.body,
      actionLabel: notice.email.action,
      actionUrl: `${appUrl()}${notice.link}`,
    });
  } catch (error) {
    console.error("[campaigns/events] email failed", error);
  }
}

export const AGENT_LABELS = {
  brief: "Brief agent",
  matching: "Matching agent",
  brandAgent: "Brand's agent",
  creatorAgent: "Creator's agent",
  check: "Check agent",
  delivery: "Delivery agent",
  storefront: "Storefront agent",
  studio: "Remix Studio agent",
  posting: "Posting agent",
  autopilot: "Autopilot",
} as const;

export const brandLink = (campaignId: string) => `/campaigns/${campaignId}`;
export const creatorJobLink = (campaignId: string) => `/creator/jobs/${campaignId}`;
export const creatorBriefsLink = () => "/creator/briefs";
