export type AppEnv = "staging" | "production";

function normalizeAppEnv(value: string | undefined): AppEnv {
  return value?.trim().toLowerCase() === "staging" ? "staging" : "production";
}

export const appEnv = normalizeAppEnv(process.env.NEXT_PUBLIC_APP_ENV);
export const isStagingEnv = appEnv === "staging";
export const isProductionEnv = appEnv === "production";
