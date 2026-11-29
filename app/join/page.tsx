"use client";

// Accepting an invite to an Enterprise workspace from the emailed link. The person signs in (or signs up)
// with the invited address; the token only works for that address.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { AgencyRequestError, postJson } from "@/lib/agency/client";
import { setActiveWorkspace } from "@/lib/enterprise/workspaceClient";
import { panelClass, primaryButtonClass, secondaryButtonClass } from "@/app/agency/ui";

function Join() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<{ kind: "working" } | { kind: "signin" } | { kind: "error"; message: string; wrongAccount: boolean }>({ kind: "working" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        if (!cancelled) setState({ kind: "signin" });
        return;
      }
      try {
        const joined = await postJson<{ owner_id: string; organization: string; role: string }>("/api/agency/invites/accept", { token });
        setActiveWorkspace({ ownerId: joined.owner_id, name: joined.organization, role: joined.role });
        router.replace("/agency");
      } catch (err) {
        if (!cancelled) {
          setState({ kind: "error", message: (err as Error).message, wrongAccount: err instanceof AgencyRequestError && err.code === "WRONG_ACCOUNT" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, token]);

  const here = `/join?token=${encodeURIComponent(token)}`;
  return (
    <div className="mx-auto max-w-xl px-3 py-16">
      <div className={`${panelClass} p-6 md:p-8`}>
        <p className="text-xs uppercase tracking-[0.2em] text-red-400">KAIZORA Enterprise</p>
        {state.kind === "working" && <h1 className="mt-3 text-2xl font-semibold">Joining your team…</h1>}
        {state.kind === "signin" && (
          <>
            <h1 className="mt-3 text-2xl font-semibold">Sign in to accept your invite</h1>
            <p className="mt-3 text-sm text-gray-400">Use the email address the invite was sent to. New to KAIZORA? Create your account with that address.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href={`/login?redirectTo=${encodeURIComponent(here)}`} className={primaryButtonClass}>
                Sign in
              </Link>
              <Link href={`/signup?redirectTo=${encodeURIComponent(here)}`} className={secondaryButtonClass}>
                Create an account
              </Link>
            </div>
          </>
        )}
        {state.kind === "error" && (
          <>
            <h1 className="mt-3 text-2xl font-semibold">This invite didn&apos;t work</h1>
            <p className="mt-3 text-sm text-gray-400">{state.message}</p>
            {state.wrongAccount && (
              <button
                type="button"
                className={`${primaryButtonClass} mt-5`}
                onClick={async () => {
                  await supabase.auth.signOut();
                  router.replace(`/login?redirectTo=${encodeURIComponent(here)}`);
                }}
              >
                Sign out and switch account
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <Join />
    </Suspense>
  );
}
