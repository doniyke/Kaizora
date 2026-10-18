// @ts-nocheck
// Schedule this every minute (Supabase → Integrations → Cron). It wakes the
// agency library worker on the app server, which claims queued imports,
// analyses, audits and listings — the same pattern as run-agents.
import { serve } from "https://deno.land/std/http/server.ts";

serve(async () => {
  try {
    const appUrl =
      Deno.env.get("APP_URL") ??
      Deno.env.get("NEXT_PUBLIC_APP_URL") ??
      Deno.env.get("NEXT_PUBLIC_SITE_URL");
    const secret = Deno.env.get("KAIZORA_WORKER_SECRET");

    if (!appUrl || !secret) {
      return new Response(
        "Missing APP_URL or KAIZORA_WORKER_SECRET for run-library-worker",
        { status: 500 },
      );
    }

    const workerUrl = new URL("/api/agency/worker", appUrl).toString();
    const response = await fetch(workerUrl, {
      method: "POST",
      headers: { "x-kaizora-worker-secret": secret },
    });

    if (!response.ok) {
      const errorText = await response.text();
      return new Response(
        `Library worker failed (${response.status}): ${errorText}`,
        { status: 500 },
      );
    }

    return new Response("Library worker triggered");
  } catch (error) {
    console.error("Error:", error);
    return new Response("Error: " + error.message, { status: 500 });
  }
});
