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

/** No answer from the core at all (a network failure, status 0): not a refusal. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "unreachable";
}

/** A size in bytes, in the largest unit that keeps it at 1 or more (1024 per step). */
export function bytes(n: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${i === 0 ? v : Number(v.toFixed(1))} ${units[i]}`;
}

/**
 * The parts of an account's `storageUsed`, labelled: `dbDocuments` is a count
 * of records (streams and events), `attachedFiles` a size in bytes. A part
 * the portal does not know keeps its name and its value.
 */
export function storageParts(value: unknown): Array<{ part: "records" | "files" | null; name: string; text: string }> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).map(([name, v]) => {
    if (name === "dbDocuments" && typeof v === "number") return { part: "records", name, text: String(v) };
    if (name === "attachedFiles" && typeof v === "number") return { part: "files", name, text: bytes(v) };
    return { part: null, name, text: typeof v === "object" ? JSON.stringify(v) : String(v) };
  });
}

/**
 * The core that holds the account (or the id) is another one: a core answers
 * an administrator session 400 `invalid-operation` with `data.homeCoreUrl`
 * (an older release answered a redirect, reported as `redirected`).
 */
export function homeCoreUrlOf(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.id !== "invalid-operation") return null;
  const url = (err.data as { homeCoreUrl?: unknown } | null)?.homeCoreUrl;
  return typeof url === "string" && url !== "" ? url : null;
}

/** The listed core at `url` (trailing slash or not), or undefined. */
export function coreAt<C extends { url: string }>(cores: readonly C[], url: string): C | undefined {
  const norm = (u: string) => u.replace(/\/?$/, "/");
  return cores.find((c) => norm(c.url) === norm(url));
}

/** `POST /system/admin/users/erase` answer: the account the name resolved to, and whether it was a dry run. */
export interface ErasureAnswer {
  erasure: { userId: string; username?: string; dryRun: boolean; roleGrants?: Array<{ role: string; scope: string }> };
  userDeletion?: { username: string };
}

/**
 * Why the core refused an erasure, from its answer: a deletion guard's
 * objection (`data.id` and `data.guard`; `unavailable` when a guard could not
 * answer), an administrator's account, a name that now names another account
 * than the dry run's, an erasure already running, administrator deletions
 * switched off on that core.
 */
export type ErasureRefusal =
  | { kind: "guard"; id: string | null; guard: string | null; unavailable: boolean; message: string }
  | { kind: "administrator-account" }
  | { kind: "account-changed" }
  | { kind: "in-progress" }
  | { kind: "switched-off" }
  | null;

export function erasureRefusal(err: unknown): ErasureRefusal {
  if (!(err instanceof ApiError)) return null;
  const data = (err.data ?? {}) as { id?: unknown; guard?: unknown; unavailable?: unknown; userId?: unknown; setting?: unknown };
  if (err.status === 403 && data.setting === "user-account.delete") return { kind: "switched-off" };
  if (err.status !== 400 || err.id !== "invalid-operation" || data == null) return null;
  if (data.id === "account-changed") return { kind: "account-changed" };
  if (data.id === "administrator-account") return { kind: "administrator-account" };
  if (typeof data.guard === "string" || data.unavailable === true || data.id === "last-owner") {
    return { kind: "guard", id: typeof data.id === "string" ? data.id : null, guard: typeof data.guard === "string" ? data.guard : null, unavailable: data.unavailable === true, message: err.message };
  }
  if (typeof data.userId === "string") return { kind: "in-progress" };
  return null;
}

/** The `reason` a refusal of the auto-deletion reset carries (`date-schedule`, `erasure-in-progress`). */
export function refusalReason(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const reason = (err.data as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : null;
}
