import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { deleteCollection, getCollection, updateCollection } from "@/lib/agency/collections";

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Collection not found." }, { status: 404 });

/** GET /api/agency/collections/:id — its files, its client links and recent link activity. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const detail = await getCollection(auth.userId, id);
  return detail ? NextResponse.json(detail) : notFound();
}

/** PATCH /api/agency/collections/:id — { name?, description? } */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const body = await req.json().catch(() => ({}));
  try {
    const updated = await updateCollection(auth.userId, id, {
      name: typeof body.name === "string" ? body.name : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
    });
    return updated ? NextResponse.json({ ok: true }) : notFound();
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/** DELETE /api/agency/collections/:id — the collection and its links; the files stay. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  return (await deleteCollection(auth.userId, id)) ? NextResponse.json({ ok: true }) : notFound();
}
