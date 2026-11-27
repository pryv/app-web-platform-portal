import { describe, expect, it } from "vitest";
import { HttpPortalApi, PORTAL_APP_ID } from "./http";
import { ApiError, type AdminSession } from "./types";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  credentials: RequestCredentials | undefined;
}

/** A fake fetch answering by "METHOD url", recording every call. */
function fakeFetch(answers: Record<string, { status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({
      url,
      method,
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      credentials: init.credentials,
    });
    const a = answers[`${method} ${url}`];
    if (a == null) return new Response(JSON.stringify({ error: { id: "unknown-resource", message: "nope" } }), { status: 404 });
    return new Response(a.body === undefined ? "" : JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const ROOT = "https://reg.pryv.example.com/";
const SERVICE_INFO = { [`GET ${ROOT}service/info`]: { body: { api: "https://{username}.pryv.example.com/" } } };

describe("[HTTP] portal API over HTTP", () => {
  it("[HTTP1] unauthenticated boot calls on the API root, never with cookies", async () => {
    const { impl, calls } = fakeFetch({
      [`GET ${ROOT}system/setup/status`]: { body: { state: "ready" } },
      [`GET ${ROOT}system/portal/settings`]: { body: { contract: 1 } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    expect(await api.setupStatus()).toEqual({ state: "ready" });
    expect(await api.portalSettings()).toEqual({ contract: 1 });
    expect(calls.every((c) => c.credentials === "omit")).toBe(true);
  });

  it("[HTTP2] sign-in on the account's endpoint, then the second factor", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      "POST https://alice.pryv.example.com/auth/login": { body: { mfaToken: "m-1" } },
      "POST https://alice.pryv.example.com/mfa/verify": { body: { token: "personal-1" } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const result = await api.login("alice", "secret-for-test");
    expect(result).toEqual({ kind: "mfa-required", username: "alice", apiEndpoint: "https://alice.pryv.example.com/", mfaToken: "m-1" });
    expect(calls[1].body).toEqual({ username: "alice", password: "secret-for-test", appId: PORTAL_APP_ID });
    if (result.kind !== "mfa-required") throw new Error("unreachable");
    const account = await api.verifyMfa(result, "123456");
    expect(account.token).toBe("personal-1");
    expect(calls[2].headers.authorization).toBe("m-1");
    expect(calls[2].body).toEqual({ code: "123456" });
  });

  it("[HTTP3] admin session on the home core, then admin calls with AdminSession", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      "POST https://alice.pryv.example.com/system/admin/session": {
        body: { token: "adm-1", expires: 9_999_999_999, userId: "u1", grants: [{ role: "owner", scope: "platform" }] },
      },
      "GET https://alice.pryv.example.com/system/admin/cores": {
        body: { cores: [{ id: "core-a", url: "https://core-a.pryv.example.com/", hosting: "eu", available: true }] },
      },
      "GET https://core-a.pryv.example.com/system/admin/portal/context": { body: { contract: 1 } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const account = { username: "alice", apiEndpoint: "https://alice.pryv.example.com/", token: "personal-1" };
    const session = await api.openAdminSession(account);
    expect(session.homeCoreUrl).toBe("https://alice.pryv.example.com/");
    expect(calls[1].headers.authorization).toBe("personal-1");
    expect(calls[1].body).toEqual({ username: "alice" });
    const cores = await api.listCores(account, session);
    await api.portalContext(session, cores[0]);
    expect(calls[2].headers.authorization).toBe("AdminSession adm-1");
    expect(calls[3].headers.authorization).toBe("AdminSession adm-1");
  });

  it("[HTTP4] errors carry the status and the Pryv error id; step-up is recognised", async () => {
    const { impl } = fakeFetch({
      "GET https://core-a.example.com/system/admin/users": { status: 403, body: { error: { id: "step-up-required", message: "MFA" } } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const session: AdminSession = { token: "t", expires: 0, userId: "u", grants: [], homeCoreUrl: "https://core-a.example.com/" };
    const core = { id: "core-a", url: "https://core-a.example.com/", hosting: null, available: true };
    const err = await api.adminCall(session, core, "admin/users").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect((err as ApiError).stepUpRequired).toBe(true);
  });

  it("[HTTP5] a module cannot aim a call outside the API: absolute URLs and .. are refused", async () => {
    const { impl, calls } = fakeFetch({});
    const api = new HttpPortalApi(ROOT, impl);
    const account = { username: "a", apiEndpoint: "https://a.example.com/", token: "t" };
    for (const path of ["https://evil.example.org/x", "//evil.example.org/x", "/system/x", "../other/x", "events/../../x"]) {
      expect(() => api.accountCall(account, path)).toThrow(/not a relative API path/);
    }
    expect(calls).toHaveLength(0);
  });

  it("[HTTP6] an unreachable platform is an ApiError with id unreachable", async () => {
    const impl = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const err = await new HttpPortalApi(ROOT, impl).setupStatus().catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "ApiError", id: "unreachable", status: 0 });
  });
});
