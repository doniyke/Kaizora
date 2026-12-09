// The Enterprise workspace by client and brand (build order step 1, Charles 2026-11-27).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const rules = await import(new URL("../lib/enterprise/clientRules.ts", import.meta.url).href);
const security = await import(new URL("../lib/enterprise/securityRules.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
/** A file without its comments: what people actually see. */
const visible = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const migration = read("supabase/migrations/20261129_enterprise_workspace.sql");

test("client names are cleaned like the library's, so names match exactly", () => {
  assert.equal(rules.cleanClientName("  Acme   Beverages "), "Acme Beverages");
  assert.equal(rules.cleanClientName(""), null);
  assert.equal(rules.cleanClientName(42), null);
  assert.equal(rules.cleanClientName("x".repeat(120))?.length, 80);
});

test("brand colors are hex codes, lowercased, deduped and capped", () => {
  assert.equal(rules.cleanColor("#ABC"), "#aabbcc");
  assert.equal(rules.cleanColor("1A2B3C"), "#1a2b3c");
  assert.equal(rules.cleanColor("red"), null);
  assert.equal(rules.cleanColor("#12345"), null);

  const ok = rules.cleanBrandKit({ colors: ["#FFF", "#ffffff", "#000"] });
  assert.deepEqual(ok, { ok: true, kit: { colors: ["#ffffff", "#000000"] } });
  assert.equal(rules.cleanBrandKit({ colors: ["#fff", "blue"] }).ok, false);
  const many = Array.from({ length: 9 }, (_, i) => `#00000${i}`);
  assert.equal(rules.cleanBrandKit({ colors: many }).ok, false);
});

test("the migration's color check matches what the rules let through", () => {
  const kit = rules.cleanBrandKit({ colors: ["#ABC", "#123456"] });
  const pattern = /\^#\[0-9a-f\]\{6\}\(,#\[0-9a-f\]\{6\}\)\*\$/;
  assert.match(migration, pattern);
  assert.match(kit.kit.colors.join(","), /^#[0-9a-f]{6}(,#[0-9a-f]{6})*$/);
});

test("fonts are names, not markup; guidelines are capped; absent fields stay unchanged", () => {
  assert.deepEqual(rules.cleanBrandKit({ fonts: ["Inter", " inter ", "Söhne", "IBM Plex Sans"] }), { ok: true, kit: { fonts: ["Inter", "Söhne", "IBM Plex Sans"] } });
  assert.equal(rules.cleanBrandKit({ fonts: ["<script>"] }).ok, false);
  assert.equal(rules.cleanBrandKit({ fonts: ["A", "B", "C", "D", "E"] }).ok, false);
  assert.equal(rules.cleanBrandKit({ guidelines: "x".repeat(3001) }).ok, false);
  assert.deepEqual(rules.cleanBrandKit({ guidelines: "  " }), { ok: true, kit: { guidelines: null } });
  assert.deepEqual(rules.cleanBrandKit({}), { ok: true, kit: {} });
});

test("a logo is known by its bytes; SVG and anything else is refused", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
  assert.equal(rules.sniffLogo(png), "png");
  assert.equal(rules.sniffLogo(jpeg), "jpeg");
  assert.equal(rules.sniffLogo(webp), "webp");
  assert.equal(rules.sniffLogo(svg), null);
  assert.equal(rules.sniffLogo(new Uint8Array(3)), null);
});

test("filing requests: known kinds, UUIDs only, capped, campaign only for files and projects", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.deepEqual(rules.cleanAssign({ kind: "projects", ids: [id, id], campaign: " Summer  Launch " }), { ok: true, kind: "projects", ids: [id], campaign: "Summer Launch" });
  assert.deepEqual(rules.cleanAssign({ kind: "decisions", ids: [id], campaign: "X" }), { ok: true, kind: "decisions", ids: [id] });
  assert.equal(rules.cleanAssign({ kind: "assets", ids: [id] }).ok, false);
  assert.equal(rules.cleanAssign({ kind: "links", ids: [id, "1; drop table"] }).ok, false);
  assert.equal(rules.cleanAssign({ kind: "links", ids: [] }).ok, false);
  const many = Array.from({ length: 101 }, (_, i) => `0f8fad5b-d9cb-469f-a165-${String(i).padStart(12, "0")}`);
  assert.equal(rules.cleanAssign({ kind: "projects", ids: many }).ok, false);
});

test("removal refusals are explained; other errors are not dressed up", () => {
  assert.match(rules.removalRefusal("KEYS_LIMITED") ?? "", /API keys are limited/);
  assert.match(rules.removalRefusal("ERROR: HAS_CAMPAIGNS") ?? "", /Merge it into another client/);
  assert.equal(rules.removalRefusal("connection reset"), null);
});

test("the Studio agent's brand section carries the whole kit", () => {
  const brief = rules.brandBrief({
    name: "Acme",
    voice: "Warm, plain",
    colors: ["#ff0000", "#000000"],
    fonts: ["Inter"],
    guidelines: "Logo bottom-right.\nNever show alcohol.",
  });
  assert.match(brief, /# Brand: Acme/);
  assert.match(brief, /#ff0000, #000000 \(the first is the main color\)/);
  assert.match(brief, /Brand fonts: Inter/);
  assert.match(brief, /  Never show alcohol\./);
  assert.doesNotMatch(brief, /Industry:/);
  assert.match(rules.brandBrief({ name: "Solo" }), /for the client "Solo"/);
});

test("a client's campaigns come from its files, Studio projects and Campaigns", () => {
  const list = rules.workspaceCampaigns(
    [{ campaign: "Summer", files: 10 }, { campaign: null, files: 3 }],
    [{ campaign_name: "Summer" }, { campaign_name: "Autumn" }, { campaign_name: null }],
    [{ name: "autumn" }, { name: "Summer" }],
  );
  assert.deepEqual(list, [
    { name: "Autumn", files: 0, projects: 1, campaigns: 0 },
    { name: "autumn", files: 0, projects: 0, campaigns: 1 },
    { name: "Summer", files: 10, projects: 1, campaigns: 1 },
  ]);
});

test("clients sort by last activity, then by name", () => {
  const sorted = rules.sortClients([
    { name: "b", last_activity: null, created_at: "" },
    { name: "a", last_activity: null, created_at: "" },
    { name: "z", last_activity: "2026-11-28T00:00:00Z", created_at: "" },
  ]);
  assert.deepEqual(sorted.map((c: { name: string }) => c.name), ["z", "a", "b"]);
});

test("swatch text reads on light and dark brand colors", () => {
  assert.equal(rules.textOn("#ffffff"), "#000000");
  assert.equal(rules.textOn("#111111"), "#ffffff");
  assert.equal(rules.textOn("nonsense"), "#ffffff");
});

test("the security summary counts live keys and live links only", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const summary = security.summarizeSecurity(
    [
      { client_names: ["Acme"], last_used_at: "2026-11-28T10:00:00Z" },
      { client_names: null, last_used_at: null },
    ],
    [
      { has_password: true, expires_at: null, allow_download: false },
      { has_password: false, expires_at: "2026-12-01T00:00:00Z", allow_download: true },
      { has_password: true, expires_at: "2026-11-01T00:00:00Z", allow_download: true },
    ],
    now,
  );
  assert.deepEqual(summary, {
    api_keys: { live: 2, client_limited: 1, never_used: 1, last_used_at: "2026-11-28T10:00:00Z" },
    links: { live: 2, with_password: 1, with_expiry: 1, downloads: 1 },
  });
});

test("the workspace's database functions are for the server only", () => {
  for (const fn of ["enterprise_sync_clients(uuid)", "enterprise_client_counts(uuid)", "enterprise_rename_client(uuid, text, text)", "enterprise_remove_client(uuid, text)"]) {
    assert.ok(migration.includes(`revoke execute on function public.${fn} from public, anon, authenticated;`), fn);
    assert.ok(migration.includes(`grant execute on function public.${fn} to service_role;`), fn);
  }
  assert.equal((migration.match(/security definer\s+set search_path = public/g) ?? []).length, 4);
});

test("a rename carries API key limits along, and a remove never leaves a key without its limit", () => {
  const rename = migration.slice(migration.indexOf("function public.enterprise_rename_client"), migration.indexOf("function public.enterprise_remove_client"));
  assert.match(rename, /update public\.enterprise_api_keys k[\s\S]*array_replace\(k\.client_names, p_from, p_to\)/);
  for (const table of ["library_assets", "library_imports", "remix_projects", "decision_layer_evaluations", "library_collections"]) {
    assert.match(rename, new RegExp(`update public\\.${table} set client_name = p_to`), table);
  }
  const remove = migration.slice(migration.indexOf("function public.enterprise_remove_client"));
  assert.ok(remove.indexOf("KEYS_LIMITED") < remove.indexOf("update public.library_assets"), "keys are checked before anything changes");
  assert.match(remove, /revoked_at is null and p_name = any\(client_names\)/);
});

function routeFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

test("every workspace route checks the agency account before anything else", () => {
  const routes = routeFiles("app/api/agency/clients");
  assert.ok(routes.length >= 9, String(routes.length));
  for (const route of routes) {
    const source = read(route);
    const handlers = source.match(/export (async )?function (GET|POST|PATCH|DELETE)/g) ?? [];
    const checks = source.match(/await requireAgencyAccount\(req(, "[a-z]+")?\)/g) ?? [];
    assert.ok(handlers.length > 0, route);
    // file() in items/route.ts serves POST and DELETE with one check.
    assert.ok(checks.length >= (route.endsWith("items/route.ts") ? 2 : handlers.length), route);
  }
});

test("every query in the workspace module is scoped to the owner", () => {
  const source = read("lib/enterprise/clients.ts");
  const updates = source.match(/\.from\("campaign_brands"\)\s*\.update\([^)]*\)[^;]*/g) ?? [];
  assert.ok(updates.length > 0);
  for (const update of updates) assert.match(update, /owner_id/, update);
  assert.match(source, /\.eq\(target\.owner, ownerId\)/);
});

test("renaming a brand in Campaigns renames the client everywhere", () => {
  const source = read("app/api/campaigns/brands/[brandId]/route.ts");
  assert.match(source, /rpc\("enterprise_rename_client"/);
  assert.match(source, /Remove it in Enterprise → Clients/);
});

test("a new brand with an existing client's name reuses that client", () => {
  const source = read("lib/campaigns/manage.ts");
  assert.match(source, /export async function saveBrand/);
  assert.match(source, /error\?\.code === "23505"/);
  assert.match(read("app/api/campaigns/brands/route.ts"), /saveBrand\(caller\.userId, fields\)/);
});

test("the Studio agent and Enhance get the client's brand kit", () => {
  for (const file of ["lib/remix/agentChat.ts", "lib/remix/promptEnhance.ts"]) {
    assert.match(read(file), /brandBriefFor\(userId, \(project as \{ client_name\?: string \| null \}\)\.client_name\)/, file);
  }
  assert.match(read("lib/campaigns/brief.ts"), /Brand guidelines \(follow them; the creator must too\)/);
});

test("the side panel and the overview: Enterprise, security first", () => {
  assert.match(read("app/components/kaizora/SidePanel.tsx"), /key: "agency", label: "Enterprise"/);
  assert.match(read("app/components/siteNav.ts"), /label: "Enterprise", href: "\/agency"/);
  const overview = read("app/agency/page.tsx");
  const full = overview.slice(overview.indexOf("export default function AgencyOverviewPage"));
  const ret = full.slice(full.lastIndexOf("return ("));
  const at = (tag: string) => {
    const index = ret.indexOf(tag);
    assert.ok(index >= 0, `${tag} is on the overview`);
    return index;
  };
  assert.ok(at("<SecurityStrip") < at("<HomeHero"), "security comes first");
  // Charles 2026-12-03 ("All I've seen is cards and forms"): the headline, then what needs this person.
  assert.ok(at("<HomeHero") < at("<NeedsYou") && at("<NeedsYou") < at("<GettingStarted"), "what needs you comes next");
  // Enterprise is campaigns and bulk content management (Charles 2026-11-30): campaigns right after getting started,
  // then the agents at work, then clients.
  assert.ok(at("<GettingStarted") < at("<CampaignProgress") && at("<CampaignProgress") < at("<AgentsAtWork"), "campaigns come next");
  assert.ok(at("<AgentsAtWork") < at("<ClientsPanel"), "then the agents at work, then clients");
  assert.match(read("app/components/enterpriseNav.ts"), /label: "Clients", icon: Building2, href: "\/agency\/clients"/);
});

test("Charles 2026-11-30: a signed-in Enterprise customer opening /enterprise lands in the workspace, not the sales form", () => {
  const page = read("app/enterprise/page.tsx");
  assert.match(page, /from\("agency_accounts"\)\.select\("\*"\)/, "every column, so an ended pilot can be told apart");
  assert.match(page, /from\("enterprise_members"\)\.select\("id"\)\.eq\("user_id", data\.user\.id\)\.eq\("status", "active"\)/);
  assert.match(page, /router\.replace\("\/agency"\)/);
  // Nothing about the marketplace or the models we run on.
  assert.doesNotMatch(visible("app/enterprise/page.tsx"), /Gemini|OpenAI|Anthropic|marketplace/i);
});

test("Charles 2026-11-30: no marketplace in the Enterprise workspace, imports always private", () => {
  for (const file of ["app/agency/agents/page.tsx", "app/agency/settings/page.tsx", "app/agency/layout.tsx", "app/agency/import/KeepPrivate.tsx", "app/agency/collections/page.tsx"]) {
    assert.doesNotMatch(visible(file), /listing agent|Auto-list|Private Vault is on|appears on the marketplace/, file);
  }
  for (const file of ["app/agency/import/UploadPanel.tsx", "app/agency/import/ConnectionsPanel.tsx"]) {
    assert.match(read(file), /keep_private: true/, file);
  }
  assert.doesNotMatch(read("app/agency/clients/[clientId]/page.tsx"), /totals\.listed/);
  assert.doesNotMatch(visible("app/agency/security/page.tsx"), /Gemini|OpenAI|Anthropic/);
});

test("Charles 2026-11-30: Join clips sits in the Studio, under Versions, and the joined version says so", () => {
  const rail = read("app/remix/studio/[projectId]/VersionList.tsx");
  assert.match(rail, /href=\{`\/remix\/sequence\?project=\$\{projectId\}`\}/);
  assert.match(rail, /Join clips/);
  assert.match(read("app/remix/sequence/page.tsx"), /Join clips/);
  assert.match(read("lib/enterprise/sequence.ts"), /label: `Joined video \(\$\{shots\.length\} clips\)`/);
  assert.match(read("lib/siteFrameRules.ts"), /"\/remix\/sequence"/);
});
