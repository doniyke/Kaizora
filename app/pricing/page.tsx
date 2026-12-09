"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Brain,
  BookOpen,
  Check,
  CheckCircle,
  ChevronDown,
  Image,
  Loader2,
  Music,
  RefreshCw,
  Video,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabaseClient";
import { DEFAULT_PRICING_FAQS, type PricingFaq } from "@/lib/pricingFaqs";
import { pricingPageRows } from "@/lib/remix/pricingPageRows";
import { QUALITY_INFO, QUALITY_TIERS, type QualityTier } from "@/lib/remix/qualityRules";
import { openAuth } from "@/app/components/kaizora/AuthModal";
import { useWelcomeCredits } from "@/app/components/kaizora/useWelcomeCredits";
import BusinessPlans from "./BusinessPlans";

type AvailableCode = {
  code: string;
  percentOff: number | null;
  amountOff: number | null;
  firstTimeOnly: boolean;
};

type ValidateResult = {
  valid: boolean;
  eligible?: boolean;
  code?: string;
  percentOff?: number | null;
  amountOff?: number | null;
  firstTimeOnly?: boolean;
  error?: string;
};

type BillingView = "month" | "year";

interface Plan {
  id: string;
  name: string;
  price: number;
  credits: number;
  description: string | null;
  features: string[];
  popular?: boolean;
  active?: boolean;
  billing_interval: BillingView;
  discount_percent: number;
}

interface ActionCost {
  id: string;
  action: string;
  credits: number;
  note: string;
  icon: string;
}

interface CreditSubscription {
  id: string;
  plan_id: string;
  plan_name: string;
  price: number | null;
  credits: number;
  billing_interval: BillingView;
  discount_percent: number;
  status: string;
  stripe_subscription_id: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
}

const ICON_MAP: Record<string, LucideIcon> = {
  Brain,
  RefreshCw,
  Zap,
  Video,
  Music,
  Image,
  BookOpen,
};

function discountLabel(
  percentOff: number | null | undefined,
  amountOff: number | null | undefined,
): string {
  if (percentOff) return `${percentOff}% off`;
  if (amountOff) return `$${(amountOff / 100).toFixed(2)} off`;
  return "";
}

function FaqItem({
  question,
  answer,
  isOpen,
  onToggle,
}: {
  question: string;
  answer: string;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="border-b border-white/[0.06] last:border-b-0">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-4 px-4 md:px-6 py-4 text-left cursor-pointer group"
      >
        <span
          className={`text-[14px] md:text-[15px] font-medium transition-colors ${
            isOpen ? "text-white" : "text-gray-300 group-hover:text-white"
          }`}
        >
          {question}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-gray-400 shrink-0 transition-transform duration-300 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>
      <div
        className={`overflow-hidden transition-all duration-300 ${
          isOpen ? "max-h-60 px-4 md:px-6 pb-4" : "max-h-0 px-4 md:px-6"
        }`}
      >
        <p className="text-[13px] md:text-sm text-gray-400 leading-relaxed">
          {answer}
        </p>
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  currentSubscription,
  appliedCoupon,
  loading,
  onSelectPlan,
}: {
  plan: Plan;
  currentSubscription: CreditSubscription | null;
  appliedCoupon: {
    code: string;
    percentOff: number | null;
    amountOff: number | null;
  } | null;
  loading: boolean;
  onSelectPlan: (plan: Plan) => void;
}) {
  const discountedPrice = appliedCoupon
    ? appliedCoupon.percentOff
      ? plan.price * (1 - appliedCoupon.percentOff / 100)
      : appliedCoupon.amountOff
        ? Math.max(0, plan.price - appliedCoupon.amountOff / 100)
        : plan.price
    : plan.price;
  const isAnnual = plan.billing_interval === "year";
  const isCurrent = currentSubscription?.plan_id === plan.id;
  const currentPlanPrice = currentSubscription?.price ?? null;
  const currentPlanCredits = currentSubscription?.credits ?? null;
  const isHigherTier = currentSubscription
    ? currentPlanPrice !== null
      ? plan.price > currentPlanPrice
      : currentPlanCredits !== null
        ? plan.credits > currentPlanCredits
        : false
    : false;
  const isLowerTier = currentSubscription
    ? currentPlanPrice !== null
      ? plan.price < currentPlanPrice
      : currentPlanCredits !== null
        ? plan.credits < currentPlanCredits
        : false
    : false;
  const annualMonthlyEquivalent = isAnnual ? plan.price / 12 : null;
  const annualOriginalPrice =
    isAnnual && plan.discount_percent > 0 && plan.discount_percent < 100
      ? plan.price / (1 - plan.discount_percent / 100)
      : plan.price;
  const annualSavings = Math.max(0, annualOriginalPrice - plan.price);
  const originalPrice = isAnnual && plan.discount_percent > 0
    ? annualOriginalPrice
    : plan.price;

  const buttonDisabled = loading || isCurrent;
  const isPlanChangeAction = !!currentSubscription && !isCurrent;
  const buttonLabel = loading
    ? "Redirecting..."
    : isCurrent
      ? "Current Plan"
      : currentSubscription
        ? isHigherTier
          ? `Upgrade to ${plan.name}`
          : isLowerTier
            ? `Downgrade to ${plan.name}`
            : `Change to ${plan.name}`
        : `Subscribe to ${plan.name}`;

  return (
    <div
      className={`relative flex flex-col rounded-2xl border p-5 md:p-6 shadow-[0_14px_36px_rgba(0,0,0,0.4)] transition-colors duration-300 ${
        plan.popular
          ? "border-white/25 bg-[#121214]"
          : "border-white/[0.06] bg-[#121214] hover:border-white/20"
      }`}
    >
      {plan.popular && (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap">
          <span className="rounded-full text-[11px] px-3 py-1 bg-[#121214] text-gray-200 uppercase tracking-wider font-medium border border-white/25">
            Most creators choose this
          </span>
        </div>
      )}

      <div className="mb-4">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-base md:text-lg font-semibold text-white">
            {plan.name}
          </h3>
          {isAnnual && plan.discount_percent > 0 && (
            <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] text-emerald-300">
              Save {plan.discount_percent}%
            </span>
          )}
          {isCurrent && (
            <span className="rounded-full text-[11px] px-2 py-0.5 bg-white/5 text-gray-300 uppercase tracking-wider font-medium border border-white/10">
              Current Plan
            </span>
          )}
        </div>
        <p className="mt-1 text-[13px] text-gray-400">
          {plan.description}
        </p>
      </div>

      <div className="mb-1 flex items-end gap-2">
        <span className="text-3xl md:text-4xl font-bold text-white">
          ${discountedPrice.toFixed(2)}
        </span>
        <span className="text-sm text-gray-400 mb-1">
          /{isAnnual ? "year" : "month"}
        </span>
        {(appliedCoupon || (isAnnual && plan.discount_percent > 0)) && (
          <span className="text-sm md:text-base font-medium text-gray-500 line-through mb-1">
            ${originalPrice.toFixed(2)}
          </span>
        )}
      </div>

      <div className="mb-2 flex items-center gap-2 flex-wrap">
        <span className="rounded-full text-sm font-semibold text-gray-100 bg-white/[0.08] px-2.5 py-0.5">
          {plan.credits.toLocaleString()} credits
        </span>
      </div>

      {isAnnual && (
        <div className="mb-4 text-xs text-gray-400">
          ${annualMonthlyEquivalent?.toFixed(2)}/mo
          {annualSavings > 0 && (
            <span className="ml-2">Save ${annualSavings.toFixed(2)}/year</span>
          )}
        </div>
      )}

      <ul className="mb-6 flex-1 space-y-2.5">
        {plan.features.map((feature, idx) => (
          <li
            key={idx}
            className="flex items-start gap-2 text-[13px] md:text-sm text-gray-300"
          >
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <div className="mt-auto">
        {appliedCoupon && (
          <p className="mb-1.5 text-center text-xs text-emerald-400">
            {appliedCoupon.code} ·{" "}
            {discountLabel(appliedCoupon.percentOff, appliedCoupon.amountOff)} applied
          </p>
        )}
        <button
          onClick={() => onSelectPlan(plan)}
          disabled={buttonDisabled}
          className={`w-full h-11 rounded-xl text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
            plan.popular
              ? "bg-rose-600 hover:bg-rose-500 text-white"
              : isPlanChangeAction
                ? "border border-white/15 text-gray-200 hover:border-rose-500 hover:bg-rose-600 hover:text-white"
              : "border border-white/15 text-gray-200 hover:border-white/30 hover:text-white"
          }`}
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Redirecting...
            </>
          ) : (
            buttonLabel
          )}
        </button>
      </div>
    </div>
  );
}

function PricingPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Personal plans and credit packs, or the business plans (Charles 2026-12-09, as on Higgsfield): in the address,
  // so /enterprise and a sales email can link straight to the business plans.
  const audience = searchParams.get("for") === "business" ? "business" : "personal";
  const setAudience = (next: "personal" | "business") => router.replace(next === "business" ? "/pricing?for=business" : "/pricing", { scroll: false });
  const [billingView, setBillingView] = useState<BillingView>("month");
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [faqs, setFaqs] = useState<PricingFaq[]>(DEFAULT_PRICING_FAQS);
  const [monthlyPlans, setMonthlyPlans] = useState<Plan[]>([]);
  const [annualPlans, setAnnualPlans] = useState<Plan[]>([]);
  const [actionCosts, setActionCosts] = useState<ActionCost[]>([]);
  // The landing page's two facts, here too: the free credits for a visitor, and the studio's price a second.
  const welcome = useWelcomeCredits();
  const [visitor, setVisitor] = useState(false);
  const [qualityPrices, setQualityPrices] = useState<Partial<Record<QualityTier, { video10s: number; image: number }>> | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => live && setVisitor(!data.session));
    fetch("/api/credits/quality-prices")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { prices?: Partial<Record<QualityTier, { video10s: number; image: number }>> } | null) => live && d?.prices && setQualityPrices(d.prices))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [currentSubscription, setCurrentSubscription] =
    useState<CreditSubscription | null>(null);
  const [pageLoading, setPageLoading] = useState(true);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [availableCodes, setAvailableCodes] = useState<AvailableCode[]>([]);
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [couponChecking, setCouponChecking] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    percentOff: number | null;
    amountOff: number | null;
  } | null>(null);

  const visiblePlans =
    billingView === "year" ? annualPlans : monthlyPlans;

  const getAccessToken = async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || null;
  };

  const fetchPricing = async () => {
    try {
      const [plansRes, costsRes] = await Promise.all([
        fetch("/api/admin/plans"),
        fetch("/api/admin/pricing"),
      ]);
      const plansData = await plansRes.json();
      const costsData = await costsRes.json();

      const activePlans = (plansData.plans || []).filter(
        (p: Plan) => p.active !== false,
      );
      setMonthlyPlans(
        activePlans.filter((p: Plan) => p.billing_interval === "month"),
      );
      setAnnualPlans(
        activePlans.filter((p: Plan) => p.billing_interval === "year"),
      );
      setActionCosts(costsData.costs || []);
    } catch {
      // silent
    } finally {
      setPageLoading(false);
    }
  };

  const fetchFaqs = async () => {
    try {
      const res = await fetch("/api/admin/pricing-faqs");
      const data = await res.json();
      setFaqs(data.faqs || DEFAULT_PRICING_FAQS);
    } catch {
      setFaqs(DEFAULT_PRICING_FAQS);
    }
  };

  const fetchCurrentSubscription = async () => {
    const token = await getAccessToken();
    if (!token) {
      setCurrentSubscription(null);
      return;
    }

    try {
      const res = await fetch("/api/credits/subscription", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setCurrentSubscription(data.subscription || null);
    } catch {
      setCurrentSubscription(null);
    }
  };

  useEffect(() => {
    fetchPricing();
    fetchCurrentSubscription();
    fetchFaqs();

    (async () => {
      const token = await getAccessToken();
      const r = await fetch("/api/credits/discounts", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const d = await r.json();
      setAvailableCodes(d.codes || []);
    })().catch(() => {});

    const plansSub = supabase
      .channel("pricing-plans")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "credit_plans" },
        () => fetchPricing(),
      )
      .subscribe();

    const costsSub = supabase
      .channel("pricing-costs")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "credit_action_costs" },
        () => fetchPricing(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(plansSub);
      supabase.removeChannel(costsSub);
    };
  }, []);

  useEffect(() => {
    if (searchParams.get("sub_success") === "true") {
      setToast({
        type: "success",
        message: "Subscription started successfully.",
      });
      fetchCurrentSubscription();
      router.replace("/pricing");
    } else if (searchParams.get("sub_cancelled") === "true") {
      setToast({
        type: "error",
        message: "Checkout cancelled. No charge was made.",
      });
      router.replace("/pricing");
    } else if (searchParams.get("credit_success") === "true") {
      setToast({
        type: "success",
        message: "Credits purchased successfully! Your balance has been updated.",
      });
      router.replace("/pricing");
    } else if (searchParams.get("credit_cancelled") === "true") {
      setToast({
        type: "error",
        message: "Payment cancelled. No charge was made.",
      });
      router.replace("/pricing");
    }
  }, [searchParams, router]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const applyCoupon = async (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!code || couponChecking) return;
    setCouponChecking(true);
    setCouponError(null);

    let res: ValidateResult;
    try {
      const token = await getAccessToken();
      const r = await fetch("/api/credits/validate-coupon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ code }),
      });
      res = await r.json();
    } catch {
      res = { valid: false, error: "Could not validate code" };
    }
    setCouponChecking(false);

    if (!res.valid) {
      setAppliedCoupon(null);
      setCouponError(res.error || "Invalid code");
    } else if (res.eligible === false) {
      setAppliedCoupon(null);
      setCouponError("Not eligible - first purchase only");
    } else {
      setAppliedCoupon({
        code,
        percentOff: res.percentOff ?? null,
        amountOff: res.amountOff ?? null,
      });
      setCouponError(null);
    }
  };

  const clearCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput("");
    setCouponError(null);
  };

  const handleSubscribe = async (planId: string) => {
    const token = await getAccessToken();
    if (!token) {
      router.push("/login");
      return;
    }

    setLoadingPlan(planId);
    try {
      const res = await fetch("/api/credits/subscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          planId,
          couponCode: appliedCoupon?.code,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Checkout failed");

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: unknown) {
      setToast({
        type: "error",
        message: err instanceof Error ? err.message : "Something went wrong",
      });
      setLoadingPlan(null);
    }
  };

  const handlePlanSelection = (plan: Plan) => {
    if (currentSubscription && currentSubscription.plan_id !== plan.id) {
      router.push("/credits");
      return;
    }

    void handleSubscribe(plan.id);
  };

  if (pageLoading) {
    return (
      <div className="min-h-screen text-white flex items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white">
      {toast && (
        <div
          className={`fixed top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 border text-sm font-medium shadow-lg backdrop-blur-sm transition-all duration-500 ${
            toast.type === "success"
              ? "bg-green-500/15 border-green-500/30 text-green-400"
              : "bg-red-500/15 border-red-500/30 text-red-400"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          {toast.message}
          <button
            onClick={() => setToast(null)}
            className="ml-2 hover:opacity-70 transition-opacity cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* In the landing page's look (Charles 2026-11-21: "The pricing page for sure needs an ui update"). */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-10 md:pt-14 pb-12 md:pb-20">
        <div className="mb-8 flex justify-center">
          <div role="tablist" aria-label="Plans for" className="inline-grid grid-cols-2 rounded-full border border-white/10 bg-[#121214] p-1">
            {(["personal", "business"] as const).map((key) => (
              <button
                key={key}
                role="tab"
                aria-selected={audience === key}
                onClick={() => setAudience(key)}
                className={`rounded-full px-5 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                  audience === key ? "bg-white text-black" : "text-gray-400 hover:text-white"
                }`}
              >
                {key === "personal" ? "Personal" : "Business"}
              </button>
            ))}
          </div>
        </div>

        {audience === "business" ? (
          <>
            <div className="mb-8 md:mb-10 text-center md:text-left">
              <p className="text-[12px] font-semibold uppercase tracking-[0.3em] text-rose-300">Business plans</p>
              <h1 className="mt-2 text-3xl md:text-5xl font-semibold tracking-tight">Campaigns at scale, for your whole team</h1>
              <p className="mt-3 max-w-3xl text-[15px] text-gray-400">
                For brands, agencies and in-house teams: agents run every campaign from brief to posted content, with your clients, your
                team and real creators.
              </p>
            </div>
            <BusinessPlans />
          </>
        ) : (
        <>
        <div className="mb-8 md:mb-10 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="text-center md:text-left">
            <p className="text-[12px] font-semibold uppercase tracking-[0.3em] text-rose-300">Pricing</p>
            <h1 className="mt-2 text-3xl md:text-5xl font-semibold tracking-tight">
              Power your creative pipeline
            </h1>
            <p className="mt-3 text-[15px] text-gray-400">
              Credits scale with you: upgrade, downgrade, or cancel anytime.
            </p>
          </div>

          <div className="flex justify-center md:justify-end">
            <div className="relative inline-grid grid-cols-2 rounded-xl border border-white/10 p-1 bg-[#121214]">
              <span
                aria-hidden="true"
                className={`absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-lg bg-rose-600 transition-all duration-300 ease-out ${
                  billingView === "month" ? "left-1" : "left-[calc(50%+3px)]"
                }`}
              />
              <button
                onClick={() => setBillingView("month")}
                className={`relative z-10 px-4 py-2 text-[13px] font-medium transition-colors duration-300 cursor-pointer ${
                  billingView === "month"
                    ? "text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingView("year")}
                className={`relative z-10 px-4 py-2 text-[13px] font-medium transition-colors duration-300 cursor-pointer ${
                  billingView === "year"
                    ? "text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                Annual
              </button>
            </div>
          </div>
        </div>

        {/* A visitor sees the free credits first, as on the landing page. */}
        {visitor && welcome && (
          <div className="mb-8 flex flex-col items-center justify-between gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4 text-center sm:flex-row sm:text-left md:p-5">
            <p className="text-[15px] text-emerald-100">
              <span className="font-semibold text-emerald-300">Start free:</span> sign up and get {welcome.credits.toLocaleString("en-US")} credits to try everything, then pick a plan when you need more.
            </p>
            <button
              type="button"
              onClick={() => openAuth({ mode: "signup", title: "Sign up free", reason: `Get ${welcome.credits.toLocaleString("en-US")} credits to start. No plan needed.` })}
              className="h-10 shrink-0 rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white hover:bg-rose-500"
            >
              Sign up free
            </button>
          </div>
        )}

        {currentSubscription && (
          <div className="mb-8 rounded-2xl border border-white/[0.1] bg-[#121214] p-4 md:p-5 text-center">
            <p className="text-sm text-white">
              Current plan: <span className="font-semibold">{currentSubscription.plan_name}</span>
            </p>
            {currentSubscription.current_period_end && (
              <p className="mt-1 text-xs text-gray-400">
                {currentSubscription.cancel_at_period_end ? "Access ends" : "Renews"} on{" "}
                {new Date(currentSubscription.current_period_end).toLocaleDateString()}
              </p>
            )}
            <button
              onClick={() => router.push("/credits")}
              className="mt-3 h-9 rounded-lg px-4 text-[13px] border border-white/15 text-gray-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
            >
              Manage in Credits
            </button>
          </div>
        )}

        <div className="grid gap-4 md:gap-5 md:grid-cols-3">
          {visiblePlans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              currentSubscription={currentSubscription}
              appliedCoupon={appliedCoupon}
              loading={loadingPlan === plan.id}
              onSelectPlan={handlePlanSelection}
            />
          ))}
        </div>

        {visiblePlans.length === 0 && (
          <div className="rounded-2xl border border-white/[0.1] bg-[#121214] p-8 text-center text-sm text-gray-400">
            No {billingView === "year" ? "annual" : "monthly"} plans are active yet.
          </div>
        )}

        <div className="mt-5 md:mt-6 flex flex-col items-center text-center">
          {appliedCoupon ? (
            <div className="inline-flex items-center gap-2 px-3 py-2 border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-400">
              <CheckCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="font-mono">{appliedCoupon.code}</span>
              <span>
                · {discountLabel(appliedCoupon.percentOff, appliedCoupon.amountOff)} applied
              </span>
              <button
                onClick={clearCoupon}
                className="ml-1 text-emerald-400/70 hover:text-emerald-300 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : !couponOpen ? (
            <button
              onClick={() => setCouponOpen(true)}
              className="text-[13px] text-gray-400 hover:text-white underline underline-offset-2 cursor-pointer"
            >
              Have a discount code?
            </button>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-sm space-y-2"
            >
              <div className="flex justify-center gap-2">
                <input
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => e.key === "Enter" && applyCoupon(couponInput)}
                  placeholder="Enter code"
                  className="w-44 rounded-lg bg-[#121214] border border-white/15 px-3 py-2 text-[13px] text-white font-mono uppercase placeholder:normal-case focus:outline-none focus:border-rose-500/50"
                />
                <button
                  onClick={() => applyCoupon(couponInput)}
                  disabled={couponChecking}
                  className="rounded-lg px-4 py-2 text-[13px] font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {couponChecking ? "..." : "Apply"}
                </button>
              </div>
              {couponError && (
                <p className="flex items-center justify-center gap-1 text-[11px] text-amber-400">
                  <XCircle className="h-3 w-3" />
                  {couponError}
                </p>
              )}
              {availableCodes.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {availableCodes.map((c) => (
                    <button
                      key={c.code}
                      onClick={() => {
                        setCouponInput(c.code);
                        applyCoupon(c.code);
                      }}
                      className="rounded-md px-2 py-0.5 text-xs font-mono border border-white/15 text-gray-300 hover:border-rose-500/40 hover:text-white transition-colors cursor-pointer"
                    >
                      {c.code} · {discountLabel(c.percentOff, c.amountOff)}
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </div>
        </>
        )}

        {/* What a video costs: the studio's own three qualities, per second (as on the prompt box). */}
        <section className="mt-14 md:mt-20" aria-labelledby="costs-title">
          <h2 id="costs-title" className="text-xl md:text-2xl font-semibold tracking-tight text-center md:text-left">
            What do credits cost?
          </h2>
          <p className="mt-1 text-[14px] text-gray-400 text-center md:text-left">
            A video is priced by its length, on the quality you pick in the studio. You only pay for what the agent makes.
          </p>
          {qualityPrices && (
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              {QUALITY_TIERS.map((tier) => {
                const p = qualityPrices[tier];
                if (!p) return null;
                const perSecond = p.video10s / 10;
                return (
                  <div key={tier} data-tier={tier} className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5">
                    <p className="text-[15px] font-semibold text-white">{QUALITY_INFO[tier].label}</p>
                    <p className="mt-2 flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold text-white tabular-nums">{Number.isInteger(perSecond) ? perSecond : perSecond.toFixed(1)}</span>
                      <span className="text-sm text-gray-400">credits a second</span>
                    </p>
                    <p className="mt-1 text-[13px] text-gray-400 tabular-nums">
                      {p.video10s} credits for a 10 s video · {p.image} for an image
                    </p>
                    <p className="mt-3 text-[13px] leading-relaxed text-gray-400">{QUALITY_INFO[tier].summary}</p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.06] bg-[#121214]">
            {pricingPageRows(actionCosts).map((item, idx) => {
              const Icon = ICON_MAP[item.icon] || Zap;
              return (
                <div
                  key={item.id || idx}
                  className="flex items-center justify-between gap-3 px-4 md:px-6 py-3.5 border-b border-white/[0.06]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.06]">
                      <Icon className="h-4 w-4 text-gray-300" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-white">{item.note}</p>
                      <p className="text-xs text-gray-400 capitalize">{item.action.replace(/_/g, " ")}</p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-1 text-[12px] font-semibold text-gray-200 tabular-nums">
                    {item.credits} credits
                  </span>
                </div>
              );
            })}
            <div className="flex items-center justify-between gap-3 px-4 md:px-6 py-3.5">
              <div className="flex items-center gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.06]">
                  <BookOpen className="h-4 w-4 text-gray-300" />
                </span>
                <div>
                  <p className="text-[14px] font-medium text-white">Upload &amp; save assets</p>
                  <p className="text-xs text-gray-400">Store content in your vault</p>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-400/10 px-2.5 py-1 text-[12px] font-semibold text-emerald-300">Free</span>
            </div>
          </div>
        </section>

        <div className="mt-6 md:mt-8 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
            <p className="text-[12px] font-semibold uppercase tracking-[0.3em] text-gray-300">
              Recycle. Remix. <span className="text-rose-400">Resell.</span>
            </p>
            <h2 className="mt-2 text-lg md:text-xl font-semibold">Marketplace fees</h2>
            <p className="mt-1.5 text-[14px] text-gray-400 leading-relaxed">
              Platform takes a percentage of completed sales. No publishing fees. No upfront selling costs.
            </p>
            <p className="mt-3 text-[14px] font-medium text-gray-200">KAIZORA only makes money when creators do.</p>
          </div>
          <div className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
            <h2 className="text-lg md:text-xl font-semibold">Enterprise &amp; Agency</h2>
            <p className="mt-1.5 text-[14px] text-gray-300 leading-relaxed">
              Campaigns from brief to posted content for your clients and your team, your whole content library in one place, and your own agents over MCP.
            </p>
            {audience === "business" ? (
              <Link
                href="/enterprise"
                className="mt-4 inline-flex h-10 items-center rounded-xl border border-white/15 px-4 text-[13px] font-semibold text-gray-100 hover:border-white/30 transition-colors"
              >
                See what Enterprise does
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAudience("business");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="mt-4 inline-flex h-10 items-center rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white hover:bg-rose-500 transition-colors cursor-pointer"
              >
                See business plans
              </button>
            )}
          </div>
        </div>

        <section className="mt-14 md:mt-20" aria-labelledby="faq-title">
          <h2 id="faq-title" className="text-xl md:text-2xl font-semibold tracking-tight text-center md:text-left mb-4">
            Frequently asked questions
          </h2>
          <div className="overflow-hidden rounded-2xl border border-white/[0.06] bg-[#121214]">
            {faqs.map((faq, idx) => (
              <FaqItem
                key={faq.id}
                question={faq.question}
                answer={faq.answer}
                isOpen={openFaq === idx}
                onToggle={() => setOpenFaq(openFaq === idx ? null : idx)}
              />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export default function PricingPage() {
  return (
    <Suspense>
      <PricingPageInner />
    </Suspense>
  );
}
