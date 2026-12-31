import type { CoreRef, DeniedPermission, LocalPolicyView, PortalContext } from "../../contract";
import { matchPattern, type MockCall, type MockMethod, type MockRoute, type ModuleMock } from "../../contract/mock";
import { ROLE_PERMISSIONS, SERVER_CAPABILITIES, SERVER_PERMISSIONS, STEP_UP_PERMISSIONS } from "../serverNames";
import { invalidIdentifier, parseSignInIdentifier, UNKNOWN_EMAIL } from "../signInIdentifier";
import {
  ApiError,
  defaultPortalSettings,
  type AccountSession,
  type ActingCredentials,
  type ControlledAccount,
  type AdminSession,
  type AdminSessionInfo,
  type CorePortalSettings,
  type LoginResult,
  type PortalApi,
  type RoleGrantView,
  type SetupAccount,
  type SetupSession,
  type SetupStatus,
} from "./types";

/**
 * In-memory stand-in for the server, used by the tests and by
 * `npm run dev:mock`. It answers with the shapes of README "Server contract"
 * (after the HTTP client's mapping) and refuses the way a core does: 404 for
 * anything the caller may not see, 403 `forbidden` with `{ mfaRequired }` or
 * `{ stepUp }` data. Any non-empty password signs in, the second-factor code
 * is `000000`, the setup code `MOCK-SETUP`, the administrator code `MOCK-CODE`
 * (role `viewer` at scope `platform`).
 *
 * Accounts: `owner` (every permission, second factor on), `support` (reads
 * users; without `cores:read` it works on its home core only), `developer`
 * (no admin role; a delegate of the group account `acme`); `owner` and
 * `developer` also sign in by email (`<username>@mock.test`). The home core of
 * every account is the first core. `acme` has a delegate: the core refuses it
 * every administrator session act (`withDelegate`).
 *
 * Delegation: `listControlled` and `delegateToken` answer as the core does
 * after the HTTP client's mapping; a delegate token is the same for every
 * call while it lives (as the core's session), acts as the controlled
 * account on its endpoint only, and its `access-info` carries the
 * `delegation` object. The developer modules' mock state is one per mock
 * API, whatever the account (it does not tell the accounts' data apart).
 *
 * Module routes come from each module's `src/modules/<id>/mock.ts` (found
 * here by `import.meta.glob`); the shell's own routes are below.
 */
export interface MockScenario {
  setup: SetupStatus["state"];
  /** null: the core does not serve `GET /system/portal/settings` (answers 404). */
  settings: CorePortalSettings | null;
  cores: CoreRef[];
  /** Permissions per username, per core id. */
  permissions: Record<string, Record<string, string[]>>;
  /** Role grants per username (what `GET /system/admin/session` lists). */
  grants: Record<string, RoleGrantView[]>;
  /** Permissions of the caller's roles not held, per username, per core id. */
  denied: Record<string, Record<string, DeniedPermission[]>>;
  /** Accounts with a second factor. */
  mfa: string[];
  /** `admin.session.requireMfa`: an admin session needs a sign-in that proved a second factor. */
  adminMfaRequired: boolean;
  /** `admin.session.stepUpMinutes`: how recent the sign-in behind a step-up must be. */
  stepUpMinutes: number;
  capabilities: string[];
  lockdown: PortalContext["lockdown"];
  lockdownKeys: string[];
  /** Permissions whose own acts the core refuses (`admin.lockdown.permissions.refused`). */
  refusedPermissions: string[];
  localPolicy: LocalPolicyView | null;
  /** Administrator codes not redeemed yet. */
  claimCodes: Record<string, { role: string; scope: string }>;
  /** The setup code while setup is pending. */
  setupCode: string;
  /** Accounts each account controls as a delegate, by the delegate's username (`active` or `stale`). */
  delegations: Record<string, MockDelegation[]>;
  /**
   * Accounts that have a delegate (or a pending delegation request): the core
   * refuses them every administrator session act, a role claim and the first
   * administrator step (400 `invalid-operation`, `data.id: account-has-delegate`).
   */
  withDelegate: string[];
  /** The platform's account app (service info `account`), or null when it names none. */
  accountAppUrl: string | null;
  /** Account emails: a sign-in with one of them signs in its username; any other email is unknown. */
  emails: Record<string, string>;
}

export interface MockDelegation {
  relId: string;
  /** The controlled account. */
  username: string;
  hostSlug: string;
  status: "active" | "stale";
}

export const MOCK_MFA_CODE = "000000";
export const MOCK_SETUP_CODE = "MOCK-SETUP";
export const MOCK_CLAIM_CODE = "MOCK-CODE";
/** The release every core of the default scenario runs (a scenario gives a core another to show an earlier release). */
export const MOCK_RELEASE = "2.0.0-rc.112";

/** Admin session lifetime (`admin.session.ttlMinutes`, default 60). */
const SESSION_TTL_MS = 60 * 60_000;

function grant(role: string, scope = "platform"): RoleGrantView {
  return { role, scope, grantedAt: 1_700_000_000_000, grantedBy: "setup", via: "setup", expiresAt: null, scopeState: "known" };
}

export function defaultScenario(): MockScenario {
  const all = [...SERVER_PERMISSIONS];
  return {
    setup: "ready",
    // The developer space works on a platform that lets accounts register apps.
    settings: {
      contract: 1,
      spaces: ["admin", "developer"],
      modules: { disabled: [], order: [] },
      developer: { registration: "delegated", whoMayRegister: "anyAccount" },
    },
    cores: [
      { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true, release: MOCK_RELEASE },
      { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true, release: MOCK_RELEASE },
    ],
    permissions: {
      owner: { "core-a": all, "core-b": all },
      support: { "core-a": ["users:read"], "core-b": ["users:read"] },
    },
    grants: { owner: [grant("owner")], support: [grant("support", "hosting:eu-1"), grant("support", "hosting:eu-2")] },
    denied: {},
    mfa: ["owner"],
    adminMfaRequired: false,
    stepUpMinutes: 5,
    capabilities: [...SERVER_CAPABILITIES],
    lockdown: {},
    lockdownKeys: [],
    refusedPermissions: [],
    localPolicy: null,
    claimCodes: { [MOCK_CLAIM_CODE]: { role: "viewer", scope: "platform" } },
    setupCode: MOCK_SETUP_CODE,
    // `developer` is a delegate of the group account `acme`: the developer space can act for it.
    delegations: { developer: [{ relId: MOCK_DELEGATION_REL_ID, username: "acme", hostSlug: "mock-test", status: "active" }] },
    withDelegate: ["acme"],
    accountAppUrl: MOCK_ACCOUNT_APP_URL,
    emails: { "owner@mock.test": "owner", "developer@mock.test": "developer" },
  };
}

/** The default scenario's account app. */
export const MOCK_ACCOUNT_APP_URL = "https://account.mock.test/";

/** The relationship of the default scenario's delegation (`developer` acts for `acme`). */
export const MOCK_DELEGATION_REL_ID = "rel-developer-acme";

/** Every module mock of the build, by module id (the folder name). */
function moduleMocks(): Array<[string, ModuleMock]> {
  const found = import.meta.glob<{ default: ModuleMock }>("../../modules/*/mock.ts", { eager: true });
  return Object.entries(found).map(([path, m]) => [path.split("/").slice(-2, -1)[0], m.default]);
}

export const MODULE_MOCKS: ReadonlyArray<readonly [string, ModuleMock]> = Object.freeze(moduleMocks());

type Kind = "admin" | "account" | "setup";

interface Request {
  method: MockMethod;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

function request(path: string, init: RequestInit | undefined): Request {
  const [bare, query = ""] = path.split("?");
  let body: unknown = null;
  if (typeof init?.body === "string" && init.body !== "") {
    try {
      body = JSON.parse(init.body);
    } catch {
      throw new ApiError(400, "invalid-request-structure", "mock: the body is not JSON");
    }
  }
  return { method: (init?.method ?? "GET").toUpperCase() as MockMethod, path: bare, query: new URLSearchParams(query), body };
}

const notFound = (what = "Not found") => new ApiError(404, "unknown-resource", what);

export class MockPortalApi implements PortalApi {
  readonly scenario: MockScenario;
  /** Every call, as `<method> <name>`, for tests. */
  readonly calls: string[] = [];
  private sessions = new Map<string, { username: string; mfaAt: number | null; createdAt: number }>();
  /** Personal tokens: when their sign-in happened, and whether it proved the second factor. */
  private signIns = new Map<string, { at: number; mfa: boolean }>();
  private setupTokens = new Set<string>();
  /** Accounts created through `setupRegister`. */
  readonly registered: string[] = [];
  /** Delegate tokens: who holds them, on which account. */
  private actingTokens = new Map<string, { delegate: string; controlled: string; relId: string; hostSlug: string }>();
  private moduleState = new Map<string, Record<string, unknown>>();
  private counter = 0;
  private readonly now: () => number;
  private readonly mocks: ReadonlyArray<readonly [string, ModuleMock]>;

  /** `opts.mocks`: more module mocks for this instance (tests of modules outside the build). */
  constructor(scenario: Partial<MockScenario> = {}, opts: { now?: () => number; mocks?: ReadonlyArray<readonly [string, ModuleMock]> } = {}) {
    this.scenario = { ...defaultScenario(), ...scenario };
    this.now = opts.now ?? Date.now;
    this.mocks = [...MODULE_MOCKS, ...(opts.mocks ?? [])];
    for (const [id, mock] of this.mocks) this.moduleState.set(id, mock.seed?.() ?? {});
  }

  /**
   * For tests: the admin sessions' second factor becomes too old for a
   * step-up, and, unless `sessionsOnly`, every sign-in too (a step-up then
   * needs a new sign-in).
   */
  expireStepUp(opts: { sessionsOnly?: boolean } = {}): void {
    if (opts.sessionsOnly !== true) for (const s of this.signIns.values()) s.at = 0;
    for (const s of this.sessions.values()) s.mfaAt = s.mfaAt == null ? null : 0;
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

  /** Not recorded in `calls`: read once at boot, unauthenticated, like the service info it comes from. */
  async accountAppUrl(): Promise<string | null> {
    return this.scenario.accountAppUrl;
  }

  async portalSettings(): Promise<CorePortalSettings> {
    this.calls.push("portalSettings");
    return this.scenario.settings ?? defaultPortalSettings();
  }

  async login(identifier: string, password: string): Promise<LoginResult> {
    this.calls.push("login");
    const id = parseSignInIdentifier(identifier);
    if (id.kind === "invalid") throw invalidIdentifier();
    const username = id.kind === "username" ? id.username : this.scenario.emails[id.email.toLowerCase()];
    if (username == null) throw new ApiError(404, UNKNOWN_EMAIL, "no account with this email");
    if (password === "") throw new ApiError(401, "invalid-credentials", "Invalid username or password");
    const apiEndpoint = `https://${username}.mock.test/`;
    if (this.scenario.mfa.includes(username)) {
      return { kind: "mfa-required", username, apiEndpoint, mfaToken: `mfa-${username}` };
    }
    const token = this.nextToken("personal");
    this.signIns.set(token, { at: this.now(), mfa: false });
    return { kind: "signed-in", account: { username, apiEndpoint, token } };
  }

  async verifyMfa(
    pending: { username: string; apiEndpoint: string; mfaToken: string },
    code: string,
  ): Promise<AccountSession> {
    this.calls.push("verifyMfa");
    if (code !== MOCK_MFA_CODE) throw new ApiError(400, "invalid-mfa-code", "Invalid code");
    const token = this.nextToken("personal");
    this.signIns.set(token, { at: this.now(), mfa: true });
    return { username: pending.username, apiEndpoint: pending.apiEndpoint, token };
  }

  async logout(account: AccountSession): Promise<void> {
    this.calls.push("logout");
    this.signIns.delete(account.token);
    // As the core: a delegate token is a session, ended for every client that holds it.
    this.actingTokens.delete(account.token);
  }

  async listControlled(account: AccountSession): Promise<ControlledAccount[]> {
    this.calls.push("listControlled");
    if (!this.signIns.has(account.token)) throw new ApiError(403, "invalid-access-token", "mock: unknown token");
    return (this.scenario.delegations[account.username] ?? [])
      .filter((d) => d.status === "active")
      .map((d) => ({ relId: d.relId, username: d.username, hostSlug: d.hostSlug }));
  }

  async delegateToken(account: AccountSession, username: string): Promise<ActingCredentials> {
    this.calls.push(`delegateToken ${username}`);
    if (!this.signIns.has(account.token)) throw new ApiError(403, "invalid-access-token", "mock: unknown token");
    const row = (this.scenario.delegations[account.username] ?? []).find((d) => d.username.toLowerCase() === username.toLowerCase());
    if (row == null) throw new ApiError(404, "delegation-not-found", `No delegation relationship with "${username}"`);
    if (row.status !== "active") throw new ApiError(410, "delegation-not-active", "This delegation relationship is not active");
    let token = [...this.actingTokens].find(([, a]) => a.relId === row.relId)?.[0];
    if (token == null) {
      token = this.nextToken("delegate");
      this.actingTokens.set(token, { delegate: account.username, controlled: row.username, relId: row.relId, hostSlug: row.hostSlug });
    }
    return { apiEndpoint: `https://${row.username}.mock.test/`, token };
  }

  /** For tests: the controlled account's owner ends the delegation (its token stops working, a new one is refused). */
  endDelegation(delegate: string, controlled: string): void {
    for (const d of this.scenario.delegations[delegate] ?? []) if (d.username === controlled) d.status = "stale";
    for (const [token, a] of this.actingTokens) if (a.delegate === delegate && a.controlled === controlled) this.actingTokens.delete(token);
  }

  /** For tests: every delegate token's session ends (another client logged it out); `delegateToken` issues a new one. */
  expireActingTokens(): void {
    this.actingTokens.clear();
  }

  /**
   * As the core checks the personal token of an administrator route (before
   * its method): a delegate token is refused as an unknown one (404), an
   * account with a delegate is refused 400 `account-has-delegate`.
   */
  private checkPersonal(account: AccountSession): void {
    if (this.actingTokens.has(account.token)) throw notFound();
    if (this.scenario.withDelegate.includes(account.username)) {
      throw new ApiError(
        400,
        "invalid-operation",
        "This account has a delegate (or a pending delegation request): an account with a delegate is not used for administration. Detach its delegates (or cancel the request) with a sign-in of the account, then repeat the request.",
        { id: "account-has-delegate" },
      );
    }
  }

  async openAdminSession(account: AccountSession): Promise<AdminSession> {
    this.calls.push("openAdminSession");
    this.checkPersonal(account);
    if (this.scenario.setup === "pending") throw new ApiError(400, "invalid-operation", "Setup is not finished");
    const home = this.home();
    const granted = this.scenario.permissions[account.username];
    if (granted == null) throw notFound();
    const mfaAt = this.factorTime(account.token);
    if (this.scenario.adminMfaRequired && mfaAt == null) {
      throw new ApiError(403, "forbidden", "Administrators sign in with their second factor", { mfaRequired: true });
    }
    const token = this.nextToken("admin");
    const now = this.now();
    this.sessions.set(token, { username: account.username, mfaAt, createdAt: now });
    return {
      token,
      expiresAt: now + SESSION_TTL_MS,
      userId: `id-${account.username}`,
      homeCore: home.id,
      mfaAt,
      stepUpFresh: this.fresh(mfaAt),
      permissions: granted[home.id] ?? [],
      homeCoreUrl: home.url,
    };
  }

  async renewAdminSession(account: AccountSession, session: AdminSession, opts: { stepUp?: boolean } = {}): Promise<AdminSession> {
    this.calls.push(opts.stepUp === true ? "stepUpAdminSession" : "renewAdminSession");
    const s = this.sessionOf(session);
    if (s.username !== account.username || !this.signIns.has(account.token)) throw notFound();
    this.checkPersonal(account);
    const now = this.now();
    if (opts.stepUp !== true) return { ...session, expiresAt: now + SESSION_TTL_MS };
    const factorAt = this.factorTime(account.token);
    if (factorAt == null || !this.fresh(factorAt)) {
      throw new ApiError(403, "forbidden", "The sign-in behind this token is not recent enough for a step-up", { stepUp: true });
    }
    s.mfaAt = factorAt;
    return { ...session, expiresAt: now + SESSION_TTL_MS, mfaAt: factorAt, stepUpFresh: true };
  }

  async closeAdminSession(_account: AccountSession, session: AdminSession): Promise<void> {
    this.calls.push("closeAdminSession");
    this.sessions.delete(session.token);
  }

  async listCores(_account: AccountSession, session: AdminSession): Promise<CoreRef[]> {
    this.calls.push("listCores");
    const username = this.sessionOf(session).username;
    const home = this.home();
    // Without `cores:read` the core answers 404 and the client falls back to the home core.
    if (!this.permissionsOn(username, home.id).includes("cores:read")) return [home];
    return this.scenario.cores;
  }

  async portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext> {
    this.calls.push(`portalContext ${core.id}`);
    const username = this.sessionOf(session).username;
    return {
      coreId: core.id,
      hosting: core.hosting,
      setup: this.scenario.setup,
      capabilities: this.scenario.capabilities.filter((c) => this.scenario.lockdown[c] !== "hidden"),
      lockdown: this.scenario.lockdown,
      lockdownKeys: this.scenario.lockdownKeys,
      refusedPermissions: this.scenario.refusedPermissions,
      permissions: this.permissionsOn(username, core.id),
      denied: this.scenario.denied[username]?.[core.id] ?? [],
      localPolicy: this.scenario.localPolicy,
    };
  }

  async sessionInfo(session: AdminSession, core: CoreRef): Promise<AdminSessionInfo> {
    this.calls.push(`sessionInfo ${core.id}`);
    const s = this.sessionOf(session);
    return {
      userId: `id-${s.username}`,
      homeCore: this.home().id,
      mfaAt: s.mfaAt,
      // As the core: whether the sign-in passed a second factor (the mock stamps it only then).
      secondFactor: s.mfaAt != null,
      createdAt: s.createdAt,
      expiresAt: session.expiresAt,
      stepUpFresh: this.fresh(s.mfaAt),
      permissions: this.permissionsOn(s.username, core.id),
      denied: this.scenario.denied[s.username]?.[core.id] ?? [],
      grants: this.scenario.grants[s.username] ?? [],
      localPolicy: this.scenario.localPolicy,
    };
  }

  async claimRole(account: AccountSession, code: string): Promise<{ grants: RoleGrantView[] }> {
    this.calls.push("claimRole");
    if (!this.signIns.has(account.token)) throw notFound();
    // Before the method: the code is not used.
    this.checkPersonal(account);
    if (this.scenario.adminMfaRequired && this.factorTime(account.token) == null) {
      throw new ApiError(403, "forbidden", "Administrators sign in with their second factor", { mfaRequired: true });
    }
    const claimed = this.scenario.claimCodes[code.trim().toUpperCase()];
    if (claimed == null) throw notFound("administrator code");
    delete this.scenario.claimCodes[code.trim().toUpperCase()];
    this.addGrant(account.username, { ...grant(claimed.role, claimed.scope), via: "claim-code", grantedBy: "id-owner" });
    return { grants: this.scenario.grants[account.username] };
  }

  async openSetupSession(code: string): Promise<SetupSession> {
    this.calls.push("openSetupSession");
    if (this.scenario.setup !== "pending" || code.trim().toUpperCase() !== this.scenario.setupCode) throw notFound("setup code");
    const token = this.nextToken("setup");
    this.setupTokens.add(token);
    return { token, expiresAt: this.now() + 30 * 60_000 };
  }

  async setupCall<T>(setup: SetupSession, path: string, init?: RequestInit): Promise<T> {
    this.calls.push(`setup ${path}`);
    if (this.scenario.setup !== "pending" || !this.setupTokens.has(setup.token)) throw notFound();
    const req = request(path, init);
    if (req.method === "GET" && req.path === "setup/checks") {
      // The core's shape: `{ id, status: ok | info | warn | blocking, title, detail }`.
      return {
        checks: [
          { id: "config", status: "ok", title: "Administration configuration", detail: "The mock platform answers." },
          { id: "certificates", status: "info", title: "Certificates", detail: "letsEncrypt is off on the mock platform." },
          {
            id: "sign-in-pages",
            status: "warn",
            title: "Sign-in pages",
            detail:
              "oauth.consentUrl is not set: the OAuth authorization flow answers 500 (no consent page; leave it empty only to keep OAuth authorization off). " +
              "Set them in the portal (Platform configuration, Sign-in pages and apps), with their pages on your auth UI (app-web-user-account: /auth, /oauth2-authorize and its base URL).",
          },
        ],
      } as T;
    }
    if (req.method === "POST" && req.path === "setup/finish") {
      const owners = Object.values(this.scenario.grants).some((g) => g.some((x) => x.role === "owner"));
      if (!owners) throw new ApiError(400, "invalid-operation", "Setup needs a first administrator before it can finish.");
      this.scenario.setup = "ready";
      this.setupTokens.delete(setup.token);
      return { setup: { state: "ready", readyAt: this.now() } } as T;
    }
    return (await this.moduleRoute("setup", req, { username: null, core: null, permissions: [], stepUpFresh: false })) as T;
  }

  async setupFirstAdmin<T>(setup: SetupSession, account: AccountSession): Promise<T> {
    this.calls.push("setupFirstAdmin");
    if (this.scenario.setup !== "pending" || !this.setupTokens.has(setup.token) || !this.signIns.has(account.token)) throw notFound();
    this.checkPersonal(account);
    this.addGrant(account.username, grant("owner"));
    return { role: { userId: `id-${account.username}`, grants: this.scenario.grants[account.username], updatedAt: this.now() } } as T;
  }

  /**
   * As the core's registration while setup is pending: refused (403) without
   * a live setup session, 409 for a taken name, 400 for a malformed one. The
   * mock's other accounts (`owner`, `support`, `developer`, `acme`) count as taken.
   */
  async setupRegister(setup: SetupSession, account: SetupAccount): Promise<{ username: string }> {
    this.calls.push("setupRegister");
    if (this.scenario.setup !== "pending" || !this.setupTokens.has(setup.token)) {
      throw new ApiError(403, "forbidden", "Registration opens once the platform setup is finished.");
    }
    if (!/^[a-z0-9][a-z0-9-]{3,58}[a-z0-9]$/.test(account.username)) {
      throw new ApiError(400, "invalid-parameters-format", "The parameters' format is invalid.", { username: account.username });
    }
    if (account.password === "" || !/^[^@\s]+@[^@\s]+$/.test(account.email)) {
      throw new ApiError(400, "invalid-parameters-format", "The parameters' format is invalid.");
    }
    const taken = ["owner", "support", "developer", "acme", ...this.registered];
    if (taken.includes(account.username)) {
      throw new ApiError(409, "item-already-exists", `An account named "${account.username}" already exists.`, { username: account.username });
    }
    this.registered.push(account.username);
    return { username: account.username };
  }

  async adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T> {
    this.calls.push(`admin ${core.id} ${path}`);
    const s = this.sessionOf(session);
    const granted = this.permissionsOn(s.username, core.id);
    const req = request(path, init);
    // `GET admin/cores` (the overview page's call) is the overview module's mock: closures, places, fingerprints.
    if (req.method === "GET" && req.path === "admin/session") {
      return { adminSession: await this.sessionInfo(session, core) } as T;
    }
    return (await this.moduleRoute("admin", req, { username: s.username, core, permissions: granted, stepUpFresh: this.fresh(s.mfaAt) })) as T;
  }

  async accountCall<T>(account: AccountSession, path: string, init?: RequestInit): Promise<T> {
    this.calls.push(`account ${path}`);
    const acting = this.actingTokens.get(account.token);
    // A delegate token acts as the controlled account, on that account's endpoint only.
    if (acting != null ? account.apiEndpoint !== `https://${acting.controlled}.mock.test/` : !this.signIns.has(account.token)) {
      throw new ApiError(403, "invalid-access-token", "mock: unknown token");
    }
    const req = request(path, init);
    if (req.method === "GET" && req.path === "access-info") {
      if (acting != null) {
        // As the core answers it for a delegate token (it also answers the token itself).
        return {
          id: `mock-delegate-access-${acting.controlled}`,
          token: account.token,
          type: "personal",
          name: `delegation:${acting.delegate}@${acting.hostSlug}`,
          user: { username: acting.controlled },
          clientData: { delegation: { kind: "delegate-pat", relId: acting.relId, delegate: { username: acting.delegate, hostSlug: acting.hostSlug } } },
          delegation: { isDelegatedAccess: true, controlledUsername: acting.controlled, delegate: { username: acting.delegate, hostSlug: acting.hostSlug } },
        } as T;
      }
      // `id`: the access the module mocks record their writes under (`createdBy`, `modifiedBy`).
      // As the core: the answer holds the token it was called with (the shell drops it before a module sees it).
      return { id: "mock-portal-access", token: account.token, name: PORTAL_APP_NAME, type: "personal", user: { username: account.username } } as T;
    }
    const username = acting?.controlled ?? account.username;
    return (await this.moduleRoute("account", req, { username, core: null, permissions: [], stepUpFresh: false })) as T;
  }

  private async moduleRoute(
    kind: Kind,
    req: Request,
    who: { username: string | null; core: CoreRef | null; permissions: string[]; stepUpFresh: boolean },
  ): Promise<unknown> {
    for (const [id, mock] of this.mocks) {
      for (const route of (mock[kind] ?? []) as MockRoute[]) {
        if (route.method !== req.method) continue;
        const params = matchPattern(route.path, req.path);
        if (params == null) continue;
        // The admin gate's refusal, as the core words it.
        if (kind === "admin" && route.permission != null && !who.permissions.includes(route.permission)) throw notFound("Unknown resource");
        const call: MockCall = {
          method: req.method,
          path: req.path,
          params,
          query: req.query,
          body: req.body,
          core: who.core,
          cores: this.scenario.cores,
          username: who.username,
          permissions: who.permissions,
          stepUpFresh: who.stepUpFresh,
          state: this.moduleState.get(id) ?? {},
        };
        // The core's order: permission (the gate), the method's own checks, then the step-up.
        route.check?.(call);
        if (kind === "admin") {
          const stepUp = route.stepUp === true || (route.permission != null && STEP_UP_PERMISSIONS.includes(route.permission));
          if (stepUp && !who.stepUpFresh) {
            throw new ApiError(403, "forbidden", "This act needs a recent second factor", { stepUp: true });
          }
        }
        return await route.handle(call);
      }
    }
    throw notFound(`mock: no route ${req.method} ${req.path}`);
  }

  private addGrant(username: string, g: RoleGrantView): void {
    const grants = (this.scenario.grants[username] ?? []).filter((x) => !(x.role === g.role && x.scope === g.scope));
    grants.push(g);
    this.scenario.grants[username] = grants;
    const perms = new Set(grants.flatMap((x) => (x.scope === "platform" ? (ROLE_PERMISSIONS[x.role] ?? []) : [])));
    this.scenario.permissions[username] = Object.fromEntries(this.scenario.cores.map((c) => [c.id, [...perms]]));
  }

  private permissionsOn(username: string, coreId: string): string[] {
    return this.scenario.permissions[username]?.[coreId] ?? [];
  }

  /** When the sign-in behind a personal token proved its factor: the second factor when admins need one, else the sign-in. */
  private factorTime(token: string): number | null {
    const s = this.signIns.get(token);
    if (s == null) return null;
    if (this.scenario.adminMfaRequired) return s.mfa ? s.at : null;
    return s.at;
  }

  private fresh(at: number | null): boolean {
    return at != null && this.now() - at <= this.scenario.stepUpMinutes * 60_000;
  }

  private home(): CoreRef {
    return this.scenario.cores[0];
  }

  private sessionOf(session: AdminSession) {
    const s = this.sessions.get(session.token);
    if (s == null) throw notFound();
    return s;
  }

  private nextToken(kind: string): string {
    this.counter += 1;
    return `mock-${kind}-${this.counter}`;
  }
}

const PORTAL_APP_NAME = "pryv-platform-portal";
