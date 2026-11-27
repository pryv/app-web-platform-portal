import type { CoreRef, PortalContext, SetupState, SpaceId } from "../../contract";

/** The server contract versions this build understands (`contract` of `GET /system/portal/settings`). */
export const SUPPORTED_CONTRACTS: readonly number[] = [1];

/**
 * `GET /system/setup/status` (unauthenticated), the `setup` object of the
 * answer. Its `setupPageUrl` and `portalUrl` are not read: the shell links the
 * built-in setup page of its own API root.
 */
export interface SetupStatus {
  state: SetupState;
  /** A setup code is waiting to be redeemed (pending only). */
  codePending: boolean;
  /** Expiry of that code, Unix time in milliseconds, or null. */
  codeExpiresAt: number | null;
  /** Administrators must sign in with their second factor on this platform. */
  mfaRequired: boolean;
}

/**
 * `GET /system/portal/settings` (unauthenticated, non-secret, from the core's
 * `portal.*` config): what the operator switched on for this platform. A core
 * that does not serve it yet answers 404: the shell then uses
 * `defaultPortalSettings()`.
 */
export interface CorePortalSettings {
  contract: number;
  /** Spaces this platform offers. */
  spaces: SpaceId[];
  modules: {
    /** Module ids that are switched off. */
    disabled: string[];
    /** Module ids listed first, in this order; the others follow in build order. */
    order: string[];
  };
}

/** What a core without `GET /system/portal/settings` stands for: contract 1, both spaces, every module. */
export function defaultPortalSettings(): CorePortalSettings {
  return { contract: 1, spaces: ["admin", "developer"], modules: { disabled: [], order: [] } };
}

/** A signed-in Pryv account (personal access on its home core). */
export interface AccountSession {
  username: string;
  /** The account's API endpoint, with a trailing slash and no token. */
  apiEndpoint: string;
  /** Personal access token. Kept in memory and sessionStorage only. */
  token: string;
}

/**
 * `POST /system/admin/session` on the home core, the `adminSession` object of
 * the answer. Only the token's hash is stored server side. The role grants
 * are not in it: `GET /system/admin/session` lists them.
 */
export interface AdminSession {
  token: string;
  /** Expiry, Unix time in milliseconds (`admin.session.ttlMinutes` after issue or renewal). */
  expiresAt: number;
  userId: string;
  /** Id of the home core that issued the session. */
  homeCore: string;
  /** When the sign-in behind the session proved its second factor (ms), or null. */
  mfaAt: number | null;
  /** The second factor is recent enough for a step-up act (when issued). */
  stepUpFresh: boolean;
  /** Permission names the account's roles give (`users:read`, ...). */
  permissions: string[];
  /** Set by the client, not sent by the server: the base URL the session was opened on. */
  homeCoreUrl: string;
}

export type LoginResult =
  | { kind: "signed-in"; account: AccountSession }
  | { kind: "mfa-required"; username: string; apiEndpoint: string; mfaToken: string };

/** Every call the shell makes. One implementation talks HTTP, the other is an in-memory mock. */
export interface PortalApi {
  setupStatus(): Promise<SetupStatus>;
  /** The platform's portal settings; `defaultPortalSettings()` when the core does not serve them (404). */
  portalSettings(): Promise<CorePortalSettings>;
  /** Pryv sign-in on the account's home core (`POST <apiEndpoint>auth/login`). */
  login(username: string, password: string): Promise<LoginResult>;
  /** Second factor (`POST <apiEndpoint>mfa/verify`, `Authorization: <mfaToken>`). */
  verifyMfa(pending: { username: string; apiEndpoint: string; mfaToken: string }, code: string): Promise<AccountSession>;
  /** Ends the personal session (`POST <apiEndpoint>auth/logout`, `Authorization: <personal token>`). */
  logout(account: AccountSession): Promise<void>;
  /**
   * Opens an admin session on the home core. Fails with a 404 ApiError when
   * the account holds no role, `mfaRequired` when administrators need a
   * second factor the sign-in did not prove.
   */
  openAdminSession(account: AccountSession): Promise<AdminSession>;
  /**
   * Extends the session (`POST .../session/renew`), or records a fresh second
   * factor with `stepUp` (`POST .../session/step-up`), with the account's
   * personal token. Answers the session with its new expiry.
   */
  renewAdminSession(account: AccountSession, session: AdminSession, opts?: { stepUp?: boolean }): Promise<AdminSession>;
  closeAdminSession(account: AccountSession, session: AdminSession): Promise<void>;
  listCores(account: AccountSession, session: AdminSession): Promise<CoreRef[]>;
  portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext>;
  adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T>;
  accountCall<T>(account: AccountSession, path: string, init?: RequestInit): Promise<T>;
}

/**
 * A refused or failed call. `id` is the Pryv error id when the server sent
 * one, `data` the error's `data` (`{ error: { id, message, data } }` on the wire).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly id: string | null;
  readonly data: unknown;
  constructor(status: number, id: string | null, message: string, data: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.id = id;
    this.data = data;
  }

  private flag(name: string): boolean {
    const data = this.data as Record<string, unknown> | null;
    return this.status === 403 && typeof data === "object" && data !== null && data[name] === true;
  }

  /** The server asks for a fresh second factor before this act (403 `forbidden`, data `{ stepUp: true }`). */
  get stepUpRequired(): boolean {
    return this.flag("stepUp");
  }

  /** Administrators sign in with their second factor on this platform (403 `forbidden`, data `{ mfaRequired: true }`). */
  get mfaRequired(): boolean {
    return this.flag("mfaRequired");
  }
}
