import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import {
  API_KEY_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  generateApiKey,
  isApiKeyScope,
} from "@/lib/agency/apiKeys";
import { libraryClientNames } from "@/lib/agency/clientScope";
import { cleanKeyClients } from "@/lib/agency/clientScopeRules";

const MAX_ACTIVE_KEYS = 20;
const KEY_COLUMNS = "id, name, key_prefix, scopes, last_used_at, revoked_at, created_at";

/** GET /api/agency/api-keys — keys for the MCP endpoint (prefixes only), and the clients a key can be limited to. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const list = (columns: string) =>
    supabaseAdmin
      .from("enterprise_api_keys")
      .select(columns)
      .eq("owner_id", auth.userId)
      .is("revoked_at", null)
      .order("created_at", { ascending: false });
  // Before 20261114 there is no client_names column: list the keys without it.
  let { data, error } = await list(`${KEY_COLUMNS}, client_names`);
  if (error) ({ data, error } = await list(KEY_COLUMNS));

  return NextResponse.json({
    keys: data ?? [],
    scopes: API_KEY_SCOPES,
    clients: await libraryClientNames(auth.userId).catch(() => []),
  });
}

/**
 * POST /api/agency/api-keys — make a key. The full key is in this response and
 * nowhere else. Optional `clients`: limit the key to some of the library's clients.
 */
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
  const clients = cleanKeyClients(body.clients, body.clients ? await libraryClientNames(auth.userId) : []);
  if (!clients.ok) return NextResponse.json({ error: clients.error }, { status: 400 });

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
    .insert({
      owner_id: auth.userId,
      name,
      key_prefix: prefix,
      key_hash: hash,
      scopes,
      // Only sent for a limited key: an unlimited key still saves before 20261114 is run.
      ...(clients.clients ? { client_names: clients.clients } : {}),
    })
    .select(clients.clients ? "id, name, key_prefix, scopes, client_names, created_at" : "id, name, key_prefix, scopes, created_at")
    .single();
  if (error) {
    return NextResponse.json(
      { error: clients.clients ? "Client limits need the latest database update. Ask your admin to run it, then try again." : error.message },
      { status: 500 },
    );
  }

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
