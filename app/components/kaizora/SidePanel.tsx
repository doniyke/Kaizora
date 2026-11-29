"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isSuperadminEmail, isSuperadminRole } from "@/lib/superadmin";
import { REMIX_STUDIO_HREF } from "@/lib/remix/studioPaths";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BrainCircuit,
  Building2,
  Clapperboard,
  FolderOpen,
  Gift,
  Images,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  ShieldCheck,
  ShoppingCart,
  ChevronDown,
  Store,
  Tag,
  UserRound,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import NotificationBell from "../NotificationBell";
import MusicControl from "./MusicControl";
import { openAuth } from "./AuthModal";
import { useWelcomeCredits } from "./useWelcomeCredits";
import type { SiteAccount } from "../useSiteAccount";
import { DECISION_LAYER_WELCOME_TRIGGER_KEY } from "../siteNav";
import { savePending } from "@/lib/landingPending";
import { activeHref } from "@/lib/siteFrameRules";
import { setActiveWorkspace, useActiveWorkspace } from "@/lib/enterprise/workspaceClient";

export type PanelItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  /** Needs an account: a visitor is asked to sign in or sign up first. */
  gated?: boolean;
  /** A count beside it (the creator's pending reports). */
  badge?: number;
  /** Pages of its own, listed under it (the dashboard's Overview, Assets, Earnings …). */
  children?: PanelItem[];
  /** A toggle in the panel itself (folding a section): the phone menu stays open. */
  keepOpen?: boolean;
};

/** A group of cards; an untitled one sits under Create (the studio's own tools). */
export type PanelGroup = PanelItem[] | { title: string; items: PanelItem[] };

const COLLAPSED_KEY = "kaizora_studio_nav_collapsed";
const COLLAPSED_EVENT = "kaizora-side-panel-collapsed";
const readCollapsed = () => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
};
const watchCollapsed = (onChange: () => void) => {
  window.addEventListener(COLLAPSED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(COLLAPSED_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

/**
 * The rest of the site, the same places the navbar listed, grouped. On the dashboard's pages its own pages sit
 * under Dashboard (Charles 2026-11-22: "When dashboard opens up there still is the other dashboard in business
 * is that by design": one Dashboard, not two).
 */
function siteGroups(account: SiteAccount, dashboardItems?: PanelItem[], enterpriseItems?: PanelItem[]): Array<{ title: string; items: PanelItem[] }> {
  return [
    {
      title: "Discover",
      items: [
        { key: "marketplace", label: "Marketplace", icon: Store, href: "/marketplace" },
        { key: "pulse", label: "Pulse", icon: Activity, href: "/community", gated: true },
        { key: "assets", label: "My Assets", icon: Images, href: "/my-assets", gated: true },
      ],
    },
    {
      title: "Business",
      items: [
        { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/creator", gated: true, ...(dashboardItems ? { children: dashboardItems, active: false } : {}) },
        account.hasAgencyLibrary
          // The account's enterprise workspace, where everyone else has the Enterprise page (Charles 2026-11-27:
          // one Enterprise workspace that connects everything).
          ? { key: "agency", label: "Enterprise", icon: Building2, href: "/agency", gated: true, ...(enterpriseItems ? { children: enterpriseItems, active: false } : {}) }
          : { key: "enterprise", label: "Enterprise", icon: Building2, href: "/enterprise" },
        // Every account's MCP keys and CLI (Charles 2026-11-26: "No MCP or CLI in the left side panel under
        // business" … "even regular users have access to MCP or CLI").
        { key: "connections", label: "MCP & CLI", icon: Plug, href: "/connections", gated: true },
        { key: "pricing", label: "Pricing", icon: Tag, href: "/pricing" },
      ],
    },
  ];
}

/**
 * The create group on the landing page and every other page; the studio passes its own (Remix Studio,
 * Projects, My Vault…). Its studios by name, no "Create" item (Charles 2026-11-23: "The title of the card is
 * Create so it may be better to have the Remix Studio also we'll be adding the cinema studio as well"); the
 * landing page, the studio's front door, marks the Remix Studio.
 */
export function landingCreateItems({ studioActive = false }: { studioActive?: boolean } = {}): PanelItem[] {
  return [
    { key: "studio", label: "Remix Studio", icon: Clapperboard, href: REMIX_STUDIO_HREF, gated: true, ...(studioActive ? { active: true } : {}) },
    { key: "projects", label: "Projects", icon: FolderOpen, href: "/remix", gated: true },
    ...makeItems(),
  ];
}

/** Campaigns and the Decision Layer, in every create group. */
export function makeItems(): PanelItem[] {
  return [
    { key: "campaigns", label: "Campaigns", icon: Megaphone, href: "/campaigns", gated: true },
    { key: "decision-layer", label: "Decision Layer", icon: BrainCircuit, href: "/decision-layer", gated: true },
  ];
}

/**
 * The site's navigation as cards on the left (Charles 2026-11-21: "The current navbar will be
 * converted to cards on the left panel. They should match the current style and feel of other
 * elements in the left side panel"), on the landing page and in the studio. Wide screens: a column
 * that folds to icons. Phones: a slim top bar whose menu opens the same panel as a drawer.
 * Visitors see their free credits and the way in at the top (Davis 2026-11-21: "the sooner the user
 * sees the generate button and realizes they have the free credits the better").
 */
export default function SidePanel({
  account,
  createItems,
  extraGroups = [],
  children,
  adminItems,
  dashboardItems,
  enterpriseItems,
}: {
  account: SiteAccount;
  createItems: PanelItem[];
  /** More cards under Create: the studio's own tools, or a section's own pages (the creator dashboard). */
  extraGroups?: PanelGroup[];
  /** Mounted with the panel (the studio's "What the agent knows" dialog). */
  children?: ReactNode;
  /** On the admin pages: every admin page, in the Admin group (else one link to the admin dashboard). */
  adminItems?: PanelItem[];
  /** On the dashboard's pages: its own pages, listed under Business › Dashboard. */
  dashboardItems?: PanelItem[];
  /** On the Enterprise workspace's pages: its own pages, listed under Business › Enterprise. */
  enterpriseItems?: PanelItem[];
}) {
  const pathname = usePathname();
  const welcome = useWelcomeCredits();
  const collapsedSaved = useSyncExternalStore(watchCollapsed, readCollapsed, () => false);
  // Sections with their own pages (Dashboard) fold away when clicked again (Charles 2026-11-22: "I should be able
  // to collapse the dashboard by clicking on it again"); open until then.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // The drawer belongs to the page it was opened on: any navigation closes it.
  const [drawerOn, setDrawerOn] = useState<string | null>(null);
  const drawer = drawerOn !== null && drawerOn === pathname;
  const setDrawer = (open: boolean) => setDrawerOn(open ? pathname : null);
  const { user, mounted } = account;
  const guest = mounted && !user;
  // The admin: by role, or by the admin email the admin pages let in (Charles 2026-11-23, staging: the admin's
  // profile role isn't "superadmin", so the panel showed him no Admin link at all).
  const isAdmin = isSuperadminRole(account.role) || isSuperadminEmail(account.user?.email);
  // On the admin pages: nothing of the user's side (Charles 2026-11-23: "I shouldn't see any of the user
  // pages in the admin"): no credits, notifications, cart or music, and the account menu is Log out only.
  const adminPages = Boolean(adminItems);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOn(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const toggle = () => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, collapsedSaved ? "0" : "1");
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new Event(COLLAPSED_EVENT));
  };

  /** A visitor asked for a page that needs an account: it opens once they are in. */
  const askToSignIn = (it: PanelItem) => {
    if (it.href) savePending(window.localStorage, { next: it.href });
    openAuth({ title: "Sign up free to continue", reason: `${it.label} needs a Kaizora account. Sign up free, or sign in.` });
  };

  // On the admin pages the panel is the admin's (Charles 2026-11-23: "I should only see Admin pages in the admin
  // panel"): its 21 pages and nothing else. Elsewhere an admin gets one link to it, above the site's groups.
  const groups: Array<{ title: string; items: PanelItem[] }> = adminItems
    ? [{ title: "Admin", items: adminItems }]
    : [
        ...(isAdmin ? [{ title: "Admin", items: [{ key: "admin", label: "Admin Dashboard", icon: ShieldCheck, href: "/superadmin" }] }] : []),
        { title: "Create", items: createItems },
        ...extraGroups.map((g) => (Array.isArray(g) ? { title: "", items: g } : g)),
        ...siteGroups(account, dashboardItems, enterpriseItems),
      ];
  // The page shown is marked on every page (Charles 2026-11-21: the panel site-wide): the panel link that
  // stands for it, unless a group sets its own (the studio's tools).
  const here = activeHref(pathname ?? "/", groups.flatMap((g) => g.items.flatMap((it) => [it.href, ...(it.children ?? []).map((c) => c.href)])));
  const isOn = (it: PanelItem) => it.active ?? (Boolean(it.href) && here !== null && it.href!.replace(/[?#].*$/, "") === here);

  /** One panel, two places: the column on wide screens, the drawer on phones. */
  const body = (collapsed: boolean, onNavigate?: () => void) => {
    const row = (it: PanelItem) => {
      const Icon = it.icon;
      const on = isOn(it);
      const cls = `group relative flex items-center gap-2.5 h-9 rounded-lg text-[13px] transition-colors duration-200 ${
        collapsed ? "justify-center w-9 mx-auto" : "px-2.5 w-full"
      } ${on ? "bg-white/[0.08] text-white" : "text-gray-400 hover:bg-white/[0.04] hover:text-white"}`;
      const inner = (
        <>
          {on && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-rose-500" />}
          <Icon className="w-4 h-4 flex-shrink-0" aria-hidden />
          {!collapsed && <span className="truncate">{it.label}</span>}
          {it.badge ? (
            <span className={`grid place-items-center min-w-4 h-4 px-1 rounded-full bg-red-600 text-[10px] font-semibold text-white ${collapsed ? "absolute -right-1 -top-1" : "ml-auto"}`} aria-label={`${it.badge} waiting`}>
              {it.badge}
            </span>
          ) : null}
        </>
      );
      const title = collapsed ? it.label : undefined;
      const onLink = (e: React.MouseEvent) => {
        if (guest && it.gated) {
          e.preventDefault();
          askToSignIn(it);
          return;
        }
        // Arriving from the navigation, the Decision Layer greets with its welcome voice (as from the navbar).
        if (it.key === "decision-layer") {
          try {
            sessionStorage.setItem(DECISION_LAYER_WELCOME_TRIGGER_KEY, "1");
          } catch {}
        }
        onNavigate?.();
      };
      return it.href && !it.onClick ? (
        <Link key={it.key} href={it.href} onClick={onLink} className={cls} title={title} aria-label={title} aria-current={on ? "page" : undefined} data-panel-item={it.key}>
          {inner}
        </Link>
      ) : (
        <button
          key={it.key}
          type="button"
          onClick={() => {
            if (guest && it.gated) return askToSignIn(it);
            it.onClick?.();
            if (!it.keepOpen) onNavigate?.();
          }}
          className={`${cls} text-left`}
          aria-pressed={on}
          title={title}
          aria-label={title}
          data-panel-item={it.key}
        >
          {inner}
        </button>
      );
    };

    return (
      <>
        {!adminPages && <CreditsCard account={account} collapsed={collapsed} welcome={welcome?.credits ?? null} />}
        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-3" data-lenis-prevent>
          {groups.map((g, i) => (
            <div key={`${g.title}-${i}`}>
              {g.title && !collapsed && <p className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-gray-400">{g.title}</p>}
              <div className="space-y-0.5 rounded-xl bg-white/[0.02] border border-white/[0.04] p-1">
                {g.items.map((it) => {
                  if (!it.children?.length) return row(it);
                  const shut = Boolean(folded[it.key]);
                  // Folded with one of its pages open: the section itself shows where you are.
                  const childOn = it.children.some(isOn);
                  const head: PanelItem = {
                    ...it,
                    href: undefined,
                    active: shut && childOn,
                    keepOpen: true,
                    onClick: () => setFolded((f) => ({ ...f, [it.key]: !shut })),
                  };
                  return (
                    <div key={it.key} data-section={it.key} data-folded={shut ? "true" : "false"}>
                      <div className="relative">
                        {row(head)}
                        {!collapsed && (
                          <ChevronDown aria-hidden className={`pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-gray-400 transition-transform duration-200 ${shut ? "-rotate-90" : ""}`} />
                        )}
                      </div>
                      {/* Its own pages, under it (a thin line marks them as its). */}
                      {!shut && <div className={`mt-0.5 space-y-0.5 ${collapsed ? "" : "ml-4 border-l border-white/[0.08] pl-1.5"}`}>{it.children.map(row)}</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <AccountRow account={account} collapsed={collapsed} onNavigate={onNavigate} adminPages={adminPages} />
      </>
    );
  };

  const logo = (
    <Link href={adminPages ? "/superadmin" : "/"} className="flex items-center gap-2 min-w-0" aria-label={adminPages ? "Admin overview" : "Kaizora home"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" className="w-7 h-7 object-contain flex-shrink-0" />
      <span className="text-[#ff3344] font-bold tracking-[0.2em] text-[13px]">KAIZORA</span>
    </Link>
  );

  return (
    <>
      {/* Wide screens: the column. */}
      <nav
        aria-label="Kaizora"
        data-side-panel
        className={`relative z-30 hidden lg:flex flex-col flex-shrink-0 sticky top-0 h-screen self-start border-r border-white/[0.06] bg-[#0d0d0f]/95 backdrop-blur transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          collapsedSaved ? "w-[64px]" : "w-[232px]"
        }`}
      >
        <div className={`flex items-center h-14 flex-shrink-0 ${collapsedSaved ? "justify-center" : "justify-between pl-4 pr-3"}`}>
          {!collapsedSaved && logo}
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsedSaved ? "Open the side panel" : "Fold the side panel"}
            className="grid place-items-center w-7 h-7 rounded-md text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors duration-200"
          >
            {collapsedSaved ? <PanelLeftOpen className="w-4 h-4" aria-hidden /> : <PanelLeftClose className="w-4 h-4" aria-hidden />}
          </button>
        </div>
        {body(collapsedSaved)}
      </nav>

      {/* Phones and tablets: a slim bar, the panel as a drawer. */}
      <div data-mobile-bar className="lg:hidden fixed inset-x-0 top-0 z-40 h-14 flex items-center gap-2 px-3 border-b border-white/[0.06] bg-[#0b0b0d]/90 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setDrawer(true)}
          aria-label="Open the menu"
          aria-expanded={drawer}
          className="grid place-items-center w-9 h-9 rounded-lg border border-white/10 text-gray-200 hover:text-white"
        >
          <Menu className="w-4 h-4" aria-hidden />
        </button>
        {logo}
        <span className="ml-auto flex items-center gap-2">
          {!mounted ? (
            <span className="h-8 w-20 rounded-lg bg-white/[0.06] animate-pulse" />
          ) : guest ? (
            <button
              type="button"
              onClick={() => openAuth({ mode: "signup" })}
              className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-[12px] font-semibold text-white"
            >
              <Gift className="w-3.5 h-3.5" aria-hidden />
              {welcome ? `${welcome.credits.toLocaleString("en-US")} free credits` : "Sign up free"}
            </button>
          ) : adminPages ? null : (
            <>
              <Link href="/credits" className="flex items-center gap-1 h-8 px-2.5 rounded-lg border border-white/10 text-[12px] text-gray-200 tabular-nums" aria-label={`${account.credits} credits. Top up`}>
                <Zap className="w-3.5 h-3.5 text-red-400" aria-hidden />
                {account.credits.toLocaleString("en-US")}
              </Link>
              {!isSuperadminRole(account.role) && <NotificationBell />}
            </>
          )}
        </span>
      </div>
      {drawer && (
        <div className="lg:hidden fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/70" onClick={() => setDrawer(false)} />
          <div className="kz-rise absolute inset-y-0 left-0 flex w-[86vw] max-w-[300px] flex-col border-r border-white/[0.08] bg-[#0d0d0f]">
            <div className="flex items-center justify-between h-14 pl-4 pr-3 flex-shrink-0">
              {logo}
              <button type="button" onClick={() => setDrawer(false)} aria-label="Close the menu" className="grid place-items-center w-8 h-8 rounded-lg text-gray-300 hover:text-white hover:bg-white/[0.06]">
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
            {body(false, () => setDrawer(false))}
          </div>
        </div>
      )}
      {children}
    </>
  );
}

/** Free credits for a visitor (with the way in), the balance for a member. */
function CreditsCard({ account, collapsed, welcome }: { account: SiteAccount; collapsed: boolean; welcome: number | null }) {
  if (!account.mounted) {
    return <div className={`mx-2 mb-3 rounded-xl bg-white/[0.04] animate-pulse ${collapsed ? "h-9 w-9 mx-auto" : "h-[88px]"}`} />;
  }
  if (!account.user) {
    if (collapsed) {
      return (
        <button
          type="button"
          onClick={() => openAuth({ mode: "signup" })}
          title={welcome ? `${welcome} free credits when you sign up` : "Sign up free"}
          aria-label={welcome ? `Sign up free: ${welcome} free credits` : "Sign up free"}
          className="mx-auto mb-3 grid place-items-center w-9 h-9 rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
        >
          <Gift className="w-4 h-4" aria-hidden />
        </button>
      );
    }
    return (
      <div data-free-credits className="mx-2 mb-3 rounded-xl border border-rose-500/25 bg-gradient-to-b from-rose-500/[0.12] to-rose-500/[0.03] p-3">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-white">
          <Gift className="w-4 h-4 text-rose-300" aria-hidden />
          {welcome ? `${welcome.toLocaleString("en-US")} free credits` : "Free credits to start"}
        </p>
        <p className="mt-1 text-[12px] leading-snug text-rose-100/80">Sign up free and make your first video today.</p>
        <div className="mt-2.5 flex gap-2">
          <button type="button" onClick={() => openAuth({ mode: "signup" })} className="flex-1 h-8 rounded-lg bg-rose-600 hover:bg-rose-500 text-[12px] font-semibold text-white transition-colors">
            Sign up free
          </button>
          <button type="button" onClick={() => openAuth({ mode: "signin" })} className="h-8 px-3 rounded-lg border border-white/15 text-[12px] text-gray-200 hover:text-white hover:border-white/30 transition-colors">
            Sign in
          </button>
        </div>
      </div>
    );
  }
  if (isSuperadminRole(account.role)) return null;
  if (collapsed) {
    return (
      <Link href="/credits" title={`${account.credits} credits · top up`} aria-label={`${account.credits} credits. Top up`} className="mx-auto mb-3 grid place-items-center w-9 h-9 rounded-lg border border-white/10 text-red-400 hover:border-red-500/40">
        <Zap className="w-4 h-4" aria-hidden />
      </Link>
    );
  }
  return (
    <div className="mx-2 mb-3 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2 pl-3">
      <Zap className="w-4 h-4 text-red-400 flex-shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold tabular-nums text-white">{account.credits.toLocaleString("en-US")}</span>
        <span className="block text-[11px] text-gray-400">credits</span>
      </span>
      <Link href="/usage" className="h-7 px-2 grid place-items-center rounded-md text-[11px] text-gray-300 hover:text-white hover:bg-white/[0.06]">
        Usage
      </Link>
      <Link href="/credits" className="h-7 px-2.5 grid place-items-center rounded-md bg-white/[0.08] text-[11px] font-medium text-white hover:bg-white/[0.14]">
        Top up
      </Link>
    </div>
  );
}

/** Who is signed in, their notifications and cart, at the bottom. */
function AccountRow({ account, collapsed, onNavigate, adminPages = false }: { account: SiteAccount; collapsed: boolean; onNavigate?: () => void; adminPages?: boolean }) {
  const [menu, setMenu] = useState(false);
  const workspace = useActiveWorkspace();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menu]);

  const { user, role } = account;
  const isAdmin = isSuperadminRole(role);
  const name = account.displayName || user?.email?.split("@")[0] || "Account";
  const avatar = account.avatarUrl || (user?.user_metadata?.avatar_url as string | undefined) || (user ? `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(user.id)}` : "");

  return (
    <div className={`flex-shrink-0 border-t border-white/[0.06] p-2 ${collapsed ? "space-y-2" : ""}`}>
      {!isAdmin && !adminPages && (
        <div className={`flex items-center ${collapsed ? "flex-col gap-2" : "gap-2 px-1 pb-2"}`}>
          <MusicControl up />
          {user && <NotificationBell up />}
          {user && (
            <Link href="/cart" onClick={onNavigate} aria-label={`Cart${account.cartCount ? `, ${account.cartCount} items` : ""}`} className="relative grid place-items-center w-8 h-8 rounded-full border border-white/15 text-gray-300 hover:text-white hover:bg-white/10">
              <ShoppingCart className="w-4 h-4" aria-hidden />
              {account.cartCount > 0 && (
                <span className="absolute -top-1 -right-1 grid place-items-center min-w-4 h-4 px-1 rounded-full bg-red-600 text-[10px] text-white">{account.cartCount}</span>
              )}
            </Link>
          )}
        </div>
      )}
      {user && (
        <div ref={ref} className="relative">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            aria-label={collapsed ? `${name}: account menu` : undefined}
            className={`flex items-center gap-2 rounded-lg hover:bg-white/[0.04] transition-colors ${collapsed ? "mx-auto p-1" : "w-full p-1.5"}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatar} alt="" className="w-7 h-7 rounded-full object-cover flex-shrink-0" />
            {!collapsed && (
              <span className="min-w-0 text-left">
                <span className="block truncate text-[12px] text-white">{name}</span>
                <span className="block truncate text-[11px] text-gray-400">{user.email}</span>
              </span>
            )}
          </button>
          {menu && (
            <div className="kz-rise absolute bottom-full left-0 mb-2 w-48 rounded-xl border border-white/10 bg-[#141416] py-1 text-[12px] shadow-[0_16px_40px_rgba(0,0,0,0.55)] z-50">
              {!adminPages && (
                <>
                  <Link href="/profile" onClick={() => { setMenu(false); onNavigate?.(); }} className="flex items-center gap-2 px-3 py-2 text-gray-300 hover:text-white hover:bg-white/[0.05]">
                    <UserRound className="w-3.5 h-3.5" aria-hidden /> Profile
                  </Link>
                  {account.hasAgencyLibrary && (
                    <Link href="/agency" onClick={() => { setMenu(false); onNavigate?.(); }} className="flex items-center gap-2 px-3 py-2 text-gray-300 hover:text-white hover:bg-white/[0.05]">
                      <Building2 className="w-3.5 h-3.5" aria-hidden /> Enterprise workspace
                    </Link>
                  )}
                  {/* A teammate working for someone's workspace: the Studio and Campaigns act for it until they switch back. */}
                  {workspace && workspace.role !== "owner" && (
                    <div className="mx-2 my-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2">
                      <p className="text-[11px] text-gray-400">Working in</p>
                      <p className="truncate text-[12px] text-white">{workspace.name}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveWorkspace(null);
                          setMenu(false);
                        }}
                        className="mt-1 text-[11px] text-gray-300 underline underline-offset-2 hover:text-white"
                      >
                        Work as yourself
                      </button>
                    </div>
                  )}
                  <div className="my-1 h-px bg-white/[0.06]" />
                </>
              )}
              <button type="button" onClick={() => { setMenu(false); onNavigate?.(); void account.logout(); }} className="flex w-full items-center gap-2 px-3 py-2 text-gray-400 hover:text-red-300 hover:bg-red-400/[0.06]">
                <LogOut className="w-3.5 h-3.5" aria-hidden /> Log out
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
