import type { CoreRef, DeniedPermission, LocalPolicyView, LockdownState, PortalContext } from "../../contract";
import { withSlash } from "../platform";
import { ApiError, type AdminSession, type AdminSessionInfo, type RoleGrantView, type SetupSession, type SetupStatus } from "./types";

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

/** `GET /system/setup/status`: `{ setup: { state, codePending, codeExpiresAt, mfaRequired, setupPageUrl, portalUrl } }` (the URLs unused). */
export function parseSetupStatus(body: unknown): SetupStatus {
  const setup = object(object(body, "setup status").setup, "setup status");
  return {
    state: setup.state === "pending" ? "pending" : "ready",
    codePending: setup.codePending === true,
    codeExpiresAt: num(setup.codeExpiresAt),
    mfaRequired: setup.mfaRequired === true,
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

/**
 * Whether a listed core joined the platform: its `joined`, else (a core list
 * of an earlier release) a `release` of null means a pre-registered core that
 * never started; a list without either says nothing: joined.
 */
function joinedOf(c: Json): boolean {
  if (typeof c.joined === "boolean") return c.joined;
  if ("release" in c) return typeof c.release === "string" && c.release !== "";
  return true;
}

/** `GET /system/admin/cores`: `{ cores: [{ id, url, hosting, available, joined?, release?, userCount }] }`; URLs get a trailing slash. */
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
    out.push({
      id,
      url: withSlash(url),
      hosting: str(c.hosting),
      available: c.available !== false,
      joined: joinedOf(c),
      ...("release" in c ? { release: typeof c.release === "string" && c.release !== "" ? c.release : null } : {}),
    });
  }
  return out;
}

const LOCKDOWN_STATES: readonly string[] = ["readonly", "hidden"];

function sub(raw: unknown): Json {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Json) : {};
}

/** `[{ permission, reason }]`; entries of another form are dropped. */
function parseDenied(raw: unknown): DeniedPermission[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((d) => {
    const e = sub(d);
    const permission = str(e.permission);
    return permission != null && (e.reason === "scope" || e.reason === "local-policy") ? [{ permission, reason: e.reason }] : [];
  });
}

/** `{ acceptReplicatedGrants, requireLocalScope, localRoles }`, or null when absent (the default policy). */
function parseLocalPolicy(raw: unknown): LocalPolicyView | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const p = raw as Json;
  return {
    acceptReplicatedGrants: p.acceptReplicatedGrants !== false,
    requireLocalScope: strings(p.requireLocalScope),
    localRoles: strings(p.localRoles),
  };
}

/**
 * `GET /system/admin/portal/context`: `{ portalContext: { core: { id, url },
 * setup: { state }, subject: { kind, userId, permissions, denied },
 * capabilities, portal, adminSession, lockdown?: { capabilities: { <name>:
 * state }, platformConfig: { readonly: [keys] }, permissions?: { refused:
 * [names] } }, localPolicy? } }`, mapped
 * to the module contract's `PortalContext`. `core` is the core the call went
 * to (its hosting comes from the core list).
 */
export function parsePortalContext(body: unknown, core: CoreRef): PortalContext {
  const ctx = object(object(body, "portal context").portalContext, "portal context");
  const ctxCore = sub(ctx.core);
  const setup = sub(ctx.setup);
  const subject = sub(ctx.subject);
  const lockdownRaw = sub(ctx.lockdown);
  const lockdown: Record<string, LockdownState> = {};
  for (const [name, state] of Object.entries(sub(lockdownRaw.capabilities))) {
    if (typeof state === "string" && LOCKDOWN_STATES.includes(state)) lockdown[name] = state as LockdownState;
  }
  return {
    coreId: str(ctxCore.id) ?? core.id,
    hosting: core.hosting,
    setup: setup.state === "pending" ? "pending" : "ready",
    capabilities: strings(ctx.capabilities),
    lockdown,
    lockdownKeys: strings(sub(lockdownRaw.platformConfig).readonly),
    refusedPermissions: strings(sub(lockdownRaw.permissions).refused),
    permissions: strings(subject.permissions),
    denied: parseDenied(subject.denied),
    localPolicy: parseLocalPolicy(ctx.localPolicy),
  };
}

function parseGrants(raw: unknown): RoleGrantView[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((g) => {
    const e = sub(g);
    const role = str(e.role);
    const scope = str(e.scope);
    if (role == null || scope == null) return [];
    return [
      {
        role,
        scope,
        grantedAt: num(e.grantedAt),
        grantedBy: str(e.grantedBy),
        via: str(e.via),
        expiresAt: num(e.expiresAt),
        scopeState: str(e.scopeState),
      },
    ];
  });
}

/**
 * `GET /system/admin/session`: `{ adminSession: { userId, homeCore, mfaAt,
 * createdAt, expiresAt, stepUpFresh, permissions, denied, grants: [{ role,
 * scope, grantedAt, grantedBy, via, expiresAt?, scopeState }], localPolicy? } }`.
 */
export function parseSessionInfo(body: unknown): AdminSessionInfo {
  const s = object(object(body, "admin session").adminSession, "admin session");
  const userId = str(s.userId);
  const expiresAt = num(s.expiresAt);
  if (userId == null || expiresAt == null) throw new ApiError(0, "invalid-answer", "admin session: userId or expiresAt missing");
  return {
    userId,
    homeCore: str(s.homeCore) ?? "",
    mfaAt: num(s.mfaAt),
    ...(typeof s.secondFactor === "boolean" ? { secondFactor: s.secondFactor } : {}),
    createdAt: num(s.createdAt),
    expiresAt,
    stepUpFresh: s.stepUpFresh === true,
    permissions: strings(s.permissions),
    denied: parseDenied(s.denied),
    grants: parseGrants(s.grants),
    localPolicy: parseLocalPolicy(s.localPolicy),
  };
}

/** `POST /system/admin/roles/claim`: `{ role: { userId, grants, updatedAt } }`. */
export function parseClaim(body: unknown): { grants: RoleGrantView[] } {
  const role = object(object(body, "claimed role").role, "claimed role");
  return { grants: parseGrants(role.grants) };
}

/** `POST /system/setup/session`: `{ setupSession: { token, expiresAt } }`. */
export function parseSetupSession(body: unknown): SetupSession {
  const s = object(object(body, "setup session").setupSession, "setup session");
  const token = str(s.token);
  if (token == null) throw new ApiError(0, "invalid-answer", "setup session: no token");
  return { token, expiresAt: num(s.expiresAt) };
}
