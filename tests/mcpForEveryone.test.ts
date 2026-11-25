// MCP and the CLI for every account (Charles 2026-11-26: "For the other platforms even regular users have
// access to MCP or CLI"): Remix Studio scopes for everyone, the library scopes for agency accounts only, a
// suspended agency still refused, and "MCP & CLI" in the side panel for every signed-in account.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const keys = await import(new URL("../lib/agency/apiKeys.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("every account may use the Remix Studio scopes; agencies may use all of them", () => {
  assert.deepEqual(keys.scopesFor(false), ["remix:read", "remix:write"]);
  assert.deepEqual(keys.scopesFor(true), Object.keys(keys.API_KEY_SCOPES));
  assert.deepEqual(keys.defaultScopesFor(false), ["remix:read"]);
  assert.deepEqual(keys.defaultScopesFor(true), keys.DEFAULT_API_KEY_SCOPES);
  assert.equal(keys.defaultScopesFor(false).includes("remix:write"), false, "paid actions stay opt-in");
});

test("a key's scopes outside its account's reach do nothing", () => {
  assert.deepEqual([...keys.effectiveScopes(["library:read", "remix:read", "listings:write"], false)], ["remix:read"]);
  assert.deepEqual([...keys.effectiveScopes(["library:read", "remix:read"], true)], ["library:read", "remix:read"]);
  assert.deepEqual([...keys.effectiveScopes(null, true)], []);
  assert.deepEqual([...keys.effectiveScopes(["made:up"], true)], []);
});

test("MCP: any account's key works, a suspended agency's doesn't, and client limits stay", () => {
  const server = read("../lib/agency/mcpServer.ts");
  assert.match(server, /if \(account && account\.status !== "active"\) return null;/);
  assert.doesNotMatch(server, /if \(!account \|\| account\.status !== "active"\) return null;/);
  assert.match(server, /scopes: effectiveScopes\(data\.scopes, agency\)/);
  assert.match(server, /clientScope: clientScopeFrom\(data\.client_names\)/, "a limit only narrows, never dropped");
  assert.match(server, /part of KAIZORA's Agency and Enterprise plans/);
});

test("keys route: signed-in owners only, scopes checked against the account, client limits for agencies", () => {
  const route = read("../app/api/agency/api-keys/route.ts");
  assert.equal((route.match(/await requireKeyOwner\(req\)/g) ?? []).length, 3, "GET, POST and DELETE");
  assert.doesNotMatch(route, /requireAgencyAccount/);
  assert.match(route, /const allowed = new Set<string>\(scopesFor\(auth\.agency\)\);/);
  assert.match(route, /if \(body\.clients && !auth\.agency\)/);
  const access = read("../lib/agency/access.ts");
  assert.match(access, /export async function requireKeyOwner/);
  assert.match(access, /if \(account && account\.status !== "active"\)/);
});

test("MCP & CLI is in the side panel for everyone, and the old address forwards", () => {
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel, /\{ key: "connections", label: "MCP & CLI", icon: Plug, href: "\/connections", gated: true \}/);
  const business = panel.slice(panel.indexOf('title: "Business"'), panel.indexOf('key: "pricing"'));
  assert.ok(business.indexOf('key: "connections"') > business.indexOf('key: "enterprise"'), "after the agency/enterprise choice, not inside it");
  assert.match(read("../app/agency/connections/page.tsx"), /redirect\("\/connections"\)/);
  assert.match(read("../lib/siteFrameRules.ts"), /"\/connections",/);
});
