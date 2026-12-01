import { describe, expect, it } from "vitest";
import type { MockRoute } from "../contract/mock";
import devMock from "../modules/my-apps/mock";
import {
  ACTING_PATHS,
  actingPathAllowed,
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

  it("[ACTG4] the token is checked with access-info: a delegate token of the account picked, issued to the signed-in account", () => {
    const expected = { controlled: "acme", signedIn: "alice" };
    expect(verifyActing(DELEGATE_INFO, expected)).toBe(true);
    expect(verifyActing(DELEGATE_INFO, { controlled: "ACME", signedIn: "Alice" })).toBe(true);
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
    // The access's marker, when answered: a delegate token of the relationship listed.
    const marked = (delegation: Record<string, unknown>) => ({ ...DELEGATE_INFO, clientData: { delegation } });
    const withRel = { ...expected, relId: "rel-1" };
    expect(verifyActing(marked({ kind: "delegate-pat", relId: "rel-1" }), withRel)).toBe(true);
    expect(verifyActing(marked({ kind: "delegate-pat", relId: "rel-2" }), withRel)).toBe(false);
    expect(verifyActing(marked({ kind: "delegated-child", relId: "rel-1" }), withRel)).toBe(false);
    expect(verifyActing(DELEGATE_INFO, withRel)).toBe(true);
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
    ]) {
      expect(actingPathAllowed(method, path), `${method} ${path}`).toBe(false);
    }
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
