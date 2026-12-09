"use client";

// Start a paid pilot by card (lib/enterprise/pilot.ts), from the Enterprise page or the pricing page's Business
// plans. Signed out: sign in first and come back to the same card.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import type { PilotTierKey } from "@/lib/enterprise/pilotRules";
import { trackEvent } from "@/lib/analytics/track";

export function usePilotCheckout(returnTo: (tier: PilotTierKey) => string) {
  const router = useRouter();
  const [starting, setStarting] = useState<PilotTierKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (tier: PilotTierKey, organizationName: string | null = null) => {
    setError(null);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      router.push(`/login?redirectTo=${encodeURIComponent(returnTo(tier))}`);
      return;
    }
    setStarting(tier);
    try {
      const response = await fetch("/api/enterprise/pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ tier, organization_name: organizationName }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.url !== "string") throw new Error(body.error || "Checkout couldn't open. Please try again.");
      trackEvent("pilot_checkout", tier);
      window.location.href = body.url;
    } catch (err) {
      setError((err as Error).message);
      setStarting(null);
    }
  };

  return { start, starting, error };
}
