import type { CoreRef, DeniedPermission, DeveloperPolicy, LocalPolicyView, PortalContext, SetupState, SpaceId } from "../../contract";
import type { ActingCredentials, ControlledAccount } from "../acting";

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
  /** App registration by developers; absent on cores that do not publish it (treated as `curated`). */
  developer?: DeveloperPolicy | null;
}

/** One grant of the caller's role row, as `GET /system/admin/session` lists it. */
export interface RoleGrantView {
  role: string;
  scope: string;
  grantedAt: number | null;
  /** An account id, `admin-key` or `setup`. */
  grantedBy: string | null;
  via: string | null;
  expiresAt: number | null;
  /** Whether the scope names something the platform knows (`orphan`: it gives nothing), when the core says so. */
  scopeState: string | null;
}

/** `GET <core>/system/admin/session`: the session and what its roles give on that core. */
export interface AdminSessionInfo {
  userId: string;
  homeCore: string;
  mfaAt: number | null;
  /** Whether the sign-in behind the session passed a second factor (absent from a core that does not say). */
  secondFactor?: boolean;
  createdAt: number | null;
  expiresAt: number;
  stepUpFresh: boolean;
  permissions: string[];
  denied: DeniedPermission[];
  grants: RoleGrantView[];
  localPolicy: LocalPolicyView | null;
}

/** `POST <root>/system/setup/session`: a session redeemed from the setup code. Memory and sessionStorage only. */
export interface SetupSession {
  token: string;
  expiresAt: number | null;
}

/** The fields of an account created during the setup (the core's basic registration fields). */
export interface SetupAccount {
  username: string;
  email: string;
  password: string;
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
  /**
   * The platform's account app (service info `account`), accepted only as an
   * absolute https URL, with a trailing slash; null when the platform names
   * none or the service info cannot be read. Never throws.
   */
  accountAppUrl(): Promise<string | null>;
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
  /** `GET <core>/system/admin/session`: the grants and what they give on that core. */
  sessionInfo(session: AdminSession, core: CoreRef): Promise<AdminSessionInfo>;
  /**
   * Redeem an administrator code for the signed-in account
   * (`POST <home>/system/admin/roles/claim`, personal token). Answers the
   * account's grants. 404 for an unknown, expired or used code, 429 past the
   * attempt limit.
   */
  claimRole(account: AccountSession, code: string): Promise<{ grants: RoleGrantView[] }>;
  /** Redeem the setup code (`POST <root>/system/setup/session { code }`). */
  openSetupSession(code: string): Promise<SetupSession>;
  /** A call on `<root>/system/<path>` with the setup session. */
  setupCall<T>(setup: SetupSession, path: string, init?: RequestInit): Promise<T>;
  /** `POST <root>/system/setup/first-admin { username, personalToken }` with the setup session. */
  setupFirstAdmin<T>(setup: SetupSession, account: AccountSession): Promise<T>;
  /**
   * Creates an account while setup is pending (`POST <root>users` with the
   * setup session, which the core accepts even when registration is closed
   * until the setup is finished). Answers the created account's name only:
   * the answer's API endpoint carries a token, which is never kept (the
   * account then signs in as any other).
   */
  setupRegister(setup: SetupSession, account: SetupAccount): Promise<{ username: string }>;
  adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T>;
  accountCall<T>(account: AccountSession, path: string, init?: RequestInit): Promise<T>;
  /**
   * The accounts the signed-in account controls as an active delegate
   * (`GET <apiEndpoint>delegations/controlled`, personal token). `[]` when the
   * core answers 404 (delegation switched off, or a core without it).
   */
  listControlled(account: AccountSession): Promise<ControlledAccount[]>;
  /**
   * A delegate token on a controlled account (`POST <apiEndpoint>delegations/
   * controlled/<username>/token`, personal token): `{ token, apiEndpoint }`, the
   * endpoint stripped of its user-info and refused (`foreign-endpoint`) unless
   * it is a host of the platform. 404 `delegation-not-found`, 410
   * `delegation-not-active`, 503 `delegation-delivery-failed` as the core answers.
   */
  delegateToken(account: AccountSession, username: string): Promise<ActingCredentials>;
}

export type { ActingCredentials, ControlledAccount };

/** Defined with the module contract, so modules can test a refusal (`stepUpRequired`, `notHere`, `status`). */
export { ApiError } from "../../contract/errors";
