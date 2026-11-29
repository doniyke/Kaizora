"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { ensureProfile } from "@/lib/ensureProfile";
import { clearBetaEmailCookie, setBetaEmailCookie } from "@/lib/betaAccess";
import { syncSubscriptionCredits } from "@/lib/syncSubscriptionCredits";
import { CREDIT_BUCKET_COLUMNS, getCreditBuckets } from "@/lib/creditBuckets";

export type SiteAccount = {
  /** False until sign-in and the profile have loaded (show a skeleton until then). */
  mounted: boolean;
  user: User | null;
  role: string | null;
  avatarUrl: string | null;
  displayName: string | null;
  credits: number;
  cartCount: number;
  /** An active Agency/Enterprise account: its library replaces the Enterprise sales page. */
  hasAgencyLibrary: boolean;
  logout: () => Promise<void>;
};

/**
 * Who is signed in, for the site's navigation (the top navbar, and the side panel on the landing page
 * and in the studio). Also keeps the sign-in cookie the proxy reads up to date, signs out a suspended
 * account, and follows the credit balance and the cart live.
 */
export function useSiteAccount(): SiteAccount {
  const router = useRouter();
  // One set of channels per use: two of these on a page never share one.
  const instance = useId();
  const [mounted, setMounted] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [credits, setCredits] = useState(0);
  const [cartCount, setCartCount] = useState(0);
  // The user id that has agency access, so a sign-out or account switch never shows someone else's library link.
  const [agencyUserId, setAgencyUserId] = useState<string | null>(null);

  useEffect(() => {
    async function loadCartCount() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setCartCount(0);
        return;
      }
      const { count } = await supabase.from("cart").select("*", { count: "exact", head: true }).eq("user_id", user.id);
      setCartCount(count || 0);
    }

    async function loadCreditBalance() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setCredits(0);
        return;
      }
      await syncSubscriptionCredits();
      const { data } = await supabase.from("user_credits").select(CREDIT_BUCKET_COLUMNS).eq("user_id", user.id).maybeSingle();
      setCredits(getCreditBuckets(data).totalBalance);
    }

    async function loadUserProfile() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setRole(null);
        return;
      }
      const { data: profile, error: profileError } = await supabase.from("profiles").select("role, avatar_url, display_name, is_banned").eq("id", user.id).maybeSingle();
      // Signed in with no profile (by the confirmation link, say): it is made now, from the sign-up details,
      // or nothing the account makes can be saved (lib/profileRules.ts).
      if (!profile && !profileError) void ensureProfile(user);
      // A suspended account is signed out at once.
      if (profile?.is_banned) {
        await supabase.auth.signOut();
        setUser(null);
        window.location.href = "/login?error=suspended";
        return;
      }
      setRole(profile?.role || "user");
      setAvatarUrl(profile?.avatar_url || null);
      setDisplayName(profile?.display_name || null);
    }

    // Shown once all of it has loaded, so nothing jumps.
    async function loadUser() {
      const { data } = await supabase.auth.getUser();
      setUser(data.user);
      setBetaEmailCookie(data.user?.email);
      if (!data.user) {
        setMounted(true);
        return;
      }
      await Promise.allSettled([loadCartCount(), loadCreditBalance(), loadUserProfile()]);
      setMounted(true);
    }
    void loadUser();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setBetaEmailCookie(session?.user?.email);
      if (session?.user) {
        void loadUserProfile();
        void loadCreditBalance();
        void loadCartCount();
      } else {
        setRole(null);
        setCredits(0);
        setCartCount(0);
      }
    });

    const cartChannel = supabase
      .channel(`cart-changes-${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cart" }, () => void loadCartCount())
      .subscribe();
    const creditsChannel = supabase
      .channel(`credits-changes-${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_credits" }, () => void loadCreditBalance())
      .subscribe();
    const onCredits = () => void loadCreditBalance();
    window.addEventListener("credits-updated", onCredits);

    return () => {
      authListener.subscription.unsubscribe();
      cartChannel.unsubscribe();
      creditsChannel.unsubscribe();
      window.removeEventListener("credits-updated", onCredits);
    };
  }, [instance]);

  // Agency/Enterprise accounts get a way into their library.
  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;
    let cancelled = false;
    Promise.all([
      supabase.from("agency_accounts").select("status").eq("user_id", userId).maybeSingle(),
      // A teammate in someone's Enterprise workspace (RLS: their own active memberships).
      supabase.from("enterprise_members").select("id").eq("user_id", userId).eq("status", "active").limit(1),
    ]).then(([own, memberships]) => {
      if (cancelled) return;
      const member = !memberships.error && (memberships.data ?? []).length > 0;
      setAgencyUserId(own.data?.status === "active" || member ? userId : null);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  async function logout() {
    setCartCount(0);
    setCredits(0);
    await supabase.auth.signOut();
    clearBetaEmailCookie();
    setUser(null);
    router.push("/");
  }

  return {
    mounted,
    user,
    role,
    avatarUrl,
    displayName,
    credits,
    cartCount,
    hasAgencyLibrary: Boolean(user?.id && agencyUserId === user.id),
    logout,
  };
}
