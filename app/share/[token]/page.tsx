import type { Metadata } from "next";
import { SharedCollection } from "./SharedCollection";

// A private client link: never indexed, never cached.
export const metadata: Metadata = {
  title: "Shared collection | KAIZORA",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedCollection token={token} />;
}
