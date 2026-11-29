import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { cancelApproval, commentOnApproval, decideApproval, getApproval, resubmitApproval } from "@/lib/enterprise/approvals";
import { clientErrorResponse } from "@/lib/enterprise/http";

type Params = { params: Promise<{ approvalId: string }> };

/** GET /api/agency/approvals/:id — files, steps, history, the client's link and feedback. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const { approvalId } = await params;
  try {
    return NextResponse.json(await getApproval(auth.actor, approvalId));
  } catch (error) {
    return clientErrorResponse(error, "load the approval");
  }
}

/**
 * POST /api/agency/approvals/:id — { action: decide, decision, note? } (the step's deciders) ·
 * { action: comment, note } (anyone) · { action: resubmit, note? } (editors) · { action: cancel }.
 * Each action checks its own permission.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const { approvalId } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    switch (body.action) {
      case "decide":
        return NextResponse.json(await decideApproval(auth.actor, approvalId, body, req));
      case "comment":
        return NextResponse.json(await commentOnApproval(auth.actor, approvalId, body));
      case "resubmit": {
        const edit = await requireAgencyAccount(req, "edit");
        if (!edit.ok) return edit.response;
        return NextResponse.json(await resubmitApproval(auth.actor, approvalId, body, req));
      }
      case "cancel":
        return NextResponse.json(await cancelApproval(auth.actor, approvalId, req));
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (error) {
    return clientErrorResponse(error, "update the approval");
  }
}
