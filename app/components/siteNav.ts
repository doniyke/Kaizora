/**
 * Where each site destination sends a visitor: the top navbar and the side panel (landing page and
 * studio) list the same places.
 *
 * `section` is set only where the landing page explains the destination: signed-out visitors on the
 * navbar scroll there instead of leaving for a page they can't use. `gated` marks the pages that need
 * an account, so signed-out visitors sign in first. Signed-in users always get the real destination.
 */
export type PrimaryNavItem = { label: string; section?: string; gated?: boolean } & (
  | { href: string }
  | { action: "decision-layer"; href?: undefined }
);

export const PRIMARY_NAV_ITEMS: PrimaryNavItem[] = [
  { label: "Marketplace", href: "/marketplace" },
  { label: "My Assets", href: "/my-assets", gated: true },
  { label: "Pulse", href: "/community", gated: true },
  { label: "Decision Layer", action: "decision-layer", section: "#decision" },
  { label: "Pricing", href: "/pricing" },
  { label: "Enterprise", href: "/enterprise" },
  { label: "Dashboard", href: "/creator", gated: true },
  // Back to the project being worked on, not a blank one (Charles 2026-11-18: "if I'm remixing and I go
  // to a different page the remix page resets when I return"). The studio's own "New" starts fresh.
  { label: "Remix Studio", href: "/remix/studio/new?resume=1", gated: true },
  { label: "Campaigns", href: "/campaigns", gated: true },
];

// Agency and Enterprise accounts are already customers: where everyone else
// sees the Enterprise sales page, they get their library.
export const AGENCY_NAV_ITEM: PrimaryNavItem = { label: "Agency Library", href: "/agency", gated: true };

/** The Decision Layer greets a visitor who arrives from the navigation with its welcome voice. */
export const DECISION_LAYER_WELCOME_TRIGGER_KEY = "kz_decision_layer_welcome_trigger";

export function navItemsFor(hasAgencyLibrary: boolean): PrimaryNavItem[] {
  return hasAgencyLibrary ? PRIMARY_NAV_ITEMS.map((item) => (item.label === "Enterprise" ? AGENCY_NAV_ITEM : item)) : PRIMARY_NAV_ITEMS;
}
