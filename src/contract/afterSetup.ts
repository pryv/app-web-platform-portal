import type { AfterSetupReader, AfterSetupState, AfterSetupStatus } from "./types";

/** The core's setup checks (`GET /system/setup/checks`, permission `setup:read`), relative to `<core>/system/`. */
export const SETUP_CHECKS_PATH = "setup/checks";

/** One setup check, as the core answers it. */
export interface SetupCheck {
  id: string;
  status: "ok" | "info" | "warn" | "blocking" | string;
  title?: string;
  detail?: string;
  /** Older answers carried one text. */
  message?: string;
}

const RANK: Record<string, number> = { ok: 0, info: 1, warn: 2, blocking: 3 };
const STATE: Record<number, AfterSetupState> = { 0: "done", 1: "review", 2: "todo", 3: "todo" };

/** The setup checks of an answer, malformed ones left out. */
export function parseChecks(body: unknown): SetupCheck[] {
  const checks = (body as { checks?: unknown } | null)?.checks;
  return Array.isArray(checks) ? (checks as SetupCheck[]).filter((c) => typeof c?.id === "string" && typeof c?.status === "string") : [];
}

/**
 * An after-setup status from setup checks: the worst of the given checks
 * (`ok` done, `info` review, `warn` or `blocking` to do), with the core's
 * text of each that is not `ok`. Null when the core answers none of them (a
 * release that does not have the check yet).
 */
export async function setupCheckStatus(read: AfterSetupReader, ids: readonly string[]): Promise<AfterSetupStatus | null> {
  const found = parseChecks(await read.get(SETUP_CHECKS_PATH)).filter((c) => ids.includes(c.id));
  if (found.length === 0) return null;
  const rank = Math.max(...found.map((c) => RANK[c.status] ?? 1));
  const text = found
    .filter((c) => c.status !== "ok")
    .map((c) => c.detail ?? c.message ?? "")
    .filter((s) => s !== "")
    .join(" ");
  return text === "" ? { state: STATE[rank] } : { state: STATE[rank], detailText: text };
}
