import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type PublisherContext } from "../../contract";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import AppPage from "./AppPage";
import AppsPage from "./AppsPage";
import { byLabel, parseApp } from "./devApi";
import mock, { MOCK_MEMBER_ACCESS_ID, type DevMockState, type MockEvent } from "./mock";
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
  if (values.audiences != null) {
    // The platform's list as choices when the core answers it, else free text (an older core).
    const choice = within(form).queryByRole("checkbox", { name: values.audiences });
    if (choice != null) fireEvent.click(choice);
    else set(/^Audiences/, values.audiences);
  }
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
    // A core that does not answer its audiences: the form takes them as free text.
    const h = renderDevPages({ mock, routes: ROUTES, state: seeded((s) => (s.answerAudiences = false)) });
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

  it("[PDMA15] replacing a secret keeps the current one a day by default; stopping it at once is the last choice, warned, and confirmed in red", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    fireEvent.click(await screen.findByRole("button", { name: "Replace the secret" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the secret of Step counter?" });
    const keep = within(dialog).getByLabelText("Keep the current secret accepted") as HTMLSelectElement;
    expect(keep.value).toBe("86400");
    const options = Array.from(keep.options).map((o) => o.textContent);
    expect(options.at(-1)).toBe("No: it stops working now");
    // A leak is the other reason to replace a secret: the dialog says which choice ends it now.
    expect(within(dialog).getByText(/^If the current secret may have leaked, choose "No: it stops working now"/)).toBeTruthy();
    expect(within(dialog).queryByTestId("rotate-now-warning")).toBeNull();
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Cancel", "Replace"]);
    expect(buttons[1].className).not.toContain("bg-danger-fill");
    fireEvent.change(keep, { target: { value: "0" } });
    expect(within(dialog).getByTestId("rotate-now-warning").textContent).toMatch(/stops working at once.*This cannot be undone\.$/);
    expect(within(dialog).getByRole("button", { name: "Replace" }).className).toContain("bg-danger-fill");
    fireEvent.change(keep, { target: { value: "86400" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    await screen.findByRole("region", { name: "Client secret" });
    expect(h.bodies.at(-1)).toEqual({ keepPreviousSeconds: 86400 });
  });

  it("[PDMA16] dates in the portal's one format (UTC); the delete act opens its confirmation from an outlined button; status changes read with an arrow", async () => {
    renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-step-counter",
      state: seeded((s) => {
        s.apps["dev-step-counter"].statusLog = [{ at: Date.UTC(2026, 10, 28, 10, 0), by: "id-owner", from: "active", to: "suspended", reason: "suspend" }];
      }),
    });
    const del = await screen.findByRole("button", { name: "Delete the application" });
    expect(del.className).toContain("border-danger");
    expect(del.className).not.toContain("bg-danger-fill");
    expect(screen.getByText("2026-11-28 10:00 UTC")).toBeTruthy();
    expect(screen.getByText("active → suspended")).toBeTruthy();
    expect(document.body.textContent).not.toContain("->");
  });
});

const SPACE = ":_cmc:apps:pryv-platform-portal";
const SLEEP = `${SPACE}:dev-sleep-diary`;
const S1 = 1_760_000_010;

/** A copy of the seeded sleep app under another client id. */
function appLike(s: DevMockState, clientId: string, registration: Record<string, unknown>): DevMockState["apps"][string] {
  const base = structuredClone(s.apps["dev-sleep-diary"]);
  return { ...base, clientId, registration: { ...base.registration, ...registration } };
}

function devEvent(id: string, streamId: string, type: string, content: unknown, time: number, by: string): MockEvent {
  return { id, streamIds: [streamId], type, content, time, created: time, createdBy: by, modified: time, modifiedBy: by };
}

/** A test-only control that changes the address without a link (the address bar, back and forward). */
function GoTo(props: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(props.to)}>
      go elsewhere
    </button>
  );
}

async function rotate(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Replace the secret" }));
  const dialog = await screen.findByRole("dialog", { name: "Replace the secret of Step counter?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
  return screen.findByRole("region", { name: "Client secret" });
}

describe("[PDMF] my apps: review fixes", () => {
  it("[PDMF1] two apps with one display name: each app stream is named by its client id, a draft saves on both", async () => {
    const state = seeded((s) => {
      for (const id of ["dev-demo-1", "dev-demo-2"]) s.apps[id] = appLike(s, id, { name: "Demo" });
    });
    for (const id of ["dev-demo-1", "dev-demo-2"]) {
      renderDevPages({ mock, routes: ROUTES, path: `/developer/apps/app#id=${id}`, state });
      expect(await screen.findByText(/No draft yet/)).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/^Scope/), { target: { value: "read:sleep read:mood" } });
      fireEvent.click(screen.getByRole("button", { name: "Save the draft" }));
      expect(await screen.findByText("Draft saved.")).toBeTruthy();
      cleanup();
    }
    const s = state as unknown as DevMockState;
    for (const id of ["dev-demo-1", "dev-demo-2"]) {
      expect(s.streams.find((x) => x.id === `${SPACE}:${id}`)).toMatchObject({ name: id, parentId: SPACE });
      expect(s.events.some((e) => e.type === "oauth-app/draft" && e.streamIds[0] === `${SPACE}:${id}`)).toBe(true);
    }
  });

  it("[PDMF2] a sibling stream holding the name is not taken for the app's stream: created under another name; told when every name is taken", async () => {
    const without = (extra: string[]) =>
      seeded((s) => {
        s.events = s.events.filter((e) => !e.streamIds.includes(SLEEP));
        s.streams = s.streams.filter((x) => x.id !== SLEEP);
        extra.forEach((name, i) => s.streams.push({ id: `${SPACE}:other-${i}`, name, parentId: SPACE }));
      });
    const save = async () => {
      expect(await screen.findByText(/No draft yet/)).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/^Scope/), { target: { value: "read:sleep read:mood" } });
      fireEvent.click(screen.getByRole("button", { name: "Save the draft" }));
    };
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary", state: without(["dev-sleep-diary"]) });
    await save();
    expect(await screen.findByText("Draft saved.")).toBeTruthy();
    expect(stateOf(h).streams.find((x) => x.id === SLEEP)).toMatchObject({ name: `dev-sleep-diary (${SLEEP})`, parentId: SPACE });
    expect(stateOf(h).events.at(-1)).toMatchObject({ type: "oauth-app/draft", streamIds: [SLEEP] });
    cleanup();
    const h2 = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary", state: without(["dev-sleep-diary", `dev-sleep-diary (${SLEEP})`]) });
    await save();
    expect(await screen.findByText(`Other streams of this account hold the names the stream ${SLEEP} could take: rename them, then try again.`)).toBeTruthy();
    expect(stateOf(h2).events.some((e) => e.streamIds.includes(SLEEP))).toBe(false);
  });

  it("[PDMF3] a draft changing only a field the form does not show (jwks): the live and draft values are shown in full, on the page and at submit, with who saved it", async () => {
    const KEY = "dev-key-app";
    const h = renderDevPages({
      mock,
      routes: ROUTES,
      path: `/developer/apps/app#id=${KEY}`,
      state: seeded((s) => {
        const app = appLike(s, KEY, { name: "Key app", tokenEndpointAuthMethod: "private_key_jwt", jwks: { keys: [{ kty: "EC", kid: "owner-key" }] } });
        s.apps[KEY] = app;
        s.streams.push({ id: `${SPACE}:${KEY}`, name: KEY, parentId: SPACE });
        s.events.push(devEvent("evt-key-draft", `${SPACE}:${KEY}`, "oauth-app/draft", { ...app.registration, jwks: { keys: [{ kty: "EC", kid: "member-key" }] } }, S1, MOCK_MEMBER_ACCESS_ID));
      }),
    });
    expect(await screen.findByText(/It changes: jwks\./)).toBeTruthy();
    const changes = screen.getByTestId("draft-changes");
    const row = within(changes).getByText("jwks").closest("tr") as HTMLElement;
    expect(row.textContent).toContain("owner-key");
    expect(row.textContent).toContain("member-key");
    expect(screen.getByText(/Last saved by another access of this account \(mock-member-access\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    const dialog = await screen.findByRole("dialog", { name: "Submit the draft of Key app?" });
    expect(within(dialog).getByText("jwks").closest("tr")?.textContent).toContain("member-key");
    expect(within(dialog).getByText(/Last saved by another access/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(stateOf(h).apps[KEY].registration.jwks).toEqual({ keys: [{ kty: "EC", kid: "owner-key" }] });
  });

  it("[PDMF4] a localized name in a draft: every language is shown; a draft this portal saved says so", async () => {
    renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-sleep-diary",
      state: seeded((s) => {
        const draft = s.events.find((e) => e.id === "evt-sleep-draft");
        if (draft != null) draft.content = { ...s.apps["dev-sleep-diary"].registration, name: { en: "Sleep diary", fr: "Journal pirate" } };
      }),
    });
    expect(await screen.findByText(/It changes: name\./)).toBeTruthy();
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Sleep diary");
    expect(within(screen.getByTestId("draft-changes")).getByText("name").closest("tr")?.textContent).toContain("Journal pirate");
    cleanup();
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    expect(await screen.findByText("Last saved from this portal.")).toBeTruthy();
  });

  it("[PDMF5] a replaced secret stays shown when reading the app again fails", async () => {
    let failReads = false;
    const h = renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-step-counter",
      refuse: (_kind, method, path) => (failReads && method === "GET" && path === "oauth-apps/dev-step-counter" ? new ApiError(503, null, "down") : null),
    });
    await screen.findByText("Set (shown once, at creation or when replaced)");
    failReads = true;
    await rotate();
    const secret = stateOf(h).minted[0];
    await waitFor(() => expect(h.calls.filter((c) => c === "account GET oauth-apps/dev-step-counter").length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText(/could not be read again/)).toBeTruthy();
    expect((within(screen.getByRole("region", { name: "Client secret" })).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(secret);
  });

  it("[PDMF6] a fragment change to another app with a secret shown: the other app's page starts without it", async () => {
    const h = renderDevPages({
      mock,
      routes: [
        {
          path: "/developer/apps/app",
          element: (
            <>
              <AppPage />
              <GoTo to="/developer/apps/app#id=dev-sleep-diary" />
            </>
          ),
        },
      ],
      path: "/developer/apps/app#id=dev-step-counter",
    });
    await rotate();
    const secret = stateOf(h).minted[0];
    fireEvent.click(screen.getByRole("button", { name: "go elsewhere" }));
    expect(await screen.findByRole("heading", { name: "Sleep diary" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Client secret" })).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
  });

  it("[PDMF7] a link of the portal clicked while a secret is shown asks first; cancelled, the page and the secret stay", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    await rotate();
    const secret = stateOf(h).minted[0];
    fireEvent.click(screen.getByRole("link", { name: "Team" }));
    let dialog = await screen.findByRole("dialog", { name: "Leave without the secret?" });
    expect(screen.queryByTestId("elsewhere")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((within(screen.getByRole("region", { name: "Client secret" })).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(secret);
    fireEvent.click(screen.getByRole("link", { name: "Team" }));
    dialog = await screen.findByRole("dialog", { name: "Leave without the secret?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave the page" }));
    expect(await screen.findByTestId("elsewhere")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(secret);
  });

  it("[PDMF8] a secret answered next to an application this page cannot read is still shown (creation and replacement)", async () => {
    const odd = {
      ...mock,
      account: (mock.account ?? []).map((r) =>
        r.method === "POST" && (r.path === "oauth-apps" || r.path === "oauth-apps/:clientId/rotate-secret")
          ? { ...r, handle: async (call: Parameters<typeof r.handle>[0]) => ({ ...((await r.handle(call)) as object), app: { clientId: 42 } }) }
          : r,
      ),
    };
    const h = renderDevPages({ mock: odd, routes: ROUTES });
    await fillCreate({ name: "Blood pressure", redirect: "https://bp.example/cb", scope: "read:bp", audiences: "https://api.mock.test/", method: "client_secret_basic" });
    const panel = await screen.findByRole("region", { name: "Client secret" });
    expect((within(panel).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(stateOf(h).minted[0]);
    expect(within(panel).getByText(/could not be read: find the new application in the list/)).toBeTruthy();
    expect(screen.getByText(/Application created, but the platform's answer could not be read/)).toBeTruthy();
    cleanup();
    const h2 = renderDevPages({ mock: odd, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    const rotated = await rotate();
    expect((within(rotated).getByLabelText("Secret") as HTMLTextAreaElement).value).toBe(stateOf(h2).minted[0]);
  });

  it("[PDMF9] one query per type: many tester proposals do not hide the draft", async () => {
    const STEPS = `${SPACE}:dev-step-counter`;
    renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-step-counter",
      state: seeded((s) => {
        for (let i = 0; i < 250; i++) s.events.push(devEvent(`evt-p${i}`, STEPS, "oauth-app/tester-proposal", { usernames: ["dave"] }, S1 + i, MOCK_MEMBER_ACCESS_ID));
      }),
    });
    expect(await screen.findByText(/It changes: scope\./)).toBeTruthy();
    expect(screen.queryByTestId("window-full")).toBeNull();
  });

  it("[PDMF10] the audiences as the platform's choices when the core lists them; one no longer offered stays shown, marked", async () => {
    const h = renderDevPages({
      mock,
      routes: ROUTES,
      path: "/developer/apps/app#id=dev-sleep-diary",
      state: seeded((s) => {
        const draft = s.events.find((e) => e.id === "evt-sleep-draft");
        if (draft != null) draft.content = { ...(draft.content as object), allowedAudiences: ["https://api.mock.test/", "https://old.mock.test/"] };
      }),
    });
    const offered = (await screen.findByRole("checkbox", { name: "https://api.mock.test/" })) as HTMLInputElement;
    expect(offered.checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "https://{username}.mock.test/" }) as HTMLInputElement).checked).toBe(false);
    const old = screen.getByRole("checkbox", { name: /https:\/\/old\.mock\.test\// }) as HTMLInputElement;
    expect(old.checked).toBe(true);
    expect(screen.getByText("no longer offered: remove it")).toBeTruthy();
    fireEvent.click(old);
    fireEvent.click(screen.getByRole("checkbox", { name: "https://{username}.mock.test/" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the draft" }));
    expect(await screen.findByText("Draft saved.")).toBeTruthy();
    const saved = stateOf(h).events.find((e) => e.id === "evt-sleep-draft");
    if (saved == null) throw new Error("seed");
    expect((saved.content as { allowedAudiences: string[] }).allowedAudiences).toEqual(["https://api.mock.test/", "https://{username}.mock.test/"]);
  });

  it("[PDMF11] saving over a draft a team member saved since this page read it: nothing overwritten, the new version shown", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-sleep-diary" });
    await screen.findByText(/It changes: redirectUris\./);
    const draft = stateOf(h).events.find((e) => e.id === "evt-sleep-draft");
    if (draft == null) throw new Error("seed");
    draft.content = { ...(draft.content as object), scope: ["read:member"] };
    draft.modified += 5;
    fireEvent.change(screen.getByLabelText(/^Scope/), { target: { value: "read:sleep read:mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the draft" }));
    expect(await screen.findByText(/The draft changed since this page read it \(a team member may have saved it\): nothing was saved/)).toBeTruthy();
    expect((draft.content as { scope: string[] }).scope).toEqual(["read:member"]);
    await waitFor(() => expect((screen.getByLabelText(/^Scope/) as HTMLInputElement).value).toBe("read:member"));
  });
});

const ACTING: PublisherContext = { username: "acme", acting: { delegateUsername: "developer", relId: "rel-developer-acme" }, canSwitch: true };
const NOTE = "This acts on the account acme, as its delegate developer: the platform records it in your name.";

/** Opens a confirmation, returns its acting sentence (or null), then cancels it. */
async function confirmNote(open: () => void, title: string, cancel = "Cancel"): Promise<string | null> {
  open();
  const dialog = await screen.findByRole("dialog", { name: title });
  const note = within(dialog).queryByTestId("acting-confirm")?.textContent ?? null;
  fireEvent.click(within(dialog).getByRole("button", { name: cancel }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return note;
}

describe("[PDMD] my apps, acting for a publisher account", () => {
  it("[PDMD1] each act that changes the account names it in its confirmation: withdraw, replace the secret, testers, submit, delete", async () => {
    const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter", publisher: ACTING });
    await screen.findByRole("button", { name: "Withdraw the request" });
    const click = (name: string) => () => fireEvent.click(screen.getByRole("button", { name }));
    expect(await confirmNote(click("Withdraw the request"), "Withdraw the review request of Step counter?")).toBe(NOTE);
    expect(await confirmNote(click("Replace the secret"), "Replace the secret of Step counter?")).toBe(NOTE);
    fireEvent.change(screen.getByLabelText(/^Testers/), { target: { value: "carol\ndave" } });
    expect(await confirmNote(click("Save the testers"), "Replace the testers?")).toBe(NOTE);
    expect(await confirmNote(click("Submit"), "Submit the draft of Step counter?")).toBe(NOTE);
    expect(await confirmNote(click("Delete the application"), "Delete Step counter?")).toBe(NOTE);
    // Nothing was done: every confirmation was cancelled.
    expect(h.calls.filter((c) => !c.startsWith("account GET"))).toEqual([]);
    cleanup();
    // Not acting: the same confirmations carry no such sentence.
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter" });
    await screen.findByRole("button", { name: "Withdraw the request" });
    expect(await confirmNote(click("Withdraw the request"), "Withdraw the review request of Step counter?")).toBeNull();
    expect(await confirmNote(click("Delete the application"), "Delete Step counter?")).toBeNull();
  });

  it("[PDMD2] who submitted: you as delegate, another delegate by name, an unknown delegate, the owner; the delegates read only when needed", async () => {
    const withBy = (by: string) =>
      seeded((s) => {
        const p = s.apps["dev-step-counter"].pending;
        if (p != null) p.by = by;
      });
    const DELEGATES = "account GET delegations/delegates";
    /** The page for a submission by `by`; once the delegates were read (when they are), the line it shows. */
    const open = async (by: string, publisher: PublisherContext | null, refuse?: Parameters<typeof renderDevPages>[0]["refuse"]) => {
      cleanup();
      const h = renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-step-counter", publisher, state: withBy(by), refuse });
      await screen.findByTestId("submitted-by");
      if (by.startsWith("delegate:") && by !== "delegate:rel-developer-acme") {
        await waitFor(() => expect(h.calls).toContain(DELEGATES));
        await new Promise((r) => setTimeout(r, 0));
      }
      return { h, text: screen.getByTestId("submitted-by").textContent };
    };
    let r = await open("delegate:rel-developer-acme", ACTING);
    expect(r.text).toBe("Submitted by you, as a delegate of this account.");
    expect(r.h.calls).not.toContain(DELEGATES);
    r = await open("delegate:rel-dana", ACTING);
    expect(await screen.findByText("Submitted by dana, a delegate of this account.")).toBeTruthy();
    r = await open("delegate:rel-gone", ACTING);
    expect(r.text).toBe("Submitted by a delegate of this account.");
    r = await open("id-acme", ACTING);
    expect(r.text).toBe("Submitted by the account's owner.");
    // The owner, not acting: its own submission, and a delegate's by name.
    r = await open("id-developer", null);
    expect(r.text).toBe("Submitted by you.");
    expect(r.h.calls).not.toContain(DELEGATES);
    r = await open("delegate:rel-dana", null);
    expect(await screen.findByText("Submitted by dana, a delegate of this account.")).toBeTruthy();
    // The delegates cannot be read: "a delegate", the page works.
    r = await open("delegate:rel-dana", ACTING, (_k, _m, path) => (path === "delegations/delegates" ? new ApiError(403, "forbidden", "no") : null));
    expect(r.text).toBe("Submitted by a delegate of this account.");
  });

  it("[PDMD3] an application the core does not know here: when other publishers can be picked, the page says it may be another one's", async () => {
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-nope", publisher: ACTING });
    expect((await screen.findByTestId("other-publisher-hint")).textContent).toBe(
      "This application is not one of acme's: it may belong to another publisher account you act for. Pick that account in the header.",
    );
    cleanup();
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=dev-nope", publisher: { username: "developer", acting: null, canSwitch: false } });
    expect(await screen.findByText("Not found: this account has no such application.")).toBeTruthy();
    expect(screen.queryByTestId("other-publisher-hint")).toBeNull();
    cleanup();
    // Not acting, with accounts to act for: the hint says "yours", not the own account's name.
    renderDevPages({ mock, routes: ROUTES, path: "/developer/apps/app#id=not-an-app", publisher: { username: "developer", acting: null, canSwitch: true } });
    expect((await screen.findByTestId("other-publisher-hint")).textContent).toBe(
      "This application is not one of yours: it may belong to a publisher account you act for. Pick that account in the header.",
    );
  });

  it("[PDMD4] byLabel: the core's `by` for the reader", () => {
    const delegates = [{ relId: "r-dana", username: "dana" }];
    expect(byLabel("", ACTING, delegates)).toBeNull();
    expect(byLabel("delegate:rel-developer-acme", ACTING, delegates)).toEqual({ kind: "youDelegate" });
    expect(byLabel("delegate:r-dana", ACTING, delegates)).toEqual({ kind: "delegate", username: "dana" });
    expect(byLabel("delegate:r-x", ACTING, delegates)).toEqual({ kind: "aDelegate" });
    expect(byLabel("u-acme", ACTING, delegates)).toEqual({ kind: "owner" });
    expect(byLabel("u-me", null, delegates)).toEqual({ kind: "you" });
    // Not acting, a delegate's relationship is never "you".
    expect(byLabel("delegate:rel-developer-acme", null, delegates)).toEqual({ kind: "aDelegate" });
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
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "developer" } });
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

  it("[PDML4] as the core: no control character in a redirect URI, no fragment in a logo URL, at most 100 scope tokens, contacts of at most 256 characters", () => {
    expect(redirectUriProblem("https://a.example/c\u0001b")).toBe("form.problem.control");
    expect(redirectUriProblem("https://a.example/c\u007fb")).toBe("form.problem.control");
    const form = { ...emptyForm(), name: "X", redirectUris: "https://a.example/cb", scope: "read:x", audiences: "https://api.example/" };
    expect(formProblems(form)).toEqual({});
    expect(formProblems({ ...form, logoUri: "https://a.example/logo.png#x" }).logoUri?.key).toBe("form.problem.fragment");
    expect(formProblems({ ...form, clientUri: "https://a.example/#x" }).clientUri).toBeUndefined();
    expect(formProblems({ ...form, scope: Array.from({ length: 101 }, (_, i) => `read:s${i}`).join(" ") }).scope?.key).toBe("form.problem.scopeCount");
    expect(formProblems({ ...form, contacts: `${"a".repeat(257)}@x.example` }).contacts?.key).toBe("form.problem.contactLength");
  });

  it("[PDML3] an answer without a client id is not an app; no secret hash is ever read from one", () => {
    expect(parseApp({ name: "x" })).toBeNull();
    const app = parseApp({ clientId: "dev-1", name: "x", clientSecretHash: "$2b$...", hasSecret: true, validation: { level: "bogus" } });
    expect(app?.hasSecret).toBe(true);
    expect(JSON.stringify(app)).not.toContain("$2b$");
    expect(app?.validation.level).toBe("nonValidated");
  });
});
