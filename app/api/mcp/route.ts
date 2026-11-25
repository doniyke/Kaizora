import { handleMcpRequest } from "@/lib/agency/mcpServer";

// Tools that read a large library or start imports can take a while.
export const maxDuration = 120;

/**
 * The Kaizora MCP endpoint (Streamable HTTP, stateless).
 *
 * Enterprises point their MCP client at https://<app>/api/mcp with
 * "Authorization: Bearer kz_live_…" — keys are made in Agency Library → Connections (/agency/connections).
 */
export async function POST(req: Request) {
  return handleMcpRequest(req);
}

export async function GET(req: Request) {
  return handleMcpRequest(req);
}

export async function DELETE(req: Request) {
  return handleMcpRequest(req);
}
