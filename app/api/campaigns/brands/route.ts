import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { badRequest, errorResponse, readBody, requireUser } from "@/lib/campaigns/http";
import { cleanBrand } from "@/lib/campaigns/manage";

/** GET /api/campaigns/brands — the brands (an agency's clients) this account runs campaigns for. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const [{ data }, agency] = await Promise.all([
      supabaseAdmin.from("campaign_brands").select("*").eq("owner_id", caller.userId).order("name"),
      loadAgencyAccount(caller.userId),
    ]);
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
    const { data, error } = await supabaseAdmin
      .from("campaign_brands")
      .insert({ owner_id: caller.userId, ...fields })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ brand: data }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "create brand");
  }
}
