import type { CoreRef, PortalContext, SetupState, SpaceId } from "../../contract";

/** The server contract versions this build understands (`portal.contract` on the core). */
export const SUPPORTED_CONTRACTS: readonly number[] = [1];

/** `GET /system/setup/status` (unauthenticated). */
export interface SetupStatus {
  state: SetupState;
}

/**
 * `GET /system/portal/settings` (unauthenticated, non-secret, from the core's
 * `portal.*` config): what the operator switched on for this platform.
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

/** A signed-in Pryv account (personal access on its home core). */
export interface AccountSession {
  username: string;
  /** The account's API endpoint, with a trailing slash and no token. */
  apiEndpoint: string;
  /** Personal access token. Kept in memory and sessionStorage only. */
  token: string;
}

export interface AdminGrant {
  role: string;
  scope: string;
}

/** `POST /system/admin/session` on the home core. Only the token's hash is stored server side. */
export interface AdminSession {
  token: string;
  /** Expiry, Unix time in seconds (60 minutes after issue). */
  expires: number;
  userId: string;
  grants: AdminGrant[];
  /** Set by the client, not sent by the server: the home core that issued the session. */
  homeCoreUrl: string;
}

export type LoginResult =
  | { kind: "signed-in"; account: AccountSession }
  | { kind: "mfa-required"; username: string; apiEndpoint: string; mfaToken: string };

/** Every call the shell makes. One implementation talks HTTP, the other is an in-memory mock. */
export interface PortalApi {
  setupStatus(): Promise<SetupStatus>;
  portalSettings(): Promise<CorePortalSettings>;
  /** Pryv sign-in on the account's home core (`POST <apiEndpoint>auth/login`). */
  login(username: string, password: string): Promise<LoginResult>;
  /** Second factor (`POST <apiEndpoint>mfa/verify`, `Authorization: <mfaToken>`). */
  verifyMfa(pending: { username: string; apiEndpoint: string; mfaToken: string }, code: string): Promise<AccountSession>;
  /** Opens an admin session on the home core. Fails with a 404 ApiError when the account holds no role. */
  openAdminSession(account: AccountSession): Promise<AdminSession>;
  closeAdminSession(account: AccountSession, session: AdminSession): Promise<void>;
  listCores(account: AccountSession, session: AdminSession): Promise<CoreRef[]>;
  portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext>;
  adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T>;
  accountCall<T>(account: AccountSession, path: string, init?: RequestInit): Promise<T>;
}

/** A refused or failed call. `id` is the Pryv error id when the server sent one. */
export class ApiError extends Error {
  readonly status: number;
  readonly id: string | null;
  constructor(status: number, id: string | null, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.id = id;
  }

  /** The server asks for a fresh second factor before this act. */
  get stepUpRequired(): boolean {
    return this.id === "step-up-required";
  }
}
