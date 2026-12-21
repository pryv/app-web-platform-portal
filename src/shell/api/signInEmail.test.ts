import { describe, expect, it } from "vitest";
import { parseSignInIdentifier } from "../signInIdentifier";
import { HttpPortalApi, PORTAL_APP_ID } from "./http";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: RequestRedirect | undefined;
  credentials: RequestCredentials | undefined;
}

/** A fake fetch answering by "METHOD url", recording every call; a URL that does not parse fails as a browser's fetch does. */
function fakeFetch(answers: Record<string, { status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    new URL(url);
    const method = init.method ?? "GET";
    calls.push({
      url,
      method,
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === "string" ? init.body : undefined,
      redirect: init.redirect,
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
const LOOKUP = `GET ${ROOT}reg/someone%40example.com/username`;
const META = { meta: { apiVersion: "2.0.0", serverTime: 1 } };

describe("[PSGN] sign-in with a username or the email of the account", () => {
  it("[PSGN1] an email is resolved to its username first (the email only, no credential, redirect followed), then the sign-in goes to that account's endpoint", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      [LOOKUP]: { body: { username: "alice" } },
      "POST https://alice.pryv.example.com/auth/login": { body: { token: "personal-1", ...META } },
    });
    const result = await new HttpPortalApi(ROOT, impl).login("  someone@example.com ", "secret-for-test");
    expect(result).toEqual({ kind: "signed-in", account: { username: "alice", apiEndpoint: "https://alice.pryv.example.com/", token: "personal-1" } });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([LOOKUP, `GET ${ROOT}service/info`, "POST https://alice.pryv.example.com/auth/login"]);
    const lookup = calls[0];
    expect(lookup.redirect).toBe("follow");
    expect(lookup.credentials).toBe("omit");
    expect(lookup.headers.authorization).toBeUndefined();
    expect(lookup.body).toBeUndefined();
    // The password goes to the account's endpoint only, with the resolved username.
    expect(JSON.parse(calls[2].body ?? "null")).toEqual({ username: "alice", password: "secret-for-test", appId: PORTAL_APP_ID });
    for (const c of calls.slice(0, 2)) expect(`${c.url}${c.body ?? ""}`).not.toContain("secret-for-test");
  });

  it("[PSGN2] the deprecated `uid` answer is read too; an answer that is not a username is refused before the password is sent", async () => {
    const old = fakeFetch({
      ...SERVICE_INFO,
      [LOOKUP]: { body: { uid: "alice" } },
      "POST https://alice.pryv.example.com/auth/login": { body: { token: "personal-1", ...META } },
    });
    await expect(new HttpPortalApi(ROOT, old.impl).login("someone@example.com", "pw")).resolves.toMatchObject({ account: { username: "alice" } });
    for (const answer of [{ username: "evil.example.org/x" }, { username: "" }, {}, null]) {
      const bad = fakeFetch({ ...SERVICE_INFO, [LOOKUP]: { body: answer } });
      await expect(new HttpPortalApi(ROOT, bad.impl).login("someone@example.com", "pw")).rejects.toMatchObject({ id: "invalid-answer" });
      expect(bad.calls.map((c) => c.method)).toEqual(["GET"]);
    }
  });

  it("[PSGN3] an unknown email is the refusal `unknown-email`; a core without the lookup route is `email-lookup-unavailable`; no sign-in is tried", async () => {
    const unknown = fakeFetch({ ...SERVICE_INFO, [LOOKUP]: { status: 404, body: { error: { id: "unknown-email", message: "Unknown email" } } } });
    await expect(new HttpPortalApi(ROOT, unknown.impl).login("someone@example.com", "pw")).rejects.toMatchObject({ status: 404, id: "unknown-email" });
    expect(unknown.calls).toHaveLength(1);
    const none = fakeFetch({ ...SERVICE_INFO });
    await expect(new HttpPortalApi(ROOT, none.impl).login("someone@example.com", "pw")).rejects.toMatchObject({ status: 404, id: "email-lookup-unavailable" });
    expect(none.calls).toHaveLength(1);
    // Past the lookup budget the core's own refusal comes back as it is.
    const busy = fakeFetch({ ...SERVICE_INFO, [LOOKUP]: { status: 429, body: { error: { id: "too-many-attempts", message: "Too many email lookups" } } } });
    await expect(new HttpPortalApi(ROOT, busy.impl).login("someone@example.com", "pw")).rejects.toMatchObject({ status: 429 });
  });

  it("[PSGN4] a value that is neither a username nor an email is refused before any request: never a URL built from it", async () => {
    for (const value of ["", "   ", "ab", "Alice Smith", "alice/../x", "a@b", "@example.com", "someone@", "x@y@z.com", "alice?x=1", "-alice", "alice-", "évelyne"]) {
      const { impl, calls } = fakeFetch({ ...SERVICE_INFO });
      await expect(new HttpPortalApi(ROOT, impl).login(value, "pw"), value).rejects.toMatchObject({ status: 0, id: "invalid-identifier" });
      expect(calls, value).toHaveLength(0);
    }
  });

  it("[PSGN5] a path-style API template (no DNS): the email is looked up on the platform's own origin, the sign-in goes below it", async () => {
    const root = "https://core.example.com/";
    const { impl, calls } = fakeFetch({
      [`GET ${root}reg/service/info`]: { body: { api: "https://core.example.com/{username}/" } },
      [`GET ${root}reg/someone%40example.com/username`]: { body: { username: "alice" } },
      "POST https://core.example.com/alice/auth/login": { body: { token: "personal-1", ...META } },
    });
    const result = await new HttpPortalApi(root, impl).login("someone@example.com", "pw");
    expect(result).toMatchObject({ kind: "signed-in", account: { username: "alice", apiEndpoint: "https://core.example.com/alice/" } });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${root}reg/someone%40example.com/username`,
      `GET ${root}service/info`,
      `GET ${root}reg/service/info`,
      "POST https://core.example.com/alice/auth/login",
    ]);
  });

  it("[PSGN6] a username is lowercased and trimmed and signs in directly, without a lookup", async () => {
    const { impl, calls } = fakeFetch({
      ...SERVICE_INFO,
      "POST https://alice.pryv.example.com/auth/login": { body: { token: "personal-1", ...META } },
    });
    await expect(new HttpPortalApi(ROOT, impl).login(" Alice ", "pw")).resolves.toMatchObject({ account: { username: "alice" } });
    expect(calls.map((c) => c.url)).toEqual([`${ROOT}service/info`, "https://alice.pryv.example.com/auth/login"]);
    expect(parseSignInIdentifier("perki-2")).toEqual({ kind: "username", username: "perki-2" });
    expect(parseSignInIdentifier("Someone@Example.com")).toEqual({ kind: "email", email: "Someone@Example.com" });
  });
});
