/**
 * Tell every balance on screen to reload.
 *
 * The navbar, CreditGate, useCreditBalance() and the /credits and /usage pages
 * all listen for this event. Fire it after any request that can spend or add
 * credits. The components also subscribe to realtime changes on user_credits,
 * but that only fires when the table is published for realtime, so it cannot be
 * the only thing keeping a balance current.
 */
export function notifyCreditsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("credits-updated"));
}
