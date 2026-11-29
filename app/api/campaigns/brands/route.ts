import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { badRequest, errorResponse, readBody, requireUser } from "@/lib/campaigns/http";
import { cleanBrand, saveBrand } from "@/lib/campaigns/manage";

/** GET /api/campaigns/brands — the brands (an agency's clients) this account runs campaigns for. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const agency = await loadAgencyAccount(caller.userId);
    // An agency's clients are its brands: every client in its Enterprise workspace is one to pick here.
    if (agency?.status === "active") {
      const { error: syncError } = await supabaseAdmin.rpc("enterprise_sync_clients", { p_owner: caller.userId });
      if (syncError) console.warn("[campaigns] client sync failed", syncError.message);
    }
    const { data } = await supabaseAdmin.from("campaign_brands").select("*").eq("owner_id", caller.userId).order("name");
    return NextResponse.json({
      brands: data ?? [],
      // Agencies call them clients, and get deliveries filed in their library.
      is_agency: Boolean(agency && agency.status === "active"),
    });
  } catch (error) {
    return errorResponse(error, "list brands");
  }
}

/** POST /api/campaigns/brands — { name, website?, industry?, description?, audience?, voice? } */
export async function POST(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const fields = cleanBrand(await readBody(req));
  if (!fields) return badRequest("Give the brand a name.");
  try {
    // An existing brand (an agency's client) of the same name is reused, not doubled.
    return NextResponse.json({ brand: await saveBrand(caller.userId, fields) }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "create brand");
  }
}
