// app/superadmin/layout.tsx
"use client";

import { ReactNode, useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";

/**
 * The admin pages. Their links are the "Admin" group of the site's side panel (app/components/adminNav.ts,
 * SiteFrame.tsx), as on every other page (Davis 2026-11-21: "build all we have pending to completion"); this
 * keeps the admin check and the room around the page.
 */
export default function SuperAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const router = useRouter();

  useEffect(() => {
    const checkAdmin = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session || session.user.email !== SUPERADMIN_EMAIL) {
        router.push("/");
      }
    };

    checkAdmin();
  }, [router]);

  return <div className="min-h-screen px-4 py-6 text-white sm:px-6 lg:px-8">{children}</div>;
}
