import { NextRequest, NextResponse } from "next/server";
import { acceptInvite } from "@/lib/enterprise/team";
import { clientErrorResponse } from "@/lib/enterprise/http";
import { sessionUser } from "@/lib/enterprise/workspace";

/**
 * POST /api/agency/invites/accept — { token } from the invite email, or { id } of an invite to the
 * signed-in address. The signed-in address must be the invited one.
 */
export async function POST(req: NextRequest) {
  const user = await sessionUser(req);
  if (!user) return NextResponse.json({ error: "Sign in to accept the invite.", code: "SIGN_IN" }, { status: 401 });
  try {
    return NextResponse.json(await acceptInvite(user, await req.json().catch(() => ({})), req));
  } catch (error) {
    return clientErrorResponse(error, "accept the invite");
  }
}
