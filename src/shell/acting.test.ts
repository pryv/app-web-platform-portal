import { describe, expect, it } from "vitest";
import type { MockRoute } from "../contract/mock";
import devMock from "../modules/my-apps/mock";
import {
  ACTING_PATHS,
  actingBodyAllowed,
  actingPathAllowed,
  withoutCredentials,
  clearChoice,
  parseControlled,
  PUBLISHER_STORAGE_KEY,
  readChoice,
  sanitizeEndpoint,
  saveChoice,
  verifyActing,
} from "./acting";
import { saveSession } from "./session";

const ROOT = "https://reg.pryv.example.com/";

/** A Storage over a map, for the choice. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const DELEGATE_INFO = {
  id: "acc-1",
  token: "tok-acme",
  type: "personal",
  name: "delegation:alice@pryv-example",
  user: { username: "acme" },
  clientData: { delegation: { kind: "delegate-pat", relId: "rel-1", delegate: { username: "alice", hostSlug: "pryv-example" } } },
  delegation: { isDelegatedAccess: true, controlledUsername: "acme", delegate: { username: "alice", hostSlug: "pryv-example" } },
};

describe("[ACTG] acting for a publisher account", () => {
  it("[ACTG1] the list keeps the active relationships only, with their relationship id", () => {
    const raw = {
      controlled: [
        { relId: "r1", controlled: { username: "acme", hostSlug: "h1" }, status: "active", origin: "attached", requestedAt: 1, activatedAt: 2 },
        { relId: "r2", controlled: { username: "old", hostSlug: "h1" }, status: "stale" },
        { relId: "r3", controlled: { username: "new" }, status: "invite" },
        { relId: "", controlled: { username: "x" }, status: "active" },
        { relId: "r5", controlled: {}, status: "active" },
        "nope",
      ],
    };
    expect(parseControlled(raw)).toEqual([{ relId: "r1", username: "acme", hostSlug: "h1" }]);
    expect(parseControlled(null)).toEqual([]);
    expect(parseControlled({ controlled: "x" })).toEqual([]);
  });

  it("[ACTG2] an endpoint with user-info is cleaned: the token is not in the result", () => {
    const token = "c1secrettoken";
    const clean = sanitizeEndpoint(`https://${token}@acme.pryv.example.com/`, ROOT);
    expect(clean).toBe("https://acme.pryv.example.com/");
    expect(clean).not.toContain(token);
    expect(sanitizeEndpoint(`https://${token}:x@acme.pryv.example.com/path?auth=${token}#${token}`, ROOT)).toBe("https://acme.pryv.example.com/path/");
    // dnsLess: the account's path on the API root's origin.
    expect(sanitizeEndpoint(`https://${token}@core.example.com/acme/`, "https://core.example.com/")).toBe("https://core.example.com/acme/");
  });

  it("[ACTG3] an endpoint outside the platform's hosts is refused", () => {
    expect(sanitizeEndpoint("https://acme.attacker.example/", ROOT)).toBeNull();
    expect(sanitizeEndpoint("https://pryv.example.com.attacker.example/", ROOT)).toBeNull();
    expect(sanitizeEndpoint("http://acme.pryv.example.com/", ROOT)).toBeNull();
    expect(sanitizeEndpoint("javascript:alert(1)", ROOT)).toBeNull();
    expect(sanitizeEndpoint("not a url", ROOT)).toBeNull();
    expect(sanitizeEndpoint(42, ROOT)).toBeNull();
    expect(sanitizeEndpoint(null, ROOT)).toBeNull();
  });

  it("[ACTG4] the token is checked with access-info: a delegate token of the relationship listed, of the account picked, issued to the signed-in account", () => {
    const expected = { controlled: "acme", signedIn: "alice", relId: "rel-1" };
    expect(verifyActing(DELEGATE_INFO, expected)).toBe(true);
    expect(verifyActing(DELEGATE_INFO, { controlled: "ACME", signedIn: "Alice", relId: "rel-1" })).toBe(true);
    // Not personal (an app or shared access).
    expect(verifyActing({ ...DELEGATE_INFO, type: "app" }, expected)).toBe(false);
    // Another controlled account.
    expect(verifyActing({ ...DELEGATE_INFO, delegation: { ...DELEGATE_INFO.delegation, controlledUsername: "other" } }, expected)).toBe(false);
    // Another delegate.
    expect(verifyActing({ ...DELEGATE_INFO, delegation: { ...DELEGATE_INFO.delegation, delegate: { username: "mallory" } } }, expected)).toBe(false);
    // A personal token of the account itself (no delegation), a control access, nothing.
    expect(verifyActing({ ...DELEGATE_INFO, delegation: undefined }, expected)).toBe(false);
    expect(verifyActing({ ...DELEGATE_INFO, delegation: { kind: "control", controlledUsername: "acme", delegate: { username: "alice" } } }, expected)).toBe(false);
    expect(verifyActing(null, expected)).toBe(false);
    // The access's marker is required: a delegate token (kind delegate-pat) of the relationship listed.
    const marked = (delegation: Record<string, unknown> | undefined) => ({ ...DELEGATE_INFO, clientData: delegation == null ? {} : { delegation } });
    expect(verifyActing(marked({ kind: "delegate-pat", relId: "rel-1" }), expected)).toBe(true);
    expect(verifyActing(marked({ kind: "delegate-pat", relId: "rel-2" }), expected)).toBe(false);
    expect(verifyActing(marked({ kind: "delegated-child", relId: "rel-1" }), expected)).toBe(false);
    expect(verifyActing(marked({ relId: "rel-1" }), expected)).toBe(false);
    expect(verifyActing(marked({ kind: "delegate-pat" }), expected)).toBe(false);
    expect(verifyActing(marked(undefined), expected)).toBe(false);
    const { clientData: _omitted, ...noClientData } = DELEGATE_INFO;
    expect(verifyActing(noClientData, expected)).toBe(false);
  });

  it("[ACTG5] the allow-list: the developer paths with their methods; anything else refused", () => {
    for (const [method, path] of [
      ["GET", "oauth-apps"],
      ["POST", "oauth-apps"],
      ["GET", "oauth-apps/dev-1"],
      ["DELETE", "oauth-apps/dev-1"],
      ["POST", "oauth-apps/dev-1/submit"],
      ["POST", "oauth-apps/dev-1/withdraw"],
      ["POST", "oauth-apps/dev-1/rotate-secret"],
      ["PUT", "oauth-apps/dev-1/testers"],
      ["GET", "oauth-publisher"],
      ["POST", "oauth-publisher/request"],
      ["GET", "events?streams[]=x&types[]=y&limit=200"],
      ["POST", "events"],
      ["GET", "events/evt-1"],
      ["PUT", "events/evt-1"],
      ["GET", "streams?parentId=%3A_cmc%3Aapps"],
      ["POST", "streams"],
      ["GET", "accesses"],
      ["GET", "access-info"],
      ["GET", "delegations/delegates"],
    ]) {
      expect(actingPathAllowed(method, path), `${method} ${path}`).toBe(true);
    }
    expect(actingPathAllowed(undefined, "oauth-apps")).toBe(true);
    for (const [method, path] of [
      ["POST", "accesses"],
      ["DELETE", "accesses/acc-1"],
      ["PUT", "account"],
      ["POST", "account/change-password"],
      ["POST", "auth/logout"],
      ["GET", "delegations/controlled"],
      ["POST", "delegations/controlled/x/token"],
      ["DELETE", "delegations/delegates/alice"],
      ["DELETE", "events/evt-1"],
      ["POST", "webhooks"],
      ["GET", "profile/private"],
      ["GET", "oauth-apps/dev-1/other"],
      ["PUT", "oauth-publisher"],
      ["GET", "oauth-apps/../account"],
      ["GET", "oauth-apps/%2e%2e"],
      ["GET", "events/%2e%2e%2faccount"],
      ["GET", "events/a%2Fb"],
      ["GET", "oauth-apps/./"],
      ["GET", "oauth-apps//submit"],
      ["GET", "/oauth-apps"],
      ["GET", "https://evil.example/oauth-apps"],
      ["GET", "oauth-apps\\x"],
      ["GET", ""],
      // Whitespace and control characters: a URL parser drops tab and newline and trims spaces (`.\t.` would become `..`).
      ["GET", "oauth-apps/.\t."],
      ["DELETE", "oauth-apps/.. "],
      ["PUT", "events/.\n."],
      ["POST", "oauth-apps/.\t./submit"],
      ["GET", " oauth-apps"],
      ["GET", "oauth-apps "],
      ["GET", "oauth-apps/dev-1\r"],
      ["GET", "oauth-apps/dev\u00001"],
      ["GET", "oauth-apps/dev\u00a01"],
      ["GET", "events?streams[]=a b"],
      ["GET", "events?streams[]=a\tb"],
    ]) {
      expect(actingPathAllowed(method, path), `${method} ${JSON.stringify(path)}`).toBe(false);
    }
  });

  it("[ACTG8] while acting a request body is a JSON text only (a urlencoded body would be read as another method)", () => {
    const json = { "content-type": "application/json" };
    expect(actingBodyAllowed(undefined)).toBe(true);
    expect(actingBodyAllowed({ method: "POST" })).toBe(true);
    expect(actingBodyAllowed({ method: "POST", headers: json, body: "{}" })).toBe(true);
    expect(actingBodyAllowed({ method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: "{}" })).toBe(true);
    expect(actingBodyAllowed({ method: "PUT", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "_method=POST&_json=[]" })).toBe(false);
    expect(actingBodyAllowed({ method: "PUT", body: "_method=POST" })).toBe(false);
    expect(actingBodyAllowed({ method: "PUT", body: new URLSearchParams({ _method: "POST" }) })).toBe(false);
    expect(actingBodyAllowed({ method: "PUT", headers: json, body: new FormData() })).toBe(false);
  });

  it("[ACTG9] an access-info answer loses its token (and any endpoint) before a module sees it; other answers are as they are", () => {
    const answer = { id: "a1", token: "tok-1", apiEndpoint: "https://tok-1@acme.pryv.example.com/", type: "personal", user: { username: "acme" } };
    expect(withoutCredentials("access-info", answer)).toEqual({ id: "a1", type: "personal", user: { username: "acme" } });
    expect(withoutCredentials("access-info?x=1", answer)).not.toHaveProperty("token");
    expect(withoutCredentials("events", answer)).toBe(answer);
    expect(withoutCredentials("access-info", null)).toBeNull();
  });

  it("[ACTG6] every account route the developer modules' mock serves passes the allow-list (no drift)", () => {
    const routes = (devMock.account ?? []) as MockRoute[];
    expect(routes.length).toBeGreaterThan(10);
    for (const r of routes) {
      const path = r.path.replace(/:[a-zA-Z]+/g, "id-1");
      expect(actingPathAllowed(r.method, path), `${r.method} ${r.path}`).toBe(true);
    }
    // And each allow-list entry is served by the mock (no path allowed for nothing).
    for (const entry of ACTING_PATHS) {
      for (const method of entry.methods) {
        const served = routes.some((r) => r.method === method && r.path.replace(/:[a-zA-Z]+/g, "*") === entry.path);
        expect(served, `${method} ${entry.path}`).toBe(true);
      }
    }
  });

  it("[ACTG7] the choice is restored only for the same signed-in account; it holds no credential; sign-out removes it", () => {
    const storage = memoryStorage();
    saveChoice("alice", "acme", storage);
    expect(readChoice("alice", storage)).toBe("acme");
    expect(readChoice("ALICE", storage)).toBe("acme");
    expect(readChoice("bob", storage)).toBeNull();
    expect(JSON.parse(storage.getItem(PUBLISHER_STORAGE_KEY) ?? "null")).toEqual({ signedIn: "alice", acting: "acme" });
    clearChoice(storage);
    expect(readChoice("alice", storage)).toBeNull();
    storage.setItem(PUBLISHER_STORAGE_KEY, "{not json");
    expect(readChoice("alice", storage)).toBeNull();
    saveChoice("alice", "acme", storage);
    saveSession({ status: "signed-out", error: null }, storage);
    expect(storage.getItem(PUBLISHER_STORAGE_KEY)).toBeNull();
  });
});
