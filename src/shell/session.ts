import { PUBLISHER_STORAGE_KEY } from "./acting";
import type { AccountSession, AdminSession, SetupSession } from "./api/types";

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
  /** A step-up after a new sign-in: the same admin session, the new personal token. */
  | { type: "stepped-up"; account: AccountSession; admin: AdminSession }
  | { type: "admin-refused"; error: string | null }
  | { type: "failed"; error: string }
  | { type: "signed-out"; error?: string | null };

export const SIGNED_OUT: SessionState = { status: "signed-out", error: null };

/** `admin-refused` error: the platform wants administrators signed in with their second factor. */
export const ADMIN_MFA_REQUIRED = "admin-mfa-required";

/**
 * The core refused the administrator session because the account has a
 * delegate (`account-has-delegate`): the `admin-refused` error, the step-up
 * prompt's error, and the sign-out reason when a renewal was refused so.
 */
export const ADMIN_HAS_DELEGATE = "admin-has-delegate";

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
    case "stepped-up":
      if (state.status !== "admin" || state.admin.token !== event.admin.token || state.account.username !== event.account.username) {
        return state;
      }
      return { status: "admin", account: event.account, admin: event.admin };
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

/** Step-up prompt errors the dialog says in the portal's words. */
export const STEP_UP_WRONG_PASSWORD = "step-up-wrong-password";
export const STEP_UP_WRONG_CODE = "step-up-wrong-code";

interface Stored {
  account: AccountSession;
  admin?: AdminSession;
}

/** Last click or key press of the signed-in user (ms), so the idle lock survives a reload. */
export const ACTIVITY_STORAGE_KEY = "platform-portal.activity";

/** Keep the signed-in state for this tab (reloads, deep links). Anything else clears it, last activity included. */
export function saveSession(state: SessionState, storage: Storage | null = safeSessionStorage()): void {
  if (storage == null) return;
  try {
    if (state.status === "account") storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account: state.account }));
    else if (state.status === "admin")
      storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account: state.account, admin: state.admin }));
    else {
      storage.removeItem(SESSION_STORAGE_KEY);
      storage.removeItem(ACTIVITY_STORAGE_KEY);
      // The publisher the developer space acted for (a username, no credential) goes with the session.
      storage.removeItem(PUBLISHER_STORAGE_KEY);
    }
  } catch {
    // storage blocked or full: the session holds for this page only
  }
}

/** Whether this tab's storage keeps a value (false when the browser blocks it): without it, a reload signs out. */
export function sessionStorageWorks(storage: Storage | null = safeSessionStorage()): boolean {
  if (storage == null) return false;
  const probe = "platform-portal.probe";
  try {
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function saveActivity(at: number, storage: Storage | null = safeSessionStorage()): void {
  try {
    storage?.setItem(ACTIVITY_STORAGE_KEY, String(at));
  } catch {
    // storage blocked: the idle lock holds for this page only
  }
}

export function readActivity(storage: Storage | null = safeSessionStorage()): number | null {
  try {
    const at = Number(storage?.getItem(ACTIVITY_STORAGE_KEY) ?? NaN);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

export interface Restored {
  state: SessionState;
  /** Credentials of a session restored past the idle limit: to end server side (it comes back signed out). */
  locked: { account: AccountSession; admin: AdminSession | null } | null;
}

/**
 * The stored state, with an expired admin session dropped. A session whose
 * last activity is older than `idleMs` (or unknown) comes back signed out
 * with reason `idle`, its credentials in `locked`.
 */
export function restoreSession(
  storage: Storage | null = safeSessionStorage(),
  nowMs: number = Date.now(),
  idleMs: number = Number.POSITIVE_INFINITY,
): Restored {
  if (storage == null) return { state: SIGNED_OUT, locked: null };
  let stored: Stored | null = null;
  try {
    stored = JSON.parse(storage.getItem(SESSION_STORAGE_KEY) ?? "null") as Stored | null;
  } catch {
    stored = null;
  }
  const account = stored?.account;
  if (account == null || typeof account.token !== "string" || typeof account.apiEndpoint !== "string") {
    return { state: SIGNED_OUT, locked: null };
  }
  const raw = stored?.admin;
  const admin =
    raw != null &&
    typeof raw.token === "string" &&
    typeof raw.expiresAt === "number" &&
    raw.expiresAt > nowMs &&
    typeof raw.homeCore === "string" &&
    typeof raw.homeCoreUrl === "string" &&
    Array.isArray(raw.permissions)
      ? raw
      : null;
  const lastActivity = readActivity(storage);
  if (lastActivity == null || nowMs - lastActivity > idleMs) {
    return { state: { status: "signed-out", error: "idle" }, locked: { account, admin } };
  }
  if (admin != null) return { state: { status: "admin", account, admin }, locked: null };
  return { state: { status: "account", account, adminRefused: false, error: null }, locked: null };
}

/** The setup session of this tab (setup pending only), next to the sign-in state. */
export const SETUP_STORAGE_KEY = "platform-portal.setup";

export function saveSetupSession(setup: SetupSession | null, storage: Storage | null = safeSessionStorage()): void {
  try {
    if (setup == null) storage?.removeItem(SETUP_STORAGE_KEY);
    else storage?.setItem(SETUP_STORAGE_KEY, JSON.stringify(setup));
  } catch {
    // storage blocked: the setup session holds for this page only
  }
}

/** The stored setup session, unless expired. */
export function restoreSetupSession(storage: Storage | null = safeSessionStorage(), nowMs: number = Date.now()): SetupSession | null {
  try {
    const raw = JSON.parse(storage?.getItem(SETUP_STORAGE_KEY) ?? "null") as SetupSession | null;
    if (raw == null || typeof raw.token !== "string") return null;
    if (typeof raw.expiresAt === "number" && raw.expiresAt <= nowMs) return null;
    return { token: raw.token, expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : null };
  } catch {
    return null;
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
