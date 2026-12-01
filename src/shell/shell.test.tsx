import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { defineModule, usePortal, type PortalModule } from "../contract";
import { MODULES } from "../modules";
import App from "./App";
import { MOCK_MFA_CODE, MockPortalApi, type MockScenario } from "./api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ACTIVITY_STORAGE_KEY, SESSION_STORAGE_KEY } from "./session";
import { ShellProvider } from "./ShellProvider";

function renderShell(opts: { path?: string; scenario?: Partial<MockScenario>; modules?: readonly PortalModule[]; debug?: boolean } = {}) {
  const api = new MockPortalApi(opts.scenario);
  const modules = opts.modules ?? MODULES;
  render(
    <MemoryRouter initialEntries={[opts.path ?? "/"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={modules} debug={opts.debug}>
        <App modules={modules} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username: string) {
  fireEvent.change(await screen.findByLabelText("Username"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

function adminNav() {
  return screen.getByRole("navigation", { name: "Administration" });
}

describe("[SHELL] portal shell against the mock API", () => {
  it("[SHELL1] owner: sign-in, second factor, admin session, overview in the nav and on its page", async () => {
    const api = renderShell({ path: "/overview" });
    await signIn("owner");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeTruthy();
    expect(within(adminNav()).getByRole("link", { name: "Overview" })).toBeTruthy();
    expect(await screen.findByText("core-b")).toBeTruthy();
    expect(api.calls).toContain("portalContext core-a");
    expect(api.calls).toContain("admin core-a admin/cores");
  });

  it("[SHELL2] the session lives in sessionStorage only", async () => {
    renderShell({ path: "/developer/x-example" });
    await signIn("developer");
    await screen.findByTestId("x-example-access");
    expect(sessionStorage.getItem(SESSION_STORAGE_KEY)).toContain("mock-personal");
    for (let i = 0; i < localStorage.length; i++) {
      expect(localStorage.getItem(localStorage.key(i) as string)).not.toContain("mock-");
    }
  });

  it("[SHELL3] a permission missing on this core: absent from nav, route not available", async () => {
    // support may read users on core-b only; on core-a it holds nothing
    const api = renderShell({
      path: "/overview",
      scenario: { permissions: { support: { "core-a": [], "core-b": ["users:read"] } } },
    });
    await signIn("support");
    const reason = await screen.findByText(/Your roles do not give you access/);
    expect(reason.getAttribute("data-gate-reason")).toBe("permission");
    expect(screen.queryByRole("link", { name: "Overview" })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("admin "))).toBe(false);
  });

  it("[SHELL4] debug mode shows the gated module, and the server still refuses the call", async () => {
    renderShell({ path: "/overview", debug: true, scenario: { permissions: { support: { "core-a": [] } } } });
    await signIn("support");
    expect(await screen.findByText(/Debug mode: shown although gated \(permission\)/)).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("[SHELL5] an account without a role gets the developer space, not the admin one", async () => {
    const api = renderShell({ path: "/" });
    await signIn("developer");
    expect(await screen.findByText(/holds no administrator role/)).toBeTruthy();
    expect(api.calls).toContain("openAdminSession");
  });

  it("[SHELL6] the developer space opens no admin session", async () => {
    const api = renderShell({ path: "/developer/x-example" });
    await signIn("developer");
    expect(await screen.findByText(/uses the access "pryv-platform-portal" \(personal\)/)).toBeTruthy();
    expect(api.calls).not.toContain("openAdminSession");
  });

  it("[SHELL7] a module switched off on the core: no nav entry, its page says so", async () => {
    renderShell({
      path: "/developer/x-example",
      scenario: { settings: { contract: 1, spaces: ["admin", "developer"], modules: { disabled: ["x-example"], order: [] } } },
    });
    await signIn("developer");
    expect(await screen.findByText("This page is switched off on this platform.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Example module" })).toBeNull();
  });

  it("[SHELL8] a space switched off on the core", async () => {
    renderShell({
      path: "/developer",
      scenario: { settings: { contract: 1, spaces: ["admin"], modules: { disabled: [], order: [] } } },
    });
    expect(await screen.findByText("This space is not enabled on this platform.")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Space" })).toBeNull();
  });

  it("[SHELL9] setup pending: every page points to the setup, which links the built-in page", async () => {
    renderShell({ path: "/overview", scenario: { setup: "pending" } });
    fireEvent.click(await screen.findByRole("link", { name: "Open the setup" }));
    expect(await screen.findByRole("link", { name: "https://reg.mock.test/system/setup/" })).toBeTruthy();
  });

  it("[SHELL10] an unknown contract is refused at boot", async () => {
    renderShell({ scenario: { settings: { contract: 99, spaces: ["admin"], modules: { disabled: [], order: [] } } } });
    expect(await screen.findByText("This portal version does not match the platform")).toBeTruthy();
  });

  it("[SHELL11] an unreachable platform fails cleanly, with the built-in setup page", async () => {
    const api = new MockPortalApi();
    api.setupStatus = async () => {
      throw new Error("down");
    };
    render(
      <MemoryRouter>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("The platform cannot be reached")).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://reg.mock.test/system/setup/" })).toBeTruthy();
  });

  it("[SHELL12] lockdown readonly: the module renders with a read-only notice and readOnly in its context", async () => {
    let seen: boolean | null = null;
    function Probe() {
      seen = usePortal().readOnly;
      return <p>probe</p>;
    }
    const probe = defineModule({
      id: "x-probe",
      space: "admin",
      routes: [{ path: "probe", element: <Probe /> }],
      requires: { capabilities: ["config"] },
    });
    renderShell({ path: "/probe", modules: [...MODULES, probe], scenario: { mfa: [], lockdown: { config: "readonly" } } });
    await signIn("owner");
    expect(await screen.findByText("probe")).toBeTruthy();
    expect(screen.getByText(/read-only here/)).toBeTruthy();
    expect(seen).toBe(true);
  });

  it("[SHELL13] core switcher: the context is reloaded for the chosen core", async () => {
    const api = renderShell({ path: "/overview", scenario: { mfa: [] } });
    await signIn("owner");
    fireEvent.change(await screen.findByLabelText("Core"), { target: { value: "core-b" } });
    await waitFor(() => expect(api.calls).toContain("admin core-b admin/cores"));
    expect(api.calls).toContain("portalContext core-b");
  });

  it("[SHELL14] sign out clears the session and closes the admin session", async () => {
    const api = renderShell({ path: "/", scenario: { mfa: [] } });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Username")).toBeTruthy();
    expect(api.calls).toContain("closeAdminSession");
    expect(api.calls).toContain("logout");
    expect(sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it("[SHELL14b] a reload past the idle limit comes back locked and ends both sessions", async () => {
    const account = { username: "owner", apiEndpoint: "https://owner.mock.test/", token: "mock-personal-9" };
    const admin = {
      token: "mock-admin-9",
      expiresAt: Date.now() + 3_600_000,
      userId: "id-owner",
      homeCore: "core-a",
      mfaAt: null,
      stepUpFresh: false,
      permissions: [],
      homeCoreUrl: "https://core-a.mock.test/",
    };
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ account, admin }));
    sessionStorage.setItem(ACTIVITY_STORAGE_KEY, String(Date.now() - (DEFAULT_LOCAL_SETTINGS.idleMinutes + 1) * 60_000));
    const api = renderShell({ path: "/overview" });
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
    await waitFor(() => expect(api.calls).toEqual(expect.arrayContaining(["closeAdminSession", "logout"])));
    expect(sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it("[SHELL16] a core without portal settings: both spaces, every module", async () => {
    renderShell({ path: "/developer/x-example", scenario: { settings: null } });
    await signIn("developer");
    expect(await screen.findByTestId("x-example-access")).toBeTruthy();
  });

  it("[SHELL17] admin MFA required and the sign-in had none: said so, not 'no role'", async () => {
    renderShell({ path: "/", scenario: { mfa: [], adminMfaRequired: true } });
    await signIn("owner");
    expect(await screen.findByText(/Administrators sign in with their second factor/)).toBeTruthy();
    expect(screen.queryByText(/holds no administrator role/)).toBeNull();
  });

  it("[SHELL18] the second factor proved at sign-in opens the admin session when MFA is required", async () => {
    renderShell({ path: "/overview", scenario: { adminMfaRequired: true } });
    await signIn("owner");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeTruthy();
  });

  it("[SHELL19] claim: the 'second factor' refusal of a sign-in is gone once the account signs in again with its factor", async () => {
    const api = renderShell({ path: "/claim", scenario: { mfa: [], adminMfaRequired: true } });
    await signIn("developer");
    fireEvent.change(await screen.findByLabelText(/Administrator code/), { target: { value: "MOCK-CODE" } });
    fireEvent.click(screen.getByRole("button", { name: "Redeem the code" }));
    const refusal = /Administrators sign in with their second factor on this platform: sign out/;
    expect(await screen.findByText(refusal)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    api.scenario.mfa.push("developer");
    await signIn("developer");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByLabelText(/Administrator code/)).toBeTruthy();
    expect(screen.queryByText(refusal)).toBeNull();
  });

  it("[SHELL20] an account with a delegate: the admin session is refused, the page says why and offers no code", async () => {
    const api = renderShell({ path: "/", scenario: { mfa: [], withDelegate: ["owner"] } });
    await signIn("owner");
    expect(await screen.findByText(/The account owner has a delegate \(or a pending delegation request\)/)).toBeTruthy();
    expect(screen.getByText(/detach its delegates \(or cancel the request\) from a sign-in of the account itself/)).toBeTruthy();
    expect(screen.queryByText(/holds no administrator role/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Enter an administrator code" })).toBeNull();
    expect(api.calls).toContain("openAdminSession");
  });

  it("[SHELL21] claim with an account that has a delegate: refused, said so, the code is not used", async () => {
    const api = renderShell({ path: "/claim", scenario: { mfa: [], withDelegate: ["developer"] } });
    await signIn("developer");
    fireEvent.change(await screen.findByLabelText(/Administrator code/), { target: { value: "MOCK-CODE" } });
    fireEvent.click(screen.getByRole("button", { name: "Redeem the code" }));
    expect(await screen.findByText(/an account with a delegate holds no administrator role\. The code was not used/)).toBeTruthy();
    expect(api.scenario.claimCodes["MOCK-CODE"]).toBeTruthy();
    expect(api.scenario.grants.developer).toBeUndefined();
  });

  it("[SHELL22] a renewal refused because the account now has a delegate: at its end, the sign-in page says why", async () => {
    let at = 1_700_000_000_000;
    const now = () => at;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const api = new MockPortalApi({ mfa: [] }, { now });
      render(
        <MemoryRouter initialEntries={["/my-roles"]}>
          <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES} now={now}>
            <App modules={MODULES} />
          </ShellProvider>
        </MemoryRouter>,
      );
      await signIn("owner");
      expect(await screen.findByRole("heading", { name: "My roles" })).toBeTruthy();
      api.scenario.withDelegate.push("owner");
      // Active, four minutes before the end: the renewal is refused.
      at += 56 * 60_000;
      fireEvent.keyDown(window);
      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      await waitFor(() => expect(api.calls).toContain("renewAdminSession"));
      // A minute later, still active: not asked again (it would be refused again).
      at += 61_000;
      fireEvent.keyDown(window);
      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(api.calls.filter((c) => c === "renewAdminSession")).toHaveLength(1);
      // Active until the end.
      at += 3 * 60_000;
      fireEvent.keyDown(window);
      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(await screen.findByText(/Your administrator session ended: this account now has a delegate/)).toBeTruthy();
      expect(screen.queryByText("Your session ended. Sign in again.")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("[SHELL15] a failing module shows an error card, the shell stays up", async () => {
    function Broken(): never {
      throw new Error("module bug");
    }
    const broken = defineModule({ id: "x-broken", space: "developer", routes: [{ path: "broken", element: <Broken /> }], requires: {} });
    const original = console.error;
    console.error = () => {};
    try {
      renderShell({ path: "/developer/broken", modules: [...MODULES, broken] });
      await signIn("developer");
      expect(await screen.findByText("Something went wrong on this page")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    } finally {
      console.error = original;
    }
  });
});
