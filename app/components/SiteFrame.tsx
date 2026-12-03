"use client";

// Every page in the landing page's frame (Charles 2026-11-21: "You have the blueprint for the remainder of the
// site in the landing page. Apply it site wide"): the side panel on the left (the old top navbar is retired),
// the dots behind, the footer at the end, and a Back button on pages that aren't one of the panel's own
// places. The rules for which page gets what are in lib/siteFrameRules.ts.

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, Briefcase, ClipboardList, DollarSign, Flag, LayoutDashboard, Package, Settings2, Sparkles } from "lucide-react";
import SidePanel, { landingCreateItems, type PanelItem } from "./kaizora/SidePanel";
import StudioBackdrop from "@/app/remix/studio/[projectId]/StudioBackdrop";
import Footer from "./Footer";
import { useSiteAccount } from "./useSiteAccount";
import { supabase } from "@/lib/supabaseClient";
import { backTarget, inAdmin, inSiteFrame } from "@/lib/siteFrameRules";
import { ADMIN_NAV } from "./adminNav";
import { enterpriseItems } from "./enterpriseNav";
import { useActiveWorkspace } from "@/lib/enterprise/workspaceClient";

/** Pages seen in this visit (the frame is always mounted): Back goes back only after a page of this site. */
let pagesSeen = 0;

export default function SiteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  useEffect(() => {
    pagesSeen += 1;
  }, [pathname]);
  if (!inSiteFrame(pathname)) {
    // The landing page and the studio frame themselves; the sign-in pages are full screen.
    return <>{children}</>;
  }
  return <Framed pathname={pathname}>{children}</Framed>;
}

function Framed({ pathname, children }: { pathname: string; children: ReactNode }) {
  const account = useSiteAccount();
  const inDashboard = pathname === "/creator" || pathname.startsWith("/creator/");
  const reports = usePendingReports(inDashboard && Boolean(account.user));
  const inEnterprise = pathname === "/agency" || pathname.startsWith("/agency/");
  const workspace = useActiveWorkspace();
  return (
    <div data-site-frame className="relative min-h-screen text-white lg:flex">
      <StudioBackdrop fixed />
      <SidePanel
        account={account}
        createItems={landingCreateItems()}
        adminItems={inAdmin(pathname) ? ADMIN_NAV : undefined}
        dashboardItems={inDashboard ? dashboardItems(reports) : undefined}
        enterpriseItems={inEnterprise && account.hasAgencyLibrary ? enterpriseItems(workspace?.role ?? null, Boolean(workspace?.limited)) : undefined}
      />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col pt-14 lg:pt-0">
        <BackButton pathname={pathname} />
        {/* The page on the landing page's stage, its content in cards (Charles 2026-11-22: "the correct background
            with cards on the background"). */}
        <div className="min-w-0 flex-1">{children}</div>
        {/* The admin pages are the admin's alone (Charles 2026-11-23: "I shouldn't see any of the user pages in the admin"). */}
        {!inAdmin(pathname) && <Footer inPanel />}
      </div>
    </div>
  );
}

/** The creator dashboard's pages (they were its own second sidebar, CreatorSidebar). */
function dashboardItems(pendingReports: number): PanelItem[] {
  return [
    { key: "creator-home", label: "Overview", icon: LayoutDashboard, href: "/creator" },
    { key: "creator-assets", label: "Assets", icon: Package, href: "/creator/assets" },
    { key: "creator-commerce", label: "Commerce AI", icon: Sparkles, href: "/creator/commerce" },
    { key: "creator-briefs", label: "Briefs", icon: ClipboardList, href: "/creator/briefs" },
    { key: "creator-jobs", label: "Jobs", icon: Briefcase, href: "/creator/jobs" },
    { key: "creator-earnings", label: "Earnings", icon: DollarSign, href: "/creator/earnings" },
    { key: "creator-reports", label: "Reports", icon: Flag, href: "/creator/reports", badge: pendingReports || undefined },
    { key: "creator-settings", label: "Settings", icon: Settings2, href: "/creator/creatorSettings" },
  ];
}

/** Reports on the creator's work still waiting for them (the old sidebar's red count). */
function usePendingReports(active: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void (async () => {
      try {
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/creator/reports", { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const data = (await res.json()) as { flags?: Array<{ status: string }> };
        if (live) setCount((data.flags ?? []).filter((f) => f.status === "pending").length);
      } catch {
        /* the count is a nicety */
      }
    })();
    return () => {
      live = false;
    };
  }, [active]);
  return count;
}

/**
 * Back, on pages that aren't the panel's own places (Charles 2026-11-21: "a lot of the pages don't have a
 * back button"): to the page the creator came from on this site, or else one level up.
 */
function BackButton({ pathname }: { pathname: string }) {
  const router = useRouter();
  const target = backTarget(pathname);
  if (!target) return null;
  return (
    // Exactly 3rem high: the creator layout's screen counts on it.
    <div className="flex h-12 items-end px-4 sm:px-6 lg:px-8">
      <button
        type="button"
        data-back
        onClick={() => {
          if (pagesSeen > 1 && window.history.length > 1) router.back();
          else router.push(target);
        }}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#111113]/80 px-2.5 text-[12px] text-gray-300 transition-colors hover:border-white/25 hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back
      </button>
    </div>
  );
}
