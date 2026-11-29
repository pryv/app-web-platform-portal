import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError, FanOut, defineModule, useConfirm, useFanOut, usePortal, type PortalModule } from "../contract";
import { defineMock, type ModuleMock } from "../contract/mock";
import { MODULES } from "../modules";
import App from "./App";
import { MOCK_CLAIM_CODE, MOCK_MFA_CODE, MOCK_SETUP_CODE, MockPortalApi, type MockScenario } from "./api/mock";
import type { AccountSession, AdminSession, LoginResult } from "./api/types";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

function renderShell(opts: {
  path?: string;
  scenario?: Partial<MockScenario>;
  modules?: readonly PortalModule[];
  mocks?: ReadonlyArray<readonly [string, ModuleMock]>;
  api?: MockPortalApi;
}) {
  const api = opts.api ?? new MockPortalApi(opts.scenario, { mocks: opts.mocks });
  const modules = opts.modules ?? MODULES;
  render(
    <MemoryRouter initialEntries={[opts.path ?? "/"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={modules}>
        <App modules={modules} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username: string, mfa = false) {
  fireEvent.change(await screen.findByLabelText("Username"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  if (mfa) {
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  }
}

/** A module whose button runs one admin call and shows the answer or the refusal. */
function callProbe(path: string, init?: RequestInit): PortalModule {
  function Probe() {
    const { api } = usePortal();
    const [out, setOut] = useState("");
    return (
      <>
        <button
          type="button"
          onClick={() =>
            api.admin<{ ok: boolean }>(path, init).then(
              (r) => setOut(`done ${String(r.ok)}`),
              (e: unknown) => setOut(`refused ${e instanceof ApiError ? `${e.status} ${e.id} ${e.stepUpRequired}` : String(e)}`),
            )
          }
        >
          Run
        </button>
        <p data-testid="probe-out">{out}</p>
      </>
    );
  }
  return defineModule({ id: "x-probe", space: "admin", routes: [{ path: "probe", element: <Probe /> }], requires: {} });
}

const probeMock: [string, ModuleMock] = [
  "x-probe",
  defineMock({
    admin: [
      { method: "POST", path: "admin/x-probe/delete", permission: "users:delete", handle: () => ({ ok: true }) },
      { method: "GET", path: "admin/x-fan", permission: "users:read", handle: (call) => ({ ok: true, core: call.core?.id }) },
    ],
  }),
];

/** The mock API, recording the personal tokens it issues and ends; a step-up can be made to fail once. */
class TokenLedger extends MockPortalApi {
  readonly issued: string[] = [];
  readonly ended: string[] = [];
  failNextStepUp = false;

  override async login(username: string, password: string): Promise<LoginResult> {
    const result = await super.login(username, password);
    if (result.kind === "signed-in") this.issued.push(result.account.token);
    return result;
  }

  override async logout(account: AccountSession): Promise<void> {
    this.ended.push(account.token);
    await super.logout(account);
  }

  override async renewAdminSession(account: AccountSession, session: AdminSession, opts: { stepUp?: boolean } = {}): Promise<AdminSession> {
    if (opts.stepUp === true && this.failNextStepUp) {
      this.failNextStepUp = false;
      throw new ApiError(500, "unexpected-error", "step-up failed for the test");
    }
    return await super.renewAdminSession(account, session, opts);
  }
}

describe("[FLOW] shell flows against the mock API", () => {
  it("[FLOW9] step-up after a new sign-in: the replaced personal token is ended, and so is a new one whose step-up failed", async () => {
    const api = new TokenLedger({ mfa: [] }, { mocks: [probeMock] });
    renderShell({ path: "/probe", modules: [callProbe("admin/x-probe/delete", { method: "POST" })], api });
    await signIn("owner");
    await screen.findByRole("button", { name: "Run" });
    const first = api.issued[0];
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    // The current sign-in is too old: its token stays (it is still the session's).
    expect(api.ended).toEqual([]);
    api.failNextStepUp = true;
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(await within(dialog).findByText("step-up failed for the test")).toBeTruthy();
    const failed = api.issued[1];
    await waitFor(() => expect(api.ended).toEqual([failed]));
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("done true"));
    const current = api.issued[2];
    await waitFor(() => expect(api.ended).toEqual([failed, first]));
    expect(api.ended).not.toContain(current);
  });

  it("[FLOW10] account and setup calls refused before any request reject, as admin calls do", async () => {
    class Throwing extends MockPortalApi {
      override accountCall<T>(): Promise<T> {
        throw new Error("not a relative API path: ../x");
      }
      override setupCall<T>(): Promise<T> {
        throw new Error("not a relative API path: ../x");
      }
    }
    function Probe() {
      const { api } = usePortal();
      const [out, setOut] = useState("");
      return (
        <>
          <button
            type="button"
            onClick={() => {
              let thrown = false;
              let account: Promise<unknown> = Promise.resolve();
              try {
                account = api.account("../x");
              } catch {
                thrown = true;
              }
              account.then(
                () => setOut(`thrown ${String(thrown)} resolved`),
                (e: unknown) => setOut(`thrown ${String(thrown)} rejected ${(e as Error).message}`),
              );
            }}
          >
            Call
          </button>
          <p data-testid="probe-out">{out}</p>
        </>
      );
    }
    const probe = defineModule({ id: "x-throw", space: "admin", routes: [{ path: "throw", element: <Probe /> }], requires: {} });
    renderShell({ path: "/throw", modules: [probe], api: new Throwing({ mfa: [] }) });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Call" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("thrown false rejected not a relative API path: ../x"));
  });

  it("[FLOW1] step-up: the refused act asks for the password and the code, then runs once", async () => {
    const api = renderShell({ path: "/probe", modules: [callProbe("admin/x-probe/delete", { method: "POST" })], mocks: [probeMock] });
    await signIn("owner", true);
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("done true"));
    // Older than the step-up window: a new sign-in is needed.
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    fireEvent.change(await within(dialog).findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("done true"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls.filter((c) => c === "stepUpAdminSession")).toHaveLength(2);
    expect(api.calls.filter((c) => c === "admin core-a admin/x-probe/delete")).toHaveLength(3);
  });

  it("[FLOW2] step-up: a recent sign-in steps up without a prompt; cancelling rejects with step-up-cancelled", async () => {
    const api = renderShell({ path: "/probe", modules: [callProbe("admin/x-probe/delete", { method: "POST" })], mocks: [probeMock], scenario: { mfa: [] } });
    await signIn("owner");
    await screen.findByRole("button", { name: "Run" });
    api.expireStepUp({ sessionsOnly: true });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("done true"));
    expect(screen.queryByRole("dialog")).toBeNull();
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("refused 0 step-up-cancelled false"));
    // One call, not repeated after the cancel.
    expect(api.calls.filter((c) => c === "admin core-a admin/x-probe/delete")).toHaveLength(3);
  });

  it("[FLOW3] an account without a role redeems an administrator code and gets its admin session", async () => {
    const api = renderShell({ path: "/" });
    await signIn("developer");
    fireEvent.click(await screen.findByRole("link", { name: "Enter an administrator code" }));
    const input = await screen.findByLabelText(/Administrator code/);
    fireEvent.change(input, { target: { value: "WRONG" } });
    fireEvent.click(screen.getByRole("button", { name: "Redeem the code" }));
    expect(await screen.findByText("This code is unknown, expired or already used.")).toBeTruthy();
    fireEvent.change(input, { target: { value: MOCK_CLAIM_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Redeem the code" }));
    expect(await screen.findByText("viewer at scope platform")).toBeTruthy();
    await waitFor(() => expect(api.calls.filter((c) => c === "openAdminSession")).toHaveLength(2));
    fireEvent.click(screen.getByRole("link", { name: "Continue to the administration" }));
    expect(await screen.findByRole("heading", { name: "Administration" })).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Administration" })).getByRole("link", { name: "Overview" })).toBeTruthy();
  });

  it("[FLOW4] my roles: grants, what they give here, this core's local policy", async () => {
    renderShell({
      path: "/my-roles",
      scenario: {
        mfa: [],
        localPolicy: { acceptReplicatedGrants: true, requireLocalScope: ["users:delete"], localRoles: [] },
        denied: { owner: { "core-a": [{ permission: "users:delete", reason: "local-policy" }] } },
      },
    });
    await signIn("owner");
    expect(await screen.findByRole("heading", { name: "My roles" })).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "owner" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "platform" })).toBeTruthy();
    expect(screen.getByTestId("my-permissions").textContent).toContain("users:read");
    expect(screen.getByText("users:delete: this core's local policy needs a grant made on this core")).toBeTruthy();
    expect(screen.getByText(/requires a grant made on this core for: users:delete/)).toBeTruthy();
  });

  it("[FLOW5] setup: the setup code opens a setup session; a step signs in, makes the first administrator and finishes", async () => {
    function Step() {
      const { setup, api, username } = usePortal();
      const [out, setOut] = useState("");
      return (
        <>
          <p data-testid="setup-open">{String(setup?.open)}</p>
          <p data-testid="setup-user">{username}</p>
          <button
            type="button"
            onClick={async () => {
              const checks = await api.setup<{ checks: unknown[] }>("setup/checks");
              await api.setupFirstAdmin();
              await api.setup("setup/finish", { method: "POST" });
              await setup?.refresh();
              setOut(`checks ${checks.checks.length}`);
            }}
          >
            Run setup
          </button>
          <p data-testid="setup-out">{out}</p>
        </>
      );
    }
    const step = defineModule({
      id: "x-setup",
      space: "admin",
      nav: [{ label: "Step", path: "x-setup/step" }],
      routes: [{ path: "x-setup/step", element: <Step />, signIn: true }],
      requires: { setup: "pending" },
      wizardStep: { order: 1, optional: false },
    });
    const api = renderShell({ path: "/setup", modules: [step], scenario: { setup: "pending", mfa: [] } });
    fireEvent.change(await screen.findByLabelText(/Setup code/), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    expect(await screen.findByText("This setup code is unknown or expired.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Setup code/), { target: { value: MOCK_SETUP_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    expect(await screen.findByText("The setup code was accepted: follow the steps below.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Step" }));
    await signIn("developer");
    expect((await screen.findByTestId("setup-open")).textContent).toBe("true");
    expect(api.calls).not.toContain("openAdminSession");
    fireEvent.click(screen.getByRole("button", { name: "Run setup" }));
    // Setup finished: the step is gone (it only exists while pending).
    expect(await screen.findByText("This page is not available while the platform's setup is in this state.")).toBeTruthy();
    expect(api.calls).toEqual(expect.arrayContaining(["setup setup/checks", "setupFirstAdmin", "setup setup/finish"]));
    expect(api.scenario.grants.developer.map((g) => g.role)).toEqual(["owner"]);
  });

  it("[FLOW6] fan-out: one section per core, a core the roles do not reach says so", async () => {
    function Fan() {
      const { api } = usePortal();
      const { results } = useFanOut((core) => api.adminOn<{ core: string }>(core, "admin/x-fan"));
      return <FanOut results={results}>{(data) => <p>answered by {data.core}</p>}</FanOut>;
    }
    const fan = defineModule({ id: "x-fan", space: "admin", routes: [{ path: "fan", element: <Fan /> }], requires: {}, fanOut: true });
    renderShell({
      path: "/fan",
      modules: [fan],
      mocks: [probeMock],
      scenario: { permissions: { support: { "core-a": ["cores:read"], "core-b": ["users:read"] } } },
    });
    await signIn("support");
    expect(await screen.findByText("answered by core-b")).toBeTruthy();
    const coreA = screen.getByRole("region", { name: "core-a" });
    expect(await within(coreA).findByText(/Your roles do not reach this core/)).toBeTruthy();
  });

  it("[FLOW7] a confirmation is a built-in dialog: typed text first, Escape cancels", async () => {
    function Danger() {
      const [dialog, confirm] = useConfirm();
      const [out, setOut] = useState("");
      return (
        <>
          {dialog}
          <button
            type="button"
            onClick={async () => setOut(String(await confirm({ title: "Delete alice?", tone: "danger", confirmLabel: "Delete", typeToConfirm: "alice" })))}
          >
            Delete
          </button>
          <p data-testid="confirm-out">{out}</p>
        </>
      );
    }
    const danger = defineModule({ id: "x-danger", space: "admin", routes: [{ path: "danger", element: <Danger /> }], requires: {} });
    renderShell({ path: "/danger", modules: [danger], scenario: { mfa: [] } });
    await signIn("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete alice?" });
    const confirmButton = within(dialog).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type alice to confirm"), { target: { value: "alice" } });
    expect(confirmButton.disabled).toBe(false);
    fireEvent.click(confirmButton);
    await waitFor(() => expect(screen.getByTestId("confirm-out").textContent).toBe("true"));
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("confirm-out").textContent).toBe("false"));
  });

  it("[FLOW8] after setup: the checklist lists the entries of the modules this administrator may open", async () => {
    renderShell({ path: "/after-setup", scenario: { mfa: [] } });
    await signIn("owner");
    const card = (await screen.findByRole("heading", { name: "After setup: what to review next" })).closest("section") as HTMLElement;
    const links = (await within(card).findAllByRole("link")).map((a) => a.textContent);
    expect(links).toEqual(expect.arrayContaining(["Identity of the platform", "Registration policy", "Mail", "Account policy", "Apps"]));
    const order = ["Identity of the platform", "Registration policy", "Mail", "Account policy", "Apps"].map((l) => links.indexOf(l));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
