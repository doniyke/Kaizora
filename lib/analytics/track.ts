"use client";

// A funnel step from anywhere in the app (signup, credits_bought, pilot_checkout, campaign_created…). The
// tracker in the root layout (app/components/JourneyTracker.tsx) picks it up with the page it happened on.

export const JOURNEY_EVENT = "kaizora:journey";

export function trackEvent(name: string, label?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(JOURNEY_EVENT, { detail: { name, label: label ?? null } }));
}
