import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import {
  DEFAULT_SIGNUP_WELCOME_CREDITS,
  DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS,
  SIGNUP_BONUS_ACTION,
  SIGNUP_WELCOME_CREDITS_KEY,
  SIGNUP_WELCOME_EXPIRY_DAYS_KEY,
} from "@/lib/welcomeCredits";

const MAX_WELCOME_CREDITS = 100000;
const MAX_EXPIRY_DAYS = 3650;

async function requireSuperadmin(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return null;

  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user || data.user.email !== SUPERADMIN_EMAIL) return null;
  return data.user;
}

// GET — current setting, plus how many accounts have been granted so far.
export async function GET(req: NextRequest) {
  try {
    if (!(await requireSuperadmin(req))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: settingRows, error } = await supabaseAdmin
      .from("platform_settings")
      .select("key, value_number, updated_at")
      .in("key", [SIGNUP_WELCOME_CREDITS_KEY, SIGNUP_WELCOME_EXPIRY_DAYS_KEY]);

    if (error) {
      return NextResponse.json({
        success: true,
        welcome_credits: DEFAULT_SIGNUP_WELCOME_CREDITS,
        expiry_days: DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS,
        is_default: true,
        granted_count: 0,
        granted_credits: 0,
        db_error: error.message,
        hint: "platform_settings table missing — run the signup welcome credits migration to enable persistence",
      });
    }

    const data = (settingRows || []).find(
      (row) => row.key === SIGNUP_WELCOME_CREDITS_KEY,
    );
    const expiryRow = (settingRows || []).find(
      (row) => row.key === SIGNUP_WELCOME_EXPIRY_DAYS_KEY,
    );

    // One row per granted account, so this doubles as the grant count.
    const { data: grantRows } = await supabaseAdmin
      .from("credit_transactions")
      .select("amount")
      .eq("action", SIGNUP_BONUS_ACTION);

    const grantedCredits = (grantRows || []).reduce(
      (sum, row: { amount: number | null }) => sum + (row.amount || 0),
      0,
    );

    return NextResponse.json({
      success: true,
      welcome_credits:
        data?.value_number != null
          ? Math.floor(Number(data.value_number))
          : DEFAULT_SIGNUP_WELCOME_CREDITS,
      expiry_days:
        expiryRow?.value_number != null
          ? Math.floor(Number(expiryRow.value_number))
          : DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS,
      is_default: !data,
      updated_at: data?.updated_at || null,
      granted_count: grantRows?.length || 0,
      granted_credits: grantedCredits,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected error" },
      { status: 500 },
    );
  }
}

// POST — change the amount. 0 turns the grant off for future signups.
export async function POST(req: NextRequest) {
  try {
    if (!(await requireSuperadmin(req))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { welcome_credits, expiry_days } = await req.json();
    const credits = Math.floor(Number(welcome_credits));

    if (!Number.isFinite(credits) || credits < 0 || credits > MAX_WELCOME_CREDITS) {
      return NextResponse.json(
        {
          error: `welcome_credits must be a whole number between 0 and ${MAX_WELCOME_CREDITS}`,
        },
        { status: 400 },
      );
    }

    const now = new Date().toISOString();
    const rows = [
      {
        key: SIGNUP_WELCOME_CREDITS_KEY,
        value_number: credits,
        updated_at: now,
      },
    ];

    // The window only moves when it is sent, so saving the amount alone does
    // not quietly reset it.
    let days: number | undefined;
    if (expiry_days !== undefined) {
      days = Math.floor(Number(expiry_days));
      if (!Number.isFinite(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
        return NextResponse.json(
          {
            error: `expiry_days must be a whole number between 1 and ${MAX_EXPIRY_DAYS}`,
          },
          { status: 400 },
        );
      }
      rows.push({
        key: SIGNUP_WELCOME_EXPIRY_DAYS_KEY,
        value_number: days,
        updated_at: now,
      });
    }

    const { error } = await supabaseAdmin
      .from("platform_settings")
      .upsert(rows, { onConflict: "key" });

    if (error) {
      return NextResponse.json(
        {
          error:
            "Could not save the welcome amount. Did you run the signup welcome credits migration?",
          details: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      welcome_credits: credits,
      ...(days !== undefined ? { expiry_days: days } : {}),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected error" },
      { status: 500 },
    );
  }
}
