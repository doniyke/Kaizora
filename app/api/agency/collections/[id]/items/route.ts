import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { addToCollection, removeFromCollection } from "@/lib/agency/collections";

type Params = { params: Promise<{ id: string }> };

async function idsFrom(req: NextRequest): Promise<string[]> {
  const body = await req.json().catch(() => ({}));
  return Array.isArray(body.ids) ? (body.ids as unknown[]).filter((id): id is string => isUuid(id as string)) : [];
}

/** POST /api/agency/collections/:id/items — { ids }: add library files. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Collection not found." }, { status: 404 });

  const ids = await idsFrom(req);
  if (ids.length === 0) return NextResponse.json({ error: "Choose some files first." }, { status: 400 });
  try {
    return NextResponse.json({ added: await addToCollection(auth.userId, id, ids) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/** DELETE /api/agency/collections/:id/items — { ids }: take files out (they stay in the library). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Collection not found." }, { status: 404 });
  return NextResponse.json({ removed: await removeFromCollection(auth.userId, id, await idsFrom(req)) });
}
