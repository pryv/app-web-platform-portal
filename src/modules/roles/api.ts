import { ApiError } from "../../contract/errors";

/** One grant of a role row, as `GET /system/admin/roles` answers it. */
export interface Grant {
  role: string;
  scope: string;
  grantedAt: number;
  /** An account id, `admin-key` or `setup`. */
  grantedBy: string;
  via: string;
  expiresAt?: number | null;
  /** `orphan`: the scope names nothing the platform knows, the grant gives nothing. */
  scopeState?: "ok" | "orphan";
}

/** One account's role row (`roles` of `GET /system/admin/roles`, `role` of the one-account reads and of `PUT`). */
export interface RoleEntry {
  userId: string;
  /** Null when the account is not on the core that answered. */
  username: string | null;
  grants: Grant[];
  updatedAt: number | null;
  sessionsRevokedAt?: number | null;
}

/** `POST /system/admin/claim-codes` answer (201). The code is shown once. */
export interface ClaimCode {
  code: string;
  role: string;
  scope: string;
  expiresAt: number;
}

/** The scope grammar of the server (`platform`, `region:<id>`, `zone:<id>`, `hosting:<id>`, `core:<id>`). */
export const SCOPE_RE = /^(platform|(region|zone|hosting|core):[A-Za-z0-9._-]{1,128})$/;

/** A refusal of the last lasting owner grant (400 `invalid-operation`, data `{ id: "last-owner" }`). */
export function isLastOwner(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400 && (err.data as { id?: unknown } | null)?.id === "last-owner";
}

/** No answer from the core at all (a network failure, status 0): not a refusal. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.id === "unreachable";
}

/** The home core named by a by-username read sent elsewhere (400 `invalid-operation`, data `{ homeCoreUrl }`). */
export function homeCoreUrlOf(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.id !== "invalid-operation") return null;
  const url = (err.data as { homeCoreUrl?: unknown } | null)?.homeCoreUrl;
  return typeof url === "string" ? url : null;
}

/**
 * Why a core answered a grant (`PUT /system/admin/roles/:userId`) with 404:
 * `account` when it does not hold the account (the method's `Unknown account
 * "<id>"`), `gate` when its admin gate refused the administrator (a bare
 * `Unknown resource`: no `roles:grant` there), null when the answer says
 * neither (an older core).
 */
export function grantNotHere(err: unknown): "account" | "gate" | null {
  if (!(err instanceof ApiError) || err.status !== 404) return null;
  if (/^Unknown account\b/.test(err.message)) return "account";
  if (err.message === "Unknown resource") return "gate";
  return null;
}
