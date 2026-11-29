import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { createApproval, listApprovals } from "@/lib/enterprise/approvals";
import { clientErrorResponse } from "@/lib/enterprise/http";

/** GET /api/agency/approvals?status=&client= — approvals, with which are waiting for this person. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  try {
    const params = req.nextUrl.searchParams;
    return NextResponse.json({ approvals: await listApprovals(auth.actor, { status: params.get("status"), client: params.get("client") }) });
  } catch (error) {
    return clientErrorResponse(error, "load approvals");
  }
}

/** POST /api/agency/approvals — { title, note?, asset_ids, client?, campaign? }: send files for approval. */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "edit");
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await createApproval(auth.actor, await req.json().catch(() => ({})), req), { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "send it for approval");
  }
}
