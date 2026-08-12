import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";

type DownloadPayload = {
  purchaseId?: string;
};

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData, error: userError } =
      await supabaseAdmin.auth.getUser(token);

    if (userError || !userData?.user) {
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }

    const { purchaseId } = (await req.json().catch(() => ({}))) as DownloadPayload;

    if (!purchaseId) {
      return NextResponse.json(
        { error: "purchaseId is required" },
        { status: 400 },
      );
    }

    const { data: purchase, error: purchaseError } = await supabaseAdmin
      .from("purchased_assets")
      .select("id, download_count")
      .eq("id", purchaseId)
      .eq("buyer_id", userData.user.id)
      .single();

    if (purchaseError || !purchase) {
      return NextResponse.json(
        { error: purchaseError?.message || "Purchased asset not found" },
        { status: 404 },
      );
    }

    const nextDownloadCount = (purchase.download_count || 0) + 1;

    const { error: updateError } = await supabaseAdmin
      .from("purchased_assets")
      .update({
        download_count: nextDownloadCount,
        last_downloaded_at: new Date().toISOString(),
      })
      .eq("id", purchase.id)
      .eq("buyer_id", userData.user.id);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true, downloadCount: nextDownloadCount });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to record download",
      },
      { status: 500 },
    );
  }
}
