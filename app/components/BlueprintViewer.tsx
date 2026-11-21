"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import {
  Check,
  Copy,
  Download,
  DraftingCompass,
  Loader2,
  Lock,
  Paperclip,
  X,
} from "lucide-react";
import {
  blueprintDurationLabel,
  blueprintStorageUrl,
  type BlueprintPayload,
} from "@/lib/blueprints";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

/**
 * Buyer-facing blueprint panel for an asset or bundle page.
 *
 * Locked viewers see the shape of what's inside — the step titles, the tools,
 * how long it takes — but never a step body or a file path. Those are withheld
 * server-side by `loadBlueprintForViewer`, not hidden with CSS, so the teaser
 * can be honest without giving the blueprint away.
 */
export default function BlueprintViewer({
  assetId,
  bundleId,
  parentLabel = "asset",
  className = "",
}: {
  assetId?: string;
  bundleId?: string;
  parentLabel?: "asset" | "bundle";
  className?: string;
}) {
  const router = useRouter();
  const [blueprint, setBlueprint] = useState<BlueprintPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bumped after a purchase so the panel re-reads itself with the new
  // entitlement instead of guessing at the unlocked shape client-side.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!assetId && !bundleId) return;
    let cancelled = false;

    async function load() {
      const query = assetId ? `asset_id=${assetId}` : `bundle_id=${bundleId}`;
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const res = await fetch(`/api/blueprints?${query}`, {
        headers: session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : undefined,
        cache: "no-store",
      });

      const data = await res.json().catch(() => ({}));
      if (cancelled) return;

      setBlueprint(data.blueprint ?? null);
      setLoading(false);
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [assetId, bundleId, reloadKey]);

  async function startPurchase() {
    if (!blueprint) return;
    setError(null);

    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      router.push(
        `/login?redirectTo=${encodeURIComponent(window.location.pathname)}`,
      );
      return;
    }

    setStarting(true);
    const res = await fetch(`/api/blueprints/${blueprint.id}/purchase`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
    });

    const data = await res.json().catch(() => ({}));
    setStarting(false);

    if (!res.ok || data.error) {
      setError(data.error || "Could not start checkout");
      return;
    }

    setPaymentIntentId(data.paymentIntentId);
    setClientSecret(data.clientSecret);
  }

  async function completePurchase() {
    if (!blueprint) return;
    setCompleting(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();

    await fetch(`/api/blueprints/${blueprint.id}/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
      },
      body: JSON.stringify({ stripe_payment_intent_id: paymentIntentId }),
    });

    setClientSecret(null);
    setPaymentIntentId(null);
    setCompleting(false);
    setReloadKey((key) => key + 1);
  }

  if (loading || !blueprint) return null;

  const locked = blueprint.access === "locked";
  const paid = blueprint.access_mode === "paid";
  const duration = blueprintDurationLabel(blueprint.estimated_minutes);
  const fileUrl = blueprintStorageUrl(blueprint.file_path);

  return (
    <div
      className={`rounded-2xl border border-white/[0.07] bg-white/[0.02] overflow-hidden ${className}`}
    >
      {/* Header */}
      <div className="flex items-start gap-3 p-4 border-b border-white/[0.06]">
        <div className="w-9 h-9 flex-shrink-0 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center">
          <DraftingCompass className="w-4 h-4 text-amber-300" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-white/90">
              {blueprint.title}
            </h3>
            {locked && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.09] text-[11px] text-gray-400">
                <Lock className="w-2.5 h-2.5" />
                Locked
              </span>
            )}
          </div>
          {blueprint.summary && (
            <p className="text-[11.5px] text-gray-500 leading-[1.6] mt-1">
              {blueprint.summary}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <MetaChip>
              {blueprint.step_count} step
              {blueprint.step_count === 1 ? "" : "s"}
            </MetaChip>
            {duration && <MetaChip>{duration}</MetaChip>}
            {blueprint.difficulty && (
              <MetaChip className="capitalize">{blueprint.difficulty}</MetaChip>
            )}
            {(blueprint.tools ?? []).map((tool) => (
              <MetaChip key={tool}>{tool}</MetaChip>
            ))}
          </div>
        </div>
      </div>

      {/* Steps */}
      <div className="p-4 space-y-2">
        {blueprint.steps.length === 0 ? (
          <p className="text-[11.5px] text-gray-600">
            This blueprint is delivered as a file.
          </p>
        ) : (
          blueprint.steps.map((step, index) => (
            <div
              key={step.id ?? index}
              className="rounded-xl border border-white/[0.06] bg-black/20 p-3"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 flex-shrink-0 rounded-md bg-amber-500/15 border border-amber-400/20 text-[11px] font-semibold text-amber-300 flex items-center justify-center">
                  {index + 1}
                </span>
                <span className="text-[12.5px] font-medium text-white/85 flex-1 min-w-0">
                  {step.title}
                </span>
                {step.tool_name && (
                  <MetaChip className="flex-shrink-0">{step.tool_name}</MetaChip>
                )}
              </div>

              {!locked && (
                <div className="pl-8 mt-2 space-y-2">
                  {step.body && (
                    <p className="text-[12px] text-gray-400 leading-[1.7] whitespace-pre-wrap">
                      {step.body}
                    </p>
                  )}
                  {step.prompt_text && <PromptBlock text={step.prompt_text} />}
                  {step.attachment_path && (
                    <a
                      href={blueprintStorageUrl(step.attachment_path) ?? "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11.5px] text-gray-400 hover:text-white"
                    >
                      <Paperclip className="w-3 h-3" />
                      {step.attachment_name || "Attachment"}
                    </a>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Project file */}
      {!locked && fileUrl && (
        <div className="px-4 pb-4">
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 hover:border-white/20 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
            <span className="text-[12px] text-gray-300 truncate flex-1 min-w-0">
              {blueprint.file_name || "Project file"}
            </span>
            {blueprint.file_size ? (
              <span className="text-[11px] text-gray-600 flex-shrink-0">
                {(blueprint.file_size / 1024 / 1024).toFixed(1)} MB
              </span>
            ) : null}
          </a>
        </div>
      )}

      {/* Unlock */}
      {locked && (
        <div className="px-4 pb-4">
          <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5">
            {paid ? (
              <>
                <p className="text-[12px] text-gray-400 leading-[1.6] mb-3">
                  The full walkthrough — instructions, prompts and files — is
                  sold separately by the creator.
                </p>
                <button
                  onClick={startPurchase}
                  disabled={starting}
                  className="w-full py-2.5 rounded-xl bg-amber-500 text-black text-[12.5px] font-semibold hover:bg-amber-400 active:scale-[0.98] transition-all disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {starting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Preparing checkout…
                    </>
                  ) : (
                    <>
                      Unlock blueprint · $
                      {(blueprint.price_cents / 100).toFixed(2)}
                    </>
                  )}
                </button>
              </>
            ) : (
              <p className="text-[12px] text-gray-400 leading-[1.6]">
                This blueprint is included — it unlocks as soon as you own the{" "}
                {parentLabel}.
              </p>
            )}
            {error && (
              <p className="text-[11.5px] text-red-400 mt-2">{error}</p>
            )}
          </div>
        </div>
      )}

      {/* Checkout */}
      {clientSecret && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0b0b0b] p-5">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-sm font-semibold text-white/90">
                Unlock “{blueprint.title}”
              </h4>
              <button
                onClick={() => {
                  setClientSecret(null);
                  setPaymentIntentId(null);
                }}
                className="text-gray-500 hover:text-white"
                aria-label="Close checkout"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Elements stripe={stripePromise} options={{ clientSecret }}>
              <BlueprintPaymentForm
                amountCents={blueprint.price_cents}
                completing={completing}
                onSuccess={completePurchase}
              />
            </Elements>
          </div>
        </div>
      )}
    </div>
  );
}

function BlueprintPaymentForm({
  amountCents,
  completing,
  onSuccess,
}: {
  amountCents: number;
  completing: boolean;
  onSuccess: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;

    setProcessing(true);
    setError(null);

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
    });

    if (stripeError) {
      setError(stripeError.message || "Payment failed");
      setProcessing(false);
      return;
    }

    onSuccess();
  }

  const busy = processing || completing;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <PaymentElement />
      </div>
      {error && (
        <p className="text-[12px] text-red-400 rounded-lg border border-red-500/20 bg-red-500/10 p-2.5">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy || !stripe}
        className="w-full py-3 rounded-xl bg-amber-500 text-black text-[13px] font-semibold hover:bg-amber-400 disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors"
      >
        {busy ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            {completing ? "Unlocking…" : "Processing…"}
          </>
        ) : (
          <>Pay ${(amountCents / 100).toFixed(2)}</>
        )}
      </button>
    </form>
  );
}

function PromptBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard is blocked in some embedded contexts — the text is still
      // selectable, so there is nothing useful to report here.
    }
  }

  return (
    <div className="relative rounded-lg border border-white/[0.07] bg-black/40 p-2.5 pr-9">
      <pre className="text-[11.5px] text-gray-300 font-mono whitespace-pre-wrap break-words leading-[1.6]">
        {text}
      </pre>
      <button
        type="button"
        onClick={copy}
        aria-label="Copy prompt"
        className="absolute top-2 right-2 w-6 h-6 rounded-md border border-white/[0.08] bg-white/[0.03] flex items-center justify-center text-gray-500 hover:text-white hover:border-white/20 transition-colors"
      >
        {copied ? (
          <Check className="w-3 h-3 text-emerald-400" />
        ) : (
          <Copy className="w-3 h-3" />
        )}
      </button>
    </div>
  );
}

function MetaChip({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`px-2 py-0.5 rounded-full border border-white/[0.08] bg-white/[0.03] text-[10.5px] text-gray-500 ${className}`}
    >
      {children}
    </span>
  );
}
