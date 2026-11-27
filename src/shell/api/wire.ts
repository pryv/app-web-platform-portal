import type { CoreRef, LockdownState, PortalContext } from "../../contract";
import { withSlash } from "../platform";
import { ApiError, type AdminSession, type SetupStatus } from "./types";

/**
 * Narrowing of the server's answers (README "Server contract") into the
 * shell's types. A body without the expected object is an `invalid-answer`.
 */

type Json = Record<string, unknown>;

function object(raw: unknown, what: string): Json {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ApiError(0, "invalid-answer", `${what}: no object in the answer`);
  return raw as Json;
}

function str(raw: unknown): string | null {
  return typeof raw === "string" ? raw : null;
}

function num(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function strings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

/** `GET /system/setup/status`: `{ setup: { state, codePending, codeExpiresAt, mfaRequired, setupPageUrl, portalUrl } }`. */
export function parseSetupStatus(body: unknown): SetupStatus {
  const setup = object(object(body, "setup status").setup, "setup status");
  return {
    state: setup.state === "pending" ? "pending" : "ready",
    codePending: setup.codePending === true,
    codeExpiresAt: num(setup.codeExpiresAt),
    mfaRequired: setup.mfaRequired === true,
    setupPageUrl: str(setup.setupPageUrl),
    portalUrl: str(setup.portalUrl),
  };
}

/** `POST /system/admin/session`: `{ adminSession: { token, expiresAt (ms), userId, homeCore, mfaAt, stepUpFresh, permissions } }`. */
export function parseAdminSession(body: unknown, homeCoreUrl: string): AdminSession {
  const s = object(object(body, "admin session").adminSession, "admin session");
  const token = str(s.token);
  const expiresAt = num(s.expiresAt);
  const userId = str(s.userId);
  const homeCore = str(s.homeCore);
  if (token == null || expiresAt == null || userId == null || homeCore == null) {
    throw new ApiError(0, "invalid-answer", "admin session: token, expiresAt, userId or homeCore missing");
  }
  return {
    token,
    expiresAt,
    userId,
    homeCore,
    mfaAt: num(s.mfaAt),
    stepUpFresh: s.stepUpFresh === true,
    permissions: strings(s.permissions),
    homeCoreUrl,
  };
}

/** `POST /system/admin/session/renew` and `/step-up`: `{ adminSession: { expiresAt (ms), mfaAt } }`. */
export function parseRenewal(body: unknown): { expiresAt: number; mfaAt: number | null } {
  const s = object(object(body, "admin session renewal").adminSession, "admin session renewal");
  const expiresAt = num(s.expiresAt);
  if (expiresAt == null) throw new ApiError(0, "invalid-answer", "admin session renewal: expiresAt missing");
  return { expiresAt, mfaAt: num(s.mfaAt) };
}

/** `GET /system/admin/cores`: `{ cores: [{ id, url, hosting, available, userCount }] }`; URLs get a trailing slash. */
export function parseCores(body: unknown): CoreRef[] {
  const list = object(body, "core list").cores;
  if (!Array.isArray(list)) throw new ApiError(0, "invalid-answer", "core list: no cores in the answer");
  const out: CoreRef[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const c = raw as Json;
    const id = str(c.id);
    const url = str(c.url);
    if (id == null || url == null || url === "") continue;
    out.push({ id, url: withSlash(url), hosting: str(c.hosting), available: c.available !== false });
  }
  return out;
}

const LOCKDOWN_STATES: readonly string[] = ["readonly", "hidden"];

/**
 * `GET /system/admin/portal/context`: `{ portalContext: { core: { id, url },
 * setup: { state }, subject: { kind, userId, permissions }, capabilities,
 * portal, adminSession } }`, mapped to the module contract's `PortalContext`.
 * `core` is the core the call went to (its hosting comes from the core list).
 */
export function parsePortalContext(body: unknown, core: CoreRef): PortalContext {
  const ctx = object(object(body, "portal context").portalContext, "portal context");
  const ctxCore = typeof ctx.core === "object" && ctx.core !== null ? (ctx.core as Json) : {};
  const setup = typeof ctx.setup === "object" && ctx.setup !== null ? (ctx.setup as Json) : {};
  const subject = typeof ctx.subject === "object" && ctx.subject !== null ? (ctx.subject as Json) : {};
  const lockdown: Record<string, LockdownState> = {};
  if (typeof ctx.lockdown === "object" && ctx.lockdown !== null) {
    for (const [name, state] of Object.entries(ctx.lockdown as Json)) {
      if (typeof state === "string" && LOCKDOWN_STATES.includes(state)) lockdown[name] = state as LockdownState;
    }
  }
  return {
    coreId: str(ctxCore.id) ?? core.id,
    hosting: core.hosting,
    setup: setup.state === "pending" ? "pending" : "ready",
    capabilities: strings(ctx.capabilities),
    lockdown,
    permissions: strings(subject.permissions),
  };
}
