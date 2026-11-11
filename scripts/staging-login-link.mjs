// npm-free helper: node --env-file=.env.staging scripts/staging-login-link.mjs [app-url]
// One-time sign-in link for the existing STAGING test account. It opens on the
// local app, or on the address given (e.g. a forwarded port shared with a tester).
// Written to a file (never printed): it signs in like a password, once, and
// expires (Supabase default: 1 hour).
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire("D:/new-kaizora/Kaizora/package.json");
const { createClient } = require("@supabase/supabase-js");
if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("fxvhobhfrcyhgtebyyza")) throw new Error("Not the staging project.");
const base = new URL(process.argv[2] ?? "http://localhost:3000").origin;
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data, error } = await admin.auth.admin.generateLink({
  type: "magiclink",
  email: "test@yopmail.com",
  options: { redirectTo: `${base}/callback` },
});
if (error || !data?.properties?.action_link) throw new Error(error?.message ?? "No link returned.");
const file = "C:/Users/lenovo/Desktop/kaizora-test-login-link.txt";
writeFileSync(file, `Open this link once in the browser (staging test account test@yopmail.com, app at ${base}). It expires in about 1 hour.\n\n${data.properties.action_link}\n`);
console.log("written:", file, "| redirect:", new URL(data.properties.action_link).searchParams.get("redirect_to"));
