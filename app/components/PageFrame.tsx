"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { hasSidePanel } from "@/lib/remix/studioPaths";

/** Room for the fixed navbar on top, except where the side panel takes its place (lib/remix/studioPaths.ts). */
export default function PageFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <div className={hasSidePanel(pathname) ? undefined : "pt-17"}>{children}</div>;
}
