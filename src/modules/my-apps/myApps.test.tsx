import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import AppPage from "./AppPage";
import AppsPage from "./AppsPage";
import { parseApp } from "./devApi";
import mock, { type DevMockState } from "./mock";
import { changedFields, emptyForm, formProblems, redirectUriProblem, registrationFromForm } from "./registration";
import { renderDevPages } from "./testHarness";

const ROUTES = [
  { path: "/developer/apps", element: <AppsPage /> },
  { path: "/developer/apps/app", element: <AppPage /> },
];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DevMockState;
const seeded = (change: (s: DevMockState) => void) => {
  const s = mock.seed?.() as DevMockState;
  change(s);
  return s as unknown as Record<string, unknown>;
};

/** Everything a browser could keep or send: storage, the address, the calls' paths and bodies. */
function leakedAnywhere(secret: string, h: { calls: string[]; bodies: unknown[] }): string[] {
  const where: string[] = [];
  for (const store of [sessionStorage, localStorage]) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i) ?? "";
      if (k.includes(secret) || (store.getItem(k) ?? "").includes(secret)) where.push(`storage ${k}`);
    }
  }
  if (window.location.href.includes(secret)) where.push("address");
  if (h.calls.some((c) => c.includes(secret))) where.push("call path");
  if (JSON.stringify(h.bodies).includes(secret)) where.push("call body");
  return where;
}

async function fillCreate(values: { name?: string; redirect?: string; scope?: string; audiences?: string; method?: string }) {
  fireEvent.click(await screen.findByRole("button", { name: "New application" }));
  const form = screen.getByRole("form", { name: "New application" });
  const set = (label: RegExp, value: string | undefined) => value != null && fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  set(/^Name/, values.name);
  set(/^Redirect URIs/, values.redirect);
  set(/^Scope/, values.scope);
  set(/^Audiences/, values.audiences);
  set(/^Client authentication/, values.method);
  fireEvent.click(within(form).getByRole("button", { name: "Create" }));
  return form;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("[PDMA] my apps", () => {
  it("[PDMA1] the developer space says 'not available' and calls nothing unless the platform delegates registration", async () => {
    for (const developer of [null, { registration: "curated" as const, whoMayRegister: "anyAccount" }]) {
      for (const path of ["/developer/apps", "/developer/apps/app#id=dev-step-counter"]) {
        const h = renderDevPages({ mock, routes: ROUTES, developer, path });
        expect(await screen.findByTestId("developer-unavailable")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "New application" })).toBeNull();
        expect(h.calls).toEqual([]);
        cleanup();
      }
    }
  });

  it("[PDMA2] lists the apps with their level and review state, and the account's limits", async () => {
    renderDevPages({ mock, routes: ROUTES });
    const table = await screen.findByRole("table");
    const steps = within(table).getByRole("link", { name: "Step counter" }).closest("tr") as HTMLElement;
    expect(within(steps).getByText("App Validated")).toBeTruthy();
    expect(within(steps).getByText("Submitted for review")).toBeTruthy();
    const sleep = within(table).getByRole("link", { name: "Sleep diary" }).closest("tr") as HTMLElement;
    expect(within(sleep).getByText("Publisher Validated")).toBeTruthy();
    expect(within(sleep).getByText("Not reviewed")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Sleep diary" }).getAttribute("href")).toBe("/developer/apps/app#id=dev-sleep-diary");
    expect(await screen.findByText("2 of at most 20 applications; at most 5 new ones a day.")).toBeTruthy();
  });

  it("[PDMA3] a client secret is shown once, in the page only: never in storage, the address or a later call, gone when closed", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const h = renderDevPages({ mock, routes: ROUTES });
    await fillCreate({ name: "Blood pressure", redirect: "https://bp.example/cb", scope: "read:bp", audiences: "https://api.mock.test/", method: "client_secret_basic" });
    const panel = await screen.findByRole("region", { name: "Client secret" });
    const secret = stateOf(h).minted[0];
    expect(secret).toBeTruthy();
    expect((within(panel).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(secret);
    expect(within(panel).getByText(/shown this once/)).toBeTruthy();
    expect(screen.getByText('Application "Blood pressure" created.')).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Copy" }));
    expect(await within(panel).findByText("Copied to the clipboard.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(secret);
    // While it is shown, leaving the tab asks first; a second creation waits.
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    expect((screen.getByRole("button", { name: "New application" }) as HTMLButtonElement).disabled).toBe(true);
    // The list read again after the creation: the secret is not in any answer shown.
    await screen.findByRole("link", { name: "Blood pressure" });
    expect(leakedAnywhere(secret, h)).toEqual([]);
    fireEvent.click(within(panel).getByRole("button", { name: "I have copied it, close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Client secret" })).toBeNull());
    expect(document.body.innerHTML).not.toContain(secret);
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
    expect(leakedAnywhere(secret, h)).toEqual([]);
  });

  it("[PDMA4] the form refuses what the core would (redirect scheme, no audience) before any call; the core's refusal is told", async () => {
    const h = renderDevPages({ mock, routes: ROUTES });
    const form = await fillCreate({ name: "Diary", redirect: "http://diary.example/cb", scope: "read:diary" });
    expect(await within(form).findByText(/Only https, or plain http on localhost, 127.0.0.1 or \[::1\]: http:\/\/diary.example\/cb/)).toBeTruthy();
    expect(within(form).getByText("1 to 20 audiences.")).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("account POST"))).toEqual([]);
    fireEvent.change(within(form).getByLabelText(/^Redirect URIs/), { target: { value: "http://127.0.0.1:8080/cb" } });
    fireEvent.change(within(form).getByLabelText(/^Audiences/), { target: { value: "https://other.example/" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    expect(await within(form).findByText(/The platform refuses this registration: allowedAudiences: not an audience this platform offers/)).toBeTruthy();
    expect(h.bodies.at(-1)).toMatchObject({ name: "Diary", redirectUris: ["http://127.0.0.1:8080/cb"], allowedAudiences: ["https://other.example/"], tokenEndpointAuthMethod: "none" });
  });

  it("[PDMA5] creation is blocked, with the reason and the publisher page, without the current terms or as a suspended publisher", async () => {
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.terms = { url: "https://terms.mock.test/v3", version: "3" })) });
    expect(await screen.findByText(/Accept the developer terms \(version 3\) before creating an application/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Publisher page" }).getAttribute("href")).toBe("/developer/publisher");
    expect((screen.getByRole("button", { name: "New application" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => s.publisher != null && (s.publisher.status = "suspended")) });
    expect(await screen.findByText(/This publisher is suspended: no new application/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "New application" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("[PDMA6] past a limit the core answers 429: the page says which limit and when to try again", async () => {
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.creationsToday = 5)) });
    const form = await fillCreate({ name: "Diary", redirect: "https://diary.example/cb", scope: "read:diary", audiences: "https://api.mock.test/" });
    expect(await within(form).findByText("This account created 5 applications today, the most it may in a day. Try again in 90 minutes.")).toBeTruthy();
  });

  it("[PDMA7] a draft: its changes against the live app; submitted as read (event id and modified time), applied and sent for review", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary" });
    expect(await screen.findByRole("heading", { name: "Sleep diary" })).toBeTruthy();
    expect(await screen.findByText(/It changes: redirectUris\./)).toBeTruthy();
    const draft = stateOf(h).events.find((e) => e.id === "evt-sleep-draft");
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    const dialog = await screen.findByRole("dialog", { name: "Submit the draft of Sleep diary?" });
    expect(within(dialog).getByText(/applies at once, and a reviewer is asked to review it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Applied, and waiting for a reviewer.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ draftEventId: "evt-sleep-draft", draftModified: draft?.modified, requestReview: true });
    const app = stateOf(h).apps["dev-sleep-diary"];
    expect(app.registration.redirectUris).toEqual(["https://sleep.example/callback", "https://sleep.example/v2/callback"]);
    expect(app.pending?.eventId).toBe("evt-sleep-draft");
    expect(await screen.findByText(/Submitted for review on/)).toBeTruthy();
  });

  it("[PDMA8] a draft a team member changed after this page read it is refused (409 draft-changed): nothing applied", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary" });
    await screen.findByText(/It changes: redirectUris\./);
    const draft = stateOf(h).events.find((e) => e.id === "evt-sleep-draft");
    if (draft == null) throw new Error("seed");
    draft.content = { ...(draft.content as object), redirectUris: ["https://attacker.example/cb"] };
    draft.modified += 5;
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/The draft changed since this page read it/)).toBeTruthy();
    expect(stateOf(h).apps["dev-sleep-diary"].registration.redirectUris).toEqual(["https://sleep.example/callback"]);
    expect(stateOf(h).apps["dev-sleep-diary"].pending).toBeNull();
    // The page read the drafts again: the member's change is what it shows now.
    expect(await screen.findByText(/It changes: redirectUris\./)).toBeTruthy();
    expect((screen.getByLabelText(/^Redirect URIs/) as HTMLTextAreaElement).value).toBe("https://attacker.example/cb");
  });

  it("[PDMA9] an App Validated app: a submit waits for a reviewer (no review choice); the request can be withdrawn", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    expect(await screen.findByText(/Users still get the reviewed version/)).toBeTruthy();
    expect(screen.queryByLabelText("Ask for a review")).toBeNull();
    expect(screen.getByText("A change to a validated application waits for a reviewer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw the request" }));
    const dialog = await screen.findByRole("dialog", { name: "Withdraw the review request of Step counter?" });
    expect(within(dialog).getByText(/nothing already applied is rolled back/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw the request" }));
    expect(await screen.findByText("Review request withdrawn.")).toBeTruthy();
    expect(stateOf(h).apps["dev-step-counter"].pending).toBeNull();
    expect(h.calls).toContain("account POST oauth-apps/dev-step-counter/withdraw");
  });

  it("[PDMA10] a replaced secret is shown once with the overlap asked; leaving the page drops it", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    expect(await screen.findByText("Set (shown once, at creation or when replaced)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Replace the secret" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the secret of Step counter?" });
    fireEvent.change(within(dialog).getByLabelText("Keep the current secret accepted"), { target: { value: "86400" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    const panel = await screen.findByRole("region", { name: "Client secret" });
    const secret = stateOf(h).minted[0];
    expect((within(panel).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(secret);
    expect(h.bodies.at(-1)).toEqual({ keepPreviousSeconds: 86400 });
    expect(await screen.findByText(/Still accepted until/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Replace the secret" }) as HTMLButtonElement).disabled).toBe(true);
    expect(leakedAnywhere(secret, h)).toEqual([]);
    // The page is left (unmounted), then opened again: the secret is gone.
    cleanup();
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter", state: h.state });
    await screen.findByText("Set (shown once, at creation or when replaced)");
    expect(screen.queryByRole("region", { name: "Client secret" })).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
    expect(leakedAnywhere(secret, h)).toEqual([]);
  });

  it("[PDMA11] testers: a team proposal is added only by the owner, the whole list is replaced; unknown accounts are named", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    const list = (await screen.findByLabelText(/^Testers/)) as HTMLTextAreaElement;
    expect(list.value).toBe("carol");
    fireEvent.click(await screen.findByRole("button", { name: "Add to the list" }));
    expect(list.value).toBe("carol\ndave");
    // A proposal alone changed nothing on the platform.
    expect(stateOf(h).apps["dev-step-counter"].testers).toEqual(["carol"]);
    fireEvent.click(screen.getByRole("button", { name: "Save the testers" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the testers?" });
    expect(within(dialog).getByText("The list becomes: carol, dave.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the testers" }));
    expect(await screen.findByText("Testers saved.")).toBeTruthy();
    expect(h.bodies.at(-1)).toEqual({ testers: ["carol", "dave"] });
    expect(stateOf(h).apps["dev-step-counter"].testers).toEqual(["carol", "dave"]);

    fireEvent.change(screen.getByLabelText(/^Testers/), { target: { value: "carol\nzed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the testers" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save the testers" }));
    expect(await screen.findByText("Not accounts of this platform: zed.")).toBeTruthy();
  });

  it("[PDMA12] deleting an app is typed to confirm, then the list opens", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary" });
    fireEvent.click(await screen.findByRole("button", { name: "Delete the application" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Sleep diary?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "dev-sleep-diary" } });
    fireEvent.click(confirm);
    expect(await screen.findByRole("heading", { name: "My apps" })).toBeTruthy();
    expect(stateOf(h).apps["dev-sleep-diary"]).toBeUndefined();
    expect(h.calls).toContain("account DELETE oauth-apps/dev-sleep-diary");
  });

  it("[PDMA13] a core that answers 451 (registration not delegated there) is told as not available", async () => {
    renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.mode = "curated")) });
    expect(await screen.findByText("Not available on this platform: its operator registers the applications.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New application" })).toBeNull();
  });

  it("[PDMA14] saving a draft writes the event on the app's stream (created when absent), as content the core reads", async () => {
    const h = renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-sleep-diary",
      state: seeded((s) => {
        s.events = s.events.filter((e) => !e.streamIds.includes(":_cmc:apps:pryv-platform-portal:dev-sleep-diary"));
        s.streams = s.streams.filter((x) => x.id !== ":_cmc:apps:pryv-platform-portal:dev-sleep-diary");
      }),
    });
    expect(await screen.findByText(/No draft yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Scope/), { target: { value: "read:sleep read:mood" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the draft" }));
    expect(await screen.findByText("Draft saved.")).toBeTruthy();
    expect(h.calls).toContain("account POST streams");
    const created = stateOf(h).events.at(-1);
    if (created == null) throw new Error("no event written");
    expect(created).toMatchObject({ type: "oauth-app/draft", streamIds: [":_cmc:apps:pryv-platform-portal:dev-sleep-diary"] });
    expect((created.content as { scope: string[] }).scope).toEqual(["read:sleep", "read:mood"]);
    expect(await screen.findByText(/It changes: scope\./)).toBeTruthy();
  });
});

describe("[PDMS] my apps in the shell", () => {
  it("[PDMS1] a developer signs in on the developer space; the module calls the account's own API through the shell", async () => {
    const api = new MockPortalApi({
      settings: { contract: 1, spaces: ["admin", "developer"], modules: { disabled: [], order: [] }, developer: { registration: "delegated", whoMayRegister: "anyAccount" } },
    });
    render(
      <MemoryRouter initialEntries={["/developer/apps"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "developer" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("link", { name: "Step counter" }, { timeout: 10000 })).toBeTruthy();
    expect(api.calls).toContain("account oauth-apps");
    expect(api.calls.some((c) => c.startsWith("openAdminSession"))).toBe(false);
  });
});

describe("[PDML] developer registration rules", () => {
  it("[PDML1] redirect URIs: https, or plain http on a loopback host; no fragment, no user information", () => {
    expect(redirectUriProblem("https://a.example/cb")).toBeNull();
    expect(redirectUriProblem("http://localhost:3000/cb")).toBeNull();
    expect(redirectUriProblem("http://127.0.0.1/cb")).toBeNull();
    expect(redirectUriProblem("http://[::1]:8080/cb")).toBeNull();
    expect(redirectUriProblem("http://a.example/cb")).toBe("form.problem.redirectScheme");
    expect(redirectUriProblem("javascript:alert(1)")).toBe("form.problem.redirectScheme");
    expect(redirectUriProblem("com.example.app:/cb")).toBe("form.problem.redirectScheme");
    expect(redirectUriProblem("https://a.example/cb#x")).toBe("form.problem.redirectFragment");
    expect(redirectUriProblem("https://u:p@a.example/cb")).toBe("form.problem.userInfo");
    expect(redirectUriProblem("not a url")).toBe("form.problem.notUrl");
  });

  it("[PDML2] the form keeps what it does not edit, a localized name left as it was, and reports the fields changed", () => {
    const base = { name: { en: "Sleep", fr: "Sommeil" }, softwareId: "sw-1", redirectUris: ["https://a.example/cb"], scope: ["read:x"], allowedAudiences: ["https://api.example/"] };
    const form = { ...emptyForm(), name: "Sleep", redirectUris: "https://a.example/cb", scope: "read:x read:y", audiences: "https://api.example/" };
    const reg = registrationFromForm(form, base);
    expect(reg.name).toEqual({ en: "Sleep", fr: "Sommeil" });
    expect(reg.softwareId).toBe("sw-1");
    expect(reg.scope).toEqual(["read:x", "read:y"]);
    expect(changedFields(base, reg)).toEqual(["scope", "grantTypes", "tokenEndpointAuthMethod"]);
    expect(registrationFromForm({ ...form, name: "Rest" }, base).name).toBe("Rest");
    expect(formProblems(form)).toEqual({});
    expect(formProblems({ ...form, scope: "cmc:offer" }).scope?.key).toBe("form.problem.scopeCmc");
  });

  it("[PDML3] an answer without a client id is not an app; no secret hash is ever read from one", () => {
    expect(parseApp({ name: "x" })).toBeNull();
    const app = parseApp({ clientId: "dev-1", name: "x", clientSecretHash: "$2b$...", hasSecret: true, validation: { level: "bogus" } });
    expect(app?.hasSecret).toBe(true);
    expect(JSON.stringify(app)).not.toContain("$2b$");
    expect(app?.validation.level).toBe("nonValidated");
  });
});
