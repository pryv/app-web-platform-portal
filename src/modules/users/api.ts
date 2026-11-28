import { ApiError } from "../../contract/errors";
import { selectionPath } from "../../contract/selection";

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

/** An account name as the core accepts it (5 to 60 of `a-z`, `0-9`, `-`, not starting or ending with `-`). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9-]{3,58}[a-z0-9]$/;

/**
 * The account page of one account on one core. The core and the name ride in
 * the URL fragment (`selectionPath`): never in a request for the page.
 */
export function accountPage(coreId: string, username: string): string {
  return selectionPath("/users/account", { core: coreId, username });
}

/**
 * The core answered with a redirect to another core (`307`): the API client
 * never follows one (the admin token stays where it was sent) and reports it
 * with the id `redirected`.
 */
export function isRedirect(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "redirected";
}

/**
 * The release method's own refusal: no account of the platform holds this
 * id (`Unknown external id`). The admin gate of a core answers a 404 too
 * (`Unknown resource`): that one only says "not with your grants on this core".
 */
export function isUnknownExtId(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.id === "unknown-resource" && /external id/i.test(err.message);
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
