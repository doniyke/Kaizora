"use client";

import { useEffect, useId, useState } from "react";
import { Zap } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { CREDIT_BUCKET_COLUMNS, getCreditBuckets } from "@/lib/creditBuckets";
import { agencyFetch } from "@/lib/agency/client";
import { activeWorkspace } from "@/lib/enterprise/workspaceClient";

/** The live credit balance (null while loading); same source and signals as the navbar. */
export function useCreditBalance(userId: string): number | null {
  const [balance, setBalance] = useState<number | null>(null);
  // One channel per use: the top bar and the Generate button both follow the balance.
  const instance = useId();

  useEffect(() => {
    let cancelled = false;
    // Working for an Enterprise workspace someone else owns: its balance, through the API (its row isn't ours to read).
    const workspace = activeWorkspace();
    const forWorkspace = Boolean(workspace && workspace.ownerId === userId && workspace.role !== "owner");
    const load = async () => {
      if (forWorkspace) {
        const result = await agencyFetch<{ balance: number }>("/api/agency/credits").catch(() => null);
        if (!cancelled && result) setBalance(result.balance);
        return;
      }
      const { data } = await supabase.from("user_credits").select(CREDIT_BUCKET_COLUMNS).eq("user_id", userId).maybeSingle();
      if (!cancelled) setBalance(getCreditBuckets(data).totalBalance);
    };
    void load();
    // Same signals the navbar listens to: a database change, or the app saying credits moved.
    const channel = supabase
      .channel(`studio-credits-${userId}-${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_credits", filter: `user_id=eq.${userId}` }, () => void load())
      .subscribe();
    const onUpdated = () => void load();
    window.addEventListener("credits-updated", onUpdated);
    return () => {
      cancelled = true;
      channel.unsubscribe();
      window.removeEventListener("credits-updated", onUpdated);
    };
  }, [userId, instance]);
  return balance;
}

/** The credit balance in the studio's own top bar (the site navbar is hidden here). */
export default function StudioCredits({ userId }: { userId: string }) {
  const balance = useCreditBalance(userId);
  return (
    <span className="ml-auto mr-12 flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg border border-white/10 text-xs text-gray-200 tabular-nums" aria-label="Credit balance">
      <Zap className="w-3.5 h-3.5 text-red-400" />
      {balance === null ? "…" : `${balance} credits`}
    </span>
  );
}
