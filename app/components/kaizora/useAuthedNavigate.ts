"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

/**
 * Landing-page navigation into areas that require an account, such as the
 * creator tools and the remix studio. The marketplace is public and is
 * reached with a plain router push instead.
 *
 * Signed-in visitors go straight to the destination; everyone else lands on
 * the login page, which sends them on via its `redirectTo` param once they
 * authenticate.
 *
 * The session is read at click time rather than tracked in state so a click
 * arriving before an initial auth check resolves can't bounce a signed-in
 * visitor to the login page.
 */
export function useAuthedNavigate() {
  const router = useRouter();

  return useCallback(
    async (path: string) => {
      const { data } = await supabase.auth.getSession();

      if (data.session) {
        router.push(path);
        return;
      }

      router.push(`/login?redirectTo=${encodeURIComponent(path)}`);
    },
    [router],
  );
}
