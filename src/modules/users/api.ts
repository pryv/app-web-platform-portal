import { ApiError } from "../../contract/errors";

/** One account of `GET /system/admin/users` (the accounts of the core that answers). */
export interface UserRow {
  username: string;
  id: string;
  email: string;
  language: string;
  /** Several cores: the URL of the account's core. */
  core?: string | null;
}

export interface UserList {
  users: UserRow[];
  /** Accounts matching `search` on that core, before `skip` and `limit`. */
  total: number;
}

/** `GET /system/user-info/:username` (an audited read). Times in seconds. */
export interface UserInfo {
  username: string;
  storageUsed: Record<string, unknown> | number | null;
  lastAccess: number;
  callsTotal: number;
  callsDetail: Record<string, number>;
  callsPerAccess: Record<string, number>;
}

export interface ScheduleSummary {
  source: "user" | "operator" | "none";
  mode: string;
  action: string;
  /** Seconds, or null. */
  deleteAt: number | null;
}

/** `POST /system/admin/auto-deletion/clear` answer. */
export interface AutoDeletionReset {
  cleared: boolean;
  removedSetting: boolean;
  transferCancelled: boolean;
  was: ScheduleSummary & { remindersSent: number };
  autoDeletion: ScheduleSummary;
  notified: "mail" | "audit-only" | "none";
}

export const PAGE_SIZE = 50;

/**
 * The core answered with a redirect to another core (`307`, sent with
 * `redirect: "manual"`): the browser shows it as an answer without status or
 * body, which the API client reports as status 0 without an error id.
 */
export function isRedirect(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id == null;
}

/** The `reason` a refusal of the auto-deletion reset carries (`date-schedule`, `erasure-in-progress`). */
export function refusalReason(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const reason = (err.data as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : null;
}

export function whenSeconds(s: number | null | undefined, never: string): string {
  return s == null || s === 0 ? never : new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
