import { NextResponse } from "next/server";
import Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { retryPendingRoyaltyPayouts } from "@/lib/royaltyPayouts";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-02-25.clover",
});

function normalizeRequirementList(values?: string[] | null) {
  return Array.isArray(values) ? values.filter(Boolean) : [];
}

function buildIssueSummary(account: Stripe.Account) {
  const requirements = account.requirements;
  const disabledReason = requirements?.disabled_reason || null;
  const currentlyDue = normalizeRequirementList(requirements?.currently_due);
  const eventuallyDue = normalizeRequirementList(requirements?.eventually_due);
  const pastDue = normalizeRequirementList(requirements?.past_due);
  const pendingVerification = normalizeRequirementList(
    requirements?.pending_verification,
  );
  const hasAcceptedTerms = Boolean(account.tos_acceptance?.date);

  if (!hasAcceptedTerms) {
    return {
      code: "terms_not_accepted",
      title: "Stripe terms acceptance required",
      message:
        "Your Stripe connected account terms have not been accepted yet. Open Stripe setup and accept the terms to enable payouts.",
    };
  }

  if (disabledReason === "requirements.past_due") {
    return {
      code: "requirements_past_due",
      title: "Stripe requirements are overdue",
      message:
        "Your Stripe account has overdue requirements. Complete the requested Stripe information to resume payouts.",
    };
  }

  if (disabledReason === "requirements.pending_verification") {
    return {
      code: "pending_verification",
      title: "Stripe is reviewing your account",
      message:
        "Stripe is reviewing submitted information. Payouts stay disabled until that review finishes.",
    };
  }

  if (currentlyDue.length > 0 || pastDue.length > 0) {
    return {
      code: "information_required",
      title: "More Stripe information is required",
      message:
        "Stripe still needs more business or account details before payouts can be enabled.",
    };
  }

  if (eventuallyDue.length > 0 || pendingVerification.length > 0) {
    return {
      code: "review_in_progress",
      title: "Stripe setup is still under review",
      message:
        "Stripe has your account in review or has follow-up requirements pending.",
    };
  }

  return {
    code: "not_ready",
    title: "Stripe payouts are not enabled yet",
    message:
      "Stripe returned to Kaizora, but the connected account is not ready for payouts yet.",
  };
}

export async function POST(req: Request) {
  try {
    console.log("🔍 [CHECK-STATUS] Starting...");

    // 1. Read auth token
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");

    if (!token) {
      console.log("❌ [CHECK-STATUS] No token");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 2. Get user
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    const user = data?.user;

    if (error || !user) {
      console.log("❌ [CHECK-STATUS] Invalid user:", error);
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }

    console.log("✅ [CHECK-STATUS] User:", user.id);

    // 3. Get Stripe account ID from DB
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("stripe_account_id, stripe_onboarding_status")
      .eq("id", user.id)
      .single();

    console.log("📦 [CHECK-STATUS] Profile:", profile);

    if (!profile?.stripe_account_id) {
      console.log("⚠️ [CHECK-STATUS] No stripe_account_id");
      return NextResponse.json({ status: "not_connected" });
    }

    console.log(
      "💳 [CHECK-STATUS] Retrieving Stripe account:",
      profile.stripe_account_id
    );

    // 4. Ask Stripe for account status
    const account = await stripe.accounts.retrieve(profile.stripe_account_id);

    console.log("📡 [CHECK-STATUS] Full Stripe Account Details:", {
      id: account.id,
      charges_enabled: account.charges_enabled,
      payouts_enabled: account.payouts_enabled,
      details_submitted: account.details_submitted,
      requirements: account.requirements,
      capabilities: account.capabilities,
      type: account.type,
    });

    const isCompleted =
      account.charges_enabled === true && account.payouts_enabled === true;

    console.log("📊 [CHECK-STATUS] isCompleted:", isCompleted);

    // 5. Update DB if completed
    if (isCompleted) {
      console.log("💾 [CHECK-STATUS] Updating profile to completed");
      await supabaseAdmin
        .from("profiles")
        .update({
          stripe_onboarding_status: "completed",
          stripe_connected_at: new Date().toISOString(),
        })
        .eq("id", user.id);

      try {
        const retryResult = await retryPendingRoyaltyPayouts({
          originalCreatorId: user.id,
          limit: 100,
        });
        console.log("🔁 [CHECK-STATUS] Retried pending royalties:", retryResult);
      } catch (retryError) {
        console.error(
          "⚠️ [CHECK-STATUS] Failed to retry pending royalties:",
          retryError,
        );
      }
    }

    // 6. Respond to frontend
    const issue = isCompleted ? null : buildIssueSummary(account);

    const response = {
      status: isCompleted ? "completed" : "pending",
      issue,
      requirements: {
        disabled_reason: account.requirements?.disabled_reason || null,
        currently_due: normalizeRequirementList(account.requirements?.currently_due),
        eventually_due: normalizeRequirementList(account.requirements?.eventually_due),
        past_due: normalizeRequirementList(account.requirements?.past_due),
        pending_verification: normalizeRequirementList(
          account.requirements?.pending_verification,
        ),
      },
      account: {
        id: account.id,
        charges_enabled: Boolean(account.charges_enabled),
        payouts_enabled: Boolean(account.payouts_enabled),
        details_submitted: Boolean(account.details_submitted),
        has_accepted_terms: Boolean(account.tos_acceptance?.date),
      },
      debug: {
        charges_enabled: account.charges_enabled,
        payouts_enabled: account.payouts_enabled,
        details_submitted: account.details_submitted,
      },
    };

    console.log("🎉 [CHECK-STATUS] Sending response:", response);

    return NextResponse.json(response);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("❌ [CHECK-STATUS] Error:", err);
    return NextResponse.json(
      {
        error: "Stripe check failed",
        details: message,
      },
      { status: 500 }
    );
  }
}
