import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import {
  acknowledgeAudit,
  deleteLibraryAsset,
  getLibraryAsset,
  requestAnalysis,
  requestAudit,
  requestListing,
} from "@/lib/agency/library";

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Asset not found." }, { status: 404 });

/** GET /api/agency/library/:id — one asset with download URLs and audit history. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const detail = await getLibraryAsset(auth.userId, id);
  return detail ? NextResponse.json(detail) : notFound();
}

/**
 * POST /api/agency/library/:id — { action }:
 *   reanalyze   re-classify and re-score
 *   audit       run the audit agent on it now
 *   list        list it on the marketplace now (rights/audit blocks still apply)
 *   acknowledge accept its audit flags so they stop needing attention
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const { action } = await req.json().catch(() => ({ action: null }));
  const handlers: Record<string, (owner: string, asset: string) => Promise<boolean>> = {
    reanalyze: requestAnalysis,
    audit: requestAudit,
    list: requestListing,
    acknowledge: acknowledgeAudit,
  };
  const handler = handlers[action as string];
  if (!handler) return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  const done = await handler(auth.userId, id);
  return done ? NextResponse.json({ ok: true, action }) : notFound();
}

/** DELETE /api/agency/library/:id — remove the asset and its stored files. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  return (await deleteLibraryAsset(auth.userId, id)) ? NextResponse.json({ ok: true }) : notFound();
}
