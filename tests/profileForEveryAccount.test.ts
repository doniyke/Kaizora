// Production, 2026-11-28: a new account's upload failed with "insert or update on table assets violates
// foreign key constraint assets_owner_id_fkey". The account had no profile: the confirmation link signed it
// in on the landing page, and only a password sign-in or /callback made profiles. 17 confirmed email
// accounts and 3 Google accounts had none, from July on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { birthDate, profileFromUser } = await import(new URL("../lib/profileRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the first profile comes from the sign-up details", () => {
  const row = profileFromUser({ id: "u1", email: "a@b.co", user_metadata: { full_name: "  Ada  ", date_of_birth: "1990-04-02", bio: "", website_url: "https://ada.dev" } });
  assert.deepEqual(row, {
    id: "u1",
    display_name: "Ada",
    avatar_url: "",
    bio: null,
    twitter_url: null,
    linkedin_url: null,
    website_url: "https://ada.dev",
    date_of_birth: "1990-04-02",
    role: "user",
  });
});

test("a Google account (name, picture, no birth date) still gets its row", () => {
  const row = profileFromUser({ id: "g1", email: "g@x.co", user_metadata: { name: "Grace", avatar_url: "https://img/g.png" } });
  assert.equal(row.display_name, "Grace");
  assert.equal(row.avatar_url, "https://img/g.png");
  assert.equal(row.date_of_birth, null);
  assert.equal(profileFromUser({ id: "x", email: "only@mail.co" }).display_name, "only@mail.co");
});

test("only a real calendar date goes in the date column", () => {
  assert.equal(birthDate("2000-02-29"), "2000-02-29");
  assert.equal(birthDate("2001-02-29"), null);
  assert.equal(birthDate("02/04/1990"), null);
  assert.equal(birthDate(""), null);
  assert.equal(birthDate(19900402), null);
});

test("every page makes a missing profile, and Create Asset makes sure before it uploads", () => {
  const account = read("../app/components/useSiteAccount.ts");
  assert.match(account, /\.maybeSingle\(\);/);
  assert.match(account, /if \(!profile && !profileError\) void ensureProfile\(user\);/);
  const create = read("../app/creator/assets/create/page.tsx");
  const ensured = create.indexOf("await ensureProfile(user)");
  assert.ok(ensured > 0 && ensured < create.indexOf('.from("assets")\n        .upload('), "before the file goes to storage");
  const ensure = read("../lib/ensureProfile.ts");
  assert.match(ensure, /ignoreDuplicates: true/, "never changes a profile that exists");
});

test("a confirmation link comes back through /callback, which makes the profile", () => {
  for (const file of ["../app/components/kaizora/AuthModal.tsx", "../app/(auth)/signup/page.tsx"]) {
    assert.match(read(file), /emailRedirectTo: `\$\{window\.location\.origin\}\/callback`/, file);
  }
  assert.match(read("../app/(auth)/callback/page.tsx"), /const fresh = profileFromUser\(user\);/);
  assert.doesNotMatch(read("../app/components/kaizora/AuthModal.tsx"), /confirm your account, then sign in/);
});

// Davis 2026-11-28 ("If you think that's best"): the profile is also made at sign-up itself, by a trigger.
test("the sign-up trigger makes the same profile, and can never block a sign-up", async () => {
  const sql = read("../supabase/migrations/20261128_profile_on_signup.sql");
  assert.match(sql, /create trigger on_auth_user_created_make_profile\s+after insert on auth\.users\s+for each row\s+execute function public\.handle_new_user_profile\(\);/);
  const body = sql.slice(sql.indexOf("create or replace function public.handle_new_user_profile()"), sql.indexOf("comment on function public.handle_new_user_profile()"));
  assert.match(body, /exception when others then\s+raise warning/, "an error is logged, never raised");
  assert.match(body, /on conflict \(id\) do nothing/, "never changes a profile that exists");
  assert.match(body, /security definer\s+set search_path = public/);
  // The same columns as the app's first profile (lib/profileRules.ts).
  const columns = body.match(/insert into public\.profiles \(([^)]+)\)/)![1].split(",").map((c) => c.trim()).sort();
  assert.deepEqual(columns, Object.keys(profileFromUser({ id: "x" })).sort());
  assert.match(sql, /p_value !~ '\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$'/);
  assert.match(sql, /if to_char\(v_date, 'YYYY-MM-DD'\) <> p_value then\s+return null;/, "an impossible date is not kept");
  assert.match(read("../docs/production_migration_check.sql"), /'20261128_profile_on_signup'/);
});
