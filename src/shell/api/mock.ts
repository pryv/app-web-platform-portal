import type { CoreRef, PortalContext } from "../../contract";
import {
  ApiError,
  defaultPortalSettings,
  type AccountSession,
  type AdminSession,
  type CorePortalSettings,
  type LoginResult,
  type PortalApi,
  type SetupStatus,
} from "./types";

/**
 * In-memory stand-in for the server, used by the tests and by
 * `npm run dev:mock`. It answers with the shapes of README "Server contract"
 * (after the HTTP client's mapping) and refuses the way a core does: 404 for
 * anything the caller may not see, 403 `forbidden` with `{ mfaRequired }` or
 * `{ stepUp }` data. Any non-empty password signs in, the second-factor code
 * is `000000`.
 *
 * Accounts: `owner` (every permission, second factor on), `support` (reads
 * users; without `cores:read` it works on its home core only), `developer`
 * (no admin role). The home core of every account is the first core.
 */
export interface MockScenario {
  setup: SetupStatus["state"];
  /** null: the core does not serve `GET /system/portal/settings` (answers 404). */
  settings: CorePortalSettings | null;
  cores: CoreRef[];
  /** Permissions per username, per core id. */
  permissions: Record<string, Record<string, string[]>>;
  /** Accounts with a second factor. */
  mfa: string[];
  /** `admin.session.requireMfa`: an admin session needs a sign-in that proved a second factor. */
  adminMfaRequired: boolean;
  capabilities: string[];
  lockdown: PortalContext["lockdown"];
}

export const MOCK_MFA_CODE = "000000";

/** Admin session lifetime (`admin.session.ttlMinutes`, default 60). */
const SESSION_TTL_MS = 60 * 60_000;

export function defaultScenario(): MockScenario {
  const all = ["cores:read", "config:read", "users:read", "users:write"];
  return {
    setup: "ready",
    settings: { contract: 1, spaces: ["admin", "developer"], modules: { disabled: [], order: [] } },
    cores: [
      { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
      { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
    ],
    permissions: {
      owner: { "core-a": all, "core-b": all },
      support: { "core-a": ["users:read"], "core-b": ["users:read"] },
    },
    mfa: ["owner"],
    adminMfaRequired: false,
    capabilities: ["cores", "config", "users"],
    lockdown: {},
  };
}

export class MockPortalApi implements PortalApi {
  readonly scenario: MockScenario;
  /** Every call, as `<method> <name>`, for tests. */
  readonly calls: string[] = [];
  private sessions = new Map<string, string>();
  /** Personal tokens released by a second-factor sign-in. */
  private mfaTokens = new Set<string>();
  private counter = 0;

  constructor(scenario: Partial<MockScenario> = {}) {
    this.scenario = { ...defaultScenario(), ...scenario };
  }

  async setupStatus(): Promise<SetupStatus> {
    this.calls.push("setupStatus");
    return {
      state: this.scenario.setup,
      codePending: this.scenario.setup === "pending",
      codeExpiresAt: null,
      mfaRequired: this.scenario.adminMfaRequired,
    };
  }

  async portalSettings(): Promise<CorePortalSettings> {
    this.calls.push("portalSettings");
    return this.scenario.settings ?? defaultPortalSettings();
  }

  async login(username: string, password: string): Promise<LoginResult> {
    this.calls.push("login");
    if (username === "" || password === "") throw new ApiError(401, "invalid-credentials", "Invalid username or password");
    const apiEndpoint = `https://${username}.mock.test/`;
    if (this.scenario.mfa.includes(username)) {
      return { kind: "mfa-required", username, apiEndpoint, mfaToken: `mfa-${username}` };
    }
    return { kind: "signed-in", account: { username, apiEndpoint, token: this.nextToken("personal") } };
  }

  async verifyMfa(
    pending: { username: string; apiEndpoint: string; mfaToken: string },
    code: string,
  ): Promise<AccountSession> {
    this.calls.push("verifyMfa");
    if (code !== MOCK_MFA_CODE) throw new ApiError(400, "invalid-mfa-code", "Invalid code");
    const token = this.nextToken("personal");
    this.mfaTokens.add(token);
    return { username: pending.username, apiEndpoint: pending.apiEndpoint, token };
  }

  async logout(account: AccountSession): Promise<void> {
    this.calls.push("logout");
    this.mfaTokens.delete(account.token);
  }

  async openAdminSession(account: AccountSession): Promise<AdminSession> {
    this.calls.push("openAdminSession");
    if (this.scenario.setup === "pending") throw new ApiError(400, "invalid-operation", "Setup is not finished");
    const home = this.home();
    const granted = this.scenario.permissions[account.username];
    if (granted == null) throw new ApiError(404, "unknown-resource", "Not found");
    const mfaAt = this.mfaTokens.has(account.token) ? Date.now() : null;
    if (this.scenario.adminMfaRequired && mfaAt == null) {
      throw new ApiError(403, "forbidden", "Administrators sign in with their second factor", { mfaRequired: true });
    }
    const token = this.nextToken("admin");
    this.sessions.set(token, account.username);
    return {
      token,
      expiresAt: Date.now() + SESSION_TTL_MS,
      userId: `id-${account.username}`,
      homeCore: home.id,
      mfaAt,
      stepUpFresh: mfaAt != null,
      permissions: granted[home.id] ?? [],
      homeCoreUrl: home.url,
    };
  }

  async renewAdminSession(account: AccountSession, session: AdminSession, opts: { stepUp?: boolean } = {}): Promise<AdminSession> {
    this.calls.push(opts.stepUp === true ? "stepUpAdminSession" : "renewAdminSession");
    this.userOf(session);
    if (opts.stepUp !== true) return { ...session, expiresAt: Date.now() + SESSION_TTL_MS };
    // The real core also wants that second factor to be recent (`admin.session.stepUpMinutes`).
    if (!this.mfaTokens.has(account.token)) {
      throw new ApiError(403, "forbidden", "Sign in again with the second factor", { stepUp: true });
    }
    const now = Date.now();
    return { ...session, expiresAt: now + SESSION_TTL_MS, mfaAt: now, stepUpFresh: true };
  }

  async closeAdminSession(_account: AccountSession, session: AdminSession): Promise<void> {
    this.calls.push("closeAdminSession");
    this.sessions.delete(session.token);
  }

  async listCores(_account: AccountSession, session: AdminSession): Promise<CoreRef[]> {
    this.calls.push("listCores");
    const username = this.userOf(session);
    const home = this.home();
    // Without `cores:read` the core answers 404 and the client falls back to the home core.
    if (!(this.scenario.permissions[username][home.id] ?? []).includes("cores:read")) return [home];
    return this.scenario.cores;
  }

  async portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext> {
    this.calls.push(`portalContext ${core.id}`);
    const username = this.userOf(session);
    return {
      coreId: core.id,
      hosting: core.hosting,
      setup: this.scenario.setup,
      capabilities: this.scenario.capabilities,
      lockdown: this.scenario.lockdown,
      permissions: this.scenario.permissions[username][core.id] ?? [],
    };
  }

  async adminCall<T>(session: AdminSession, core: CoreRef, path: string): Promise<T> {
    this.calls.push(`admin ${core.id} ${path}`);
    const username = this.userOf(session);
    const granted = this.scenario.permissions[username][core.id] ?? [];
    if (path === "admin/cores") {
      if (!granted.includes("cores:read")) throw new ApiError(404, "unknown-resource", "Not found");
      return {
        cores: this.scenario.cores.map((c, i) => ({ ...c, userCount: 10 * (i + 1) })),
      } as T;
    }
    throw new ApiError(404, "unknown-resource", `mock: no route ${path}`);
  }

  async accountCall<T>(account: AccountSession, path: string): Promise<T> {
    this.calls.push(`account ${path}`);
    if (path === "access-info") return { name: PORTAL_APP_NAME, type: "personal", user: { username: account.username } } as T;
    throw new ApiError(404, "unknown-resource", `mock: no route ${path}`);
  }

  private home(): CoreRef {
    return this.scenario.cores[0];
  }

  private userOf(session: AdminSession): string {
    const username = this.sessions.get(session.token);
    if (username == null) throw new ApiError(404, "unknown-resource", "Not found");
    return username;
  }

  private nextToken(kind: string): string {
    this.counter += 1;
    return `mock-${kind}-${this.counter}`;
  }
}

const PORTAL_APP_NAME = "pryv-platform-portal";
