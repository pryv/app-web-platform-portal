import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { defineMock } from "../../contract/mock";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MOCK_SETUP_CODE, MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { fakeSetupSession, renderModulePage } from "../config/testHarness";
import { ChecksStep, FinishStep, FirstAdminStep } from "./SetupPage";

const CHECKS = [
  { id: "config", status: "ok", title: "Administration configuration", detail: "portal, setup and administrator session keys are valid." },
  { id: "dns", status: "blocking", title: "DNS delegation", detail: "The embedded DNS server is on but neither dns.publicIp nor core.ip is set." },
  { id: "mfa", status: "info", title: "Second factor", detail: "MFA is off for administrators." },
];

function setupMock(opts: { owner?: boolean } = {}) {
  return defineMock({
    setup: [
      { method: "GET", path: "setup/checks", handle: () => ({ checks: CHECKS }) },
      {
        method: "POST",
        path: "setup/finish",
        handle: () => {
          if (opts.owner !== true) throw new ApiError(400, "invalid-operation", "Setup needs a first administrator before it can finish.");
          return { setup: { state: "ready", readyAt: 1 } };
        },
      },
    ],
  });
}

describe("[PBST] setup steps", () => {
  it("[PBST1] without the setup session a step sends to the setup code", async () => {
    renderModulePage(<ChecksStep />, { mock: setupMock(), setup: fakeSetupSession(false) });
    expect(await screen.findByText("The setup steps need the setup code first.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Enter the setup code" }).getAttribute("href")).toBe("/setup");
  });

  it("[PBST2] checks: every check with its status; blocking ones are counted but never stop the next steps", async () => {
    const h = renderModulePage(<ChecksStep />, { mock: setupMock(), setup: fakeSetupSession() });
    const list = await screen.findByRole("list", { name: "Checks" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("DNS delegation")).toBeTruthy();
    expect(within(list).getByText("Blocking")).toBeTruthy();
    expect(screen.getByText(/1 blocking item\(s\)/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Next: the first administrator" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run the checks again" }));
    await waitFor(() => expect(h.calls.filter((c) => c === "setup GET setup/checks")).toHaveLength(2));
  });

  it("[PBST3] first administrator: confirmed, then the signed-in account holds owner at scope platform", async () => {
    const h = renderModulePage(<FirstAdminStep />, {
      mock: setupMock(),
      setup: fakeSetupSession(),
      username: "alice",
      firstAdmin: () => ({ role: { userId: "id-alice", grants: [{ role: "owner", scope: "platform" }] } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Make alice the first administrator" }));
    const dialog = await screen.findByRole("dialog", { name: "Make alice the first administrator?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Make it the owner" }));
    expect(await screen.findByText("alice is the first administrator.")).toBeTruthy();
    expect(screen.getByText("owner at scope platform")).toBeTruthy();
    expect(h.calls).toEqual(["setupFirstAdmin"]);
  });

  it("[PBST4] first administrator: a sign-in without the required second factor says what to do", async () => {
    renderModulePage(<FirstAdminStep />, {
      mock: setupMock(),
      setup: fakeSetupSession(),
      username: "alice",
      firstAdmin: () => {
        throw new ApiError(403, "forbidden", "second factor", { mfaRequired: true });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Make alice the first administrator" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Make it the owner" }));
    expect(await screen.findByText(/This sign-in of the account did not use one/)).toBeTruthy();
    const box = screen.getByTestId("second-factor-setup");
    expect(within(box).getByText("Set up a second factor for this account in your account settings.")).toBeTruthy();
    expect(within(box).getByText(/sign out \(at the top of the page\), sign in again with it, then repeat this step/)).toBeTruthy();
    expect(within(box).queryByRole("link")).toBeNull();
  });

  it("[PBST4b] first administrator refused for the second factor: a link to the account app's second-factor page, new tab", async () => {
    renderModulePage(<FirstAdminStep />, {
      mock: setupMock(),
      setup: fakeSetupSession(),
      username: "alice",
      accountAppUrl: "https://account.mock.test/",
      firstAdmin: () => {
        throw new ApiError(403, "forbidden", "second factor", { mfaRequired: true });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Make alice the first administrator" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Make it the owner" }));
    const link = await screen.findByRole("link", { name: "Set up a second factor" });
    expect(link.getAttribute("href")).toBe("https://account.mock.test/account/security?username=alice");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("[PBST5] finish: refused without an owner (link to the step), then ready and the checklist", async () => {
    const session = fakeSetupSession();
    renderModulePage(<FinishStep />, { mock: setupMock(), setup: session });
    fireEvent.click(await screen.findByRole("button", { name: "Finish the setup" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Finish the setup?" })).getByRole("button", { name: "Finish" }));
    expect(await screen.findByText(/needs its first administrator before it can finish/)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "First administrator" }).length).toBeGreaterThan(0);
    expect(session.refreshed).toBe(0);
  });

  it("[PBST6] finish: the platform is read again and the page goes to the after-setup checklist", async () => {
    const session = fakeSetupSession();
    renderModulePage(<FinishStep />, { mock: setupMock({ owner: true }), setup: session });
    fireEvent.click(await screen.findByRole("button", { name: "Finish the setup" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Finish" }));
    expect(await screen.findByTestId("navigated")).toBeTruthy();
    expect(session.refreshed).toBe(1);
  });

  it("[PBST7] in the shell: setup code, checks, first administrator, finish, then the checklist", async () => {
    const api = new MockPortalApi({ setup: "pending", mfa: [] });
    render(
      <MemoryRouter initialEntries={["/setup"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText(/Setup code/), { target: { value: MOCK_SETUP_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    await screen.findByText("The setup code was accepted: follow the steps below.");
    fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Checks" }));
    expect(await screen.findByRole("list", { name: "Checks" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Next: the first administrator" }));
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "developer" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make developer the first administrator" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Make it the owner" }));
    fireEvent.click(await screen.findByRole("link", { name: "Next: finish the setup" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish the setup" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(api.scenario.setup).toBe("ready"));
    expect(api.scenario.grants.developer.map((g) => g.role)).toEqual(["owner"]);
    // The checklist opens with the new owner's own admin session.
    fireEvent.click(await screen.findByRole("button", { name: "Continue to the administration as developer" }));
    expect(await screen.findByRole("heading", { name: "After setup: what to review next" })).toBeTruthy();
    expect(api.calls).toContain("openAdminSession");
  });

  /** The shell on the first-administrator step, the setup code redeemed. */
  async function onFirstAdminStep(api: MockPortalApi) {
    render(
      <MemoryRouter initialEntries={["/setup"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText(/Setup code/), { target: { value: MOCK_SETUP_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    await screen.findByText("The setup code was accepted: follow the steps below.");
    fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Checks" }));
    fireEvent.click(await screen.findByRole("link", { name: "Next: the first administrator" }));
  }

  function fillAccount(username: string) {
    const form = screen.getByRole("form", { name: "Create the first administrator's account" });
    fireEvent.change(within(form).getByLabelText("Username"), { target: { value: username } });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: " admin@example.test" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "a-new-password" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create the account and sign in" }));
  }

  it("[PBST8] registration closed during setup: the first administrator's account is created with the setup session, signed in, then made the owner", async () => {
    const api = new MockPortalApi({ setup: "pending", mfa: [] });
    await onFirstAdminStep(api);
    fireEvent.click(await screen.findByRole("button", { name: "Create the account here" }));
    fillAccount("First-Admin ");
    fireEvent.click(await screen.findByRole("button", { name: "Make first-admin the first administrator" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Make it the owner" }));
    expect(await screen.findByText("first-admin is the first administrator.")).toBeTruthy();
    expect(api.registered).toEqual(["first-admin"]);
    // Created, then signed in as any account (the personal token comes from the sign-in).
    expect(api.calls.filter((c) => ["setupRegister", "login", "setupFirstAdmin"].includes(c))).toEqual(["setupRegister", "login", "setupFirstAdmin"]);
    expect(api.scenario.grants["first-admin"].map((g) => g.role)).toEqual(["owner"]);
  });

  it("[PBST12] created but the sign-in after it failed: the creation form is closed and says so; the sign-in above shows why", async () => {
    class LoginFails extends MockPortalApi {
      override async login(): Promise<never> {
        this.calls.push("login");
        throw new ApiError(503, "unavailable", "The core is restarting");
      }
    }
    const api = new LoginFails({ setup: "pending", mfa: [] });
    await onFirstAdminStep(api);
    fireEvent.click(await screen.findByRole("button", { name: "Create the account here" }));
    fillAccount("first-admin");
    expect(await screen.findByText("The account first-admin was created. If it is not signed in yet, sign in with it above.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Create the first administrator's account" })).toBeNull();
    expect(screen.getByText("The core is restarting")).toBeTruthy();
    expect(api.registered).toEqual(["first-admin"]);
  });

  it("[PBST11] an account with a delegate does not become the first administrator: the step says why, nothing is granted", async () => {
    const api = new MockPortalApi({ setup: "pending", mfa: [], withDelegate: ["developer"] });
    await onFirstAdminStep(api);
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "developer" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make developer the first administrator" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Make it the owner" }));
    expect(await screen.findByText(/an account with a delegate does not become an administrator/)).toBeTruthy();
    expect(api.scenario.grants.developer).toBeUndefined();
  });

  it("[PBST9] a refused registration says why and keeps the form; nothing is signed in", async () => {
    const api = new MockPortalApi({ setup: "pending", mfa: [] });
    await onFirstAdminStep(api);
    fireEvent.click(await screen.findByRole("button", { name: "Create the account here" }));
    fillAccount("owner");
    expect(await screen.findByText(/already exists: sign in with it above/)).toBeTruthy();
    expect(api.calls).not.toContain("login");
    expect(screen.getByRole("form", { name: "Create the first administrator's account" })).toBeTruthy();
  });

  it("[PBST10] without a setup session the sign-in of a setup step offers no account creation", async () => {
    const api = new MockPortalApi({ setup: "pending", mfa: [] });
    render(
      <MemoryRouter initialEntries={["/setup/first-admin"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create the account here" })).toBeNull();
  });
});
