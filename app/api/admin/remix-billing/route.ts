import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { isSuperadminUserId } from "@/lib/superadminServer";
import { validateRetryBillingInput, estimateRemixCredits } from "@/lib/remix/billingRules";
import { loadRetryBilling, saveRetryBilling } from "@/lib/remix/billingSettings";
import { getActionCost } from "@/lib/credits";

async function requireSuperadmin(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return { response: auth.response };
  if (!(await isSuperadminUserId(auth.userId))) {
    return { response: NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 }) };
  }
  return { userId: auth.userId };
}

/** GET — current remix retry billing rules and what they mean for an image remix. */
export async function GET(req: NextRequest) {
  const gate = await requireSuperadmin(req);
  if (gate.response) return gate.response;

  try {
    const settings = await loadRetryBilling();
    const example = estimateRemixCredits(await getActionCost("remix_image"), settings);
    return NextResponse.json({ success: true, settings, example });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to load" },
      { status: 500 },
    );
  }
}

/** POST — update the rules. Applies to blueprints created from now on. */
export async function POST(req: NextRequest) {
  const gate = await requireSuperadmin(req);
  if (gate.response) return gate.response;

  try {
    const checked = validateRetryBillingInput(await req.json().catch(() => null));
    if (!checked.ok) return NextResponse.json({ success: false, error: checked.error }, { status: 400 });

    await saveRetryBilling(checked.settings);
    console.info("[admin/remix-billing] updated", { by: gate.userId, settings: checked.settings });
    const example = estimateRemixCredits(await getActionCost("remix_image"), checked.settings);
    return NextResponse.json({ success: true, settings: checked.settings, example });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to save" },
      { status: 500 },
    );
  }
}
