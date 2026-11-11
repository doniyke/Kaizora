// The older Remix pages (the hub and the classic studio) read Supabase rows
// without generated types. This one documented alias replaces the `any` that
// was scattered through them, so the gap is visible in a single place. If those
// pages stay (acceptance audit, decision b), replace it with real row types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LooseRow = any;
