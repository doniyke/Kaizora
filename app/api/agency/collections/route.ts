import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { createCollection, listCollections } from "@/lib/agency/collections";

/** GET /api/agency/collections — collections with file counts, covers and link stats. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ collections: await listCollections(auth.userId) });
}

/** POST /api/agency/collections — { name, description?, asset_ids? } */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const assetIds = Array.isArray(body.asset_ids)
    ? (body.asset_ids as unknown[]).filter((id): id is string => isUuid(id as string))
    : [];
  try {
    const collection = await createCollection(auth.userId, {
      name: String(body.name ?? ""),
      description: typeof body.description === "string" ? body.description : null,
      assetIds,
    });
    return NextResponse.json({ collection });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
