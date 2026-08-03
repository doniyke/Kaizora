import { supabase } from "@/lib/supabaseClient";

export type StripePayoutStatus = "completed" | "pending" | "not_connected";

export interface StripePayoutReadiness {
  ready: boolean;
  status: StripePayoutStatus;
  message?: string;
}

function redirectToPayoutSettings(status: StripePayoutStatus) {
  const params = new URLSearchParams();
  params.set("tab", "payouts");
  params.set("payout", "required");
  params.set("status", status);

  if (typeof window !== "undefined") {
    const currentPath = `${window.location.pathname}${window.location.search}`;
    params.set("from", currentPath);
    window.location.href = `/creator/creatorSettings?${params.toString()}`;
  }
}

async function getAccessToken() {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  return session?.access_token || null;
}

export async function getStripePayoutStatus(): Promise<StripePayoutStatus> {
  const accessToken = await getAccessToken();

  if (!accessToken) {
    throw new Error("Please sign in again to manage payouts.");
  }

  const response = await fetch("/api/stripe/check-status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(payload?.error || "Failed to check payout status.");
  }

  const status = payload?.status;
  if (status === "completed" || status === "pending") return status;
  return "not_connected";
}

export async function beginStripePayoutOnboarding() {
  const accessToken = await getAccessToken();

  if (!accessToken) {
    throw new Error("Please sign in again to connect Stripe payouts.");
  }

  const response = await fetch("/api/stripe/connect", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok || !payload?.url) {
    throw new Error(
      payload?.error || payload?.details || "Failed to start Stripe onboarding.",
    );
  }

  window.location.href = payload.url;
}

export async function ensureStripePayoutReady(options?: {
  priceCents?: number;
  redirectOnIncomplete?: boolean;
}): Promise<StripePayoutReadiness> {
  const priceCents = options?.priceCents ?? 0;

  if (priceCents <= 0) {
    return { ready: true, status: "completed" };
  }

  const status = await getStripePayoutStatus();

  if (status === "completed") {
    return { ready: true, status };
  }

  const message =
    status === "pending"
      ? "Complete your Stripe payout setup before publishing paid assets."
      : "Connect Stripe payouts before publishing paid assets.";

  if (options?.redirectOnIncomplete) {
    redirectToPayoutSettings(status);
  }

  return {
    ready: false,
    status,
    message,
  };
}
