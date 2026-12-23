import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { CORE_A, CORE_B, renderDevPages } from "../my-apps/testHarness";
import { forgetHomeCores, HOME_CORE_UNASKED, HOME_CORE_UNREACHED, onHomeCore } from "./homeCore";
import oauthReview from "./manifest";
import mock, { type OauthMockState } from "./mock";

const ROUTES = oauthReview.routes.map((r) => ({ path: `/${r.path}`, element: r.element }));
const ALL = ["oauthClients:read", "oauthClients:review", "publishers:read", "publishers:review"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as OauthMockState;

function open(id: string, opts: { permissions?: string[]; cores?: typeof CORE_A[]; change?: (s: OauthMockState) => void; readOnly?: boolean } = {}) {
  const s = mock.seed?.() as OauthMockState;
  opts.change?.(s);
  return renderDevPages({
    mock,
    space: "admin",
    routes: ROUTES,
    path: `/oauth-review/submission#id=${id}`,
    permissions: opts.permissions ?? ALL,
    cores: opts.cores ?? [CORE_A, CORE_B],
    readOnly: opts.readOnly,
    state: s as unknown as Record<string, unknown>,
  });
}

// The home cores are remembered for the life of the page: each test starts without.
afterEach(() => forgetHomeCores());

function rowOf(table: HTMLElement, field: string): HTMLElement {
  return within(table).getByText(field).closest("tr") as HTMLElement;
}

describe("[OARB] oauth-review submissions", () => {
  it("[OARB1] a submission on the current core: the reviewed fields it changes, live then submitted; approve sends the submitted digest", async () => {
    const h = open("dev-heart-log");
    const table = await screen.findByRole("table");
    const pending = stateOf(h).clients["dev-heart-log"].pending;
    const scope = rowOf(table, "scope");
    expect(within(scope).getAllByText(/read:heart/)).toHaveLength(2);
    expect(within(scope).getByText(/read:steps/)).toBeTruthy();
    expect(rowOf(table, "redirectUris").textContent).toContain("https://heart.example/v2/callback");
    expect(screen.getByText("no: users keep the reviewed version until it is approved")).toBeTruthy();
    expect(screen.queryByText(/Read on core-/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Approve the submission" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve the submission of Heart log?" });
    expect(within(dialog).getByText(pending?.digest ?? "?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Submission approved: the client is App Validated.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ digest: pending?.digest });
    expect(h.calls).toContain("admin core-a POST admin/oauth/clients/dev-heart-log/submission/approve");
    const row = stateOf(h).clients["dev-heart-log"];
    expect(row.pending).toBeUndefined();
    expect(row.scope).toEqual(["read:heart", "read:steps"]);
    expect(row.statusLog?.at(-1)).toMatchObject({ reason: "validate", fields: ["redirectUris", "scope"] });
    // Read again: no submission waits any more.
    expect(await screen.findByText(/No submission waits for this client/)).toBeTruthy();
  });

  it("[OARB13] the diff names each field in words with its key, and marks the entries removed (red, -) and added (green, +)", async () => {
    open("dev-heart-log", { change: (s) => (s.drafts["evt-heart-draft"].content = { ...s.drafts["evt-heart-draft"].content, scope: ["read:steps"] }) });
    const table = await screen.findByRole("table");
    const scope = rowOf(table, "scope");
    expect(within(scope).getByText("Scope")).toBeTruthy();
    expect(within(rowOf(table, "redirectUris")).getByText("Redirect addresses")).toBeTruthy();
    const removed = scope.querySelector("[data-change='removed']") as HTMLElement;
    const added = scope.querySelector("[data-change='added']") as HTMLElement;
    expect(removed.textContent).toBe("-removed:read:heart");
    expect(removed.className).toContain("text-danger");
    expect(added.textContent).toBe("+added:read:steps");
    expect(added.className).toContain("text-success");
    // An entry on both sides is not marked.
    const redirects = rowOf(table, "redirectUris");
    expect(Array.from(redirects.querySelectorAll("[data-change]")).map((e) => e.textContent)).toEqual(["+added:https://heart.example/v2/callback"]);
    // The reject act opens its confirmation from an outlined button; the confirmation says how to undo it.
    const reject = screen.getByRole("button", { name: "Reject the submission" });
    expect(reject.className).toContain("border-danger");
    expect(reject.className).not.toContain("bg-danger-fill");
    fireEvent.click(reject);
    expect(within(await screen.findByRole("dialog")).getByText("Undo: the developer submits the draft again.")).toBeTruthy();
  });

  it("[OARB2] another core answers not-home-core: read on the owner's home core, and the acts go there; an applied submission rejected stays live", async () => {
    const h = open("dev-water-log");
    expect(await screen.findByText("Read on core-b, the core of the account that owns this app: the acts below go to it.")).toBeTruthy();
    expect(h.calls.slice(0, 2)).toEqual(["admin core-a GET admin/oauth/clients/dev-water-log/submission", "admin core-b GET admin/oauth/clients/dev-water-log/submission"]);
    expect(screen.getByText("No difference with the live client: its content was applied at submit.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reject the submission" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject the submission of Water log?" });
    expect(within(dialog).getByText(/stays live: suspend the client to stop it/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Reject" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "Scope too broad for this app" } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/Submission rejected. Its content was applied at submit and stays live/)).toBeTruthy();
    expect(h.calls).toContain("admin core-b POST admin/oauth/clients/dev-water-log/submission/reject");
    const pending = h.bodies.at(-1) as { digest: string; reason: string };
    expect(pending).toEqual({ digest: expect.any(String), reason: "Scope too broad for this app" });
    expect(stateOf(h).clients["dev-water-log"].pending).toBeUndefined();
    expect(stateOf(h).clients["dev-water-log"].statusLog?.at(-1)).toMatchObject({ reason: "reject", note: "Scope too broad for this app" });
  });

  it("[OARB3] no core reached holds the owner's account: said, and no act offered", async () => {
    const h = open("dev-water-log", { cores: [CORE_A] });
    expect(await screen.findByText(/None of the cores you reach holds the account that owns this app/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve the submission" })).toBeNull();
    expect(h.calls).toEqual(["admin core-a GET admin/oauth/clients/dev-water-log/submission"]);
  });

  it("[OARB4] a draft changed after its submission cannot be approved; it can be rejected", async () => {
    const h = open("dev-heart-log", { change: (s) => (s.drafts["evt-heart-draft"].modified += 1) });
    const approve = (await screen.findByRole("button", { name: "Approve the submission" })) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(screen.getAllByText(/The draft was changed after it was submitted: it cannot be approved/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Reject the submission" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "Submit the final version" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Submission rejected.")).toBeTruthy();
    expect(h.calls).toContain("admin core-a POST admin/oauth/clients/dev-heart-log/submission/reject");
  });

  it("[OARB5] without oauthClients:review (or with the capability locked read-only) no act is offered", async () => {
    open("dev-heart-log", { permissions: ["oauthClients:read"] });
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Approve the submission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject the submission" })).toBeNull();
    expect(screen.getByText("Your roles let you read clients here, not decide about them.")).toBeTruthy();
  });

  it("[OARB5b] read-only lockdown disables both acts", async () => {
    open("dev-heart-log", { readOnly: true });
    expect(((await screen.findByRole("button", { name: "Approve the submission" })) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject the submission" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("[OARB6] a newer submission replaced the one read: the approval is refused (409) and the page reads it again", async () => {
    const h = open("dev-heart-log");
    await screen.findByRole("table");
    const row = stateOf(h).clients["dev-heart-log"];
    if (row.pending == null) throw new Error("seed");
    const seen = row.pending.digest;
    row.pending = { ...row.pending, digest: "mock-newer" };
    fireEvent.click(screen.getByRole("button", { name: "Approve the submission" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/A newer submission replaced the one you read/)).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ digest: seen });
    expect(stateOf(h).clients["dev-heart-log"].validation?.app?.at).toBeLessThan(Date.now() - 1000);
    await waitFor(() => expect(h.calls.filter((c) => c.endsWith("GET admin/oauth/clients/dev-heart-log/submission"))).toHaveLength(2));
  });

  it("[OARB7] a submitted draft that is gone: told, and rejected with the digest the client row holds", async () => {
    let submitted: string | undefined;
    const h = open("dev-heart-log", {
      change: (s) => {
        s.drafts["evt-heart-draft"].gone = true;
        submitted = s.clients["dev-heart-log"].pending?.digest;
      },
    });
    expect(await screen.findByText(/The submitted draft is no longer on the app's stream/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Reject the submission" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "Draft deleted" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Submission rejected.")).toBeTruthy();
    expect(submitted).toBeTruthy();
    expect((h.bodies.at(-1) as { digest: string }).digest).toBe(submitted);
    expect(stateOf(h).clients["dev-heart-log"].pending).toBeUndefined();
  });

  it("[OARB8] the queue and the client page lead to a waiting submission by fragment", async () => {
    renderDevPages({ mock, space: "admin", routes: ROUTES, path: "/oauth-review", permissions: ALL });
    const links = await screen.findAllByRole("link", { name: "Submission waiting" });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/oauth-review/submission#id=dev-heart-log", "/oauth-review/submission#id=dev-water-log"]);
    fireEvent.click(screen.getByRole("link", { name: "Heart log" }));
    expect((await screen.findByRole("link", { name: "Review the submission" })).getAttribute("href")).toBe("/oauth-review/submission#id=dev-heart-log");
  });

  it("[OARB10] through the shell: the submission of an account on the second core is read there with the shell's admin client", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/oauth-review/submission#id=dev-water-log"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/Read on core-b/, undefined, { timeout: 10000 })).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/oauth/clients/dev-water-log/submission");
    expect(api.calls).toContain("admin core-b admin/oauth/clients/dev-water-log/submission");
  });

  it("[OARB9] the home-core search: the current core first, a refusal about the client (404, 403, 409, 400) stops it", async () => {
    const asked: string[] = [];
    const run = (c: typeof CORE_A) => {
      asked.push(c.id);
      return c.id === "core-b" ? Promise.resolve("ok") : Promise.reject(new ApiError(421, "not-home-core", "x"));
    };
    expect(await onHomeCore("c1", CORE_A, [CORE_B, CORE_A], run)).toEqual({ core: CORE_B, value: "ok" });
    expect(asked).toEqual(["core-a", "core-b"]);
    await expect(onHomeCore("c2", CORE_A, [CORE_A], run)).rejects.toMatchObject({ id: HOME_CORE_UNREACHED });
    for (const status of [404, 403, 409, 400]) {
      const seen: string[] = [];
      const refuse = (c: typeof CORE_A) => {
        seen.push(c.id);
        return Promise.reject(new ApiError(status, "refused", "x"));
      };
      await expect(onHomeCore("c3", CORE_A, [CORE_A, CORE_B], refuse)).rejects.toMatchObject({ status });
      expect(seen).toEqual(["core-a"]);
    }
    // A signed-out session (status 0, not a network failure) ends it too.
    await expect(onHomeCore("c4", CORE_A, [CORE_A, CORE_B], () => Promise.reject(new ApiError(0, "signed-out", "x")))).rejects.toMatchObject({ id: "signed-out" });
  });

  it("[OARB11] a core that cannot be reached (network, 5xx) does not end the search; cores not joined are asked last; the unreached are named", async () => {
    // core-c is closed to new accounts: it still holds accounts, asked in its turn.
    const CORE_C = { id: "core-c", url: "https://core-c.mock.test/", hosting: "eu-3", available: false, joined: true };
    const CORE_D = { id: "core-d", url: "https://core-d.mock.test/", hosting: "eu-4", available: false, joined: false };
    const asked: string[] = [];
    const answers: Record<string, () => Promise<string>> = {
      "core-a": () => Promise.reject(new ApiError(421, "not-home-core", "x")),
      "core-b": () => Promise.reject(new ApiError(0, "unreachable", "network error")),
      "core-c": () => Promise.reject(new ApiError(503, null, "down")),
      "core-d": () => Promise.resolve("home"),
    };
    const run = (c: { id: string }) => {
      asked.push(c.id);
      return answers[c.id]();
    };
    expect(await onHomeCore("c5", CORE_A, [CORE_D, CORE_B, CORE_A, CORE_C], run)).toMatchObject({ core: CORE_D, value: "home" });
    expect(asked).toEqual(["core-a", "core-b", "core-c", "core-d"]);
    answers["core-d"] = () => Promise.reject(new ApiError(421, "not-home-core", "x"));
    forgetHomeCores();
    await expect(onHomeCore("c5", CORE_A, [CORE_B, CORE_C, CORE_D], run)).rejects.toMatchObject({ id: HOME_CORE_UNASKED, data: { cores: ["core-b", "core-c"] } });
    // Through the page: the second core is down, the third holds the account.
    forgetHomeCores();
    renderDevPages({
      mock,
      space: "admin",
      routes: ROUTES,
      path: "/oauth-review/submission#id=dev-water-log",
      permissions: ALL,
      cores: [CORE_A, CORE_C, CORE_B],
      state: (() => {
        const s = mock.seed?.() as OauthMockState;
        return s as unknown as Record<string, unknown>;
      })(),
      refuse: (_kind, _method, _path, core) => (core?.id === "core-c" ? new ApiError(0, "unreachable", "network error") : null),
    });
    expect(await screen.findByText("Read on core-b, the core of the account that owns this app: the acts below go to it.")).toBeTruthy();
  });

  it("[OARB12] the core that answered is remembered for the client in memory: the next view asks it first, the others not again", async () => {
    const h1 = open("dev-water-log");
    await screen.findByText(/Read on core-b/);
    expect(h1.calls.filter((c) => c.endsWith("/submission"))).toEqual(["admin core-a GET admin/oauth/clients/dev-water-log/submission", "admin core-b GET admin/oauth/clients/dev-water-log/submission"]);
    cleanup();
    const h2 = open("dev-water-log");
    await screen.findByText(/Read on core-b/);
    expect(h2.calls.filter((c) => c.endsWith("/submission"))).toEqual(["admin core-b GET admin/oauth/clients/dev-water-log/submission"]);
    for (const store of [sessionStorage, localStorage]) {
      for (let i = 0; i < store.length; i++) expect(`${store.key(i)} ${store.getItem(store.key(i) ?? "")}`).not.toContain("core-b");
    }
  });
});
