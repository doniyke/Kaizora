"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useRouter, usePathname } from "next/navigation";

export default function CreatorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, setLoading] = useState(true);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    async function check() {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.replace(`/login?redirectTo=${pathname}`);
      } else {
        setLoading(false);
      }
    }
    check();
  }, []);

  // Lock body scroll while in creator dashboard so only the inner main scrolls
  useEffect(() => {
    const prevHtml = document.documentElement.style.overflow;
    const prevBody = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtml;
      document.body.style.overflow = prevBody;
    };
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [pathname]);

  if (loading) {
    return (
      <div className="text-white h-[calc(100dvh-3.5rem)] lg:h-screen overflow-hidden p-3">
        <Skeleton className="h-10 w-64 bg-white/10 mb-6" />
        <div className="space-y-4">
          <Skeleton className="h-32 w-full bg-white/10" />
          <Skeleton className="h-32 w-full bg-white/10" />
          <Skeleton className="h-32 w-full bg-white/10" />
        </div>
      </div>
    );
  }

  return (
    // The dashboard's pages are a group in the site's side panel now (app/components/SiteFrame.tsx; Charles
    // 2026-11-21: "I like the new side panel look but it doesn't seem to work for dashboard"); this is the
    // screen beside it, scrolling on its own.
    <div className="flex text-white h-[calc(100dvh-3.5rem)] lg:h-screen overflow-hidden p-2 md:p-3">
      {/* The dashboard on one card over the stage, the dots around it (Charles 2026-11-22: "several pages are
          just laid over the new background not the cards of the page over the new background"). */}
      <main
        ref={mainRef}
        data-lenis-prevent
        className="flex-1 min-w-0 overflow-y-auto h-full rounded-2xl border border-white/[0.06] bg-[#0c0c0e]/95"
      >
        <div className="h-full">{children}</div>
      </main>
    </div>
  );
}
