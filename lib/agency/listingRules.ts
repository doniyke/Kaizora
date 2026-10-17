// Phase 4 auto-list rules: which library assets the agent may list on the
// marketplace without a person in the loop, and what to charge.
//
// The score threshold is the headline rule (80+ by default), but it is not
// the only one. A high-scoring asset with a recognizable face and no release,
// or a file the audit agent could not fix, is exactly the kind of thing a
// brand's legal team would not want published automatically — those are
// blocked and left for a person.
//
// Pure — the node:test suite loads this file directly.

import type { LibraryModality } from "./media.ts";

export interface ListingCandidate {
  status: string;
  modality: LibraryModality;
  score: number | null;
  usage_rights_flags: string[];
  health: string;
  duplicate_of: string | null;
  listing_status: string;
  /** A person looked at the audit flags and accepted them. */
  audit_acknowledged_at?: string | null;
  /** Client or NDA work: never listed, whatever else is true. */
  is_private?: boolean;
}

export interface AutoListSettings {
  auto_list_enabled: boolean;
  auto_list_threshold: number;
  /** Private Vault: nothing on this account is ever listed. */
  vault_mode?: boolean;
  /** A person asked for this listing ("List on marketplace"), not the agent. */
  manual?: boolean;
}

export type AutoListDecision =
  | { action: "list" }
  | { action: "skip"; reason: string }
  | { action: "block"; reason: string };

/** Marketplace content types an agency asset can be listed as. */
export const LISTABLE_MODALITIES: Partial<Record<LibraryModality, string>> = {
  image: "image",
  video: "video",
  audio: "audio",
  text: "text",
};

export function decideAutoList(
  asset: ListingCandidate,
  settings: AutoListSettings,
): AutoListDecision {
  // Confidentiality first: these hold whoever is asking, a person included.
  if (settings.vault_mode) {
    return { action: "skip", reason: "Private Vault is on, so nothing is listed on the marketplace." };
  }
  if (asset.is_private) {
    return { action: "skip", reason: "Marked private, so it won't be listed." };
  }
  if (!settings.auto_list_enabled) {
    return { action: "skip", reason: "Auto-list is turned off for this account." };
  }
  if (asset.listing_status === "listed") {
    return { action: "skip", reason: "Already listed." };
  }
  // Someone pulled this listing back; only they put it up again.
  if (asset.listing_status === "unlisted" && !settings.manual) {
    return { action: "skip", reason: "You unlisted it. List it again by hand if you want it back." };
  }
  if (asset.status !== "ready") {
    return { action: "skip", reason: "Still being processed." };
  }
  if (!LISTABLE_MODALITIES[asset.modality]) {
    return { action: "skip", reason: `${asset.modality} files are not sold on the marketplace.` };
  }
  if (asset.score == null) {
    return { action: "skip", reason: "Not scored yet." };
  }
  if (asset.score < settings.auto_list_threshold) {
    return {
      action: "skip",
      reason: `Scored ${asset.score}, below the auto-list threshold of ${settings.auto_list_threshold}.`,
    };
  }
  if (asset.usage_rights_flags.length > 0) {
    return {
      action: "block",
      reason: `Usage rights need a person to check: ${asset.usage_rights_flags.join(", ")}.`,
    };
  }
  // Flags a person has looked at and accepted no longer hold the asset back.
  const accepted = Boolean(asset.audit_acknowledged_at);
  if (asset.health === "flagged" && !accepted) {
    return { action: "block", reason: "The audit agent flagged problems it could not fix." };
  }
  if (asset.duplicate_of && !accepted) {
    return { action: "block", reason: "Looks like a duplicate of another asset in the library." };
  }
  // Never list a file the audit agent hasn't checked: a codec browsers can't
  // play is only re-encoded by the audit.
  if (asset.health === "unchecked") {
    return { action: "skip", reason: "Waiting for its first audit." };
  }

  return { action: "list" };
}

// Midpoints of the Commerce Intake Agent's price bands, in cents.
const PRICE_BAND_CENTS: Record<string, number> = {
  free: 0,
  micro: 300,
  starter: 900,
  standard: 2900,
  premium: 9900,
  enterprise: 24900,
};

/**
 * The intake agent answers with a band ("standard($15-50)") and, when asked,
 * an exact figure. The exact figure wins when it is sane; otherwise the
 * band's midpoint. Free is never chosen automatically — listing something for
 * nothing is a decision for a person.
 */
export function suggestedPriceCents(
  priceBand: string | null | undefined,
  exactCents?: number | null,
): number {
  if (typeof exactCents === "number" && Number.isFinite(exactCents) && exactCents >= 100 && exactCents <= 1_000_000) {
    return Math.round(exactCents);
  }
  const band = (priceBand ?? "").toLowerCase().match(/^[a-z]+/)?.[0] ?? "";
  const cents = PRICE_BAND_CENTS[band];
  if (!cents) return PRICE_BAND_CENTS.starter;
  return cents;
}
