// The security summary on the Enterprise overview: API keys, client links and which AI model reads the files.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { summarizeSecurity, type KeyRow, type LinkRow } from "@/lib/enterprise/securityRules";

export async function securitySummary(ownerId: string) {
  const [{ data: keys }, { data: links }, { data: model }] = await Promise.all([
    supabaseAdmin.from("enterprise_api_keys").select("client_names, last_used_at").eq("owner_id", ownerId).is("revoked_at", null),
    supabaseAdmin.from("library_share_links").select("password_hash, expires_at, allow_download").eq("owner_id", ownerId).is("revoked_at", null),
    supabaseAdmin.from("enterprise_model_connections").select("provider, model, enabled").eq("owner_id", ownerId).maybeSingle(),
  ]);
  // The password hash never leaves the server: only whether there is one.
  const linkRows: LinkRow[] = ((links ?? []) as Array<LinkRow & { password_hash: string | null }>).map((l) => ({
    has_password: Boolean(l.password_hash),
    expires_at: l.expires_at,
    allow_download: l.allow_download,
  }));
  return {
    ...summarizeSecurity((keys ?? []) as KeyRow[], linkRows),
    model: model && model.enabled ? { provider: model.provider as string, model: model.model as string } : null,
  };
}
