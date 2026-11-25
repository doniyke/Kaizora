"use client";

// MCP & CLI: every account's place to connect its own AI agents and scripts to KAIZORA (Charles 2026-11-26:
// "No MCP or CLI in the left side panel under business" … "For the other platforms even regular users have
// access to MCP or CLI"). In the side panel for everyone; agency accounts also get the library permissions,
// client limits and their own AI model here.

import Link from "next/link";
import { useEffect, useState } from "react";
import { AgencyRequestError, agencyFetch } from "@/lib/agency/client";
import { supabase } from "@/lib/supabaseClient";
import { openAuth } from "@/app/components/kaizora/AuthModal";
import { Notice, Panel, primaryButtonClass, secondaryButtonClass } from "@/app/agency/ui";
import { CliSettings, McpSettings, ModelSettings } from "./ConnectionsCards";

type State =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string }
  | { kind: "ready"; agency: boolean };

export default function ConnectionsPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Signing in (or out) from the panel's dialog reloads the page's account.
  const [authVersion, setAuthVersion] = useState(0);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setAuthVersion((v) => v + 1);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ access: boolean }>("/api/agency/me")
      .then((me) => {
        if (!cancelled) setState({ kind: "ready", agency: me.access });
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setState(err instanceof AgencyRequestError && err.status === 401 ? { kind: "signed-out" } : { kind: "error", message: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [authVersion]);

  return (
    <div className="relative mx-auto max-w-7xl px-3 py-4 text-white md:px-6 md:py-8">
      <header className="mb-4 md:mb-6">
        <p className="text-xs uppercase tracking-[0.2em] text-red-400">Connections</p>
        <h1 className="mt-1 text-2xl font-semibold md:text-3xl">MCP &amp; CLI</h1>
        <p className="mt-2 max-w-2xl text-sm text-gray-400">
          Connect your own AI agents (Claude, ChatGPT, Gemini or in-house) and your scripts to KAIZORA. They work with
          your account, your credits and your permissions, and every paid step asks before it spends.
        </p>
      </header>

      {state.kind === "loading" && <div className="h-64 animate-pulse rounded-2xl bg-white/[0.04]" aria-label="Loading" />}

      {state.kind === "error" && <Notice tone="error">Couldn&apos;t load your account: {state.message}</Notice>}

      {state.kind === "signed-out" && (
        <Panel title="Sign in to connect your agents" description="Keys belong to your account, so sign in first.">
          <button type="button" className={primaryButtonClass} onClick={() => openAuth({ mode: "signin", title: "Sign in to connect your agents" })}>
            Sign in
          </button>
        </Panel>
      )}

      {state.kind === "ready" && (
        <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
          <div className="space-y-4 lg:space-y-6">
            <div id="api" className="scroll-mt-24">
              <McpSettings agency={state.agency} />
            </div>
            <div id="cli" className="scroll-mt-24">
              <CliSettings agency={state.agency} />
            </div>
          </div>
          <div id="model" className="scroll-mt-24">
            {state.agency ? (
              <ModelSettings />
            ) : (
              <Panel
                title="Your own AI model and the asset library"
                description="Agency and Enterprise accounts can run KAIZORA's agents on their own AI model (OpenAI, Anthropic, Azure OpenAI, Gemini or any compatible endpoint), and give their agents the whole asset library: search, Decision Layer scores, audits, imports and listings."
              >
                <Link href="/enterprise" className={secondaryButtonClass}>
                  See Enterprise
                </Link>
              </Panel>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
