import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  getSignupWelcomeCredits,
  getWelcomeCreditsExpiryDays,
  grantWelcomeCredits,
} from "@/lib/welcomeCredits";

/**
 * GET — the current welcome amount. Public: the signup page advertises it.
 */
export async function GET() {
  const [credits, expiryDays] = await Promise.all([
    getSignupWelcomeCredits(),
    getWelcomeCreditsExpiryDays(),
  ]);
  return NextResponse.json({ credits, expiryDays, enabled: credits > 0 });
}

/**
 * POST — make sure the calling user has their welcome credits.
 *
 * The DB trigger normally does this at signup, so this is a safety net for
 * environments where the migration has not been run. It is idempotent and
 * cheap, and the client fires it without waiting on the result.
 */
export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get("authorization")?.replace("Bearer ", "");
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await grantWelcomeCredits(userData.user.id);
    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to grant welcome credits",
      },
      { status: 500 },
    );
  }
}
