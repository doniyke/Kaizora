// The paid pilot (Charles 2026-12-04: "The pilot I'm referring to is the User having access to the platform at
// scale for 1 month. So they would operate the platform as if they were signed and contracted with full access
// based on the payment tier they choose for the pilot. Something like Enterprise Budget $1,500 (Campaigns with
// external creators) Enterprise Standard $2,500 (Everything in budget but add internal teams), Enterprise Pro
// $5,000 (Everything in Budget and Pro plus full campaign automation). We would have to determine the
// limitations of the credit allotment."). Prices are Charles's; credits and seats were proposed on 12-05 and
// he said to proceed, so they live here, in one place. Paid by card (lib/enterprise/pilot.ts): the workspace
// switches on for 30 days with the tier's seats and credits, and what a tier doesn't include says so. Pure.

export const PILOT_DAYS = 30;

export type PilotTierKey = "budget" | "standard" | "pro";

export interface PilotTier {
  key: PilotTierKey;
  name: string;
  priceUsd: number;
  /** One line under the price. */
  pitch: string;
  /** What it adds over the tier below, in order. */
  includes: string[];
  /** Credits for the month: the Remix Studio, the Decision Layer and agent-made pieces. */
  credits: number;
  seats: number;
  features: { externalCreators: boolean; internalTeams: boolean; automation: boolean };
}

export const PILOT_TIERS: readonly PilotTier[] = [
  {
    key: "budget",
    name: "Enterprise Budget",
    priceUsd: 1500,
    pitch: "Campaigns with external creators.",
    includes: [
      "Briefs written by the brief agent in each client's voice",
      "Creators matched, and prices agreed by the agents",
      "Every piece checked, approved and paid per piece",
      "Client review links with comments and approvals",
      "Posting to TikTok, Instagram and YouTube",
    ],
    credits: 50_000,
    seats: 3,
    features: { externalCreators: true, internalTeams: false, automation: false },
  },
  {
    key: "standard",
    name: "Enterprise Standard",
    priceUsd: 2500,
    pitch: "Everything in Budget, with your internal teams.",
    includes: [
      "Team seats with roles and client limits",
      "Campaign threads with @mentions for every party",
      "Your own creators first, or only your own",
      "Hand a campaign to a teammate in-house",
    ],
    credits: 85_000,
    seats: 10,
    features: { externalCreators: true, internalTeams: true, automation: false },
  },
  {
    key: "pro",
    name: "Enterprise Pro",
    priceUsd: 5000,
    pitch: "Everything in Standard, with full campaign automation.",
    includes: [
      "Autopilot: agents run every step between your approvals",
      "Campaigns made by your Remix Studio agent, no creator needed",
      "Whole campaigns localized into other languages",
      "Your own agents over MCP and the command line",
    ],
    credits: 175_000,
    seats: 25,
    features: { externalCreators: true, internalTeams: true, automation: true },
  },
];

export function pilotTier(key: unknown): PilotTier | null {
  return PILOT_TIERS.find((tier) => tier.key === key) ?? null;
}

/** When a pilot that starts now ends. */
export function pilotEndsAt(startedAt: Date): Date {
  return new Date(startedAt.getTime() + PILOT_DAYS * 86_400_000);
}

/** Whole days left in a pilot (0 on its last day), or null when it has ended. */
export function pilotDaysLeft(endsAt: string | null, now: number): number | null {
  if (!endsAt) return null;
  const left = Date.parse(endsAt) - now;
  return left < 0 ? null : Math.floor(left / 86_400_000);
}

// ── What a pilot includes ──────────────────────────────────────────────────

/** Workspace features a pilot's tier decides. Accounts switched on by sales (no pilot) have all of them. */
export type PilotFeature = "in_house" | "localize" | "agent_keys";

const FEATURE_NEEDS: Record<PilotFeature, { flag: keyof PilotTier["features"]; what: string }> = {
  in_house: { flag: "internalTeams", what: "Handing a campaign to your team in-house" },
  localize: { flag: "automation", what: "Localizing whole campaigns" },
  agent_keys: { flag: "automation", what: "Connecting your own agents" },
};

export interface PilotAccount {
  pilot_tier?: string | null;
  pilot_ends_at?: string | null;
}

/** The lowest tier that includes a feature. */
function lowestTierWith(flag: keyof PilotTier["features"]): PilotTier {
  return PILOT_TIERS.find((tier) => tier.features[flag]) ?? PILOT_TIERS[PILOT_TIERS.length - 1];
}

/** Why this account's pilot doesn't include a feature, or null when it does (or the account has no pilot). */
export function pilotFeatureProblem(account: PilotAccount | null | undefined, feature: PilotFeature): string | null {
  const tier = pilotTier(account?.pilot_tier);
  if (!tier) return null;
  const need = FEATURE_NEEDS[feature];
  if (tier.features[need.flag]) return null;
  return `${need.what} comes with the ${lowestTierWith(need.flag).name} pilot and up. You're on ${tier.name}: talk to us to move up.`;
}

/** The pilot is over (and nobody has switched the workspace on for good since). */
export function pilotEnded(account: PilotAccount | null | undefined, now: number): boolean {
  if (!pilotTier(account?.pilot_tier) || !account?.pilot_ends_at) return false;
  const ends = Date.parse(account.pilot_ends_at);
  return Number.isFinite(ends) && ends <= now;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** After the 30 days: the work stays readable; changes wait for a plan. */
export function pilotEndedMessage(endsAt: string): string {
  return `Your pilot ended on ${day(endsAt)}. Everything you made is here to open and download; to keep working, talk to us about a plan.`;
}

/** Whether this person can start a pilot on their account, and why not. */
export function pilotStartProblem(
  account: { status: string; pilot_tier?: string | null; pilot_ends_at?: string | null } | null,
  now: number,
): string | null {
  if (!account || account.status !== "active") return null;
  if (!pilotTier(account.pilot_tier)) return "Your Enterprise workspace is already switched on, so there's no pilot to start.";
  if (!pilotEnded(account, now)) return `You're already on a pilot until ${day(account.pilot_ends_at!)}. To change tier, talk to us.`;
  return null;
}

/** Pilot credits are the month's: they expire with the pilot. Welcome credits still waiting keep the later date. */
export function pilotCreditExpiry(endsAt: string, currentBonusExpiry: string | null): string {
  if (!currentBonusExpiry) return endsAt;
  return Date.parse(currentBonusExpiry) > Date.parse(endsAt) ? currentBonusExpiry : endsAt;
}

/** The pilot on a workspace, as the home page shows it. */
export function pilotStatus(account: PilotAccount | null | undefined, now: number): { tier: PilotTierKey; name: string; ends_at: string; days_left: number | null; ended: boolean } | null {
  const tier = pilotTier(account?.pilot_tier);
  if (!tier || !account?.pilot_ends_at) return null;
  return { tier: tier.key, name: tier.name, ends_at: account.pilot_ends_at, days_left: pilotDaysLeft(account.pilot_ends_at, now), ended: pilotEnded(account, now) };
}
