import { NextResponse } from "next/server";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";

export async function GET() {
  try {
    const platform_fee_percent = await getPlatformFeePercent();
    return NextResponse.json({ success: true, platform_fee_percent });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Failed to load platform fee",
      },
      { status: 500 },
    );
  }
}
