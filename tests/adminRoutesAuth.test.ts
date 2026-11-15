// The admin routes that change prices, plans, discounts or subscriptions had no server check:
// anyone could call them (found 2026-11-15). Each write now starts with requireSuperadmin, the
// discounts list too (it holds every code); the reads the public pricing page needs stay open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** The body of `export async function METHOD(...) {`, up to the next exported function. */
function handler(source: string, method: string): string | null {
  const start = source.search(new RegExp(`export async function ${method}\\(`));
  if (start < 0) return null;
  const next = source.indexOf("export async function", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

const GUARD_FIRST = /^export async function \w+\(req: NextRequest\) \{\n\s+const denied = await requireSuperadmin\(req\);\n\s+if \(denied\) return denied;/;

const GUARDED: Record<string, string[]> = {
  "app/api/admin/pricing/route.ts": ["PUT", "POST", "DELETE"],
  "app/api/admin/plans/route.ts": ["POST", "PUT", "DELETE"],
  "app/api/admin/pricing-faqs/route.ts": ["POST", "PUT", "DELETE"],
  "app/api/admin/discounts/route.ts": ["GET", "POST", "PATCH", "DELETE"],
  "app/api/admin/cancel-subscription/route.ts": ["POST"],
};

for (const [path, methods] of Object.entries(GUARDED)) {
  test(`${path}: ${methods.join(", ")} check for the superadmin before anything else`, () => {
    const source = read(path);
    assert.match(source, /import \{ requireSuperadmin \} from "@\/lib\/superadminServer";/);
    for (const method of methods) {
      const body = handler(source, method);
      assert.ok(body, `${method} exists`);
      assert.match(body, GUARD_FIRST, `${method} starts with the guard`);
    }
  });
}

test("every handler in these routes is either guarded or a read the public pricing page needs", () => {
  const publicReads: Record<string, string[]> = {
    "app/api/admin/pricing/route.ts": ["GET"],
    "app/api/admin/plans/route.ts": ["GET"],
    "app/api/admin/pricing-faqs/route.ts": ["GET"],
  };
  for (const [path, guarded] of Object.entries(GUARDED)) {
    const exported = [...read(path).matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
    const open = exported.filter((m) => !guarded.includes(m));
    assert.deepEqual(open, publicReads[path] ?? [], `${path}: unguarded handlers`);
  }
});

test("the guard needs a verified session and the superadmin role or email", () => {
  const source = read("lib/superadminServer.ts");
  const guard = source.slice(source.indexOf("export async function requireSuperadmin"));
  assert.match(guard, /await requireRemixUser\(req\)/, "token verified with Supabase");
  assert.match(guard, /if \(auth\.response\) return auth\.response;/, "401 without a valid session");
  assert.match(guard, /isSuperadminUserId\(auth\.userId\)/, "role or email checked from the verified user id");
  assert.match(guard, /status: 403/);
});

test("the superadmin pricing pages send the token on every admin call", () => {
  for (const path of ["app/superadmin/pricing/page.tsx", "app/superadmin/pricing/SubscriptionPlans.tsx", "app/superadmin/pricing/TopUpPackSection.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(source, /\bfetch\(["`]\/api\/admin\//, `${path}: a plain fetch would be refused`);
    assert.match(source, /adminFetch\(["`]\/api\/admin\//);
  }
  const helper = read("lib/adminFetch.ts");
  assert.match(helper, /supabase\.auth\.getSession\(\)/);
  assert.match(helper, /headers\.set\("Authorization", `Bearer \$\{token\}`\)/);
});
