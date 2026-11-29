// Error answers for the enterprise workspace routes.

import { NextResponse } from "next/server";
import { EnterpriseError } from "@/lib/enterprise/errors";
import { ProjectError } from "@/lib/remix/projects";

export function clientErrorResponse(error: unknown, action: string) {
  if (error instanceof EnterpriseError) {
    return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status });
  }
  if (error instanceof ProjectError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error(`[enterprise] ${action} failed`, error instanceof Error ? error.message : error);
  return NextResponse.json({ error: `Couldn't ${action}. Try again in a moment.` }, { status: 500 });
}

export const clientNotFound = () => NextResponse.json({ error: "Client not found." }, { status: 404 });

/** For a teammate limited to some clients: is this client one of theirs? */
export function clientAllowed(actor: { clientScope: { limited: boolean; clients?: readonly string[] } }, clientName: string): boolean {
  return !actor.clientScope.limited || (actor.clientScope.clients ?? []).includes(clientName);
}

export const clientLimitedRefusal = () =>
  NextResponse.json({ error: "Your access is limited to certain clients, so this isn't open to you.", code: "CLIENT_LIMITED" }, { status: 403 });
