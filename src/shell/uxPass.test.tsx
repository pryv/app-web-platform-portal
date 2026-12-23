import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineModule, usePortal, type PortalModule } from "../contract";
import { MODULES } from "../modules";
import App from "./App";
import { MOCK_MFA_CODE, MockPortalApi, type MockScenario } from "./api/mock";
import type { AccountSession, AdminSession } from "./api/types";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

function renderShell(opts: { path?: string; scenario?: Partial<MockScenario>; modules?: readonly PortalModule[]; api?: MockPortalApi; now?: () => number }) {
  const api = opts.api ?? new MockPortalApi(opts.scenario, opts.now != null ? { now: opts.now } : undefined);
  const modules = opts.modules ?? MODULES;
  render(
    <MemoryRouter initialEntries={[opts.path ?? "/"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={modules} now={opts.now}>
        <App modules={modules} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username: string) {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

/** An admin page whose buttons open and close a long operation (`holdSession`). */
function holdProbe(): PortalModule {
  function Probe() {
    const { api } = usePortal();
    const release = useRef<(() => void) | null>(null);
    return (
      <>
        <button type="button" onClick={() => (release.current = api.holdSession?.() ?? null)}>
          Start the run
        </button>
        <button type="button" onClick={() => release.current?.()}>
          End the run
        </button>
      </>
    );
  }
  return defineModule({ id: "x-hold", space: "admin", nav: [{ label: "Hold", path: "hold" }], routes: [{ path: "hold", element: <Probe /> }], requires: {} });
}

const tick = () =>
  act(async () => {
    vi.advanceTimersByTime(15_000);
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("[SHUX] shell: session, gates, navigation", () => {
  it("[SHUX1] a minute before the idle lock a dialog says so; Stay signed in keeps the session", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderShell({ path: "/my-roles", scenario: { mfa: [] }, now });
    await signIn("owner");
    expect(await screen.findByRole("heading", { name: "My roles" })).toBeTruthy();
    at += DEFAULT_LOCAL_SETTINGS.idleMinutes * 60_000 - 40_000;
    await tick();
    const dialog = await screen.findByRole("dialog", { name: "You will be signed out" });
    // The one button holds the focus: Enter keeps the session.
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Stay signed in" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay signed in" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    at += 60_000;
    await tick();
    expect(screen.getByRole("heading", { name: "My roles" })).toBeTruthy();
  });

  it("[SHUX2] a long operation a page holds counts as activity; once it ends, the idle lock applies again", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderShell({ path: "/hold", scenario: { mfa: [] }, modules: [...MODULES, holdProbe()], now });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Start the run" }));
    // Longer than the idle period, within the hold's cap.
    for (let i = 0; i < 4; i++) {
      at += 5 * 60_000;
      await tick();
    }
    expect(screen.getByRole("button", { name: "End the run" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End the run" }));
    at += (DEFAULT_LOCAL_SETTINGS.idleMinutes + 1) * 60_000;
    await tick();
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
  });

  it("[SHUX11] a hold never released lapses after its cap: the idle lock then applies", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderShell({ path: "/hold", scenario: { mfa: [] }, modules: [...MODULES, holdProbe()], now });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Start the run" }));
    for (let i = 0; i < 3; i++) {
      at += 5 * 60_000;
      await tick();
    }
    // Fifteen minutes: the hold still counts.
    expect(screen.getByRole("button", { name: "End the run" })).toBeTruthy();
    for (let i = 0; i < 4; i++) {
      at += 5 * 60_000;
      await tick();
    }
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
  });

  it("[SHUX12] a hold does not count while the step-up prompt waits for the person", async () => {
    function Probe() {
      const { api } = usePortal();
      return (
        <>
          <button type="button" onClick={() => void api.holdSession?.()}>
            Start the run
          </button>
          <button type="button" onClick={() => void api.stepUp?.().catch(() => {})}>
            Ask for a step-up
          </button>
        </>
      );
    }
    const probe = defineModule({ id: "x-hold-step", space: "admin", nav: [{ label: "Hold", path: "hold" }], routes: [{ path: "hold", element: <Probe /> }], requires: {} });
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const api = renderShell({ path: "/hold", modules: [...MODULES, probe], now });
    await signIn("owner");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start the run" }));
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Ask for a step-up" }));
    await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    for (let i = 0; i < 4; i++) {
      at += 5 * 60_000;
      await tick();
    }
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
  });

  it("[SHUX13] holds end at sign-out: a run left settling does not keep the next sign-in open", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderShell({ path: "/hold", scenario: { mfa: [], accountAppUrl: null }, modules: [...MODULES, holdProbe()], now });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Start the run" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await signIn("owner");
    await screen.findByRole("heading", { level: 1, name: "Administration" });
    for (let i = 0; i < 4; i++) {
      at += 5 * 60_000;
      await tick();
    }
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
  });

  it("[SHUX14] the idle warning left unanswered still ends in the lock", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderShell({ path: "/my-roles", scenario: { mfa: [] }, now });
    await signIn("owner");
    expect(await screen.findByRole("heading", { name: "My roles" })).toBeTruthy();
    at += DEFAULT_LOCAL_SETTINGS.idleMinutes * 60_000 - 40_000;
    await tick();
    expect(await screen.findByRole("dialog", { name: "You will be signed out" })).toBeTruthy();
    at += 60_000;
    await tick();
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "You will be signed out" })).toBeNull();
  });

  it("[SHUX3] a page the roles do not open names what is missing here and links to My roles and to a page they open", async () => {
    renderShell({ path: "/dns", scenario: { mfa: [] } });
    await signIn("support");
    const card = await screen.findByRole("heading", { level: 1, name: "Not available" });
    const section = card.closest("section") as HTMLElement;
    expect(within(section).getByTestId("gate-missing").textContent).toMatch(/^Missing on core-a: /);
    expect(within(section).getByRole("link", { name: "My roles" }).getAttribute("href")).toBe("/my-roles");
    expect(within(section).getByRole("link", { name: /^Open / })).toBeTruthy();
  });

  it("[SHUX4] the administration failing to open for another reason than a refusal: said so with Try again, no 'no role' sentence", async () => {
    class Flaky extends MockPortalApi {
      failures = 1;
      override async openAdminSession(account: AccountSession): Promise<AdminSession> {
        if (this.failures-- > 0) throw new Error("Network down");
        return super.openAdminSession(account);
      }
    }
    renderShell({ path: "/", api: new Flaky({ mfa: [] }) });
    await signIn("owner");
    expect(await screen.findByText("The administration could not be opened: Network down")).toBeTruthy();
    expect(screen.queryByText(/holds no administrator role/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Administration", level: 1 })).toBeTruthy();
  });

  it("[SHUX5] no role: the card gives the shell command that settles it and points a developer to the Developers space", async () => {
    renderShell({ path: "/", scenario: { mfa: [] } });
    await signIn("developer");
    expect(await screen.findByText(/holds no administrator role/)).toBeTruthy();
    expect(screen.getByText(/node bin\/admin\.js claim-code --role owner --scope platform/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Developers" }).getAttribute("href")).toBe("/developer");
  });

  it("[SHUX6] the second-factor step takes the focus and offers a way back to another account", async () => {
    renderShell({ path: "/my-roles" });
    await signIn("owner");
    const code = await screen.findByLabelText("Code");
    expect(document.activeElement).toBe(code);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    expect(await screen.findByLabelText("Username or email")).toBeTruthy();
  });

  it("[SHUX7] the step-up prompt: its second step has its own intro, a wrong code is said in the portal's words", async () => {
    function Probe() {
      const { api } = usePortal();
      return (
        <button type="button" onClick={() => void api.stepUp?.().catch(() => {})}>
          Ask for a step-up
        </button>
      );
    }
    const probe = defineModule({ id: "x-step", space: "admin", nav: [{ label: "Step", path: "step" }], routes: [{ path: "step", element: <Probe /> }], requires: {} });
    const api = renderShell({ path: "/step", modules: [...MODULES, probe] });
    await signIn("owner");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await screen.findByRole("button", { name: "Ask for a step-up" });
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Ask for a step-up" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    expect(within(dialog).getByText(/If the account has a second factor, its code is asked next\./)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(await within(dialog).findByText("Enter the code from your authentication app.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: `${MOCK_MFA_CODE}9` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify" }));
    expect(await within(dialog).findByText("This code was refused. Enter the current code from your authentication app.")).toBeTruthy();
  });

  it("[SHUX8] navigation: entries under group headings, one active entry when one page lives under another's path", async () => {
    renderShell({ path: "/oauth-review/publishers", scenario: { mfa: [] } });
    await signIn("owner");
    const nav = await screen.findByRole("navigation", { name: "Administration" });
    const list = within(nav).getByTestId("nav-menu-list");
    await waitFor(() => expect(within(list).getAllByRole("link").length).toBeGreaterThan(5));
    const groups = Array.from(list.querySelectorAll("[data-nav-group]")).map((g) => g.textContent);
    expect(groups).toEqual(["People", "Platform", "Apps", "Reference"]);
    expect(within(list).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual(["Publishers"]);
  });

  it("[SHUX10] a sign-out by hand goes to the space's home: the next account does not land on a page of the previous one", async () => {
    renderShell({ path: "/dns", scenario: { mfa: [], accountAppUrl: null } });
    await signIn("owner");
    await screen.findByRole("heading", { level: 1, name: /DNS/ });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await signIn("support");
    expect(await screen.findByRole("heading", { level: 1, name: "Administration" })).toBeTruthy();
    expect(screen.queryByText("Not available")).toBeNull();
  });

  it("[SHUX9] a browser that keeps no session for the tab: said once after sign-in", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderShell({ path: "/my-roles", scenario: { mfa: [] } });
    await signIn("owner");
    expect((await screen.findByTestId("storage-blocked")).textContent).toBe("This browser does not keep the session for this tab: a reload signs you out.");
  });
});
