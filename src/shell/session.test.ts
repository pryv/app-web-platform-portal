import { describe, expect, it } from "vitest";
import type { AccountSession, AdminSession } from "./api/types";
import {
  ACTIVITY_STORAGE_KEY,
  restoreSession,
  saveActivity,
  saveSession,
  SESSION_STORAGE_KEY,
  sessionReducer,
  SIGNED_OUT,
  type SessionState,
} from "./session";

const account: AccountSession = { username: "alice", apiEndpoint: "https://alice.example.com/", token: "personal-1" };
const admin: AdminSession = {
  token: "admin-1",
  expiresAt: 2_000_000,
  userId: "id-alice",
  homeCore: "core-a",
  mfaAt: null,
  stepUpFresh: false,
  permissions: ["users:read"],
  homeCoreUrl: "https://core-a.example.com/",
};

describe("[SESS] session state machine", () => {
  it("[SESS1] sign-in, second factor, admin session, sign-out", () => {
    let s: SessionState = SIGNED_OUT;
    s = sessionReducer(s, { type: "mfa-required", pending: { username: "alice", apiEndpoint: account.apiEndpoint, mfaToken: "m" } });
    expect(s.status).toBe("mfa");
    s = sessionReducer(s, { type: "failed", error: "Invalid code" });
    expect(s).toMatchObject({ status: "mfa", error: "Invalid code" });
    s = sessionReducer(s, { type: "signed-in", account });
    expect(s).toMatchObject({ status: "account", adminRefused: false });
    s = sessionReducer(s, { type: "admin-opened", admin });
    expect(s).toMatchObject({ status: "admin", admin });
    s = sessionReducer(s, { type: "signed-out", error: "idle" });
    expect(s).toEqual({ status: "signed-out", error: "idle" });
  });

  it("[SESS2] an account without a role stays an account session", () => {
    const s = sessionReducer(sessionReducer(SIGNED_OUT, { type: "signed-in", account }), { type: "admin-refused", error: null });
    expect(s).toMatchObject({ status: "account", adminRefused: true });
  });

  it("[SESS3] an admin session cannot open from signed-out", () => {
    expect(sessionReducer(SIGNED_OUT, { type: "admin-opened", admin })).toBe(SIGNED_OUT);
  });

  it("[SESS4] a renewal replaces the expiry of the same session only", () => {
    const s: SessionState = { status: "admin", account, admin };
    expect(sessionReducer(s, { type: "admin-renewed", admin: { ...admin, expiresAt: 5_000_000 } })).toMatchObject({
      status: "admin",
      admin: { token: "admin-1", expiresAt: 5_000_000 },
    });
    expect(sessionReducer(s, { type: "admin-renewed", admin: { ...admin, token: "other", expiresAt: 5_000_000 } })).toBe(s);
    expect(sessionReducer(SIGNED_OUT, { type: "admin-renewed", admin })).toBe(SIGNED_OUT);
  });
});

describe("[STOR] session storage", () => {
  it("[STOR1] kept in sessionStorage, never in localStorage", () => {
    saveSession({ status: "admin", account, admin }, sessionStorage);
    expect(sessionStorage.getItem(SESSION_STORAGE_KEY)).toContain("admin-1");
    expect(localStorage.length).toBe(0);
  });

  it("[STOR2] restored, an expired admin session dropped back to the account session", () => {
    saveSession({ status: "admin", account, admin }, sessionStorage);
    saveActivity(900_000, sessionStorage);
    expect(restoreSession(sessionStorage, 1_000_000).state).toMatchObject({ status: "admin" });
    expect(restoreSession(sessionStorage, 3_000_000).state).toMatchObject({ status: "account", account });
    // A session stored by an older build (`expires` in seconds) is dropped.
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account, admin: { token: "t", expires: 9_999_999_999 } }));
    expect(restoreSession(sessionStorage, 1_000_000).state).toMatchObject({ status: "account" });
  });

  it("[STOR3] signed-out and mfa states clear it, last activity included; garbage reads as signed-out", () => {
    saveSession({ status: "account", account, adminRefused: false, error: null }, sessionStorage);
    saveActivity(1, sessionStorage);
    saveSession({ status: "mfa", pending: { username: "a", apiEndpoint: "x", mfaToken: "m" }, error: null }, sessionStorage);
    expect(sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(ACTIVITY_STORAGE_KEY)).toBeNull();
    sessionStorage.setItem(SESSION_STORAGE_KEY, "{not json");
    expect(restoreSession(sessionStorage)).toEqual({ state: SIGNED_OUT, locked: null });
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account: { username: "a" } }));
    expect(restoreSession(sessionStorage)).toEqual({ state: SIGNED_OUT, locked: null });
  });

  it("[STOR4] the idle lock survives a reload: past the idle limit (or without a known activity) it comes back locked", () => {
    const idleMs = 15 * 60_000;
    saveSession({ status: "admin", account, admin }, sessionStorage);
    saveActivity(1_000_000, sessionStorage);
    expect(restoreSession(sessionStorage, 1_000_000 + idleMs - 1, idleMs).state.status).toBe("admin");
    // The credentials come back to be ended server side; an expired admin session is not among them.
    const late = restoreSession(sessionStorage, 1_000_000 + idleMs + 1, idleMs);
    expect(late.state).toEqual({ status: "signed-out", error: "idle" });
    expect(late.locked).toEqual({ account, admin });
    expect(restoreSession(sessionStorage, 3_000_000, idleMs).locked).toEqual({ account, admin: null });
    sessionStorage.removeItem(ACTIVITY_STORAGE_KEY);
    expect(restoreSession(sessionStorage, 1_000_000, idleMs).state).toEqual({ status: "signed-out", error: "idle" });
  });
});
