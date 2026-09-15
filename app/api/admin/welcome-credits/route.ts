import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import {
  DEFAULT_SIGNUP_WELCOME_CREDITS,
  SIGNUP_BONUS_ACTION,
  SIGNUP_WELCOME_CREDITS_KEY,
} from "@/lib/welcomeCredits";

const MAX_WELCOME_CREDITS = 100000;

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

    const { data, error } = await supabaseAdmin
      .from("platform_settings")
      .select("value_number, updated_at")
      .eq("key", SIGNUP_WELCOME_CREDITS_KEY)
      .maybeSingle();

    if (error) {
      return NextResponse.json({
        success: true,
        welcome_credits: DEFAULT_SIGNUP_WELCOME_CREDITS,
        is_default: true,
        granted_count: 0,
        granted_credits: 0,
        db_error: error.message,
        hint: "platform_settings table missing — run the signup welcome credits migration to enable persistence",
      });
    }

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

    const { welcome_credits } = await req.json();
    const credits = Math.floor(Number(welcome_credits));

    if (!Number.isFinite(credits) || credits < 0 || credits > MAX_WELCOME_CREDITS) {
      return NextResponse.json(
        {
          error: `welcome_credits must be a whole number between 0 and ${MAX_WELCOME_CREDITS}`,
        },
        { status: 400 },
      );
    }

    const { error } = await supabaseAdmin.from("platform_settings").upsert(
      {
        key: SIGNUP_WELCOME_CREDITS_KEY,
        value_number: credits,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );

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

    return NextResponse.json({ success: true, welcome_credits: credits });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected error" },
      { status: 500 },
    );
  }
}
