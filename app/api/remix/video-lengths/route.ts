import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { getActionCost } from "@/lib/credits";
import { remixVideoActionKey } from "@/lib/remix/pricing";
import { LONG_VIDEO_DURATIONS, VIDEO_RESOLUTIONS } from "@/lib/remix/blueprintRules";
import { offeredVideoLengths } from "@/lib/remix/videoLengthRules";

/** GET — the video lengths offered now per resolution (20–30 s only once the superadmin has priced them). */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const prices = new Map<string, number>();
  await Promise.all(
    VIDEO_RESOLUTIONS.flatMap((res) =>
      LONG_VIDEO_DURATIONS.map(async (d) => prices.set(`${res}:${d}`, await getActionCost(remixVideoActionKey(res, d)))),
    ),
  );
  return NextResponse.json({ success: true, lengths: offeredVideoLengths((res, d) => prices.get(`${res}:${d}`) ?? 0) });
}
