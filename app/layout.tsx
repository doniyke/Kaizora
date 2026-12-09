import type { Metadata } from "next";
import "./globals.css";
import "driver.js/dist/driver.css";

import Footer from "./components/Footer";
import SmoothScroll from "./components/SmoothScroll";
import SecurityGuard from "./components/SecurityGuard";
import BanGuard from "./components/BanGuard";
import CreditsExhaustedModal from "./components/CreditsExhaustedModal";
import EnvironmentBadge from "./components/EnvironmentBadge";
import GlobalToast from "./components/GlobalToast";
import SiteFrame from "./components/SiteFrame";
import AuthModalHost from "./components/kaizora/AuthModal";
import JourneyTracker from "./components/JourneyTracker";
import { appEnv, isStagingEnv } from "@/lib/appEnv";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, SITE_NAME, SITE_URL, organizationJsonLd } from "@/lib/seo";

// What search engines and link previews read (lib/seo.ts). Each public page adds its own title and description.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: DEFAULT_TITLE, template: `%s | ${SITE_NAME}` },
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  // No canonical or og:url here: every page inherits the root's, and "/" on all of them would tell a search engine
  // that each page (a marketplace item, a profile) is a copy of the home page. Pages set their own (lib/seo.ts).
  openGraph: { type: "website", siteName: SITE_NAME, title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, locale: "en_US" },
  twitter: { card: "summary_large_image", site: "@KAIZORA_Pulse", title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION },
  // Staging is never in a search, so it can never compete with kaizora.ai for the name.
  robots: isStagingEnv ? { index: false, follow: false } : { index: true, follow: true },
  // Search Console's ownership check, once the token is set on the server.
  ...(process.env.GOOGLE_SITE_VERIFICATION ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION } } : {}),
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        suppressHydrationWarning
        data-app-env={appEnv}
        className="antialiased bg-black text-white"
      >
        <SecurityGuard />
        <BanGuard />
        <CreditsExhaustedModal />
        <EnvironmentBadge />
        <GlobalToast />
        <AuthModalHost />
        <JourneyTracker />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd()) }} />
        <SmoothScroll>

          <SiteFrame>{children}</SiteFrame>

          <Footer />
        </SmoothScroll>
      </body>
    </html>
  );
}
