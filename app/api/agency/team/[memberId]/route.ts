import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { removeMember, updateMember } from "@/lib/enterprise/team";
import { clientErrorResponse } from "@/lib/enterprise/http";

type Params = { params: Promise<{ memberId: string }> };

/** PATCH /api/agency/team/:id — { role?, clients? } (admins). */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const { memberId } = await params;
  try {
    return NextResponse.json(await updateMember(auth.actor, memberId, await req.json().catch(() => ({})), req));
  } catch (error) {
    return clientErrorResponse(error, "change their access");
  }
}

/** DELETE /api/agency/team/:id — remove someone (admins), or leave the workspace yourself. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const { memberId } = await params;
  try {
    return NextResponse.json(await removeMember(auth.actor, memberId, req));
  } catch (error) {
    return clientErrorResponse(error, "remove them");
  }
}
