import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import { retryPendingRoyaltyPayouts } from "@/lib/royaltyPayouts";

async function requireAdmin(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return { error: "Unauthorized", status: 401 as const };

  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user) return { error: "Invalid user", status: 401 as const };
  if (data.user.email !== SUPERADMIN_EMAIL) {
    return { error: "Forbidden", status: 403 as const };
  }

  return { user: data.user };
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const result = await retryPendingRoyaltyPayouts({
      originalCreatorId: body?.original_creator_id || null,
      payoutId: body?.payout_id || null,
      limit: body?.limit,
    });

    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to retry pending royalties" },
      { status: 500 },
    );
  }
}
