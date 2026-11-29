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
    // A new name goes through the Enterprise workspace's rename, so the client's files, Studio
    // projects, Decision Layer runs, client links and API key limits keep pointing at it.
    const { data: current } = await supabaseAdmin
      .from("campaign_brands")
      .select("name")
      .eq("id", brandId)
      .eq("owner_id", caller.userId)
      .maybeSingle();
    if (!current) return notFound("Brand not found.");
    if (current.name !== fields.name) {
      const { data: taken } = await supabaseAdmin
        .from("campaign_brands")
        .select("id")
        .eq("owner_id", caller.userId)
        .eq("name", fields.name)
        .limit(1)
        .maybeSingle();
      if (taken) return badRequest(`You already have a brand called "${fields.name}".`);
      const { error: renameError } = await supabaseAdmin.rpc("enterprise_rename_client", {
        p_owner: caller.userId,
        p_from: current.name,
        p_to: fields.name,
      });
      if (renameError) throw new Error(renameError.message);
    }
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
    const { data: brand } = await supabaseAdmin
      .from("campaign_brands")
      .select("name")
      .eq("id", brandId)
      .eq("owner_id", caller.userId)
      .maybeSingle();
    if (!brand) return notFound("Brand not found.");
    // An agency's client with work filed under it is removed in the Enterprise workspace, which says
    // what happens to that work and keeps API keys limited to it from losing their limit.
    const filed = await Promise.all([
      supabaseAdmin.from("library_assets").select("id", { count: "exact", head: true }).eq("owner_id", caller.userId).eq("client_name", brand.name),
      supabaseAdmin.from("remix_projects").select("id", { count: "exact", head: true }).eq("owner_id", caller.userId).eq("client_name", brand.name),
      supabaseAdmin.from("enterprise_api_keys").select("id", { count: "exact", head: true }).eq("owner_id", caller.userId).is("revoked_at", null).contains("client_names", [brand.name]),
    ]);
    if (filed.some(({ count: n }) => (n ?? 0) > 0)) {
      return badRequest("This client has work filed under it. Remove it in Enterprise → Clients, which keeps that work.");
    }
    await supabaseAdmin.from("campaign_brands").delete().eq("id", brandId).eq("owner_id", caller.userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "delete brand");
  }
}
