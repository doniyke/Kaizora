"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Menu,
  X,
  ShoppingCart,
  Zap,
  ArrowUpRight,
  BarChart3,
} from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { clearBetaEmailCookie, setBetaEmailCookie } from "@/lib/betaAccess";
import { syncSubscriptionCredits } from "@/lib/syncSubscriptionCredits";
import { CREDIT_BUCKET_COLUMNS, getCreditBuckets } from "@/lib/creditBuckets";
import NotificationBell from "./NotificationBell";
import MusicControl from "./kaizora/MusicControl";
import MagneticNavLink from "./kaizora/MagneticNavLink";

const DECISION_LAYER_WELCOME_TRIGGER_KEY = "kz_decision_layer_welcome_trigger";

/**
 * Where each nav item sends a visitor.
 *
 * `section` is set only where the landing page actually explains the
 * destination — signed-out visitors scroll there instead of leaving the
 * marketing page. Everything else goes to its real page, and `gated` marks
 * the pages that need an account so signed-out visitors reach login first.
 * Signed-in users always get the real destination.
 */
type PrimaryNavItem = { label: string; section?: string; gated?: boolean } & (
  | { href: string }
  | { action: "decision-layer"; href?: undefined }
);

const PRIMARY_NAV_ITEMS: PrimaryNavItem[] = [
  { label: "Marketplace", href: "/marketplace" },
  { label: "My Assets", href: "/my-assets", gated: true },
  { label: "Pulse", href: "/community", gated: true },
  { label: "Decision Layer", action: "decision-layer", section: "#decision" },
  { label: "Pricing", href: "/pricing" },
  { label: "Enterprise", href: "/enterprise" },
  { label: "Dashboard", href: "/creator", gated: true },
  // Back to the project being worked on, not a blank one (Charles 2026-11-18: "if I'm remixing and I go
  // to a different page the remix page resets when I return"). The studio's own "New" starts fresh.
  { label: "Remix Studio", href: "/remix/studio/new?resume=1", gated: true },
  { label: "Campaigns", href: "/campaigns", gated: true },
];

// Agency and Enterprise accounts are already customers: where everyone else
// sees the Enterprise sales page, they get their library.
const AGENCY_NAV_ITEM: PrimaryNavItem = { label: "Agency Library", href: "/agency", gated: true };

/**
 * The site navbar. The Remix Studio shows it too, above its canvas
 * (Charles 2026-11-11: "Why doesn't the remix studio have the full navbar").
 */
export default function Navbar() {
  return <SiteNavbar />;
}

function SiteNavbar() {
  const router = useRouter();
  const pathname = usePathname();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [mounted, setMounted] = useState(false);

  const [user, setUser] = useState<any>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  // The user id that has agency access, so a sign-out or account switch
  // never shows someone else's library link.
  const [agencyUserId, setAgencyUserId] = useState<string | null>(null);
  const hasAgencyLibrary = Boolean(user?.id && agencyUserId === user.id);
  const navItems = hasAgencyLibrary
    ? PRIMARY_NAV_ITEMS.map((item) => (item.label === "Enterprise" ? AGENCY_NAV_ITEM : item))
    : PRIMARY_NAV_ITEMS;

  const [cartCount, setCartCount] = useState(0);
  const [creditBalance, setCreditBalance] = useState<number>(0);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const creditsRef = useRef<HTMLDivElement | null>(null);
  const [isCreditsOpen, setIsCreditsOpen] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);
  const [profileDisplayName, setProfileDisplayName] = useState<string | null>(
    null,
  );
  async function loadCartCount() {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setCartCount(0);
      return;
    }

    const { data, count } = await supabase
      .from("cart")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    setCartCount(count || 0);
  }

  async function loadCreditBalance() {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setCreditBalance(0);
      return;
    }

    await syncSubscriptionCredits();

    const { data } = await supabase
      .from("user_credits")
      .select(CREDIT_BUCKET_COLUMNS)
      .eq("user_id", user.id)
      .maybeSingle();

    setCreditBalance(getCreditBuckets(data).totalBalance);
  }

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Agency/Enterprise accounts get a way into their library from the menu.
  useEffect(() => {
    const userId: string | undefined = user?.id;
    if (!userId) return;
    let cancelled = false;
    supabase
      .from("agency_accounts")
      .select("status")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setAgencyUserId(data?.status === "active" ? userId : null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsProfileOpen(false);
      }
      if (
        creditsRef.current &&
        !creditsRef.current.contains(e.target as Node)
      ) {
        setIsCreditsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);
  async function loadUserProfile() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setUserRole(null);
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, avatar_url, display_name, is_banned")
      .eq("id", user.id)
      .single();

    // If user is banned, sign them out immediately
    if (profile?.is_banned) {
      await supabase.auth.signOut();
      setUser(null);
      window.location.href = "/login?error=suspended";
      return;
    }

    setUserRole(profile?.role || "user");
    setProfileAvatarUrl(profile?.avatar_url || null);
    setProfileDisplayName(profile?.display_name || null);
  }
  // Load Auth — only set mounted=true AFTER all dynamic data has loaded
  useEffect(() => {
    async function loadUser() {
      const { data } = await supabase.auth.getUser();

      setUser(data.user);
      setBetaEmailCookie(data.user?.email);

      // For signed-out users, no extra fetches needed
      if (!data.user) {
        setMounted(true);
        return;
      }

      // Wait for all dynamic content to finish before showing the real navbar
      await Promise.allSettled([
        loadCartCount(),
        loadCreditBalance(),
        loadUserProfile(),
      ]);
      setMounted(true);
    }

    loadUser();

    // realtime auth changes
    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
        setBetaEmailCookie(session?.user?.email);
        if (session?.user) {
          loadUserProfile();
          loadCreditBalance();
          loadCartCount();
        } else {
          setUserRole(null);
          setCreditBalance(0);
          setCartCount(0);
        }
      },
    );

    const cartChannel = supabase
      .channel("cart-changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cart" },
        () => loadCartCount(),
      )
      .subscribe();

    const creditsChannel = supabase
      .channel("credits-changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_credits" },
        () => loadCreditBalance(),
      )
      .subscribe();

    const handleCreditsUpdated = () => loadCreditBalance();
    window.addEventListener("credits-updated", handleCreditsUpdated);

    return () => {
      authListener.subscription.unsubscribe();
      cartChannel.unsubscribe();
      creditsChannel.unsubscribe();
      window.removeEventListener("credits-updated", handleCreditsUpdated);
    };
  }, []);

  async function handleLogout() {
    setCartCount(0);
    setCreditBalance(0);
    await supabase.auth.signOut();
    clearBetaEmailCookie();
    setUser(null);
    router.push("/");
  }

  useEffect(() => {
    const handleScroll = () => {
      if (isMenuOpen) setIsMenuOpen(false);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, [isMenuOpen]);

  function goToDecisionLayerWithWelcomeVoice() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem(DECISION_LAYER_WELCOME_TRIGGER_KEY, "1");
    }
    router.push("/decision-layer");
  }

  function handlePrimaryNavClick(item: PrimaryNavItem) {
    // Where the landing page explains the destination, signed-out visitors
    // read about it there rather than being sent into the app. Already on the
    // landing page we scroll; anywhere else we go there and let the hash land.
    if (!user && item.section) {
      if (pathname === "/") {
        document
          .querySelector(item.section)
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        router.push(`/${item.section}`);
      }
      return;
    }

    if ("action" in item && item.action === "decision-layer") {
      goToDecisionLayerWithWelcomeVoice();
      return;
    }

    if (!item.href) return;

    // Pages that need an account collect the login first, then hand the
    // visitor on to where they were headed.
    if (!user && item.gated) {
      router.push(`/login?redirectTo=${encodeURIComponent(item.href)}`);
      return;
    }

    router.push(item.href);
  }

  // Skeleton navbar — shown until auth + profile finish loading
  if (!mounted) {
    return (
      <nav className="fixed top-0 left-0 right-0 z-50">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex items-center justify-between h-16">
            {/* Logo skeleton */}
            <div className="flex items-center space-x-2">
              <div className="w-8 h-8 rounded-md bg-white/[0.06] animate-pulse" />
              <div className="h-4 w-20 bg-white/[0.06] rounded animate-pulse" />
            </div>

            {/* Desktop nav links skeleton */}
            <div className="hidden lg:flex items-center space-x-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-3 w-16 bg-white/[0.06] rounded animate-pulse"
                />
              ))}
            </div>

            {/* Right side actions skeleton */}
            <div className="flex items-center space-x-3">
              <div className="hidden sm:block h-7 w-20 bg-white/[0.06] rounded-full animate-pulse" />
              <div className="w-8 h-8 rounded-full bg-white/[0.06] animate-pulse" />
              <div className="lg:hidden w-6 h-6 bg-white/[0.06] rounded animate-pulse" />
            </div>
          </div>
        </div>
      </nav>
    );
  }

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-50 border-b border-white/5 transition-all duration-500 ${
        isScrolled ? "bg-black/90 backdrop-blur-md" : "bg-black"
      }`}
    >
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}

          <div
            onClick={() => router.push("/")}
            className="flex items-center gap-2 cursor-pointer group flex-shrink-0"
          >
            <img src="/logo.png" alt="Logo" className="w-8 h-8" />
            <span className="text-[#D90429] font-bold tracking-[0.2em] text-sm">
              KAIZORA
            </span>
          </div>
          {/* Desktop Menu */}
          <div className="hidden lg:flex items-center gap-2.5">
            {userRole === "superadmin" ? (
              <>
                <button
                  onClick={() => router.push("/superadmin")}
                  className="text-sm text-gray-400 hover:text-white cursor-pointer transition-colors duration-300"
                >
                  Admin Dashboard
                </button>
                {hasAgencyLibrary && (
                  <button
                    onClick={() => router.push("/agency")}
                    className="text-sm text-gray-400 hover:text-white cursor-pointer transition-colors duration-300"
                  >
                    Agency Library
                  </button>
                )}
              </>
            ) : (
              <>
                {navItems.map((item) => (
                  <MagneticNavLink
                    key={item.label}
                    label={item.label}
                    onClick={() => handlePrimaryNavClick(item)}
                  />
                ))}
              </>
            )}
          </div>

          <div className="hidden lg:flex items-center gap-4">
            {/* Credits Dropdown */}
            {mounted && user && userRole !== "superadmin" && (
              <div ref={creditsRef} className="relative">
                <button
                  onClick={() => setIsCreditsOpen(!isCreditsOpen)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 bg-white/[0.04] border rounded-full transition-all duration-300 cursor-pointer group ${
                    isCreditsOpen
                      ? "border-red-500/40 bg-red-500/5"
                      : "border-white/10 hover:border-red-500/40 hover:bg-red-500/5"
                  }`}
                >
                  <Zap className="w-3 h-3 text-red-500" />
                  <span className="text-xs text-gray-300 group-hover:text-white transition-colors">
                    {creditBalance} credits
                  </span>
                </button>

                <div
                  className={`absolute right-0 mt-2 w-44 bg-black/95 backdrop-blur-xl border border-white/10 py-1 text-sm transition-all duration-300 origin-top-right ${
                    isCreditsOpen
                      ? "opacity-100 scale-100 translate-y-0"
                      : "opacity-0 scale-95 -translate-y-2 pointer-events-none"
                  }`}
                >
                  <button
                    onClick={() => {
                      setIsCreditsOpen(false);
                      router.push("/credits");
                    }}
                    className="flex items-center gap-2.5 w-full text-left px-4 py-2.5 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5 text-red-400" />
                    <span className="text-xs font-light">Upgrade or Top Up</span>
                  </button>
                  <div className="h-px bg-white/5" />
                  <button
                    onClick={() => {
                      setIsCreditsOpen(false);
                      router.push("/usage");
                    }}
                    className="flex items-center gap-2.5 w-full text-left px-4 py-2.5 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200"
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-red-400" />
                    <span className="text-xs font-light">Usage & History</span>
                  </button>
                </div>
              </div>
            )}
            {/* Ambient soundtrack */}
            {userRole !== "superadmin" && <MusicControl />}
            {/* Cart Icon */}
            {userRole !== "superadmin" && (
              <div
                onClick={() => router.push("/cart")}
                className="relative cursor-pointer group flex items-center justify-center rounded-full border border-white/15 w-9 h-9 text-white hover:bg-white/10 transition"
              >
                <ShoppingCart className="w-4 h-4 text-gray-300 group-hover:text-white transition-colors duration-300" />
                {mounted && cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-linear-to-r from-red-500 to-red-600 text-white text-[10px] w-4 h-4 flex items-center justify-center rounded-full font-light">
                    {cartCount}
                  </span>
                )}
              </div>
            )}
            {/* Auth Section here */}
            {mounted && !user && (
              <>
                <button
                  onClick={() => router.push("/login")}
                  className="rounded-full border border-[#ff3344] h-7 px-3.5 flex items-center text-[9px] font-semibold tracking-wide text-zinc-300 hover:text-white hover:border-[#D90429] hover:bg-[#D90429]/10 hover:shadow-[0_0_14px_rgba(217,4,41,0.7),0_0_28px_rgba(217,4,41,0.35)] transition-all duration-300 cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  onClick={() => router.push("/signup")}
                  className="rounded-full bg-[#ff3344] border border-[#ff3344] h-7 px-3.5 flex items-center text-[9px] font-semibold tracking-wide text-white hover:bg-[#ff4455] hover:shadow-[0_0_14px_rgba(255,51,68,0.8),0_0_28px_rgba(255,51,68,0.4)] transition-all duration-300 cursor-pointer"
                >
                  Sign Up
                </button>
              </>
            )}
            {mounted && user && userRole !== "superadmin" && <NotificationBell />}
            {mounted && user && (
              <div ref={menuRef} className="relative">
                {/* Avatar Button + Name */}
                <button
                  onClick={() => setIsProfileOpen(!isProfileOpen)}
                  className={`flex items-center gap-2 px-2 py-1 rounded-full bg-white/5 border transition-all duration-300 cursor-pointer ${isProfileOpen ? "border-red-400/60" : "border-white/10 hover:border-white/30"}`}
                >
                  <div className="w-6 h-6 rounded-full overflow-hidden shrink-0">
                    <img
                      src={
                        profileAvatarUrl ||
                        user.user_metadata?.avatar_url ||
                        `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(user.id)}`
                      }
                      alt="Avatar"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <span className="text-xs font-light text-gray-300 max-w-[100px] truncate">
                    {profileDisplayName || user.email?.split("@")[0] || "Account"}
                  </span>
                </button>

                {/* Dropdown */}
                <div
                  className={`absolute right-0 mt-2 w-44 bg-black/90 backdrop-blur-xl border border-white/10 text-sm transition-all duration-300 origin-top-right ${
                    isProfileOpen
                      ? "opacity-100 scale-100 translate-y-0"
                      : "opacity-0 scale-95 -translate-y-2 pointer-events-none"
                  }`}
                >
                  {/* User info header */}
                  <div className="px-4 py-3 border-b border-white/5">
                    <p className="text-xs text-white font-light truncate">
                      {profileDisplayName || user.email?.split("@")[0]}
                    </p>
                    <p className="text-[10px] text-gray-600 font-light truncate mt-0.5">
                      {user.email}
                    </p>
                  </div>
                  <div className="py-1">
                    <button
                      onClick={() => { setIsProfileOpen(false); router.push("/profile"); }}
                      className="block w-full text-left px-4 py-2 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200 text-xs font-light"
                    >
                      Profile
                    </button>
                    {hasAgencyLibrary && (
                      <button
                        onClick={() => { setIsProfileOpen(false); router.push("/agency"); }}
                        className="block w-full text-left px-4 py-2 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200 text-xs font-light"
                      >
                        Agency library
                      </button>
                    )}
                    <div className="h-px bg-white/5 my-1" />
                    <button
                      onClick={() => { setIsProfileOpen(false); handleLogout(); }}
                      className="block w-full text-left px-4 py-2 text-gray-400 hover:text-red-400 hover:bg-red-400/5 transition-colors duration-200 text-xs font-light"
                    >
                      Logout
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="lg:hidden flex items-center gap-2">
            {/* Mobile Credits Dropdown */}
            {mounted && user && userRole !== "superadmin" && (
              <div className="relative">
                <button
                  onClick={() => setIsCreditsOpen(!isCreditsOpen)}
                  className={`flex items-center gap-1 px-2 py-1 bg-white/[0.04] border rounded-full transition-all cursor-pointer ${
                    isCreditsOpen
                      ? "border-red-500/40 bg-red-500/5"
                      : "border-white/10 hover:border-red-500/40"
                  }`}
                >
                  <Zap className="w-2.5 h-2.5 text-red-500" />
                  <span className="text-[10px] text-gray-300">
                    {creditBalance}
                  </span>
                </button>

                <div
                  className={`absolute right-0 mt-2 w-40 bg-black/95 backdrop-blur-xl border border-white/10 py-1 text-sm transition-all duration-300 origin-top-right z-50 ${
                    isCreditsOpen
                      ? "opacity-100 scale-100 translate-y-0"
                      : "opacity-0 scale-95 -translate-y-2 pointer-events-none"
                  }`}
                >
                  <button
                    onClick={() => {
                      setIsCreditsOpen(false);
                      router.push("/credits");
                    }}
                    className="flex items-center gap-2 w-full text-left px-3 py-2 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200"
                  >
                    <ArrowUpRight className="w-3 h-3 text-red-400" />
                    <span className="text-[11px] font-light">
                      Upgrade or Top Up
                    </span>
                  </button>
                  <div className="h-px bg-white/5" />
                  <button
                    onClick={() => {
                      setIsCreditsOpen(false);
                      router.push("/usage");
                    }}
                    className="flex items-center gap-2 w-full text-left px-3 py-2 text-gray-300 hover:text-white hover:bg-white/5 transition-colors duration-200"
                  >
                    <BarChart3 className="w-3 h-3 text-red-400" />
                    <span className="text-[11px] font-light">
                      Usage & History
                    </span>
                  </button>
                </div>
              </div>
            )}
            {/* Mobile ambient soundtrack */}
            {userRole !== "superadmin" && <MusicControl />}
            {/* Mobile Cart Icon */}
            {userRole !== "superadmin" && (
              <div
                onClick={() => router.push("/cart")}
                className="relative cursor-pointer group p-2"
              >
                <ShoppingCart className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors duration-300" />
                {mounted && cartCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-linear-to-r from-red-500 to-red-600 text-white text-xs w-4 h-4 flex items-center justify-center rounded-full font-light">
                    {cartCount}
                  </span>
                )}
              </div>
            )}
            {/* Mobile Notification Bell */}
            {mounted && user && userRole !== "superadmin" && <NotificationBell />}
            {/* Mobile Menu Button */}
            <button
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="p-2 border border-white/20 hover:border-white/40 hover:bg-white/5 transition-all duration-300"
            >
              {isMenuOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <Menu className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
      {/* Mobile Menu */}
      <div
        className={`lg:hidden bg-black/95 backdrop-blur-xl border-t border-white/10 transition-all duration-300 overflow-hidden ${
          isMenuOpen
            ? "max-h-[calc(100vh-4rem)] opacity-100"
            : "max-h-0 opacity-0"
        }`}
      >
        <div
          className="px-6 py-6 space-y-1 overflow-y-auto max-h-[calc(100vh-5rem)]"
          data-lenis-prevent
        >
          {userRole === "superadmin" ? (
            <>
              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  router.push("/superadmin");
                }}
                className="block w-full text-left text-sm text-gray-400 hover:text-white py-2 transition-colors duration-200 font-light"
              >
                Admin Dashboard
              </button>
              {hasAgencyLibrary && (
                <button
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push("/agency");
                  }}
                  className="block w-full text-left text-sm text-gray-400 hover:text-white py-2 transition-colors duration-200 font-light"
                >
                  Agency Library
                </button>
              )}
            </>
          ) : (
            <>
              {navItems.map((item) => (
                <button
                  key={item.label}
                  onClick={() => {
                    setIsMenuOpen(false);
                    handlePrimaryNavClick(item);
                  }}
                  className="block w-full text-left text-sm text-gray-400 hover:text-white py-2 transition-colors duration-200 font-light"
                >
                  {item.label}
                </button>
              ))}
            </>
          )}

          <div className="h-px bg-white/10 my-4" />
          {/* Mobile Auth */}
          {mounted && !user && (
            <div className="space-y-2">
              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  router.push("/login");
                }}
                className="w-full rounded-full border border-[#ff3344] px-4 py-2 text-sm font-semibold text-zinc-300 hover:text-white hover:border-[#D90429] hover:bg-[#D90429]/10 transition-all duration-300"
              >
                Sign In
              </button>
              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  router.push("/signup");
                }}
                className="w-full rounded-full bg-[#ff3344] border border-[#ff3344] px-4 py-2 text-sm font-semibold text-white hover:bg-[#ff4455] transition-all duration-300"
              >
                Sign Up
              </button>
            </div>
          )}
          {/* Mobile User Menu */}
          {mounted && user && (
            <div className="space-y-1 pt-2">
              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  router.push("/profile");
                }}
                className="block w-full text-left text-sm text-gray-400 hover:text-white py-2 transition-colors duration-200 font-light"
              >
                Profile
              </button>
              {hasAgencyLibrary && (
                <button
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push("/agency");
                  }}
                  className="block w-full text-left text-sm text-gray-400 hover:text-white py-2 transition-colors duration-200 font-light"
                >
                  Agency library
                </button>
              )}
              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  handleLogout();
                }}
                className="block w-full text-left text-sm text-gray-400 hover:text-red-400 py-2 transition-colors duration-200 font-light"
              >
                Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
