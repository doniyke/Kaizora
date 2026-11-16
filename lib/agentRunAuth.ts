// Who may start the marketplace agents that work across every creator's assets (pricing, featuring,
// bundling, search optimization…): the scheduled run (the run-agents edge function, with the same
// worker secret as the Remix and library workers) or the superadmin. Before 2026-11-15 several of
// these routes had no check at all, so anyone could run them, at our AI cost, and change listings.
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/superadminServer";

/** True when the request carries the worker secret (x-kaizora-worker-secret). */
export function hasWorkerSecret(req: Request): boolean {
  const expected = process.env.KAIZORA_WORKER_SECRET;
  const given = req.headers.get("x-kaizora-worker-secret") ?? "";
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Null when the caller may run marketplace-wide agents; otherwise the 401/403 to send back. */
export async function requireAgentRunner(req: Request): Promise<NextResponse | null> {
  if (hasWorkerSecret(req)) return null;
  return requireSuperadmin(req);
}
