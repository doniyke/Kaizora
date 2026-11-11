// npm-free helper: node --env-file=.env.staging scripts/staging-tester-link.mjs <app-url>
// A one-time sign-in link for the STAGING test account that opens directly on
// the given address (e.g. a forwarded port shared with a remote tester), with
// no Supabase redirect setting needed: the session is made here and handed to
// the app's own /callback page in the link's #fragment (never sent to a server).
// Written to a file (never printed). Treat the link like a password; it stops
// working once used and the session expires unless the browser keeps it fresh.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire("D:/new-kaizora/Kaizora/package.json");
const { createClient } = require("@supabase/supabase-js");
if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("fxvhobhfrcyhgtebyyza")) throw new Error("Not the staging project.");
if (!process.argv[2]) throw new Error("Give the app address, e.g. https://xxxx-3000.inc1.devtunnels.ms");
const base = new URL(process.argv[2]).origin;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);

const link = await admin.auth.admin.generateLink({ type: "magiclink", email: "test@yopmail.com" });
if (link.error) throw new Error(link.error.message);
const { data, error } = await anon.auth.verifyOtp({ type: "email", token_hash: link.data.properties.hashed_token });
if (error || !data.session) throw new Error(error?.message ?? "No session returned.");
const s = data.session;
const fragment = new URLSearchParams({
  access_token: s.access_token,
  refresh_token: s.refresh_token,
  expires_in: String(s.expires_in),
  expires_at: String(s.expires_at),
  token_type: "bearer",
  type: "magiclink",
});
const file = "C:/Users/lenovo/Desktop/kaizora-tester-link.txt";
writeFileSync(
  file,
  `Kaizora staging test link (account test@yopmail.com). Open it once, in one browser. Do not share it further.\n\n${base}/callback#${fragment}\n\nThen go to ${base}/remix\n`,
);
console.log("written:", file, "| opens on:", base);
