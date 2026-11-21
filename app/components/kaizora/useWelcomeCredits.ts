"use client";

import { useEffect, useState } from "react";

export type WelcomeCredits = { credits: number; expiryDays: number | null };

// Read once per page load: the panel, the prompt box and the sign-up pop-up all show it.
let cached: Promise<WelcomeCredits | null> | null = null;

function load(): Promise<WelcomeCredits | null> {
  cached ??= fetch("/api/credits/welcome")
    .then((res) => res.json())
    .then((data) => (data?.enabled && Number(data.credits) > 0 ? { credits: Number(data.credits), expiryDays: data.expiryDays ?? null } : null))
    .catch(() => {
      cached = null;
      return null;
    });
  return cached;
}

/** The free credits a new account gets (null while loading, or when there is no grant to advertise). */
export function useWelcomeCredits(): WelcomeCredits | null {
  const [value, setValue] = useState<WelcomeCredits | null>(null);
  useEffect(() => {
    let active = true;
    void load().then((v) => active && setValue(v));
    return () => {
      active = false;
    };
  }, []);
  return value;
}
