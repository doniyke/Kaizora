import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { lookupRemixRights } from "@/lib/remix/rights";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const userId = auth.userId;

  try {
    const { id: assetId } = await params;
    const lookup = await lookupRemixRights(userId, assetId);

    if (!lookup.found) {
      return NextResponse.json(
        { error: lookup.error ? lookup.error : "Asset not found" },
        { status: lookup.error ? 500 : 404 },
      );
    }

    return NextResponse.json({
      assetId,
      userId,
      ...lookup.rights,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load remix rights",
      },
      { status: 500 },
    );
  }
}
