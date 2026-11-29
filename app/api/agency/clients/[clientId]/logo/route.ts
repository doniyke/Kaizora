import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { removeClientLogo, setClientLogo } from "@/lib/enterprise/clients";
import { MAX_LOGO_BYTES } from "@/lib/enterprise/clientRules";
import { clientErrorResponse, clientLimitedRefusal } from "@/lib/enterprise/http";

type Params = { params: Promise<{ clientId: string }> };

/** The body, read up to `max` bytes; null once it is bigger (a chunked upload declares no size). */
async function readCapped(req: NextRequest, max: number): Promise<Buffer | null> {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** POST /api/agency/clients/:id/logo — the logo file as the request body (PNG, JPEG or WebP, up to 2 MB). */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  // Refused before it is read when the size is declared and too big.
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_LOGO_BYTES) return NextResponse.json({ error: "The logo can be up to 2 MB." }, { status: 413 });
  try {
    const bytes = await readCapped(req, MAX_LOGO_BYTES);
    if (!bytes) return NextResponse.json({ error: "The logo can be up to 2 MB." }, { status: 413 });
    if (bytes.length === 0) return NextResponse.json({ error: "Choose a logo file." }, { status: 400 });
    return NextResponse.json({ logo_url: await setClientLogo(auth.userId, clientId, bytes) });
  } catch (error) {
    return clientErrorResponse(error, "save the logo");
  }
}

/** DELETE /api/agency/clients/:id/logo */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  try {
    await removeClientLogo(auth.userId, clientId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return clientErrorResponse(error, "remove the logo");
  }
}
