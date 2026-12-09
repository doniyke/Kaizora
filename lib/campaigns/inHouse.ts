// Handing a campaign to the brand's own team, and the pieces a teammate sends (inHouseRules.ts).

import { supabaseAdmin } from "@/lib/supabaseServer";
import { briefIsComplete } from "@/lib/campaigns/brief";
import { learnFromBrief } from "@/lib/campaigns/agents";
import type { CampaignStatus } from "@/lib/campaigns/catalog";
import { peopleById, transitionCampaign, updateCampaign, type CampaignRow } from "@/lib/campaigns/data";
import { createUploadTarget, submitUpload } from "@/lib/campaigns/deliveries";
import { brandLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError, createDeliverables } from "@/lib/campaigns/hiring";
import { handOffMessage, IN_HOUSE_FROM, inHouseProblem, maySendInHouse } from "@/lib/campaigns/inHouseRules";
import { makersOf } from "@/lib/campaigns/makers";
import { productionOf } from "@/lib/campaigns/remixRules";
import type { WorkspaceRole } from "@/lib/enterprise/teamRules";
import { loadAgencyAccount } from "@/lib/agency/access";
import { pilotFeatureProblem } from "@/lib/enterprise/pilotRules";

async function nameOf(personId: string): Promise<string> {
  return (await peopleById([personId])).get(personId)?.display_name ?? "A teammate";
}

async function tellMaker(campaign: CampaignRow, makerId: string, byPersonId: string, byName: string) {
  if (makerId === byPersonId) return;
  await notify({
    userId: makerId,
    campaignId: campaign.id,
    title: `${byName} handed you ${campaign.name}`,
    body: "You're making this campaign in-house. Upload each piece on the campaign page: the check agent looks at it first, then it goes for approval.",
    link: brandLink(campaign.id),
    email: { subject: `You're making ${campaign.name}`, action: "Open the campaign" },
  });
}

/** Hand the campaign to a teammate to make in-house. */
export async function produceInHouse(campaign: CampaignRow, makerId: string, byPersonId: string): Promise<CampaignRow> {
  const problem = inHouseProblem(campaign.status);
  if (problem) throw new CampaignActionError(problem);
  // A paid pilot's tier (pilotRules.ts): in-house production comes with Standard and up.
  const tierProblem = pilotFeatureProblem(await loadAgencyAccount(campaign.owner_id), "in_house");
  if (tierProblem) throw new CampaignActionError(tierProblem, 403);
  if (!briefIsComplete(campaign.brief)) throw new CampaignActionError("Add a summary to the brief first. Your teammate works from it.");
  const maker = (await makersOf(campaign.owner_id)).find((person) => person.id === makerId);
  if (!maker) throw new CampaignActionError("Choose someone on your team who can make work (an owner, admin or producer).");

  const now = new Date().toISOString();
  const moved = await transitionCampaign(campaign.id, [...IN_HOUSE_FROM] as CampaignStatus[], {
    status: "in_production",
    production: "team",
    maker_id: maker.id,
    brief_approved_at: campaign.brief_approved_at ?? now,
    hired_at: now,
    status_detail: null,
  });
  if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
  await supabaseAdmin
    .from("campaign_quotes")
    .update({ status: "not_chosen" })
    .eq("campaign_id", campaign.id)
    .in("status", ["negotiating", "ready", "needs_creator", "over_budget"]);
  await createDeliverables(moved);
  const byName = await nameOf(byPersonId);
  await logEvent(campaign.id, {
    actor: "brand",
    actorLabel: byName,
    kind: "in_house",
    message: handOffMessage(maker.id === byPersonId ? "themselves" : maker.name, byName, false),
    visibleTo: "brand",
    data: { maker_id: maker.id },
  });
  await tellMaker(moved, maker.id, byPersonId, byName);
  if (campaign.status === "brief_review") await learnFromBrief(moved, null);
  return moved;
}

/** Give the in-house work to someone else on the team. */
export async function assignMaker(campaign: CampaignRow, makerId: string, byPersonId: string): Promise<void> {
  if (productionOf(campaign) !== "team") throw new CampaignActionError("Only an in-house campaign has a teammate making it.");
  if (campaign.status !== "in_production") throw new CampaignActionError("The work is finished; there's nobody to hand it to.");
  if (campaign.maker_id === makerId) return;
  const maker = (await makersOf(campaign.owner_id)).find((person) => person.id === makerId);
  if (!maker) throw new CampaignActionError("Choose someone on your team who can make work (an owner, admin or producer).");
  await updateCampaign(campaign.id, { maker_id: maker.id });
  const byName = await nameOf(byPersonId);
  await logEvent(campaign.id, {
    actor: "brand",
    actorLabel: byName,
    kind: "in_house_maker",
    message: handOffMessage(maker.name, byName, true),
    visibleTo: "brand",
    data: { maker_id: maker.id },
  });
  await tellMaker(campaign, maker.id, byPersonId, byName);
}

function assertMaySend(campaign: CampaignRow, personId: string, role: WorkspaceRole) {
  if (productionOf(campaign) !== "team") throw new CampaignActionError("This campaign isn't made in-house.");
  if (!maySendInHouse(personId, role, campaign.maker_id)) {
    throw new CampaignActionError("Only the teammate making this campaign, or someone who can edit, sends its pieces.", 403);
  }
}

/** Where the teammate's browser uploads a piece. */
export async function inHouseUploadTarget(
  campaign: CampaignRow,
  person: { id: string; role: WorkspaceRole },
  input: { deliverableId: string; fileName: string; sizeBytes: number; mimeType: string | null },
) {
  assertMaySend(campaign, person.id, person.role);
  return createUploadTarget(campaign, input);
}

/** The upload arrived: record the version (as the teammate's) and start the check agent. */
export async function submitInHouse(
  campaign: CampaignRow,
  person: { id: string; role: WorkspaceRole },
  input: { deliverableId: string; path: string; fileName: string; mimeType: string | null; note: string | null },
) {
  assertMaySend(campaign, person.id, person.role);
  return submitUpload(campaign, input, { inHouseBy: { id: person.id, name: await nameOf(person.id) } });
}
