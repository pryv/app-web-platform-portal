import type { CoreRef, PortalContext } from "../../contract";
import { apiEndpointFor, homeCoreRoot } from "../platform";
import {
  ApiError,
  type AccountSession,
  type AdminSession,
  type CorePortalSettings,
  type LoginResult,
  type PortalApi,
  type SetupStatus,
} from "./types";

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

  setupStatus(): Promise<SetupStatus> {
    return this.json<SetupStatus>(this.apiRoot + "system/setup/status");
  }

  portalSettings(): Promise<CorePortalSettings> {
    return this.json<CorePortalSettings>(this.apiRoot + "system/portal/settings");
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
    const homeCoreUrl = homeCoreRoot(api, account.apiEndpoint, this.apiRoot);
    const body = await this.json<Omit<AdminSession, "homeCoreUrl">>(homeCoreUrl + "system/admin/session", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: account.token },
      body: JSON.stringify({ username: account.username }),
    });
    return { ...body, homeCoreUrl };
  }

  async closeAdminSession(_account: AccountSession, session: AdminSession): Promise<void> {
    await this.json(session.homeCoreUrl + "system/admin/session", {
      method: "DELETE",
      headers: adminAuth(session),
    });
  }

  async listCores(_account: AccountSession, session: AdminSession): Promise<CoreRef[]> {
    const body = await this.json<{ cores: CoreRef[] }>(session.homeCoreUrl + "system/admin/cores", {
      headers: adminAuth(session),
    });
    return body.cores;
  }

  portalContext(session: AdminSession, core: CoreRef): Promise<PortalContext> {
    return this.adminCall<PortalContext>(session, core, "admin/portal/context");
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
      const error = (body as { error?: { id?: unknown; message?: unknown } } | null)?.error;
      throw new ApiError(
        response.status,
        typeof error?.id === "string" ? error.id : null,
        typeof error?.message === "string" ? error.message : `HTTP ${response.status}`,
      );
    }
    return body as T;
  }
}

function adminAuth(session: AdminSession): Record<string, string> {
  return { authorization: `AdminSession ${session.token}` };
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
