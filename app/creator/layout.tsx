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
    // The dashboard on the landing page's stage, its content in cards (Charles 2026-11-22: "the correct
    // background with cards on the background").
    <div className="flex text-white h-[calc(100dvh-3.5rem)] lg:h-screen overflow-hidden">
      <main
        ref={mainRef}
        data-lenis-prevent
        className="flex-1 min-w-0 overflow-y-auto h-full"
      >
        <div className="h-full">{children}</div>
      </main>
    </div>
  );
}
