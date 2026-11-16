// Marketplace agents review (Charles 2026-11-15: "The marketplace agents are currently free as well…
// I'm not sure if they work as attended"). Routes that run agents across every creator's assets had no
// check: anyone could start them, at our AI cost, and change listings. Now only the scheduled run (the
// worker secret) or the superadmin starts them; the price suggestion needs a signed-in creator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const GUARD = /const denied = await requireAgentRunner\(req\);\s+if \(denied\) return denied;/;

test("the guard: the worker secret (compared in constant time) or the superadmin", () => {
  const guard = read("lib/agentRunAuth.ts");
  assert.match(guard, /process\.env\.KAIZORA_WORKER_SECRET/);
  assert.match(guard, /req\.headers\.get\("x-kaizora-worker-secret"\)/);
  assert.match(guard, /a\.length === b\.length && timingSafeEqual\(a, b\)/);
  assert.match(guard, /if \(!expected \|\| !given\) return false;/, "no secret set means nobody gets in by secret");
  assert.match(guard, /if \(hasWorkerSecret\(req\)\) return null;\s+return requireSuperadmin\(req\);/);
});

const MARKETPLACE_WIDE: Record<string, RegExp> = {
  "app/api/run-agent/route.ts": /await runFeatureAssetAgent\(\)/,
  "app/api/run-agent/search-only/route.ts": /await runSearchOptimizationBatchAgent\(\)/,
  "app/api/run-agent/cron/route.ts": /after\(async \(\) => \{/,
  "app/api/run-agent/[type]/route.ts": /const result = await runner\(\);/,
  "app/api/commerce/optimize-all/route.ts": /await runPostLaunchOptimizer\(\)/,
  "app/api/bundles/auto-create/route.ts": /\.from\("assets"\)/,
};

for (const [path, work] of Object.entries(MARKETPLACE_WIDE)) {
  test(`${path}: checked before any agent runs`, () => {
    const source = read(path);
    assert.match(source, /import \{ requireAgentRunner \} from "@\/lib\/agentRunAuth";/);
    const guard = source.search(GUARD);
    const firstWork = source.search(work);
    assert.ok(guard > 0, "has the guard");
    assert.ok(guard < firstWork, "before the work");
    for (const m of source.matchAll(/export async function (GET|POST)\(([^)]*)\)/g)) {
      assert.match(m[2], /req/, `${m[1]} receives the request (a GET passes it on)`);
    }
  });
}

test("the type route no longer lets any signed-in user run a marketplace-wide agent", () => {
  const source = read("app/api/run-agent/[type]/route.ts");
  assert.doesNotMatch(source, /if \(!userData\?\.user\) return NextResponse\.json\(\{ error: "Invalid user" \}/);
  assert.ok(source.search(GUARD) < source.indexOf("const runner = RUNNERS[type];"));
});

test("auto-create bundles only public assets: the fallback to every asset (private ones too) is gone", () => {
  const source = read("app/api/bundles/auto-create/route.ts");
  assert.doesNotMatch(source, /allAssets/);
  assert.match(source, /\.eq\("is_public", true\)/);
  assert.match(source, /return NextResponse\.json\(\{ error: "No public assets found", created: 0/);
});

test("price suggestions: signed-in creators only, and the marketplace page sends its token", () => {
  const route = read("app/api/commerce/pricing/market/route.ts");
  assert.ok(route.indexOf("await requireRemixUser(req)") < route.indexOf("await req.json()"));
  assert.match(route, /if \(auth\.response\) return auth\.response;/);
  const page = read("app/marketplace/page.tsx");
  assert.match(page, /fetch\("\/api\/commerce\/pricing\/market", \{\s+method: "POST",\s+\/\/[^\n]*\n\s+headers: \{ "Content-Type": "application\/json", Authorization: `Bearer \$\{authToken\}` \},/);
});

test("the scheduled run sends the worker secret", () => {
  const fn = read("supabase/functions/run-agents/index.ts");
  assert.match(fn, /const secret = Deno\.env\.get\("KAIZORA_WORKER_SECRET"\);/);
  assert.match(fn, /fetch\(cronUrl, \{ method: "POST", headers: \{ "x-kaizora-worker-secret": secret \} \}\)/);
});
