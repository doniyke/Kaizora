import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { inviteMembers, listTeam } from "@/lib/enterprise/team";
import { clientErrorResponse } from "@/lib/enterprise/http";

/** GET /api/agency/team — the owner, members and open invites, and seats used. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await listTeam(auth.actor));
  } catch (error) {
    return clientErrorResponse(error, "load the team");
  }
}

/** POST /api/agency/team — { emails, role, clients? }: invite people (admins). */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await inviteMembers(auth.actor, await req.json().catch(() => ({})), req), { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "send the invites");
  }
}
