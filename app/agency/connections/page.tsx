import { redirect } from "next/navigation";

/** Connections moved to MCP & CLI (/connections), open to every account; old links land there. */
export default function AgencyConnectionsPage() {
  redirect("/connections");
}
