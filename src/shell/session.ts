import type { AccountSession, AdminSession } from "./api/types";

/**
 * Sign-in state machine.
 *
 *   signed-out --login--> account (developer space: done)
 *   signed-out --login--> mfa --code--> account
 *   account --admin session opened--> admin
 *   account --admin session refused--> account (adminRefused)
 *   any --sign out / idle / expiry--> signed-out
 *
 * Tokens live in memory and in this tab's sessionStorage, never in
 * localStorage, never in a URL.
 */
export type SessionState =
  | { status: "signed-out"; error: string | null }
  | {
      status: "mfa";
      pending: { username: string; apiEndpoint: string; mfaToken: string };
      error: string | null;
    }
  | { status: "account"; account: AccountSession; adminRefused: boolean; error: string | null }
  | { status: "admin"; account: AccountSession; admin: AdminSession };

export type SessionEvent =
  | { type: "mfa-required"; pending: { username: string; apiEndpoint: string; mfaToken: string } }
  | { type: "signed-in"; account: AccountSession }
  | { type: "admin-opened"; admin: AdminSession }
  /** The same session with a later expiry (renewal, step-up). */
  | { type: "admin-renewed"; admin: AdminSession }
  | { type: "admin-refused"; error: string | null }
  | { type: "failed"; error: string }
  | { type: "signed-out"; error?: string | null };

export const SIGNED_OUT: SessionState = { status: "signed-out", error: null };

/** `admin-refused` error: the platform wants administrators signed in with their second factor. */
export const ADMIN_MFA_REQUIRED = "admin-mfa-required";

export function sessionReducer(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case "mfa-required":
      return { status: "mfa", pending: event.pending, error: null };
    case "signed-in":
      return { status: "account", account: event.account, adminRefused: false, error: null };
    case "admin-opened":
      if (state.status !== "account" && state.status !== "admin") return state;
      return { status: "admin", account: state.account, admin: event.admin };
    case "admin-renewed":
      if (state.status !== "admin" || state.admin.token !== event.admin.token) return state;
      return { ...state, admin: event.admin };
    case "admin-refused":
      if (state.status !== "account") return state;
      return { ...state, adminRefused: true, error: event.error };
    case "failed":
      if (state.status === "signed-out" || state.status === "mfa" || state.status === "account") {
        return { ...state, error: event.error };
      }
      return state;
    case "signed-out":
      return { status: "signed-out", error: event.error ?? null };
  }
}

export const SESSION_STORAGE_KEY = "platform-portal.session";

interface Stored {
  account: AccountSession;
  admin?: AdminSession;
}

/** Keep the signed-in state for this tab (reloads, deep links). Anything else clears it. */
export function saveSession(state: SessionState, storage: Storage | null = safeSessionStorage()): void {
  if (storage == null) return;
  try {
    if (state.status === "account") storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account: state.account }));
    else if (state.status === "admin")
      storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account: state.account, admin: state.admin }));
    else storage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // storage blocked or full: the session holds for this page only
  }
}

/** The stored state, with an expired admin session dropped. */
export function restoreSession(
  storage: Storage | null = safeSessionStorage(),
  nowMs: number = Date.now(),
): SessionState {
  if (storage == null) return SIGNED_OUT;
  let stored: Stored | null = null;
  try {
    stored = JSON.parse(storage.getItem(SESSION_STORAGE_KEY) ?? "null") as Stored | null;
  } catch {
    stored = null;
  }
  const account = stored?.account;
  if (account == null || typeof account.token !== "string" || typeof account.apiEndpoint !== "string") return SIGNED_OUT;
  const admin = stored?.admin;
  if (
    admin != null &&
    typeof admin.token === "string" &&
    typeof admin.expiresAt === "number" &&
    admin.expiresAt > nowMs &&
    typeof admin.homeCore === "string" &&
    typeof admin.homeCoreUrl === "string" &&
    Array.isArray(admin.permissions)
  ) {
    return { status: "admin", account, admin };
  }
  return { status: "account", account, adminRefused: false, error: null };
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
