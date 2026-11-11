// Server side of client-limited API keys (rules in clientScopeRules.ts). Every
// lookup is filtered by owner first, so a limit can only narrow what the key's
// own account already reaches. Refusals reuse the ordinary "not found" text, so
// a limited key can't tell another client's item from one that doesn't exist.

import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  ACCOUNT_WIDE_REMIX_TOOLS,
  LIMITED_KEY_REFUSAL,
  allowsClient,
  type ClientScope,
} from "@/lib/agency/clientScopeRules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The distinct client names in an agency's library (what a key can be limited to). */
export async function libraryClientNames(ownerId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.rpc("library_client_campaigns", { p_owner: ownerId });
  if (error) throw new Error(error.message);
  const names = (data as Array<{ client_name: string | null }> | null ?? [])
    .map((r) => r.client_name)
    .filter((n): n is string => typeof n === "string" && n.length > 0);
  return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
}

/** True when every id is a library file of this owner that the scope allows. */
export async function assetsInClientScope(ownerId: string, scope: ClientScope, assetIds: readonly string[]): Promise<boolean> {
  if (!scope.limited) return true;
  const ids = Array.from(new Set(assetIds));
  if (ids.length === 0 || ids.some((id) => !UUID.test(id))) return false;
  const { data, error } = await supabaseAdmin.from("library_assets").select("id, client_name").eq("owner_id", ownerId).in("id", ids);
  if (error) throw new Error(error.message);
  return (data ?? []).length === ids.length && (data ?? []).every((a) => allowsClient(scope, a.client_name));
}

async function projectClient(ownerId: string, projectId: string): Promise<{ found: boolean; client: string | null }> {
  if (!UUID.test(projectId)) return { found: false, client: null };
  const { data, error } = await supabaseAdmin.from("remix_projects").select("client_name").eq("id", projectId).eq("owner_id", ownerId).maybeSingle();
  if (error) throw new Error(error.message);
  return { found: !!data, client: (data?.client_name as string | null) ?? null };
}

/**
 * Why a client-limited key may not run this Remix tool with these arguments,
 * or null. Runs before the tool, for every Remix tool.
 */
export async function remixClientRefusal(ownerId: string, scope: ClientScope, tool: string, args: Record<string, unknown>): Promise<string | null> {
  if (!scope.limited) return null;
  if (ACCOUNT_WIDE_REMIX_TOOLS.has(tool)) return LIMITED_KEY_REFUSAL;

  let projectId = typeof args.project_id === "string" ? args.project_id : null;
  if (!projectId && typeof args.job_id === "string") {
    if (!UUID.test(args.job_id)) return "Job not found.";
    const { data, error } = await supabaseAdmin.from("remix_jobs").select("project_id").eq("id", args.job_id).eq("owner_id", ownerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return "Job not found.";
    projectId = data.project_id as string;
    const project = await projectClient(ownerId, projectId);
    return project.found && allowsClient(scope, project.client) ? null : "Job not found.";
  }
  if (!projectId) return null;

  const project = await projectClient(ownerId, projectId);
  if (!project.found || !allowsClient(scope, project.client)) return "Project not found.";

  // A library file used as a reference must be this project's client's.
  if (typeof args.library_asset_id === "string") {
    if (!UUID.test(args.library_asset_id)) return "Library file not found.";
    const { data, error } = await supabaseAdmin.from("library_assets").select("client_name").eq("id", args.library_asset_id).eq("owner_id", ownerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || !allowsClient(scope, data.client_name)) return "Library file not found.";
    if (data.client_name !== project.client) return "That library file belongs to a different client than this project.";
  }
  return null;
}
