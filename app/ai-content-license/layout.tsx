import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// Its title and description for search and link previews (lib/seo.ts); the page itself is unchanged.
export const metadata = pageMetadata("/ai-content-license");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
