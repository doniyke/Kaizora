"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import {
  GLOBAL_TOAST_EVENT,
  type GlobalToastPayload,
} from "@/lib/globalToast";

export default function GlobalToast() {
  const [toast, setToast] = useState<GlobalToastPayload | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const handleToast = (event: Event) => {
      const customEvent = event as CustomEvent<GlobalToastPayload>;
      setToast(customEvent.detail);

      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }

      timeoutRef.current = window.setTimeout(() => {
        setToast(null);
        timeoutRef.current = null;
      }, 3200);
    };

    window.addEventListener(GLOBAL_TOAST_EVENT, handleToast as EventListener);

    return () => {
      window.removeEventListener(
        GLOBAL_TOAST_EVENT,
        handleToast as EventListener,
      );

      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  if (!toast) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-24 z-[200]">
      <div
        className={`flex min-w-[280px] max-w-[360px] items-start gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md ${
          toast.type === "success"
            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-100"
            : "border-red-500/30 bg-red-500/15 text-red-100"
        }`}
      >
        {toast.type === "success" ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
        ) : (
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        )}
        <p className="text-sm leading-5">{toast.message}</p>
      </div>
    </div>
  );
}
