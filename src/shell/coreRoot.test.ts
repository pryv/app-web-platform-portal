import { describe, expect, it } from "vitest";
import { HttpPortalApi } from "./api/http";
import { coresOfHostings, findSystemRoot } from "./coreRoot";
import { resolvePlatform } from "./platform";

/** A fake fetch answering GETs by URL, recording every URL asked. */
function fakeFetch(answers: Record<string, { status?: number; body?: unknown; text?: string }>) {
  const asked: string[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    asked.push(`${init.method ?? "GET"} ${url}`);
    const a = answers[url];
    if (a == null) return new Response("<html>Not Found</html>", { status: 404 });
    return new Response(a.text ?? JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { impl, asked };
}

const loc = (url: string) => {
  const u = new URL(url);
  return { origin: u.origin, hostname: u.hostname, protocol: u.protocol };
};

const STATUS = { setup: { state: "ready", codePending: false, codeExpiresAt: null, mfaRequired: false } };
const hostings = (...cores: Array<{ core: string; available?: boolean }>) => ({
  regions: {
    europe: {
      zones: {
        ch: {
          hostings: Object.fromEntries(cores.map((c, i) => [`h${i}`, { available: c.available ?? true, availableCore: c.core }])),
        },
      },
    },
  },
});

const DNS = resolvePlatform(loc("https://admin.pryv.example.com/"), "/");

describe("[CORE] the core the portal sends /system/* to", () => {
  it("[CORE1] DNS topology: the portal's own origin when a core answers /system/* there", async () => {
    const { impl, asked } = fakeFetch({ "https://admin.pryv.example.com/system/setup/status": { body: STATUS } });
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", impl)).toBe("https://admin.pryv.example.com/");
    expect(asked).toEqual(["GET https://admin.pryv.example.com/system/setup/status"]);
    // An origin outside the platform's hosts (plain http) is not asked.
    const plain = fakeFetch({ "http://admin.pryv.example.com/system/setup/status": { body: STATUS } });
    expect(await findSystemRoot(DNS, "http://admin.pryv.example.com", plain.impl)).toBeNull();
    expect(plain.asked).toEqual(["GET https://reg.pryv.example.com/hostings"]);
  });

  it("[CORE2] DNS topology, the own origin is a hosted site (its 404, or a page): a core of the hostings, never reg.", async () => {
    const { impl, asked } = fakeFetch({
      "https://reg.pryv.example.com/hostings": {
        body: hostings({ core: "https://reg.pryv.example.com/" }, { core: "https://core-b.pryv.example.com/" }),
      },
      "https://core-b.pryv.example.com/system/setup/status": { body: STATUS },
    });
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", impl)).toBe("https://core-b.pryv.example.com/");
    expect(asked).toEqual([
      "GET https://admin.pryv.example.com/system/setup/status",
      "GET https://reg.pryv.example.com/hostings",
      "GET https://core-b.pryv.example.com/system/setup/status",
    ]);
    // A page answered with 200 (a development server's index.html) is not a core either.
    const page = fakeFetch({
      "https://admin.pryv.example.com/system/setup/status": { text: "<!doctype html><html></html>" },
      "https://reg.pryv.example.com/hostings": { body: hostings({ core: "https://core-b.pryv.example.com/" }) },
      "https://core-b.pryv.example.com/system/setup/status": { body: STATUS },
    });
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", page.impl)).toBe("https://core-b.pryv.example.com/");
  });

  it("[CORE3] the first core of the hostings that answers; none: no core (never the reg. API root)", async () => {
    const answers = {
      "https://reg.pryv.example.com/hostings": {
        body: hostings({ core: "https://core-a.pryv.example.com/" }, { core: "https://core-b.pryv.example.com/" }, { core: "https://core-c.pryv.example.com/", available: false }),
      },
      "https://core-b.pryv.example.com/system/setup/status": { body: STATUS },
      "https://core-c.pryv.example.com/system/setup/status": { body: STATUS },
    };
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", fakeFetch(answers).impl)).toBe("https://core-b.pryv.example.com/");
    const none = fakeFetch({ "https://reg.pryv.example.com/hostings": answers["https://reg.pryv.example.com/hostings"] });
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", none.impl)).toBeNull();
    expect(none.asked.some((u) => u.startsWith("GET https://reg.pryv.example.com/system/"))).toBe(false);
    const unreachable = (async () => {
      throw new TypeError("network error");
    }) as typeof fetch;
    expect(await findSystemRoot(DNS, "https://admin.pryv.example.com", unreachable)).toBeNull();
  });

  it("[CORE4] hostings: platform hosts only, https, no user-info, no reg./access./mfa. host", () => {
    const root = "https://reg.pryv.example.com/";
    expect(
      coresOfHostings(
        hostings(
          { core: "https://core-a.pryv.example.com" },
          { core: "https://core-a.pryv.example.com/" },
          { core: "https://reg.pryv.example.com/" },
          { core: "https://access.pryv.example.com/" },
          { core: "https://mfa.pryv.example.com/" },
          { core: "https://core.evil.example.org/" },
          { core: "http://core-d.pryv.example.com/" },
          { core: "https://u:p@core-e.pryv.example.com/" },
          { core: "" },
          { core: "https://core-f.pryv.example.com/" },
        ),
        root,
      ),
    ).toEqual(["https://core-a.pryv.example.com/", "https://core-f.pryv.example.com/"]);
    expect(coresOfHostings(null, root)).toEqual([]);
    expect(coresOfHostings({ regions: [] }, root)).toEqual([]);
  });

  it("[CORE5] an explicit platform.apiRoot wins, and dnsLess uses its API root: no probe", async () => {
    const { impl, asked } = fakeFetch({});
    const configured = resolvePlatform(loc("https://admin.pryv.example.com/"), "/", "https://core-a.pryv.example.com/");
    expect(await findSystemRoot(configured, "https://admin.pryv.example.com", impl)).toBe("https://core-a.pryv.example.com/");
    const dnsLess = resolvePlatform(loc("https://core.example.com/admin/"), "/admin/");
    expect(await findSystemRoot(dnsLess, "https://core.example.com", impl)).toBe("https://core.example.com/");
    expect(asked).toEqual([]);
  });

  it("[CORE6] /system/* goes to the core found, service info and registration stay on the API root", async () => {
    const calls: string[] = [];
    const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push(`${init.method ?? "GET"} ${String(input)}`);
      const url = String(input);
      if (url.endsWith("system/setup/status")) return new Response(JSON.stringify(STATUS));
      if (url.endsWith("system/setup/session")) return new Response(JSON.stringify({ setupSession: { token: "s", expiresAt: 9 } }));
      if (url.endsWith("system/portal/settings")) return new Response(JSON.stringify({ contract: 1 }));
      if (url.endsWith("/users")) return new Response(JSON.stringify({ username: "alice" }), { status: 201 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const api = new HttpPortalApi("https://reg.pryv.example.com/", impl, { systemRoot: "https://core-b.pryv.example.com/" });
    await api.setupStatus();
    await api.portalSettings();
    await api.setupRegister({ token: "s", expiresAt: 9 }, { username: "alice", password: "pw", email: "a@x.example" });
    expect(calls).toEqual([
      "GET https://core-b.pryv.example.com/system/setup/status",
      "GET https://core-b.pryv.example.com/system/portal/settings",
      "POST https://reg.pryv.example.com/users",
    ]);
  });

  it("[CORE7] no core found: /system/* calls fail before any request", async () => {
    const calls: string[] = [];
    const impl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response("{}");
    }) as typeof fetch;
    const api = new HttpPortalApi("https://reg.pryv.example.com/", impl, { systemRoot: null });
    await expect(api.setupStatus()).rejects.toMatchObject({ id: "no-core" });
    await expect(api.portalSettings()).rejects.toMatchObject({ id: "no-core" });
    await expect(api.openSetupSession("c")).rejects.toMatchObject({ id: "no-core" });
    expect(calls).toEqual([]);
  });
});
