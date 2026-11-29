import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { resendInvite } from "@/lib/enterprise/team";
import { clientErrorResponse } from "@/lib/enterprise/http";

/** POST /api/agency/team/:id/resend — a fresh invite link (the old one stops working). Admins. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const { memberId } = await params;
  try {
    return NextResponse.json(await resendInvite(auth.actor, memberId, req));
  } catch (error) {
    return clientErrorResponse(error, "send the invite again");
  }
}
