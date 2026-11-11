import { redirect } from "next/navigation";

// Decision Layer hands off to /remix/studio/regenerate/new (its contract is
// unchanged). That hand-off now opens the Remix Canvas, which reads the same
// `kaizora_remix_session` from sessionStorage. Library remixes keep using the
// classic studio at /remix/studio/regenerate/<assetId>.
export default function DecisionLayerHandOff() {
  redirect("/remix/studio/new?from=decision-layer");
}
