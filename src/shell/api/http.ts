import type { CoreRef, PortalContext } from "../../contract";
import { apiEndpointFor, homeCoreRoot, withSlash } from "../platform";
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
import { parseAdminSession, parseCores, parsePortalContext, parseRenewal, parseSetupStatus } from "./wire";

/** The app id this portal signs in with (`auth.trustedApps` must accept it for the portal's origin). */
export const PORTAL_APP_ID = "pryv-platform-portal";

type FetchImpl = typeof fetch;

/**
 * The portal API over HTTP. It only ever calls the platform's API root, core
 * URLs listed by the platform, and the signed-in account's API endpoint;
 * never a path of the site the portal is served from.
 */
export class HttpPortalApi implements PortalApi {
  private serviceInfo: Promise<{ api: string }> | null = null;
  private readonly apiRoot: string;
  private readonly fetchImpl: FetchImpl;

  constructor(apiRoot: string, fetchImpl: FetchImpl = (...args) => fetch(...args)) {
    this.apiRoot = apiRoot;
    this.fetchImpl = fetchImpl;
  }

  async setupStatus(): Promise<SetupStatus> {
    return parseSetupStatus(await this.json<unknown>(this.apiRoot + "system/setup/status"));
  }

  async portalSettings(): Promise<CorePortalSettings> {
    try {
      return await this.json<CorePortalSettings>(this.apiRoot + "system/portal/settings");
    } catch (err) {
      // A core that does not publish portal settings yet: contract 1, both spaces, every module.
      if (err instanceof ApiError && err.status === 404) return defaultPortalSettings();
      throw err;
    }
  }

  async login(username: string, password: string): Promise<LoginResult> {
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

  async openAdminSession(account: AccountSession): Promise<AdminSession> {
    const { api } = await this.loadServiceInfo();
    const first = homeCoreRoot(api, account.apiEndpoint, this.apiRoot);
    try {
      return await this.createAdminSession(account, first);
    } catch (err) {
      // The core that answered hosts another account set: it names the
      // account's home core (`invalid-operation`, data `{ homeCoreUrl }`). One retry there.
      const other = homeCoreRedirect(err, first);
      if (other == null) throw err;
      return await this.createAdminSession(account, other);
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
      return parseCores(await this.json<unknown>(session.homeCoreUrl + "system/admin/cores", { headers: adminAuth(session) }));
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
    return this.json<T>(core.url + "system/" + relative(path), {
      ...init,
      headers: { ...headersOf(init), ...adminAuth(session) },
    });
  }

  accountCall<T>(account: AccountSession, path: string, init: RequestInit = {}): Promise<T> {
    return this.json<T>(account.apiEndpoint + relative(path), {
      ...init,
      headers: { ...headersOf(init), authorization: account.token },
    });
  }

  private async createAdminSession(account: AccountSession, homeCoreUrl: string): Promise<AdminSession> {
    const body = await this.json<unknown>(homeCoreUrl + "system/admin/session", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: account.token },
      body: JSON.stringify({ username: account.username }),
    });
    return parseAdminSession(body, homeCoreUrl);
  }

  private loadServiceInfo(): Promise<{ api: string }> {
    if (this.serviceInfo == null) {
      this.serviceInfo = this.json<{ api: string }>(this.apiRoot + "service/info");
      this.serviceInfo.catch(() => {
        this.serviceInfo = null;
      });
    }
    return this.serviceInfo;
  }

  private async endpointFor(username: string): Promise<string> {
    const { api } = await this.loadServiceInfo();
    return apiEndpointFor(api, username);
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      // No cookie is ever sent: sessions are bearer headers.
      response = await this.fetchImpl(url, { ...init, credentials: "omit" });
    } catch (err) {
      throw new ApiError(0, "unreachable", (err as Error).message || "network error");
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
    if (!response.ok) {
      // Pryv errors: `{ error: { id, message, data? } }`.
      const error = (body as { error?: { id?: unknown; message?: unknown; data?: unknown } } | null)?.error;
      throw new ApiError(
        response.status,
        typeof error?.id === "string" ? error.id : null,
        typeof error?.message === "string" ? error.message : `HTTP ${response.status}`,
        error?.data ?? null,
      );
    }
    return body as T;
  }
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

/** Refuse absolute URLs and parent segments: a module only names a path below its base. */
function relative(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/") || path.split(/[/?#]/).includes("..")) {
    throw new Error(`not a relative API path: ${path}`);
  }
  return path;
}
