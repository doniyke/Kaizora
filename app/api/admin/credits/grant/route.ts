import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  buildCreditUpdate,
  CREDIT_BUCKET_COLUMNS,
  getCreditBuckets,
} from "@/lib/creditBuckets";
import { isSuperadminUserId } from "@/lib/superadminServer";

type GrantRequestBody = {
  adminId?: string;
  userIds?: string[];
  credits?: number;
  note?: string;
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as GrantRequestBody;
    const adminId = body.adminId?.trim();
    const credits = Math.floor(Number(body.credits));
    const note = (body.note || "").trim();
    const requestedUserIds = Array.from(
      new Set(
        (body.userIds || [])
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );

    if (!adminId) {
      return NextResponse.json({ error: "Missing adminId" }, { status: 400 });
    }

    if (!(await isSuperadminUserId(adminId))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    if (!requestedUserIds.length) {
      return NextResponse.json(
        { error: "Select at least one user" },
        { status: 400 },
      );
    }

    if (!Number.isFinite(credits) || credits < 0) {
      return NextResponse.json(
        { error: "Credits must be 0 or greater" },
        { status: 400 },
      );
    }

    const { data: profiles, error: profilesError } = await supabaseAdmin
      .from("profiles")
      .select("id, role")
      .in("id", requestedUserIds);

    if (profilesError) {
      throw profilesError;
    }

    const eligibleUserIds = (profiles || [])
      .filter((profile) => profile.id !== adminId && profile.role !== "superadmin")
      .map((profile) => profile.id);

    if (!eligibleUserIds.length) {
      return NextResponse.json(
        { error: "No eligible users found for this grant" },
        { status: 400 },
      );
    }

    const { data: existingCredits, error: creditsError } = await supabaseAdmin
      .from("user_credits")
      .select(
        `user_id, total_purchased, ${CREDIT_BUCKET_COLUMNS}`,
      )
      .in("user_id", eligibleUserIds);

    if (creditsError) {
      throw creditsError;
    }

    const creditsByUserId = new Map(
      (existingCredits || []).map((row) => [row.user_id, row]),
    );
    const now = new Date().toISOString();

    const updates = eligibleUserIds
      .filter((userId) => creditsByUserId.has(userId))
      .map((userId) => {
        const current = creditsByUserId.get(userId)!;
        const buckets = getCreditBuckets(current);
        const nextPurchasedCredits = buckets.purchasedCredits + credits;

        return {
          user_id: userId,
          ...buildCreditUpdate(
            buckets.subscriptionCredits,
            nextPurchasedCredits,
          ),
          total_purchased: (current.total_purchased || 0) + credits,
        };
      });

    const inserts = eligibleUserIds
      .filter((userId) => !creditsByUserId.has(userId))
      .map((userId) => ({
        user_id: userId,
        ...buildCreditUpdate(0, credits),
        total_purchased: credits,
        total_spent: 0,
        created_at: now,
      }));

    if (updates.length) {
      const { error } = await supabaseAdmin.from("user_credits").upsert(updates, {
        onConflict: "user_id",
      });
      if (error) throw error;
    }

    if (inserts.length) {
      const { error } = await supabaseAdmin.from("user_credits").insert(inserts);
      if (error) throw error;
    }

    const description = note
      ? `Superadmin bonus credit grant: ${note}`
      : "Superadmin bonus credit grant";

    const { error: txError } = await supabaseAdmin
      .from("credit_transactions")
      .insert(
        eligibleUserIds.map((userId) => ({
          user_id: userId,
          amount: credits,
          type: "bonus",
          action: "superadmin_grant",
          description,
          created_at: now,
        })),
      );

    if (txError) {
      throw txError;
    }

    return NextResponse.json({
      success: true,
      grantedUsers: eligibleUserIds.length,
      creditsEach: credits,
      totalCreditsGranted: eligibleUserIds.length * credits,
    });
  } catch (error: unknown) {
    console.error("Error granting admin credits:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to grant credits",
      },
      { status: 500 },
    );
  }
}
