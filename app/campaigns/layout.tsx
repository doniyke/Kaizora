"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/lib/supabaseClient";

const TABS = [
  { href: "/campaigns", label: "Campaigns" },
  { href: "/campaigns/creators", label: "Find creators" },
  { href: "/campaigns/brands", label: "Brands and clients" },
  { href: "/campaigns/social", label: "Social accounts" },
];

export default function CampaignsLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      if (!data.user) {
        router.replace(`/login?redirectTo=${encodeURIComponent(pathname || "/campaigns")}`);
        return;
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
    // Checked once per visit to the campaigns area.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onCampaignPage = pathname !== "/campaigns" && pathname?.startsWith("/campaigns/") && !TABS.some((tab) => tab.href === pathname) && pathname !== "/campaigns/new";

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#070b13] text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-red-500/8 blur-[140px]" />
      </div>
      <div className="relative mx-auto max-w-7xl px-3 py-4 md:px-6 md:py-8">
        {!ready ? (
          <div className="space-y-4">
            <Skeleton className="h-10 w-64 bg-white/10" />
            <Skeleton className="h-64 w-full bg-white/10" />
          </div>
        ) : (
          <>
            {!onCampaignPage && (
              <header className="mb-4 md:mb-6">
                <p className="text-xs uppercase tracking-[0.2em] text-red-400">KAIZORA Campaigns</p>
                <h1 className="mt-1 text-2xl font-light md:text-3xl">From brief to posted content</h1>
                <nav className="mt-4 flex gap-2 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1.5" aria-label="Campaign sections">
                  {TABS.map((tab) => {
                    const active = tab.href === "/campaigns" ? pathname === "/campaigns" || pathname === "/campaigns/new" : pathname?.startsWith(tab.href);
                    return (
                      <Link
                        key={tab.href}
                        href={tab.href}
                        aria-current={active ? "page" : undefined}
                        className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition-colors ${
                          active ? "bg-red-500 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        {tab.label}
                      </Link>
                    );
                  })}
                </nav>
              </header>
            )}
            {children}
          </>
        )}
      </div>
    </div>
  );
}
