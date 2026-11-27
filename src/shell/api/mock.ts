import type { CoreRef, PortalContext } from "../../contract";
import {
  ApiError,
  type AccountSession,
  type AdminSession,
  type CorePortalSettings,
  type LoginResult,
  type PortalApi,
  type SetupStatus,
} from "./types";

/**
 * In-memory stand-in for the server, used by the tests and by
 * `npm run dev:mock`. It follows the contract of README "Server contract":
 * any non-empty password signs in, the second-factor code is `000000`.
 *
 * Accounts: `owner` (every permission on both cores, second factor on),
 * `support` (reads users on `core-b` only), `developer` (no admin role).
 */
export interface MockScenario {
  setup: SetupStatus["state"];
  settings: CorePortalSettings;
  cores: CoreRef[];
  /** Permissions per username, per core id. */
  permissions: Record<string, Record<string, string[]>>;
  mfa: string[];
  capabilities: string[];
  lockdown: PortalContext["lockdown"];
}

export const MOCK_MFA_CODE = "000000";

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
      support: { "core-b": ["users:read"] },
    },
    mfa: ["owner"],
    capabilities: ["cores", "config", "users"],
    lockdown: {},
  };
}

export class MockPortalApi implements PortalApi {
  readonly scenario: MockScenario;
  /** Every call, as `<method> <name>`, for tests. */
  readonly calls: string[] = [];
  private sessions = new Map<string, string>();
  private counter = 0;

  constructor(scenario: Partial<MockScenario> = {}) {
    this.scenario = { ...defaultScenario(), ...scenario };
  }

  async setupStatus(): Promise<SetupStatus> {
    this.calls.push("setupStatus");
    return { state: this.scenario.setup };
  }

  async portalSettings(): Promise<CorePortalSettings> {
    this.calls.push("portalSettings");
    return this.scenario.settings;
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
    return { username: pending.username, apiEndpoint: pending.apiEndpoint, token: this.nextToken("personal") };
  }

  async openAdminSession(account: AccountSession): Promise<AdminSession> {
    this.calls.push("openAdminSession");
    if (this.scenario.permissions[account.username] == null) throw new ApiError(404, "unknown-resource", "Not found");
    const token = this.nextToken("admin");
    this.sessions.set(token, account.username);
    return {
      token,
      expires: Math.floor(Date.now() / 1000) + 3600,
      userId: `id-${account.username}`,
      grants: [{ role: account.username === "owner" ? "owner" : "support", scope: "platform" }],
      homeCoreUrl: this.scenario.cores[0].url,
    };
  }

  async closeAdminSession(_account: AccountSession, session: AdminSession): Promise<void> {
    this.calls.push("closeAdminSession");
    this.sessions.delete(session.token);
  }

  async listCores(_account: AccountSession, session: AdminSession): Promise<CoreRef[]> {
    this.calls.push("listCores");
    const username = this.userOf(session);
    return this.scenario.cores.filter((c) => this.scenario.permissions[username][c.id] != null);
  }

  async portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext> {
    this.calls.push(`portalContext ${core.id}`);
    const username = this.userOf(session);
    return {
      contract: this.scenario.settings.contract,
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
