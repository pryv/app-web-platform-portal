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

/** The home core named by a by-username read sent elsewhere (400 `invalid-operation`, data `{ homeCoreUrl }`). */
export function homeCoreUrlOf(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.id !== "invalid-operation") return null;
  const url = (err.data as { homeCoreUrl?: unknown } | null)?.homeCoreUrl;
  return typeof url === "string" ? url : null;
}

export function when(ms: number | null | undefined, never: string): string {
  return ms == null ? never : new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
