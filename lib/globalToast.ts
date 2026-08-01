export type GlobalToastPayload = {
  type: "success" | "error";
  message: string;
};

export const GLOBAL_TOAST_EVENT = "kaizora:toast";

export function showGlobalToast(
  type: GlobalToastPayload["type"],
  message: string,
) {
  if (typeof window === "undefined") return;

  window.dispatchEvent(
    new CustomEvent<GlobalToastPayload>(GLOBAL_TOAST_EVENT, {
      detail: { type, message },
    }),
  );
}
