import type { CoreRef, PortalContext } from "../../contract";
import { parseControlled, sanitizeEndpoint, UNSAFE_PATH_CHARS } from "../acting";
import { apiEndpointFor, homeCoreRoot, isPlatformUrl, withSlash } from "../platform";
import { EMAIL_LOOKUP_UNAVAILABLE, invalidIdentifier, parseSignInIdentifier, UNKNOWN_EMAIL } from "../signInIdentifier";
import {
  ApiError,
  type ActingCredentials,
  type ControlledAccount,
  defaultPortalSettings,
  type AccountSession,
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
import {
  parseAdminSession,
  parseClaim,
  parseCores,
  parsePortalContext,
  parseRenewal,
  parseSessionInfo,
  parseSetupSession,
  parseSetupStatus,
} from "./wire";

/** The app id this portal signs in with (`auth.trustedApps` must accept it for the portal's origin). */
export const PORTAL_APP_ID = "pryv-platform-portal";

type FetchImpl = typeof fetch;

/**
 * The portal API over HTTP. It only ever calls the platform's API root (service
 * info, registration, the email lookup of a sign-in by email), the core it
 * sends `/system/*` to (`systemRoot`, see `findSystemRoot`), core URLs listed
 * by the platform, and the signed-in
 * account's API endpoint; never another path of the site the portal is served from.
 */
export class HttpPortalApi implements PortalApi {
  private serviceInfo: Promise<ServiceInfo> | null = null;
  private readonly apiRoot: string;
  private readonly systemRoot: string | null;
  private readonly fetchImpl: FetchImpl;

  /** `systemRoot`: where `/system/*` goes (default: the API root); null when no core was found. */
  constructor(apiRoot: string, fetchImpl: FetchImpl = (...args) => fetch(...args), opts: { systemRoot?: string | null } = {}) {
    this.apiRoot = apiRoot;
    this.systemRoot = opts.systemRoot === undefined ? apiRoot : opts.systemRoot;
    this.fetchImpl = fetchImpl;
  }

  /** The core `/system/*` goes to, or a refusal before any request when no core was found. */
  private root(): string {
    if (this.systemRoot == null) {
      throw new ApiError(0, "no-core", "no core of this platform answered: set platform.apiRoot in settings.json to a core's URL");
    }
    return this.systemRoot;
  }

  private system(): string {
    return this.root() + "system/";
  }

  async setupStatus(): Promise<SetupStatus> {
    return parseSetupStatus(await this.json<unknown>(this.system() + "setup/status"));
  }

  async accountAppUrl(): Promise<string | null> {
    try {
      return accountAppBase((await this.loadServiceInfo()).account);
    } catch {
      return null;
    }
  }

  async portalSettings(): Promise<CorePortalSettings> {
    try {
      return await this.json<CorePortalSettings>(this.system() + "portal/settings");
    } catch (err) {
      // A core that does not publish portal settings yet: contract 1, both spaces, every module.
      if (err instanceof ApiError && err.status === 404) return defaultPortalSettings();
      throw err;
    }
  }

  async login(identifier: string, password: string): Promise<LoginResult> {
    const username = await this.usernameOf(identifier);
    const apiEndpoint = await this.endpointFor(username);
    const body = await this.json<{ token?: string; mfaToken?: string }>(apiEndpoint + "auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password, appId: PORTAL_APP_ID }),
    });
    if (typeof body.mfaToken === "string") {
      return { kind: "mfa-required", username, apiEndpoint, mfaToken: body.mfaToken };
    }
    if (typeof body.token !== "string") throw new ApiError(0, null, "sign-in answer holds no token");
    return { kind: "signed-in", account: { username, apiEndpoint, token: body.token } };
  }

  async verifyMfa(
    pending: { username: string; apiEndpoint: string; mfaToken: string },
    code: string,
  ): Promise<AccountSession> {
    const body = await this.json<{ token?: string }>(pending.apiEndpoint + "mfa/verify", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: pending.mfaToken },
      body: JSON.stringify({ code }),
    });
    if (typeof body.token !== "string") throw new ApiError(0, null, "second-factor answer holds no token");
    return { username: pending.username, apiEndpoint: pending.apiEndpoint, token: body.token };
  }

  async logout(account: AccountSession): Promise<void> {
    await this.json(account.apiEndpoint + "auth/logout", { method: "POST", headers: { authorization: account.token } });
  }

  async openAdminSession(account: AccountSession): Promise<AdminSession> {
    return await this.onHomeCore(account, (homeCoreUrl) => this.createAdminSession(account, homeCoreUrl));
  }

  async claimRole(account: AccountSession, code: string): Promise<{ grants: RoleGrantView[] }> {
    return await this.onHomeCore(account, async (homeCoreUrl) =>
      parseClaim(
        await this.json<unknown>(homeCoreUrl + "system/admin/roles/claim", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: account.token },
          body: JSON.stringify({ username: account.username, code }),
        }),
      ),
    );
  }

  async sessionInfo(session: AdminSession, core: CoreRef): Promise<AdminSessionInfo> {
    return parseSessionInfo(await this.adminCall<unknown>(session, core, "admin/session"));
  }

  async openSetupSession(code: string): Promise<SetupSession> {
    return parseSetupSession(
      await this.json<unknown>(this.system() + "setup/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      }),
    );
  }

  setupCall<T>(setup: SetupSession, path: string, init: RequestInit = {}): Promise<T> {
    return this.json<T>(resolveUnder(this.system(), path), {
      ...init,
      headers: { ...headersOf(init), authorization: `SetupSession ${setup.token}` },
    });
  }

  setupFirstAdmin<T>(setup: SetupSession, account: AccountSession): Promise<T> {
    return this.setupCall<T>(setup, "setup/first-admin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: account.username, personalToken: account.token }),
    });
  }

  async setupRegister(setup: SetupSession, account: SetupAccount): Promise<{ username: string }> {
    // `POST /users` at the API root: the registration route (on a `reg.` host the core maps it to `/reg/users`).
    const body = await this.json<{ username?: unknown } | null>(this.apiRoot + "users", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `SetupSession ${setup.token}` },
      body: JSON.stringify({ appId: PORTAL_APP_ID, username: account.username, password: account.password, email: account.email, language: "en" }),
    });
    // The answer's `apiEndpoint` holds a token of the new account: never read, never kept.
    return { username: typeof body?.username === "string" && body.username !== "" ? body.username : account.username };
  }

  /**
   * Runs `fn` on the account's home core. A core that hosts another account
   * set names the home core (`invalid-operation`, data `{ homeCoreUrl }`):
   * one retry there, same scheme, platform hosts only.
   */
  private async onHomeCore<T>(account: AccountSession, fn: (homeCoreUrl: string) => Promise<T>): Promise<T> {
    const { api } = await this.loadServiceInfo();
    const first = homeCoreRoot(api, account.apiEndpoint, this.root());
    try {
      return await fn(first);
    } catch (err) {
      const other = homeCoreRedirect(err, first);
      if (other == null || !isPlatformUrl(other, this.apiRoot)) throw err;
      return await fn(other);
    }
  }

  async renewAdminSession(account: AccountSession, session: AdminSession, opts: { stepUp?: boolean } = {}): Promise<AdminSession> {
    const body = await this.json<unknown>(session.homeCoreUrl + "system/admin/session/" + (opts.stepUp === true ? "step-up" : "renew"), {
      method: "POST",
      headers: { "content-type": "application/json", ...adminAuth(session) },
      body: JSON.stringify({ personalToken: account.token }),
    });
    const renewed = parseRenewal(body);
    return { ...session, ...renewed, stepUpFresh: opts.stepUp === true ? true : session.stepUpFresh };
  }

  async closeAdminSession(_account: AccountSession, session: AdminSession): Promise<void> {
    await this.json(session.homeCoreUrl + "system/admin/session", {
      method: "DELETE",
      headers: adminAuth(session),
    });
  }

  async listCores(_account: AccountSession, session: AdminSession): Promise<CoreRef[]> {
    try {
      const cores = parseCores(await this.json<unknown>(session.homeCoreUrl + "system/admin/cores", { headers: adminAuth(session) }));
      // A core listed outside the platform's hosts never gets the admin token.
      return cores.filter((c) => isPlatformUrl(c.url, this.apiRoot));
    } catch (err) {
      // Listing the cores needs `cores:read`. Without it (or with an ended
      // session) the core answers 404: when the session still reads, the
      // administrator works on the home core only.
      if (!(err instanceof ApiError) || err.status !== 404) throw err;
      await this.json(session.homeCoreUrl + "system/admin/session", { headers: adminAuth(session) }).catch(() => {
        throw err;
      });
      return [{ id: session.homeCore, url: session.homeCoreUrl, hosting: null, available: true }];
    }
  }

  async portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext> {
    return parsePortalContext(await this.adminCall<unknown>(session, core, "admin/portal/context"), core);
  }

  adminCall<T>(session: AdminSession, core: CoreRef, path: string, init: RequestInit = {}): Promise<T> {
    if (!isPlatformUrl(core.url, this.apiRoot)) {
      return Promise.reject(new ApiError(0, "foreign-core", `not a core of this platform: ${core.url}`));
    }
    return this.json<T>(resolveUnder(core.url + "system/", path), {
      ...init,
      headers: { ...headersOf(init), ...adminAuth(session) },
    });
  }

  accountCall<T>(account: AccountSession, path: string, init: RequestInit = {}): Promise<T> {
    return this.json<T>(resolveUnder(account.apiEndpoint, path), {
      ...init,
      headers: { ...headersOf(init), authorization: account.token },
    });
  }

  async listControlled(account: AccountSession): Promise<ControlledAccount[]> {
    try {
      return parseControlled(await this.accountCall<unknown>(account, "delegations/controlled"));
    } catch (err) {
      // Delegation switched off on the core, or a core without it: no account to act for.
      if (err instanceof ApiError && err.status === 404) return [];
      throw err;
    }
  }

  async delegateToken(account: AccountSession, username: string): Promise<ActingCredentials> {
    const body = await this.accountCall<{ token?: unknown; apiEndpoint?: unknown } | null>(
      account,
      `delegations/controlled/${encodeURIComponent(username)}/token`,
      { method: "POST" },
    );
    // The token is the answer's `token`, never one read from the endpoint; nothing of the answer goes in an error.
    const token = typeof body?.token === "string" && body.token !== "" ? body.token : null;
    if (token == null) throw new ApiError(0, "invalid-answer", "the delegation answer holds no token");
    const apiEndpoint = sanitizeEndpoint(body?.apiEndpoint, this.apiRoot);
    if (apiEndpoint == null) throw new ApiError(0, "foreign-endpoint", "the delegation answer names an endpoint outside this platform");
    return { apiEndpoint, token };
  }

  private async createAdminSession(account: AccountSession, homeCoreUrl: string): Promise<AdminSession> {
    const body = await this.json<unknown>(homeCoreUrl + "system/admin/session", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: account.token },
      body: JSON.stringify({ username: account.username }),
    });
    return parseAdminSession(body, homeCoreUrl);
  }

  private loadServiceInfo(): Promise<ServiceInfo> {
    if (this.serviceInfo == null) {
      // A core without DNS (dnsLess) serves the service info at `reg/service/info`
      // only: there `service/info` names an account called "service" (404).
      this.serviceInfo = this.json<ServiceInfo>(this.apiRoot + "service/info").catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return this.json<ServiceInfo>(this.apiRoot + "reg/service/info");
        throw err;
      });
      this.serviceInfo.catch(() => {
        this.serviceInfo = null;
      });
    }
    return this.serviceInfo;
  }

  /**
   * The username to sign in with: the one typed, or the account an email
   * belongs to (`GET <API root>reg/<email>/username`, which carries the email
   * and nothing else). A platform that keeps addresses hashed on several cores
   * answers with a redirect to the account's home core: followed, since no
   * credential travels. Anything that is neither is refused before any request.
   */
  private async usernameOf(identifier: string): Promise<string> {
    const id = parseSignInIdentifier(identifier);
    if (id.kind === "invalid") throw invalidIdentifier();
    if (id.kind === "username") return id.username;
    let body: { username?: unknown; uid?: unknown } | null;
    try {
      body = await this.json<{ username?: unknown; uid?: unknown } | null>(this.apiRoot + "reg/" + encodeURIComponent(id.email) + "/username", {
        redirect: "follow",
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        throw err.id === UNKNOWN_EMAIL
          ? new ApiError(404, UNKNOWN_EMAIL, "no account with this email")
          : new ApiError(404, EMAIL_LOOKUP_UNAVAILABLE, "this platform does not resolve emails");
      }
      throw err;
    }
    const raw = typeof body?.username === "string" ? body.username : typeof body?.uid === "string" ? body.uid : "";
    const resolved = parseSignInIdentifier(raw);
    if (resolved.kind !== "username") throw new ApiError(0, "invalid-answer", "the email lookup answer holds no username");
    return resolved.username;
  }

  private async endpointFor(username: string): Promise<string> {
    const { api } = await this.loadServiceInfo();
    return apiEndpointFor(api, username);
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      // No cookie is ever sent: sessions are bearer headers. A redirect is
      // never followed unless the caller asks: a credential header must not
      // travel to wherever an answer points (some engines keep it across origins).
      response = await this.fetchImpl(url, { redirect: "manual", ...init, credentials: "omit" });
    } catch (err) {
      throw new ApiError(0, "unreachable", (err as Error).message || "network error");
    }
    // What a browser shows for a redirect not followed: no status, no headers, no body.
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      throw new ApiError(0, "redirected", "the server answered with a redirect");
    }
    const text = await response.text();
    let body: unknown = null;
    if (text !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    // A text answer (a mail template reads as its Pug source) is given as a
    // string: `text/plain` whose body is not a JSON object.
    // An empty text answer is an empty text (an empty template), not "no answer".
    const plain = (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/plain");
    if (response.ok && plain && (body === null || typeof body !== "object")) return text as T;
    if (!response.ok) {
      // Pryv errors: `{ error: { id, message, data? } }`; a few routes answer `{ error: "<text>" }`.
      const raw = (body as { error?: unknown } | null)?.error;
      const error = typeof raw === "object" && raw !== null ? (raw as { id?: unknown; message?: unknown; data?: unknown }) : null;
      const message = typeof error?.message === "string" ? error.message : typeof raw === "string" && raw !== "" ? raw : `HTTP ${response.status}`;
      throw new ApiError(response.status, typeof error?.id === "string" ? error.id : null, message, error?.data ?? null);
    }
    return body as T;
  }
}

/** The service info fields read: `api` (the account endpoint pattern) and `account` (the account app). */
interface ServiceInfo {
  api: string;
  account?: unknown;
}

/** The account app's URL, an absolute https URL without user-info, query or fragment, with a trailing slash; else null. */
export function accountAppBase(raw: unknown): string | null {
  if (typeof raw !== "string" || raw === "") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return withSlash(url.origin + url.pathname);
}

function adminAuth(session: AdminSession): Record<string, string> {
  return { authorization: `AdminSession ${session.token}` };
}

/** The home core a refusal names, when it is another http(s) URL of the same scheme. */
function homeCoreRedirect(err: unknown, tried: string): string | null {
  if (!(err instanceof ApiError) || err.id !== "invalid-operation") return null;
  const raw = (err.data as { homeCoreUrl?: unknown } | null)?.homeCoreUrl;
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== new URL(tried).protocol || url.username !== "" || url.password !== "") return null;
  const target = withSlash(url.origin + url.pathname);
  return target === tried ? null : target;
}

function headersOf(init: RequestInit): Record<string, string> {
  return Object.fromEntries(new Headers(init.headers).entries());
}

/**
 * `base` + a module's relative `path`, refused unless the result stays below
 * `base`: no scheme, no leading slash, no backslash, no `..` segment, plain
 * or percent-encoded (`%2e`, `%2f`, `%5c` in the path part).
 */
function resolveUnder(base: string, path: string): string {
  const pathPart = path.split(/[?#]/)[0];
  const refused =
    // Whitespace or a control character in the path, a control character anywhere: the URL parser drops or trims them.
    UNSAFE_PATH_CHARS.test(pathPart) ||
    [...path].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) ||
    /^[a-z][a-z0-9+.-]*:/i.test(path) ||
    path.startsWith("/") ||
    path.includes("\\") ||
    /%(2e|2f|5c)/i.test(pathPart) ||
    pathPart.split("/").some((segment) => segment === "." || segment === "..");
  const url = refused ? null : new URL(path, base).href;
  if (url == null || !url.startsWith(base)) throw new Error(`not a relative API path: ${path}`);
  return url;
}
