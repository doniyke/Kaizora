"use client";

import { useCallback, useEffect, useState } from "react";
import { agencyFetch } from "@/lib/agency/client";
import { useAgency } from "../context";
import { importIsActive, ImportProgressRow, type ImportRow } from "../ImportProgress";
import { EmptyState, Notice, Panel } from "../ui";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { UploadPanel } from "./UploadPanel";

export default function AgencyImportPage() {
  const { integrations } = useAgency();
  const [imports, setImports] = useState<ImportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ imports: ImportRow[] }>("/api/agency/imports?limit=20")
      .then((data) => {
        if (cancelled) return;
        setImports(data.imports);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const active = (imports ?? []).some(importIsActive);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <UploadPanel onImportChanged={refresh} />
        <ConnectionsPanel available={integrations} onImportChanged={refresh} />
      </div>

      <Panel
        title="Imports"
        description="Each file is fingerprinted so duplicates are skipped, then tagged, scored and audited automatically."
      >
        {error && <Notice tone="error">{error}</Notice>}
        {imports && imports.length === 0 && <EmptyState title="Nothing imported yet" />}
        {imports && imports.length > 0 && (
          <div className="divide-y divide-white/10">
            {imports.map((row) => (
              <ImportProgressRow key={row.id} row={row} />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
