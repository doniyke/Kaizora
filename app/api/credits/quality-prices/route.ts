import { NextResponse } from "next/server";
import { qualityPriceList } from "@/lib/remix/qualityPriceList";

/**
 * GET — the Quality switch's prices for visitors: the landing page shows the studio's own settings,
 * Budget / Standard / Premium with credits per second, before anyone signs up (Charles 2026-11-21).
 * Public, like /api/credits/welcome: only the price list, nothing about any account. The studio keeps
 * reading the signed-in /api/remix/quality-prices.
 */
export async function GET() {
  return NextResponse.json({ success: true, prices: await qualityPriceList() });
}
