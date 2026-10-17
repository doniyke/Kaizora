import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { createShareLink, revokeShareLink } from "@/lib/agency/collections";
import { SHARE_EXPIRY_DAYS } from "@/lib/agency/shareLinks";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/agency/collections/:id/links — a private link for a client:
 * { label, password?, allow_download?, expires_in_days?: 7 | 30 | 90 | null }
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Collection not found." }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const days = body.expires_in_days == null ? null : Number(body.expires_in_days);
  if (!(SHARE_EXPIRY_DAYS as readonly (number | null)[]).includes(days)) {
    return NextResponse.json({ error: "Choose 7, 30 or 90 days, or no expiry." }, { status: 400 });
  }
  try {
    const link = await createShareLink(auth.userId, id, {
      label: String(body.label ?? ""),
      password: typeof body.password === "string" ? body.password : null,
      allowDownload: body.allow_download === true,
      expiresInDays: days,
    });
    return NextResponse.json({ link });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/** DELETE /api/agency/collections/:id/links — { link_id }: revoke it. The client sees "no longer available". */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (!isUuid(id) || !isUuid(body.link_id)) return NextResponse.json({ error: "Link not found." }, { status: 404 });
  return (await revokeShareLink(auth.userId, id, body.link_id))
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Link not found or already revoked." }, { status: 404 });
}
