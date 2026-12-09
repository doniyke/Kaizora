// A campaign made in-house: a teammate makes every piece and uploads it on the campaign page, instead of
// a hired creator (Charles 2026-12-04: internal teams; "what happens when no creator fits"). Same check
// agent, same approvals; nobody is paid, nothing is watermarked, and the work is the brand's for good.
// Pure: the node:test suite loads this file directly.

import { can, type WorkspaceRole } from "../enterprise/teamRules.ts";

/** Where a campaign can be handed to the team: before a creator has been asked (like the agent). */
export const IN_HOUSE_FROM = ["brief_review", "matching", "choosing"] as const;

/** Why this campaign can't go in-house now, or null when it can. */
export function inHouseProblem(status: string): string | null {
  if ((IN_HOUSE_FROM as readonly string[]).includes(status)) return null;
  if (status === "awaiting_creator" || status === "awaiting_payment") return "A creator has been asked. Cancel that request first.";
  if (status === "drafting_brief") return "Wait for the brief agent to finish the brief.";
  return "A campaign can only go in-house before a creator is hired.";
}

/** Who can make it: someone who can change work in the workspace (owner, admin, producer). */
export function canMake(role: WorkspaceRole): boolean {
  return can(role, "edit");
}

/** Who may send a piece: the teammate making it, or anyone who can edit (to cover for them). */
export function maySendInHouse(personId: string, role: WorkspaceRole, makerId: string | null | undefined): boolean {
  return personId === makerId || can(role, "edit");
}

export interface Maker {
  id: string;
  name: string;
  /** "Owner", "Admin", "Producer". */
  role: string;
}

/** The people a campaign can be handed to, the person asking first ("Me"). */
export function makerChoices(teammates: Maker[], personId: string): Maker[] {
  const me = teammates.find((t) => t.id === personId);
  return me ? [me, ...teammates.filter((t) => t.id !== personId)] : teammates;
}

/** The feed line when the campaign is handed over, or the maker changes. */
export function handOffMessage(makerName: string, byName: string | null, reassigned: boolean): string {
  const by = byName ? `${byName} ` : "";
  return reassigned
    ? `${by}handed the in-house work to ${makerName}.`
    : `${by}handed this campaign to ${makerName} to make in-house. No creator is hired and nobody is paid; every piece goes through the check agent and your approvals.`;
}
