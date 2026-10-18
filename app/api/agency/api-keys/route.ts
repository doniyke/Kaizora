import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import {
  API_KEY_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  generateApiKey,
  isApiKeyScope,
} from "@/lib/agency/apiKeys";

const MAX_ACTIVE_KEYS = 20;

/** GET /api/agency/api-keys — keys for the MCP endpoint (prefixes only). */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const { data } = await supabaseAdmin
    .from("enterprise_api_keys")
    .select("id, name, key_prefix, scopes, last_used_at, revoked_at, created_at")
    .eq("owner_id", auth.userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  return NextResponse.json({ keys: data ?? [], scopes: API_KEY_SCOPES });
}

/** POST /api/agency/api-keys — make a key. The full key is in this response and nowhere else. */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? "").trim().slice(0, 80) || "MCP key";
  const scopes = Array.isArray(body.scopes)
    ? Array.from(new Set(body.scopes.filter((scope: unknown): scope is string => typeof scope === "string" && isApiKeyScope(scope))))
    : DEFAULT_API_KEY_SCOPES;
  if (scopes.length === 0) {
    return NextResponse.json({ error: "Pick at least one permission." }, { status: 400 });
  }

  const { count } = await supabaseAdmin
    .from("enterprise_api_keys")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", auth.userId)
    .is("revoked_at", null);
  if ((count ?? 0) >= MAX_ACTIVE_KEYS) {
    return NextResponse.json({ error: `Revoke an old key first (limit ${MAX_ACTIVE_KEYS}).` }, { status: 400 });
  }

  const { key, prefix, hash } = generateApiKey();
  const { data, error } = await supabaseAdmin
    .from("enterprise_api_keys")
    .insert({ owner_id: auth.userId, name, key_prefix: prefix, key_hash: hash, scopes })
    .select("id, name, key_prefix, scopes, created_at")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ key: data, secret: key });
}

/** DELETE /api/agency/api-keys?id= — revoke; the key stops working immediately. */
export async function DELETE(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const id = new URL(req.url).searchParams.get("id");
  if (!isUuid(id)) return NextResponse.json({ error: "Key not found." }, { status: 404 });

  const { data } = await supabaseAdmin
    .from("enterprise_api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner_id", auth.userId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  return data ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Key not found." }, { status: 404 });
}
