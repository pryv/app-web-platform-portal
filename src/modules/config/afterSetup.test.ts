import { describe, expect, it } from "vitest";
import { ApiError, setupCheckStatus, type AfterSetupReader } from "../../contract";
import { identityStatus, mailStatus, signInStatus, signInSuggestion, takeOverLines, takeOverStatus, thisCoreStatus } from "./afterSetup";

const CORE = { id: "core-a", url: "https://core-a.example.org/", hosting: null, available: true };

/** A reader answering `answers` by path; a path it does not know answers 404, as a core without the route. */
function reader(answers: Record<string, unknown>): AfterSetupReader & { asked: string[] } {
  const asked: string[] = [];
  return {
    core: CORE,
    asked,
    get<T>(path: string): Promise<T> {
      asked.push(path);
      return path in answers ? Promise.resolve(answers[path] as T) : Promise.reject(new ApiError(404, "unknown-resource", "Unknown resource"));
    },
  };
}

const entry = (key: string, effective: unknown, more: Record<string, unknown> = {}) => ({ key, effective, source: "local", appliesAt: "live", sensitive: false, capability: "config", locked: false, ...more });
const checks = (...list: Array<[string, string, string?]>) => ({ checks: list.map(([id, status, detail]) => ({ id, status, title: id, detail })) });

describe("[ASST] after-setup states of the Platform configuration entries", () => {
  it("[ASST1] setup checks: the worst of the given checks, the core's words of each not ok; none answered: no state", async () => {
    const r = reader({ "setup/checks": checks(["certificates", "ok", "Valid."], ["certificates-key", "warn", "The at-rest key is weak."], ["portal", "info", "Configured."]) });
    expect(await setupCheckStatus(r, ["certificates", "certificates-key"])).toEqual({ state: "todo", detailText: "The at-rest key is weak." });
    expect(await setupCheckStatus(r, ["portal"])).toEqual({ state: "review", detailText: "Configured." });
    expect(await setupCheckStatus(r, ["certificates"])).toEqual({ state: "done" });
    expect(await setupCheckStatus(r, ["sign-in-pages"])).toBeNull();
    expect(await setupCheckStatus(reader({ "setup/checks": checks(["x", "blocking", "Stop."]) }), ["x"])).toEqual({ state: "todo", detailText: "Stop." });
  });

  it("[ASST2] sign-in pages: the check sign-in-pages (warn to do, info review, ok done), with the auth UI's values while not done", async () => {
    const list = { rev: 1, entries: [entry("auth.passwordResetPageURL", "https://account.example.org/reset-password")], coresBehind: [] };
    const warn = await signInStatus(reader({ "setup/checks": checks(["sign-in-pages", "warn", "access.defaultAuthUrl is not set."]), "admin/platform-config": list }));
    expect(warn).toEqual({
      state: "todo",
      detailText: "access.defaultAuthUrl is not set.",
      detail: "config:afterSetup.signin.suggest",
      detailParams: { auth: "https://account.example.org/auth", consent: "https://account.example.org/oauth2-authorize", account: "https://account.example.org" },
    });
    const info = await signInStatus(reader({ "setup/checks": checks(["sign-in-pages", "info", "service.account is not set."]) }));
    // The list is not readable: the check's state alone.
    expect(info).toEqual({ state: "review", detailText: "service.account is not set." });
    const ok = reader({ "setup/checks": checks(["sign-in-pages", "ok", "All set."]), "admin/platform-config": list });
    expect(await signInStatus(ok)).toEqual({ state: "done" });
    expect(ok.asked).toEqual(["setup/checks"]);
    // A core of an earlier release has no such check: no state.
    expect(await signInStatus(reader({ "setup/checks": checks(["portal", "info", "x"]) }))).toBeNull();
    await expect(signInStatus(reader({}))).rejects.toThrow();
  });

  it("[ASST3] the auth UI's base is the reset-password page without /reset-password, else no suggestion", () => {
    expect(signInSuggestion([entry("auth.passwordResetPageURL", "https://sw.example.org/access/reset-password")])?.auth).toBe("https://sw.example.org/access/auth");
    expect(signInSuggestion([entry("auth.passwordResetPageURL", "https://sw.example.org/reset.html")])).toBeNull();
    expect(signInSuggestion([entry("auth.passwordResetPageURL", "/reset-password")])).toBeNull();
    expect(signInSuggestion([])).toBeNull();
  });

  it("[ASST4] take over: the files' movable lines of a store key without a store value (secrets and merged keys left out)", async () => {
    const entries = [
      entry("service.name", "Example"),
      entry("service.home", "https://example.org", { value: "https://example.org", source: "platform-db" }),
      entry("auth.trustedApps", "*@https://*.example.org"),
      entry("services.email.smtp.auth", null, { secret: true }),
      entry("hostedSites", {}),
    ];
    const files = {
      "service.name": { status: "movable" },
      "service.home": { status: "movable" },
      "auth.trustedApps": { status: "movable" },
      "services.email.smtp.auth": { status: "movable" },
      hostedSites: { status: "movable" },
      "core.id": { status: "floor" },
      "cluster.apiWorkers": { status: "movable" },
      "service.support": { status: "removable" },
    };
    expect(takeOverLines(files, entries as never)).toEqual(["auth.trustedApps", "service.name"]);
    expect(takeOverLines(undefined, entries as never)).toBeNull();
    const list = { rev: 1, entries, coresBehind: [] };
    expect(await takeOverStatus(reader({ "admin/config/effective": { files }, "admin/platform-config": list }))).toEqual({
      state: "todo",
      detail: "config:afterSetup.takeOver.todo",
      detailParams: { count: 2, keys: "auth.trustedApps, service.name" },
    });
    expect(await takeOverStatus(reader({ "admin/config/effective": { files: { "core.id": { status: "floor" } } }, "admin/platform-config": list }))).toEqual({
      state: "done",
      detail: "config:afterSetup.takeOver.done",
    });
    // A core that does not report its files: no state.
    expect(await takeOverStatus(reader({ "admin/config/effective": { keys: {} }, "admin/platform-config": list }))).toBeNull();
  });

  it("[ASST5] identity: done once the store holds the assets, else optional; not listed: no state", async () => {
    const list = (more: Record<string, unknown>) => ({ "admin/platform-config": { rev: 1, entries: [entry("service.assets.definitions", "https://x/index.json", more)], coresBehind: [] } });
    expect(await identityStatus(reader(list({ value: "https://x/index.json", source: "platform-db" })))).toEqual({ state: "done" });
    expect((await identityStatus(reader(list({}))))?.state).toBe("optional");
    expect(await identityStatus(reader({ "admin/platform-config": { rev: 1, entries: [], coresBehind: [] } }))).toBeNull();
  });

  it("[ASST6] mail: off is optional; a mail server of this core and a sender address make it done; a core without the rows: no state", async () => {
    const answers = (platform: unknown[], here: unknown[]) =>
      reader({ "admin/platform-config": { rev: 1, entries: platform, coresBehind: [] }, "admin/core-config/core-a": { coreId: "core-a", rev: 1, entries: here } });
    const sender = entry("services.email.from.address", "noreply@example.org");
    expect((await mailStatus(answers([entry("services.email.enabled", false)], [])))?.state).toBe("optional");
    expect(await mailStatus(answers([sender], [entry("services.email.smtp.host", "smtp.example.org")]))).toEqual({ state: "done" });
    expect(await mailStatus(answers([sender], [entry("services.email.smtp.host", null), entry("services.email.url", "https://mail.example.org")]))).toEqual({ state: "done" });
    expect(await mailStatus(answers([sender], [entry("services.email.smtp.host", null)]))).toEqual({
      state: "todo",
      detail: "config:afterSetup.mailDelivery.todo.server",
      detailParams: { core: "core-a" },
    });
    expect((await mailStatus(answers([entry("services.email.from.address", "")], [entry("services.email.smtp.host", "")])))?.detail).toBe("config:afterSetup.mailDelivery.todo.both");
    expect((await mailStatus(answers([entry("services.email.from.address", "")], [entry("services.email.smtp.host", "h")])))?.detail).toBe("config:afterSetup.mailDelivery.todo.sender");
    expect(await mailStatus(answers([sender], []))).toBeNull();
  });

  it("[ASST7] this core: optional on the defaults, done once a row of this core sets one of its settings", async () => {
    const answers = (here: unknown[]) => reader({ "admin/core-config/core-a": { coreId: "core-a", rev: 1, entries: here } });
    expect((await thisCoreStatus(answers([entry("cluster.apiWorkers", 2)])))?.state).toBe("optional");
    expect(await thisCoreStatus(answers([entry("cluster.apiWorkers", 4, { source: "core-db", value: 4 }), entry("logs.file.level", "info")]))).toEqual({
      state: "done",
      detail: "config:afterSetup.thisCore.done",
      detailParams: { core: "core-a", keys: "cluster.apiWorkers" },
    });
    expect(await thisCoreStatus(answers([entry("caching.isActive", true)]))).toBeNull();
  });
});
