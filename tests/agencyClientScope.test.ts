// Client-limited API keys (§23: access "scoped by workspace, client, and
// permitted action"). Rules first, then that every one of the 34 MCP tools
// goes through a client check, so no tool can be reached around the limit.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/agency/clientScopeRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const limited = (...clients: string[]) => rules.clientScopeFrom(clients);

test("the stored limit: null or empty means every client; names are kept exactly", () => {
  assert.deepEqual(rules.clientScopeFrom(null), { limited: false });
  assert.deepEqual(rules.clientScopeFrom(undefined), { limited: false });
  assert.deepEqual(rules.clientScopeFrom([]), { limited: false });
  assert.deepEqual(rules.clientScopeFrom(["", "  "]), { limited: false });
  assert.deepEqual(limited("Acme", "Globex"), { limited: true, clients: ["Acme", "Globex"] });
});

test("deny by default: a limited key reaches only its clients, never files without a client", () => {
  const scope = limited("Acme");
  assert.equal(rules.allowsClient(scope, "Acme"), true);
  assert.equal(rules.allowsClient(scope, "acme"), false, "exact names: the agency picks from its own list");
  assert.equal(rules.allowsClient(scope, "Globex"), false);
  assert.equal(rules.allowsClient(scope, null), false);
  assert.equal(rules.allowsClient(scope, undefined), false);
  assert.equal(rules.allowsClient(rules.UNLIMITED, null), true, "unlimited keys work as before");
});

test("making a key: names must be existing clients; 1-20, deduplicated", () => {
  const existing = ["Acme", "Globex", "Initech"];
  assert.deepEqual(rules.cleanKeyClients(undefined, existing), { ok: true, clients: null });
  assert.deepEqual(rules.cleanKeyClients([], existing), { ok: true, clients: null });
  assert.deepEqual(rules.cleanKeyClients([" Acme ", "Acme", "Globex"], existing), { ok: true, clients: ["Acme", "Globex"] });
  assert.equal(rules.cleanKeyClients(["Acme", "Umbrella"], existing).ok, false, "unknown client refused (typos can't make a silent key)");
  assert.equal(rules.cleanKeyClients("Acme", existing).ok, false);
  assert.equal(rules.cleanKeyClients([""], existing).ok, false);
  assert.equal(rules.cleanKeyClients([5], existing).ok, false);
  const many = Array.from({ length: 21 }, (_, i) => `C${i}`);
  assert.equal(rules.cleanKeyClients(many, many).ok, false, "at most 20");
});

test("library search: a limited key searches only its clients", () => {
  const scope = limited("Acme", "Globex");
  assert.deepEqual(rules.searchClientFilter(scope, undefined), { ok: true, clients: ["Acme", "Globex"] });
  assert.deepEqual(rules.searchClientFilter(scope, "Globex"), { ok: true, client: "Globex" });
  assert.deepEqual(rules.searchClientFilter(scope, "Initech"), { ok: false });
  assert.deepEqual(rules.searchClientFilter(scope, "__unassigned__"), { ok: false }, "files without a client stay hidden");
  assert.deepEqual(rules.searchClientFilter(rules.UNLIMITED, "Initech"), { ok: true, client: "Initech" });
  assert.deepEqual(rules.searchClientFilter(rules.UNLIMITED, ""), { ok: true });
});

test("new Remix project: limited keys must use one of their clients", () => {
  assert.deepEqual(rules.projectClientFor(limited("Acme"), undefined), { ok: true, client: "Acme" }, "one client: used by default");
  assert.equal(rules.projectClientFor(limited("Acme", "Globex"), undefined).ok, false, "several: must choose");
  assert.deepEqual(rules.projectClientFor(limited("Acme", "Globex"), "Globex"), { ok: true, client: "Globex" });
  assert.equal(rules.projectClientFor(limited("Acme"), "Globex").ok, false);
  assert.deepEqual(rules.projectClientFor(rules.UNLIMITED, undefined), { ok: true, client: null });
  assert.deepEqual(rules.projectClientFor(rules.UNLIMITED, " Acme "), { ok: true, client: "Acme" });
  assert.equal(rules.projectClientFor(rules.UNLIMITED, "x".repeat(81)).ok, false);
});

test("every MCP tool is covered: account-wide tools refused, single files checked, Remix guarded", () => {
  const s = read("../lib/agency/mcpServer.ts");
  const handler = (tool: string) => {
    const start = s.indexOf(`"${tool}",`);
    assert.ok(start > 0, tool);
    return s.slice(start, s.indexOf("server.registerTool(", start + 1) > 0 ? s.indexOf("server.registerTool(", start + 1) : s.length);
  };
  for (const tool of rules.ACCOUNT_WIDE_TOOLS) assert.match(handler(tool), new RegExp(`accountWide\\("${tool}"\\)`), tool);
  for (const tool of ["get_asset", "rescore_asset", "list_asset_on_marketplace", "unlist_asset"]) {
    assert.match(handler(tool), /if \(!\(await inScope\(\[asset_id\]\)\)\) return failure\(/, tool);
  }
  assert.match(handler("set_asset_privacy"), /if \(!\(await inScope\(asset_ids\)\)\) return failure\(/);
  assert.match(handler("search_library"), /searchClientFilter\(auth\.clientScope, args\.client\)/);
  assert.match(handler("search_library"), /clients: clientFilter\.clients,/);

  // All 51 tools are accounted for: 11 library tools above, 7 Enterprise workspace tools (each narrowed to
  // the key's clients), 33 Remix tools through runRemixTool.
  const tools = [...s.matchAll(/server\.registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.equal(tools.length, 51);
  const workspace = ["list_clients", "get_client_workspace", "list_decision_layer_runs", "get_decision_layer_run", "list_approvals", "list_campaigns", "get_campaign"];
  for (const tool of workspace) assert.match(handler(tool), /inClients\(|auth\.clientScope\.limited/, `${tool} is narrowed to the key's clients`);
  const library = new Set([...rules.ACCOUNT_WIDE_TOOLS, "get_asset", "rescore_asset", "list_asset_on_marketplace", "unlist_asset", "set_asset_privacy", "search_library", ...workspace]);
  for (const tool of tools.filter((t) => !library.has(t))) {
    assert.match(s, new RegExp(`runRemixTool\\(\\s*auth,\\s*"${tool}"`), `${tool} goes through the Remix guard`);
  }
  const guard = s.slice(s.indexOf("async function runRemixTool"), s.indexOf("function registerRemixReadTools"));
  assert.match(guard, /const clientRefusal = await remixClientRefusal\(auth\.ownerId, auth\.clientScope, tool, args\);/);
  assert.ok(guard.indexOf("remixClientRefusal(") < guard.indexOf("await run()"), "checked before the tool runs");
  assert.match(s, /clientScope: clientScopeFrom\(data\.client_names\)/);
});

test("Remix guard: owner-filtered lookups, 'not found' wording, same-client library files, cast refused", () => {
  const g = read("../lib/agency/clientScope.ts");
  assert.match(g, /if \(ACCOUNT_WIDE_REMIX_TOOLS\.has\(tool\)\) return LIMITED_KEY_REFUSAL;/);
  assert.match(g, /\.from\("remix_projects"\)\.select\("client_name"\)\.eq\("id", projectId\)\.eq\("owner_id", ownerId\)/);
  assert.match(g, /\.from\("remix_jobs"\)\.select\("project_id"\)\.eq\("id", args\.job_id\)\.eq\("owner_id", ownerId\)/);
  assert.match(g, /return "Project not found\.";/);
  assert.match(g, /if \(data\.client_name !== project\.client\) return "That library file belongs to a different client than this project\.";/);
  assert.match(g, /\(data \?\? \[\]\)\.length === ids\.length && \(data \?\? \[\]\)\.every/, "every requested file must exist and be allowed");
  for (const t of ["list_saved_cast", "save_to_cast", "add_cast_to_project"]) assert.ok(rules.ACCOUNT_WIDE_REMIX_TOOLS.has(t));
});

test("projects and keys: client saved at creation; lists filtered; settings let the agency choose clients", () => {
  assert.match(read("../lib/remix/projects.ts"), /\.\.\.\(input\.clientName \? \{ client_name: input\.clientName \} : \{\}\),/);
  assert.match(read("../lib/remix/projects.ts"), /if \(clients\) query = query\.in\("client_name", \[\.\.\.clients\]\);/);
  const api = read("../lib/remix/agentApi.ts");
  assert.match(api, /listProjects\(ownerId, limit, scope\.limited \? scope\.clients : undefined\)/);
  assert.match(api, /const forClient = projectClientFor\(scope, client\);/);
  const route = read("../app/api/agency/api-keys/route.ts");
  assert.match(route, /cleanKeyClients\(body\.clients, body\.clients \? await libraryClientNames\(auth\.userId\) : \[\]\)/);
  assert.doesNotMatch(route, /select\([^)]*key_hash/, "the key hash is never selected or sent back");
  assert.match(read("../app/connections/ConnectionsCards.tsx"), /Limit to clients \(optional\)/);
  assert.match(read("../supabase/migrations/20261114_agency_key_client_scope.sql"), /check \(client_names is null or cardinality\(client_names\) between 1 and 20\)/);
});
