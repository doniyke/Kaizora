"use client";

// Which of a project's references go into the next generation (Charles 2026-11-14: "I should be
// able to pick and choose which images to send over not the whole batch"). Everything is used
// unless the creator leaves it out; the choice is kept per project in this browser and shared by
// the prompt bar, Manual settings and the agent (they read it when they send a request).

import { useCallback, useEffect, useState } from "react";

const keyFor = (projectId: string) => `kaizora_remix_left_out_${projectId}`;
const EVENT = "kaizora-remix-left-out";

/** The references the creator left out of the next generation (ids). */
export function readLeftOut(projectId: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(projectId)) ?? "[]");
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}

function writeLeftOut(projectId: string, ids: string[]) {
  try {
    localStorage.setItem(keyFor(projectId), JSON.stringify(ids));
  } catch {
    /* private mode: the choice lasts until the page reloads */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { projectId, ids } }));
}

/** Left-out references of this project, kept in step across the studio's panels. */
export function useLeftOut(projectId: string, referenceIds: readonly string[]) {
  const [ids, setIds] = useState<string[]>(() => (typeof window === "undefined" ? [] : readLeftOut(projectId)));

  useEffect(() => {
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<{ projectId: string; ids: string[] }>).detail;
      if (!detail || detail.projectId === projectId) setIds(readLeftOut(projectId));
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [projectId]);

  // Only references still in the project count (a removed one drops out of the choice).
  const leftOut = ids.filter((id) => referenceIds.includes(id));
  const toggle = useCallback(
    (id: string) => {
      const current = readLeftOut(projectId);
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      setIds(next);
      writeLeftOut(projectId, next);
    },
    [projectId],
  );
  // One element chip (all its pictures): left out together, or used together again.
  const toggleMany = useCallback(
    (many: readonly string[]) => {
      const current = readLeftOut(projectId);
      const allOut = many.every((id) => current.includes(id));
      const next = allOut ? current.filter((x) => !many.includes(x)) : [...new Set([...current, ...many])];
      setIds(next);
      writeLeftOut(projectId, next);
    },
    [projectId],
  );
  const useAll = useCallback(() => {
    setIds([]);
    writeLeftOut(projectId, []);
  }, [projectId]);

  return { leftOut, isLeftOut: (id: string) => leftOut.includes(id), toggle, toggleMany, useAll };
}
