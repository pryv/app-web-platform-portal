import { describe, expect, it } from "vitest";
import { HttpPortalApi, PORTAL_APP_ID } from "./http";
import { ApiError, type AdminSession } from "./types";
import { parseCores } from "./wire";

describe("[HCJN] the core list: which cores joined the platform", () => {
  it("[HCJN1] `joined` when given; else a `release` of null is a core that never started; a list without either says joined", () => {
    const base = { url: "https://c.pryv.example.com/", hosting: null };
    const cores = parseCores({
      cores: [
        { ...base, id: "closed", available: false, joined: true, closed: true },
        { ...base, id: "pre", available: false, joined: false },
        { ...base, id: "old-pre", available: false, release: null },
        { ...base, id: "old-closed", available: false, release: "2.0.0-rc.90" },
        { ...base, id: "older", available: false },
      ],
    });
    expect(cores.map((c) => [c.id, c.available, c.joined])).toEqual([
      ["closed", false, true],
      ["pre", false, false],
      ["old-pre", false, false],
      ["old-closed", false, true],
      ["older", false, true],
    ]);
  });
});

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
const HOME = "https://alice.pryv.example.com/";
const ACCOUNT = { username: "alice", apiEndpoint: HOME, token: "personal-1" };
const META = { meta: { apiVersion: "2.0.0", serverTime: 1 } };

/** `system.adminSession.create` as the core answers it (times in ms). */
const CREATED = {
  adminSession: {
    token: "adm-1",
    expiresAt: 1_800_003_600_000,
    userId: "u1",
    homeCore: "core-a",
    mfaAt: 1_800_000_000_000,
    stepUpFresh: true,
    permissions: ["cores:read", "users:read"],
  },
  ...META,
};

function session(partial: Partial<AdminSession> = {}): AdminSession {
  return {
    token: "adm-1",
    expiresAt: 0,
    userId: "u1",
    homeCore: "core-a",
    mfaAt: null,
    stepUpFresh: false,
    permissions: [],
    homeCoreUrl: HOME,
    ...partial,
  };
}

describe("[HTTP] portal API over HTTP", () => {
  it("[HTTP1] unauthenticated boot calls on the API root, never with cookies", async () => {
    const setup = { state: "pending", codePending: true, codeExpiresAt: 5, mfaRequired: true };
    const { impl, calls } = fakeFetch({
      [`GET ${ROOT}system/setup/status`]: { body: { setup: { ...setup, setupPageUrl: `${ROOT}system/setup/`, portalUrl: null }, ...META } },
      [`GET ${ROOT}system/portal/settings`]: { body: { contract: 1, spaces: ["admin"], modules: { disabled: ["x"], order: [] }, ...META } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    expect(await api.setupStatus()).toEqual(setup);
    expect(await api.portalSettings()).toMatchObject({ contract: 1, spaces: ["admin"], modules: { disabled: ["x"], order: [] } });
    expect(calls.every((c) => c.credentials === "omit")).toBe(true);
  });

  it("[HTTP1b] a core without portal settings (404): contract 1, both spaces, nothing switched off", async () => {
    const { impl } = fakeFetch({});
    expect(await new HttpPortalApi(ROOT, impl).portalSettings()).toEqual({
      contract: 1,
      spaces: ["admin", "developer"],
      modules: { disabled: [], order: [] },
    });
    const failing = fakeFetch({ [`GET ${ROOT}system/portal/settings`]: { status: 500, body: { error: { id: "unexpected-error", message: "x" } } } });
    await expect(new HttpPortalApi(ROOT, failing.impl).portalSettings()).rejects.toMatchObject({ status: 500 });
  });

  it("[HTTP1c] the account app: the service info's `account`, https only, normalised; null otherwise, never a throw", async () => {
    const info = (account: unknown) => fakeFetch({ [`GET ${ROOT}service/info`]: { body: { api: "https://{username}.pryv.example.com/", account } } });
    expect(await new HttpPortalApi(ROOT, info("https://account.pryv.example.com").impl).accountAppUrl()).toBe("https://account.pryv.example.com/");
    expect(await new HttpPortalApi(ROOT, info("https://example.github.io/app/?x=1#y").impl).accountAppUrl()).toBe("https://example.github.io/app/");
    for (const bad of [undefined, "", 42, "http://account.pryv.example.com/", "javascript:alert(1)", "/account/", "https://u:p@account.pryv.example.com/"]) {
      expect(await new HttpPortalApi(ROOT, info(bad).impl).accountAppUrl()).toBeNull();
    }
    // The service info cannot be read: null, no throw.
    expect(await new HttpPortalApi(ROOT, fakeFetch({}).impl).accountAppUrl()).toBeNull();
  });

  it("[HTTP2] sign-in on the account's endpoint, then the second factor", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      "POST https://alice.pryv.example.com/auth/login": { body: { mfaToken: "m-1" } },
      "POST https://alice.pryv.example.com/mfa/verify": { body: { token: "personal-1" } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const result = await api.login("alice", "secret-for-test");
    expect(result).toEqual({ kind: "mfa-required", username: "alice", apiEndpoint: HOME, mfaToken: "m-1" });
    expect(calls[1].body).toEqual({ username: "alice", password: "secret-for-test", appId: PORTAL_APP_ID });
    if (result.kind !== "mfa-required") throw new Error("unreachable");
    const account = await api.verifyMfa(result, "123456");
    expect(account.token).toBe("personal-1");
    expect(calls[2].headers.authorization).toBe("m-1");
    expect(calls[2].body).toEqual({ code: "123456" });
  });

  it("[HTTP3] admin session on the home core, then admin calls with AdminSession; answers mapped", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      [`POST ${HOME}system/admin/session`]: { status: 201, body: CREATED },
      [`GET ${HOME}system/admin/cores`]: {
        body: {
          cores: [
            { id: "core-a", url: "https://core-a.pryv.example.com", hosting: "eu", available: true, userCount: 3 },
            { id: "core-b", url: "https://core-b.pryv.example.com/", hosting: null, available: false, userCount: 0 },
          ],
          ...META,
        },
      },
      "GET https://core-a.pryv.example.com/system/admin/portal/context": {
        body: {
          portalContext: {
            core: { id: "core-a", url: "https://core-a.pryv.example.com" },
            setup: { state: "ready" },
            subject: { kind: "session", userId: "u1", permissions: ["cores:read", "users:read"] },
            capabilities: ["users", "cores"],
            portal: { url: null, setupPageUrl: null },
            adminSession: { ttlMinutes: 60, stepUpMinutes: 5, mfaRequired: false },
          },
          ...META,
        },
      },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const opened = await api.openAdminSession(ACCOUNT);
    expect(opened).toEqual({ ...CREATED.adminSession, homeCoreUrl: HOME });
    expect(calls[1].headers.authorization).toBe("personal-1");
    expect(calls[1].body).toEqual({ username: "alice" });
    const cores = await api.listCores(ACCOUNT, opened);
    expect(cores).toEqual([
      { id: "core-a", url: "https://core-a.pryv.example.com/", hosting: "eu", available: true, joined: true },
      { id: "core-b", url: "https://core-b.pryv.example.com/", hosting: null, available: false, joined: true },
    ]);
    expect(await api.portalContext(opened, cores[0])).toEqual({
      coreId: "core-a",
      hosting: "eu",
      setup: "ready",
      capabilities: ["users", "cores"],
      lockdown: {},
      lockdownKeys: [],
      refusedPermissions: [],
      permissions: ["cores:read", "users:read"],
      denied: [],
      localPolicy: null,
    });
    expect(calls[2].headers.authorization).toBe("AdminSession adm-1");
    expect(calls[3].headers.authorization).toBe("AdminSession adm-1");
  });

  it("[HTTP4] errors carry the status, the Pryv error id and data; step-up and MFA refusals are recognised", async () => {
    const stepUp = { error: { id: "forbidden", message: "This act needs a recent second factor", data: { stepUp: true } }, ...META };
    const { impl } = fakeFetch({ "DELETE https://core-a.pryv.example.com/system/admin/roles/u2": { status: 403, body: stepUp } });
    const api = new HttpPortalApi(ROOT, impl);
    const core = { id: "core-a", url: "https://core-a.pryv.example.com/", hosting: null, available: true };
    const err = await api.adminCall(session(), core, "admin/roles/u2", { method: "DELETE" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, id: "forbidden", data: { stepUp: true } });
    expect((err as ApiError).stepUpRequired).toBe(true);
    expect((err as ApiError).mfaRequired).toBe(false);
    expect(new ApiError(403, "forbidden", "m", { mfaRequired: true }).mfaRequired).toBe(true);
    expect(new ApiError(403, "forbidden", "m").stepUpRequired).toBe(false);
    expect(new ApiError(404, "unknown-resource", "m", { stepUp: true }).stepUpRequired).toBe(false);
  });

  it("[HTTP5] a module cannot aim a call outside the API: absolute URLs and .. are refused", async () => {
    const { impl, calls } = fakeFetch({});
    const api = new HttpPortalApi(ROOT, impl);
    const account = { username: "a", apiEndpoint: "https://a.example.com/", token: "t" };
    const paths = [
      "https://evil.example.org/x",
      "//evil.example.org/x",
      "/system/x",
      "../other/x",
      "events/../../x",
      "%2e%2e/other/x",
      "events/%2E%2E/%2e%2e/x",
      "..%2fother",
      "..\\other\\x",
      "events\\..\\..\\x",
      "./x",
    ];
    for (const path of paths) {
      expect(() => api.accountCall(account, path), path).toThrow(/not a relative API path/);
    }
    expect(calls).toHaveLength(0);
    // Encoded characters in the query string are the module's business.
    const ok = fakeFetch({ "GET https://a.example.com/events?streams=a%2Fb": { body: { events: [] } } });
    await new HttpPortalApi(ROOT, ok.impl).accountCall(account, "events?streams=a%2Fb");
    expect(ok.calls[0].url).toBe("https://a.example.com/events?streams=a%2Fb");
  });

  it("[HTTP5b] the admin token only goes to the platform's hosts", async () => {
    const { impl, calls } = fakeFetch({
      [`GET ${HOME}system/admin/cores`]: {
        body: {
          cores: [
            { id: "core-a", url: "https://core-a.pryv.example.com/", hosting: null, available: true },
            { id: "core-x", url: "https://core-x.attacker.example.org/", hosting: null, available: true },
            { id: "core-h", url: "http://core-h.pryv.example.com/", hosting: null, available: true },
          ],
        },
      },
    });
    const api = new HttpPortalApi(ROOT, impl);
    expect((await api.listCores(ACCOUNT, session())).map((c) => c.id)).toEqual(["core-a"]);
    const foreign = { id: "core-x", url: "https://core-x.attacker.example.org/", hosting: null, available: true };
    await expect(api.adminCall(session(), foreign, "admin/users")).rejects.toMatchObject({ id: "foreign-core" });
    expect(calls).toHaveLength(1);
  });

  it("[HTTP5c] sign-out ends the personal session on the account's endpoint", async () => {
    const { impl, calls } = fakeFetch({ [`POST ${HOME}auth/logout`]: { body: {} } });
    await new HttpPortalApi(ROOT, impl).logout(ACCOUNT);
    expect(calls).toMatchObject([{ method: "POST", url: `${HOME}auth/logout`, headers: { authorization: "personal-1" } }]);
  });

  it("[HTTP6] an unreachable platform is an ApiError with id unreachable", async () => {
    const impl = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const err = await new HttpPortalApi(ROOT, impl).setupStatus().catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "ApiError", id: "unreachable", status: 0 });
  });

  it("[HTTP7] renewal and step-up send the personal token in the body, on the home core", async () => {
    const { impl, calls } = fakeFetch({
      [`POST ${HOME}system/admin/session/renew`]: { body: { adminSession: { expiresAt: 2_000_000, mfaAt: null }, ...META } },
      [`POST ${HOME}system/admin/session/step-up`]: { body: { adminSession: { expiresAt: 3_000_000, mfaAt: 2_500_000 }, ...META } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const renewed = await api.renewAdminSession(ACCOUNT, session({ expiresAt: 1 }));
    expect(renewed).toMatchObject({ token: "adm-1", expiresAt: 2_000_000, mfaAt: null, stepUpFresh: false });
    const stepped = await api.renewAdminSession(ACCOUNT, renewed, { stepUp: true });
    expect(stepped).toMatchObject({ expiresAt: 3_000_000, mfaAt: 2_500_000, stepUpFresh: true });
    for (const c of calls) {
      expect(c.headers.authorization).toBe("AdminSession adm-1");
      expect(c.body).toEqual({ personalToken: "personal-1" });
    }
  });

  it("[HTTP8] admin MFA required: the refusal reaches the shell as mfaRequired", async () => {
    const { impl } = fakeFetch({
      ...SERVICE_INFO,
      [`POST ${HOME}system/admin/session`]: {
        status: 403,
        body: { error: { id: "forbidden", message: "Administrators sign in with their second factor", data: { mfaRequired: true } } },
      },
    });
    const err = await new HttpPortalApi(ROOT, impl).openAdminSession(ACCOUNT).catch((e: unknown) => e);
    expect((err as ApiError).mfaRequired).toBe(true);
  });

  it("[HTTP9] a core that is not the account's home core names it: one retry there", async () => {
    const root = "https://core.example.com/";
    const redirect = {
      status: 400,
      body: { error: { id: "invalid-operation", message: "home core", data: { homeCoreUrl: "https://core-b.example.com/" } } },
    };
    const { impl, calls } = fakeFetch({
      [`GET ${root}service/info`]: { body: { api: "https://core.example.com/{username}/" } },
      [`POST ${root}system/admin/session`]: redirect,
      "POST https://core-b.example.com/system/admin/session": { status: 201, body: CREATED },
    });
    const account = { username: "alice", apiEndpoint: "https://core.example.com/alice/", token: "personal-1" };
    const opened = await new HttpPortalApi(root, impl).openAdminSession(account);
    expect(opened.homeCoreUrl).toBe("https://core-b.example.com/");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${root}service/info`,
      `POST ${root}system/admin/session`,
      "POST https://core-b.example.com/system/admin/session",
    ]);
    // Never to another scheme, never twice.
    const loop = fakeFetch({
      [`GET ${root}service/info`]: { body: { api: "https://core.example.com/{username}/" } },
      [`POST ${root}system/admin/session`]: { status: 400, body: { error: { id: "invalid-operation", message: "x", data: { homeCoreUrl: "http://core-b.example.com/" } } } },
    });
    await expect(new HttpPortalApi(root, loop.impl).openAdminSession(account)).rejects.toMatchObject({ id: "invalid-operation" });
    expect(loop.calls).toHaveLength(2);
    // Never outside the platform's hosts.
    const away = fakeFetch({
      [`GET ${root}service/info`]: { body: { api: "https://core.example.com/{username}/" } },
      [`POST ${root}system/admin/session`]: {
        status: 400,
        body: { error: { id: "invalid-operation", message: "x", data: { homeCoreUrl: "https://core-b.attacker.example.org/" } } },
      },
    });
    await expect(new HttpPortalApi(root, away.impl).openAdminSession(account)).rejects.toMatchObject({ id: "invalid-operation" });
    expect(away.calls).toHaveLength(2);
  });

  it("[HTTP18] a core without DNS answers the service info at reg/service/info only: the sign-in finds the account there", async () => {
    const root = "https://core.example.com/";
    const { impl, calls } = fakeFetch({
      // `service/info` is not answered (404 unknown-resource: an account named "service").
      [`GET ${root}reg/service/info`]: { body: { api: "https://core.example.com/{username}/" } },
      [`POST https://core.example.com/alice/auth/login`]: { body: { token: "personal-1", ...META } },
    });
    const result = await new HttpPortalApi(root, impl).login("alice", "pw");
    expect(result).toMatchObject({ kind: "signed-in", account: { apiEndpoint: "https://core.example.com/alice/" } });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${root}service/info`,
      `GET ${root}reg/service/info`,
      "POST https://core.example.com/alice/auth/login",
    ]);
    // Another refusal of `service/info` is not retried elsewhere.
    const down = fakeFetch({ [`GET ${root}service/info`]: { status: 503, body: { error: { id: "api-unavailable", message: "x" } } } });
    await expect(new HttpPortalApi(root, down.impl).login("alice", "pw")).rejects.toMatchObject({ status: 503 });
    expect(down.calls).toHaveLength(1);
  });

  it("[HTTP10] without cores:read (404 on the list) a live session works on its home core only", async () => {
    const { impl } = fakeFetch({ [`GET ${HOME}system/admin/session`]: { body: { adminSession: { userId: "u1" }, ...META } } });
    expect(await new HttpPortalApi(ROOT, impl).listCores(ACCOUNT, session())).toEqual([
      { id: "core-a", url: HOME, hosting: null, available: true },
    ]);
    const ended = fakeFetch({});
    await expect(new HttpPortalApi(ROOT, ended.impl).listCores(ACCOUNT, session())).rejects.toMatchObject({ status: 404 });
  });

  it("[HTTP12] a core's lockdown, local policy and denied permissions, as the core sends them", async () => {
    const core = { id: "core-a", url: "https://core-a.pryv.example.com/", hosting: "eu", available: true };
    const { impl } = fakeFetch({
      "GET https://core-a.pryv.example.com/system/admin/portal/context": {
        body: {
          portalContext: {
            core: { id: "core-a", url: core.url },
            setup: { state: "ready" },
            subject: {
              kind: "session",
              userId: "u1",
              permissions: ["config:read"],
              denied: [
                { permission: "config:write", reason: "local-policy" },
                { permission: "dns:write", reason: "scope" },
                { permission: "x", reason: "other" },
              ],
            },
            capabilities: ["config", "dns"],
            lockdown: { capabilities: { dns: "readonly", mail: "hidden", users: "editable" }, platformConfig: { readonly: ["service.name"] }, permissions: { refused: ["dns:zone"] } },
            localPolicy: { acceptReplicatedGrants: true, requireLocalScope: ["config:write"], localRoles: [] },
          },
          ...META,
        },
      },
    });
    const ctx = await new HttpPortalApi(ROOT, impl).portalContext(session(), core);
    expect(ctx.lockdown).toEqual({ dns: "readonly", mail: "hidden" });
    expect(ctx.lockdownKeys).toEqual(["service.name"]);
    expect(ctx.refusedPermissions).toEqual(["dns:zone"]);
    expect(ctx.denied).toEqual([
      { permission: "config:write", reason: "local-policy" },
      { permission: "dns:write", reason: "scope" },
    ]);
    expect(ctx.localPolicy).toEqual({ acceptReplicatedGrants: true, requireLocalScope: ["config:write"], localRoles: [] });
  });

  it("[HTTP13] claim a code on the home core with the personal token; read the session's grants", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      [`POST ${HOME}system/admin/roles/claim`]: {
        body: { role: { userId: "u1", grants: [{ role: "viewer", scope: "platform", grantedAt: 1, grantedBy: "u0", via: "claim-code" }], updatedAt: 1 } },
      },
      [`GET ${HOME}system/admin/session`]: {
        body: {
          adminSession: {
            userId: "u1",
            homeCore: "core-a",
            mfaAt: null,
            createdAt: 5,
            expiresAt: 10,
            stepUpFresh: false,
            permissions: ["cores:read"],
            denied: [],
            grants: [{ role: "viewer", scope: "platform", grantedAt: 1, grantedBy: "u0", via: "claim-code", scopeState: "known" }],
          },
        },
      },
    });
    const api = new HttpPortalApi(ROOT, impl);
    expect(await api.claimRole(ACCOUNT, "ABCD-EFGH")).toEqual({
      grants: [{ role: "viewer", scope: "platform", grantedAt: 1, grantedBy: "u0", via: "claim-code", expiresAt: null, scopeState: null }],
    });
    expect(calls[1].headers.authorization).toBe("personal-1");
    expect(calls[1].body).toEqual({ username: "alice", code: "ABCD-EFGH" });
    const info = await api.sessionInfo(session(), { id: "core-a", url: HOME, hosting: null, available: true });
    expect(info).toMatchObject({ userId: "u1", expiresAt: 10, stepUpFresh: false, permissions: ["cores:read"], localPolicy: null });
    expect(info.grants[0].scopeState).toBe("known");
    expect(calls[2].headers.authorization).toBe("AdminSession adm-1");
  });

  it("[HTTP14] setup session: redeemed on the API root, then SetupSession calls; first-admin sends the personal token in the body", async () => {
    const { impl, calls } = fakeFetch({
      [`POST ${ROOT}system/setup/session`]: { status: 201, body: { setupSession: { token: "set-1", expiresAt: 99 } } },
      [`GET ${ROOT}system/setup/checks`]: { body: { checks: [] } },
      [`POST ${ROOT}system/setup/first-admin`]: { body: { role: { userId: "u1", grants: [] } } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const setup = await api.openSetupSession("SETUP-CODE");
    expect(setup).toEqual({ token: "set-1", expiresAt: 99 });
    expect(calls[0].body).toEqual({ code: "SETUP-CODE" });
    expect(calls[0].headers.authorization).toBeUndefined();
    await api.setupCall(setup, "setup/checks");
    expect(calls[1].headers.authorization).toBe("SetupSession set-1");
    await api.setupFirstAdmin(setup, ACCOUNT);
    expect(calls[2].headers.authorization).toBe("SetupSession set-1");
    expect(calls[2].body).toEqual({ username: "alice", personalToken: "personal-1" });
    expect(() => api.setupCall(setup, "../admin/cores")).toThrow(/not a relative API path/);
  });

  it("[HTTP18] an account created during setup: POST <root>users with the setup session; the answer's endpoint (with its token) is not kept", async () => {
    const { impl, calls } = fakeFetch({
      [`POST ${ROOT}users`]: { status: 201, body: { username: "alice", apiEndpoint: "https://reg-token-1@alice.pryv.example.com/" } },
    });
    const api = new HttpPortalApi(ROOT, impl);
    const created = await api.setupRegister({ token: "set-1", expiresAt: null }, { username: "alice", email: "alice@example.com", password: "pw-1" });
    expect(created).toEqual({ username: "alice" });
    expect(calls[0].headers.authorization).toBe("SetupSession set-1");
    expect(calls[0].body).toEqual({ appId: PORTAL_APP_ID, username: "alice", password: "pw-1", email: "alice@example.com", language: "en" });
    // A refusal is the core's error.
    const refused = new HttpPortalApi(ROOT, fakeFetch({ [`POST ${ROOT}users`]: { status: 403, body: { error: { id: "forbidden", message: "Registration opens once the platform setup is finished." } } } }).impl);
    await expect(refused.setupRegister({ token: "x", expiresAt: null }, { username: "alice", email: "a@b.c", password: "p" })).rejects.toMatchObject({ status: 403, id: "forbidden" });
  });

  it("[HTTP11] an answer without the expected object is an invalid-answer error", async () => {
    const { impl } = fakeFetch({ ...SERVICE_INFO, [`POST ${HOME}system/admin/session`]: { body: { token: "old-shape", expires: 1 } } });
    await expect(new HttpPortalApi(ROOT, impl).openAdminSession(ACCOUNT)).rejects.toMatchObject({ id: "invalid-answer" });
  });

  it("[HTTP16] redirects are not followed by default; a redirect answer is the error `redirected`", async () => {
    const seen: RequestInit[] = [];
    const impl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(init);
      if (init.redirect === "manual") {
        // What a browser gives for a redirect read with `redirect: "manual"`.
        const r = new Response(null, { status: 200 });
        Object.defineProperty(r, "type", { value: "opaqueredirect" });
        Object.defineProperty(r, "status", { value: 0 });
        Object.defineProperty(r, "ok", { value: false });
        return r;
      }
      return new Response(JSON.stringify({ followed: true }), { status: 200 });
    }) as typeof fetch;
    const api = new HttpPortalApi(ROOT, impl);
    const core = { id: "core-a", url: "https://core-a.pryv.example.com/", hosting: null, available: true };
    const err = await api.adminCall(session(), core, "admin/ext-id/release", { method: "POST", body: "{}" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "ApiError", status: 0, id: "redirected" });
    await expect(api.setupStatus()).rejects.toMatchObject({ id: "redirected" });
    expect(seen.every((i) => i.redirect === "manual")).toBe(true);
    // A call that sets `redirect` itself keeps it.
    expect(await api.adminCall(session(), core, "admin/x", { redirect: "follow" })).toEqual({ followed: true });
    expect(seen.at(-1)?.redirect).toBe("follow");
    // A 3xx read as such (a non-browser fetch) is the same error.
    const raw = fakeFetch({ [`GET ${ROOT}service/info`]: { status: 307, body: { server: "https://core-b.pryv.example.com/" } } });
    await expect(new HttpPortalApi(ROOT, raw.impl).login("alice", "x")).rejects.toMatchObject({ status: 0, id: "redirected" });
  });

  it("[HTTP17] an empty text/plain answer is an empty text", async () => {
    const core = { id: "core-a", url: HOME, hosting: null, available: true };
    const impl = (async () => new Response("", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } })) as typeof fetch;
    expect(await new HttpPortalApi(ROOT, impl).adminCall(session(), core, "admin/mail/templates/welcome-email/en/subject")).toBe("");
  });

  it("[HTTP15] a text/plain answer is given as its text; an error whose `error` is a string keeps it as the message", async () => {
    const core = { id: "core-a", url: HOME, hosting: null, available: true };
    const impl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("templates/welcome-email/en/subject")) {
        return new Response('"looks like JSON"', { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      return new Response(JSON.stringify({ ok: false, error: "this core is not the certificate renewer" }), { status: 400 });
    }) as typeof fetch;
    const api = new HttpPortalApi(ROOT, impl);
    expect(await api.adminCall(session(), core, "admin/mail/templates/welcome-email/en/subject")).toBe('"looks like JSON"');
    await expect(api.adminCall(session(), core, "admin/certs/force-renew", { method: "POST" })).rejects.toMatchObject({
      status: 400,
      id: null,
      message: "this core is not the certificate renewer",
    });
  });
});

describe("[HDLG] acting for a publisher account over HTTP", () => {
  const LIST = `GET ${HOME}delegations/controlled`;
  const TOKEN = `POST ${HOME}delegations/controlled/acme%20co/token`;
  const DELEGATE_TOKEN = "dlg-tok-7f3a9";

  it("[HDLG1] the accounts to act for: GET delegations/controlled with the personal token, active rows only; a 404 means none", async () => {
    const rows = {
      controlled: [
        { relId: "r1", controlled: { username: "acme", hostSlug: "pryv-example" }, status: "active", origin: "attached", requestedAt: 1, activatedAt: 2 },
        { relId: "r2", controlled: { username: "old", hostSlug: "pryv-example" }, status: "stale" },
      ],
      ...META,
    };
    const { impl, calls } = fakeFetch({ [LIST]: { body: rows } });
    expect(await new HttpPortalApi(ROOT, impl).listControlled(ACCOUNT)).toEqual([{ relId: "r1", username: "acme", hostSlug: "pryv-example" }]);
    expect(calls[0]).toMatchObject({ url: `${HOME}delegations/controlled`, method: "GET", credentials: "omit" });
    expect(calls[0].headers.authorization).toBe("personal-1");
    // Delegation switched off, or an older core: no switcher.
    expect(await new HttpPortalApi(ROOT, fakeFetch({}).impl).listControlled(ACCOUNT)).toEqual([]);
    const failing = fakeFetch({ [LIST]: { status: 500, body: { error: { id: "unexpected-error", message: "x" } } } });
    await expect(new HttpPortalApi(ROOT, failing.impl).listControlled(ACCOUNT)).rejects.toMatchObject({ status: 500 });
  });

  it("[HDLG2] a delegate token: POST .../controlled/<username>/token; the endpoint's user-info dropped, the token from the token field only", async () => {
    const { impl, calls } = fakeFetch({
      [TOKEN]: { body: { token: DELEGATE_TOKEN, apiEndpoint: `https://${DELEGATE_TOKEN}@acme.pryv.example.com/`, ...META } },
    });
    const creds = await new HttpPortalApi(ROOT, impl).delegateToken(ACCOUNT, "acme co");
    expect(creds).toEqual({ token: DELEGATE_TOKEN, apiEndpoint: "https://acme.pryv.example.com/" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", credentials: "omit" });
    expect(calls[0].headers.authorization).toBe("personal-1");
    // An endpoint without user-info (the other shape a core may answer) is taken as it is.
    const plain = fakeFetch({ [TOKEN]: { body: { token: DELEGATE_TOKEN, apiEndpoint: "https://acme.pryv.example.com" } } });
    expect(await new HttpPortalApi(ROOT, plain.impl).delegateToken(ACCOUNT, "acme co")).toEqual({ token: DELEGATE_TOKEN, apiEndpoint: "https://acme.pryv.example.com/" });
    // A token only in the endpoint is not a token.
    const noToken = fakeFetch({ [TOKEN]: { body: { apiEndpoint: `https://${DELEGATE_TOKEN}@acme.pryv.example.com/` } } });
    const err = await new HttpPortalApi(ROOT, noToken.impl).delegateToken(ACCOUNT, "acme co").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 0, id: "invalid-answer" });
    expect(JSON.stringify(err) + String((err as Error).message)).not.toContain(DELEGATE_TOKEN);
  });

  it("[HDLG3] a token answer naming an endpoint outside the platform is refused before any call to it; the error carries nothing of the answer", async () => {
    const { impl, calls } = fakeFetch({
      [TOKEN]: { body: { token: DELEGATE_TOKEN, apiEndpoint: `https://${DELEGATE_TOKEN}@acme.attacker.example/` } },
    });
    const err = await new HttpPortalApi(ROOT, impl).delegateToken(ACCOUNT, "acme co").catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "ApiError", status: 0, id: "foreign-endpoint" });
    expect(`${(err as Error).message} ${JSON.stringify((err as ApiError).data)}`).not.toContain(DELEGATE_TOKEN);
    expect(`${(err as Error).message}`).not.toContain("attacker");
    expect(calls.map((c) => c.url)).toEqual([`${HOME}delegations/controlled/acme%20co/token`]);
  });

  it("[HDLG5] a path with whitespace or a control character is refused before any request (the URL parser would drop or trim it)", () => {
    const { impl, calls } = fakeFetch({});
    const api = new HttpPortalApi(ROOT, impl);
    for (const path of ["oauth-apps/.\t.", "oauth-apps/.. ", "events/.\n.", "oauth-apps/.\t./submit", " events", "events?x=\ty"]) {
      expect(() => api.accountCall(ACCOUNT, path), JSON.stringify(path)).toThrow(/not a relative API path/);
    }
    const core = { id: "core-a", url: HOME, hosting: null, available: true };
    expect(() => api.adminCall(session(), core, "admin/.\t./x")).toThrow(/not a relative API path/);
    expect(calls).toEqual([]);
  });

  it("[HDLG4] the core's refusals come back as they are: 404 not found, 410 not active, 503 delivery failed", async () => {
    for (const [status, id] of [
      [404, "delegation-not-found"],
      [410, "delegation-not-active"],
      [503, "delegation-delivery-failed"],
    ] as const) {
      const { impl } = fakeFetch({ [TOKEN]: { status, body: { error: { id, message: "refused" } } } });
      await expect(new HttpPortalApi(ROOT, impl).delegateToken(ACCOUNT, "acme co")).rejects.toMatchObject({ status, id });
    }
  });
});
