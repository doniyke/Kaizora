import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { requireRemixUser } from "@/lib/remix/auth";
import { lookupRemixRights } from "@/lib/remix/rights";
import { storeRemixOutputBuffer } from "@/lib/remix/outputStorage";

// A 4096px PNG is well under this; anything larger is not from our canvas.
const MAX_TRANSFORM_BYTES = 60 * 1024 * 1024;
const MAX_TRANSFORM_SIDE = 4096;
const PNG_DATA_URI = /^data:image\/png;base64,/;

function fail(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * POST /api/remix/transform — stores a Transform studio result.
 *
 * The browser renders rotate/flip/size on a canvas and sends the PNG here.
 * The server checks remix rights on the source image, confirms the upload is
 * a real PNG within size limits, and stores it in the user's outputs folder.
 * No AI is involved, so no credits are charged.
 */
export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const userId = auth.userId;

  const body = await req.json().catch(() => null);
  const sourceAssetId = body?.sourceAssetId;
  const image = body?.image;

  if (typeof sourceAssetId !== "string" || !sourceAssetId) {
    return fail(400, "Missing sourceAssetId.");
  }
  if (typeof image !== "string" || !PNG_DATA_URI.test(image)) {
    return fail(400, "Transform result must be a PNG image.");
  }

  try {
    const lookup = await lookupRemixRights(userId, sourceAssetId);
    if (!lookup.found) {
      return lookup.error
        ? fail(500, "Could not verify remix rights.")
        : fail(404, "Source asset not found.");
    }
    if (!lookup.rights.canTransform) {
      return fail(
        403,
        "Your license does not include remix rights for this asset. A Commercial or Royalty-Free license is required.",
      );
    }
    if (lookup.asset.content_type !== "image") {
      return fail(415, "Transform supports images only.");
    }

    const buffer = Buffer.from(image.slice(image.indexOf(",") + 1), "base64");
    if (buffer.length === 0 || buffer.length > MAX_TRANSFORM_BYTES) {
      return fail(413, "Transform result is empty or too large.");
    }

    // Decode, not just sniff: the bytes must really be a PNG of sane size.
    const meta = await sharp(buffer).metadata().catch(() => null);
    if (!meta || meta.format !== "png" || !meta.width || !meta.height) {
      return fail(400, "Transform result is not a valid PNG image.");
    }
    if (meta.width > MAX_TRANSFORM_SIDE || meta.height > MAX_TRANSFORM_SIDE) {
      return fail(413, `Transform result must be at most ${MAX_TRANSFORM_SIDE}px per side.`);
    }

    const stored = await storeRemixOutputBuffer(userId, buffer, "image", "image/png");
    return NextResponse.json({
      success: true,
      url: stored.url,
      width: meta.width,
      height: meta.height,
    });
  } catch (error) {
    console.error("[remix/transform] failed", {
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
    return fail(500, "Could not store the transformed image. Please try again.");
  }
}
