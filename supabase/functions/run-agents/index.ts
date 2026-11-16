// @ts-nocheck
import { serve } from "https://deno.land/std/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js";

serve(async () => {
  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL"),
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    );

    const { data } = await supabase
      .from("ai_controls")
      .select("enabled")
      .eq("key", "agents_enabled")
      .single();

    if (!data?.enabled) {
      return new Response("AI disabled");
    }

    const appUrl =
      Deno.env.get("APP_URL") ??
      Deno.env.get("NEXT_PUBLIC_APP_URL") ??
      Deno.env.get("NEXT_PUBLIC_SITE_URL");

    if (!appUrl) {
      return new Response(
        "Missing APP_URL env var for run-agents target",
        { status: 500 },
      );
    }

    const cronUrl = new URL("/api/run-agent/cron", appUrl).toString();
    // The same secret as run-remix-worker: the app refuses this run without it (2026-11-15).
    const secret = Deno.env.get("KAIZORA_WORKER_SECRET");
    if (!secret) {
      return new Response("Missing KAIZORA_WORKER_SECRET for run-agents", { status: 500 });
    }

    // Call the deployed app endpoint, e.g. Railway
    const response = await fetch(cronUrl, { method: "POST", headers: { "x-kaizora-worker-secret": secret } });

    if (!response.ok) {
      const errorText = await response.text();
      return new Response(
        `Cron endpoint failed (${response.status}): ${errorText}`,
        { status: 500 },
      );
    }

    const result = await response.text();
    console.log("Triggered cron endpoint:", cronUrl);
    console.log("Result:", result);

    return new Response("Agents completed: " + result);
  } catch (error) {
    console.error("Error:", error);
    return new Response("Error: " + error.message, { status: 500 });
  }
});
