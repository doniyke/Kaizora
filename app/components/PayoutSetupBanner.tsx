"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRightLeft, Loader2 } from "lucide-react";
import {
  beginStripePayoutOnboarding,
  getStripePayoutStatus,
  StripePayoutStatus,
} from "@/lib/stripePayout";

export default function PayoutSetupBanner({
  className = "",
  ctaMode = "settings",
}: {
  className?: string;
  ctaMode?: "settings" | "onboarding";
}) {
  const router = useRouter();
  const [status, setStatus] = useState<StripePayoutStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    async function loadStatus() {
      try {
        const nextStatus = await getStripePayoutStatus();
        if (mounted) setStatus(nextStatus);
      } catch {
        if (mounted) setStatus(null);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    loadStatus();

    return () => {
      mounted = false;
    };
  }, []);

  if (loading || status === null || status === "completed") {
    return null;
  }

  const isPending = status === "pending";
  const routeToSettings = () => {
    const params = new URLSearchParams();
    params.set("tab", "payouts");
    params.set("payout", "required");
    params.set("status", status);
    const currentPath = `${window.location.pathname}${window.location.search}`;
    params.set("from", currentPath);
    router.push(`/creator/creatorSettings?${params.toString()}`);
  };

  function getErrorMessage(error: unknown) {
    if (error instanceof Error && error.message) return error.message;
    return "Failed to start Stripe onboarding.";
  }

  return (
    <div
      className={`border ${
        isPending
          ? "border-yellow-500/30 bg-yellow-500/10"
          : "border-white/[0.08] bg-[#121214]"
      } p-4 md:p-5 ${className}`}
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm text-white">
            <AlertCircle
              className={`h-4 w-4 ${
                isPending ? "text-yellow-400" : "text-red-400"
              }`}
            />
            <span className="font-medium">
              {isPending
                ? "Complete payout setup"
                : "Connect Stripe payouts"}
            </span>
          </div>
          <p className="text-sm text-gray-300">
            {isPending
              ? "Stripe still needs account details before we can send your net revenue after platform commission."
              : "Before paid assets can go live, connect Stripe Express so we can collect your payout details and transfer your share automatically."}
          </p>
          {error ? <p className="text-xs text-red-300">{error}</p> : null}
        </div>

        <button
          type="button"
          onClick={async () => {
            if (ctaMode === "settings") {
              routeToSettings();
              return;
            }

            try {
              setConnecting(true);
              setError(null);
              await beginStripePayoutOnboarding();
            } catch (err: unknown) {
              setError(getErrorMessage(err));
              setConnecting(false);
            }
          }}
          disabled={connecting}
          className="inline-flex items-center justify-center gap-2 border border-white/15 bg-white/5 px-4 py-2 text-sm text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60 rounded-xl"
        >
          {connecting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowRightLeft className="h-4 w-4" />
          )}
          {ctaMode === "settings"
            ? "Open payouts"
            : isPending
              ? "Finish setup"
              : "Connect Stripe"}
        </button>
      </div>
    </div>
  );
}
