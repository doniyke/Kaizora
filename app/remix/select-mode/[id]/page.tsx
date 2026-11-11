// The "Select mode" page (Transform / Regenerate) is gone (Charles 2026-11-11:
// "This page is not needed. Users have to go through too many pages"). Old
// links open the Remix Studio for the same asset.
import { redirect } from "next/navigation";

export default async function SelectModeRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/remix/studio/new?asset=${encodeURIComponent(id)}`);
}
