import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { badRequest, errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { cleanBrand } from "@/lib/campaigns/manage";

type Params = { params: Promise<{ brandId: string }> };

/** PATCH /api/campaigns/brands/:brandId — the brief agent uses the new details from the next brief on. */
export async function PATCH(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { brandId } = await params;
  if (!validId(brandId)) return notFound();
  const fields = cleanBrand(await readBody(req));
  if (!fields) return badRequest("Give the brand a name.");
  try {
    const { data, error } = await supabaseAdmin
      .from("campaign_brands")
      .update(fields)
      .eq("id", brandId)
      .eq("owner_id", caller.userId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return notFound("Brand not found.");
    return NextResponse.json({ brand: data });
  } catch (error) {
    return errorResponse(error, "update brand");
  }
}

/** DELETE /api/campaigns/brands/:brandId — only a brand no campaign uses. */
export async function DELETE(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { brandId } = await params;
  if (!validId(brandId)) return notFound();
  try {
    const { count } = await supabaseAdmin
      .from("campaigns")
      .select("id", { count: "exact", head: true })
      .eq("brand_id", brandId)
      .eq("owner_id", caller.userId);
    if ((count ?? 0) > 0) return badRequest("This brand has campaigns, so it can't be removed.");
    await supabaseAdmin.from("campaign_brands").delete().eq("id", brandId).eq("owner_id", caller.userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "delete brand");
  }
}
