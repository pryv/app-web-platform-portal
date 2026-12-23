import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError, FanOut, defineModule, useConfirm, useFanOut, usePortal, type ModuleApi, type PortalModule } from "../contract";
import { defineMock, type ModuleMock } from "../contract/mock";
import { MODULES } from "../modules";
import App from "./App";
import { MOCK_CLAIM_CODE, MOCK_MFA_CODE, MOCK_SETUP_CODE, MockPortalApi, type MockScenario } from "./api/mock";
import type { AccountSession, AdminSession, LoginResult, SetupSession } from "./api/types";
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
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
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

  it("[FLOW11] step-up once the account has a delegate: the prompt says why; the act is not run", async () => {
    const api = new MockPortalApi({ mfa: [] }, { mocks: [probeMock] });
    renderShell({ path: "/probe", modules: [callProbe("admin/x-probe/delete", { method: "POST" })], api });
    await signIn("owner");
    await screen.findByRole("button", { name: "Run" });
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    api.scenario.withDelegate.push("owner");
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(await within(dialog).findByText(/Your sign-in cannot be confirmed for the administration: this account now has a delegate/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("refused 0 step-up-cancelled false"));
    expect(api.calls.filter((c) => c === "admin core-a admin/x-probe/delete")).toHaveLength(1);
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

  it("[FLOW12] a body sent once: the step-up asked for before the call (`stepUp`), and a call marked `once` never repeated after one", async () => {
    function Probe() {
      const { api } = usePortal();
      const [out, setOut] = useState("");
      const run = (first: boolean) => {
        const call = () => api.admin<{ ok: boolean }>("admin/x-probe/delete", { method: "POST" }, { once: true });
        (first ? (api.stepUp?.() ?? Promise.resolve()).then(call) : call()).then(
          (r) => setOut(`done ${String(r.ok)}`),
          (e: unknown) => setOut(`refused ${e instanceof ApiError ? `${e.status} ${e.id} ${e.stepUpRequired}` : String(e)}`),
        );
      };
      return (
        <>
          <button type="button" onClick={() => run(true)}>
            Step up then run
          </button>
          <button type="button" onClick={() => run(false)}>
            Run once
          </button>
          <p data-testid="probe-out">{out}</p>
        </>
      );
    }
    const probe = defineModule({ id: "x-probe", space: "admin", routes: [{ path: "probe", element: <Probe /> }], requires: {} });
    const api = renderShell({ path: "/probe", modules: [probe], mocks: [probeMock], scenario: { mfa: [] } });
    await signIn("owner");
    await screen.findByRole("button", { name: "Run once" });
    const sent = () => api.calls.filter((c) => c === "admin core-a admin/x-probe/delete").length;
    // Not recent: the call marked `once` is refused and not repeated (no prompt).
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Run once" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("refused 403 forbidden true"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent()).toBe(1);
    // The step-up first: the prompt before any call, then the call, sent once.
    fireEvent.click(screen.getByRole("button", { name: "Step up then run" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    expect(sent()).toBe(1);
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByTestId("probe-out").textContent).toBe("done true"));
    expect(sent()).toBe(2);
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
    // The refusal carries the shell command that prints a new code (the command-line page is behind sign-in).
    expect(await screen.findByText("This setup code is unknown or expired.")).toBeTruthy();
    expect(screen.getByText("node bin/admin.js setup-code --new")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Setup code/), { target: { value: MOCK_SETUP_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    // The accepted code opens the first step at once; its sign-in keeps the steps in view.
    expect(await screen.findByRole("navigation", { name: "Setup steps" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "1. Step" }).getAttribute("aria-current")).toBe("step");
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
    // Both cores run the same release, the newest listed: both causes are said, the release named.
    expect(await within(coreA).findByText(/^No answer: it runs \S+, the newest listed: either this needs a later release, or your roles do not reach this core\.$/)).toBeTruthy();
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
    expect(links).toEqual(expect.arrayContaining(["Identity of the platform", "Registration policy", "Mail", "Account policy", "OAuth apps review"]));
    const order = ["Identity of the platform", "Registration policy", "Mail", "Account policy", "OAuth apps review"].map((l) => links.indexOf(l));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

/** The mock API, recording where each account call went and with which token, the delegate tokens issued and the tokens logged out. */
class ActingLedger extends MockPortalApi {
  readonly accountCalls: Array<{ endpoint: string; token: string; path: string }> = [];
  readonly delegateTokens: string[] = [];
  readonly loggedOut: string[] = [];
  readonly personal: string[] = [];
  /** Personal tokens `setupFirstAdmin` was called with. */
  readonly firstAdminTokens: string[] = [];
  /** Make `access-info` of a delegate token name another delegate (a wrong or substituted answer). */
  forgeAccessInfo = false;
  /** Make `access-info` of a delegate token answer 404 (the controlled endpoint's host does not serve it). */
  accessInfoMissing = false;
  /** Every call with a delegate token is refused as an unknown token (a token issued without a live session). */
  refuseDelegateTokens = false;
  /** The next list read fails (unreachable). */
  failListOnce = false;
  /** The next token asked for this account waits for `gate` (a slow core). */
  holdToken: { username: string; gate: Promise<void> } | null = null;
  /** The next account call with a delegate token waits for `gate` before the core reads it (a slow answer). */
  holdActingCall: Promise<void> | null = null;

  override async login(username: string, password: string): Promise<LoginResult> {
    const result = await super.login(username, password);
    if (result.kind === "signed-in") this.personal.push(result.account.token);
    return result;
  }

  override async logout(account: AccountSession): Promise<void> {
    this.loggedOut.push(account.token);
    await super.logout(account);
  }

  override async listControlled(account: AccountSession) {
    if (this.failListOnce) {
      this.failListOnce = false;
      throw new ApiError(0, "unreachable", "network error");
    }
    return await super.listControlled(account);
  }

  override async delegateToken(account: AccountSession, username: string) {
    if (this.holdToken != null && this.holdToken.username === username) {
      const { gate } = this.holdToken;
      this.holdToken = null;
      await gate;
    }
    const creds = await super.delegateToken(account, username);
    this.delegateTokens.push(creds.token);
    return creds;
  }

  override async setupFirstAdmin<T>(setup: SetupSession, account: AccountSession): Promise<T> {
    this.firstAdminTokens.push(account.token);
    return await super.setupFirstAdmin<T>(setup, account);
  }

  override async accountCall<T>(account: AccountSession, path: string, init?: RequestInit): Promise<T> {
    this.accountCalls.push({ endpoint: account.apiEndpoint, token: account.token, path });
    if (this.holdActingCall != null && this.delegateTokens.includes(account.token)) {
      const gate = this.holdActingCall;
      this.holdActingCall = null;
      await gate;
    }
    if (this.refuseDelegateTokens && this.delegateTokens.includes(account.token)) {
      throw new ApiError(403, "invalid-access-token", "Cannot find access from token.");
    }
    if (this.accessInfoMissing && path === "access-info" && this.delegateTokens.includes(account.token)) {
      throw new ApiError(404, "unknown-resource", "Not found");
    }
    const answer = await super.accountCall<T>(account, path, init);
    if (this.forgeAccessInfo && path === "access-info" && this.delegateTokens.includes(account.token)) {
      const a = answer as { delegation: { delegate: { username: string } } };
      return { ...a, delegation: { ...a.delegation, delegate: { username: "mallory" } } } as T;
    }
    return answer;
  }
}

/** Every value of both storages, and the address. */
function storedEverywhere(): string {
  const out: string[] = [window.location.href];
  for (const store of [sessionStorage, localStorage]) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i) ?? "";
      out.push(k, store.getItem(k) ?? "");
    }
  }
  return out.join("\n");
}

/** The developer-space APIs the probe page was given, in order (to call one after its page was left). */
const givenApis: ModuleApi[] = [];

/** A developer-space page: who it acts for, a field typed in, a call of `access-info`, a call outside the developer paths. */
function devProbe(): PortalModule {
  function Probe() {
    const { api, publisher, username } = usePortal();
    const [typed, setTyped] = useState("");
    const [out, setOut] = useState("");
    if (givenApis.at(-1) !== api) givenApis.push(api);
    const show = (p: Promise<unknown>) =>
      p.then(
        (r) => setOut(`as ${(r as { user?: { username?: string } }).user?.username ?? "?"}`),
        (e: unknown) => setOut(`refused ${e instanceof ApiError ? e.id : String(e)}`),
      );
    return (
      <>
        <p data-testid="dev-publisher">{`${publisher?.username ?? ""}|${publisher?.acting?.delegateUsername ?? ""}|${username ?? ""}`}</p>
        <label>
          Draft
          <input value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <button type="button" onClick={() => show(api.account("access-info"))}>
          Who
        </button>
        <button type="button" onClick={() => show(api.account("account", { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" }))}>
          Outside
        </button>
        <p data-testid="dev-out">{out}</p>
      </>
    );
  }
  return defineModule({ id: "x-devprobe", space: "developer", nav: [{ label: "Dev probe", path: "x-devprobe" }], routes: [{ path: "x-devprobe", element: <Probe /> }], requires: {} });
}

/** An admin-space page calling `access-info` on the account. */
function adminProbe(): PortalModule {
  function Probe() {
    const { api } = usePortal();
    const [out, setOut] = useState("");
    return (
      <>
        <button
          type="button"
          onClick={() => api.account<{ user: { username: string }; token?: string }>("access-info").then((r) => setOut(`admin as ${r.user.username}${"token" in r ? " with token" : ""}`))}
        >
          Who here
        </button>
        <p data-testid="admin-out">{out}</p>
      </>
    );
  }
  return defineModule({ id: "x-admprobe", space: "admin", nav: [{ label: "Admin probe", path: "x-admprobe" }], routes: [{ path: "x-admprobe", element: <Probe /> }], requires: {} });
}

/** `owner` is a delegate of `acme` (a fresh scenario each time: the mock changes it). */
const acmeForOwner = (): Partial<MockScenario> => ({
  mfa: [],
  delegations: { owner: [{ relId: "rel-owner-acme", username: "acme", hostSlug: "mock-test", status: "active" }] },
});

/** Picks an account in the header's choice (its options' values are relationship ids). */
async function pick(username: string) {
  const select = (await screen.findByTestId("publisher-switcher")) as HTMLSelectElement;
  const option = [...select.options].find((o) => o.textContent === username);
  if (option == null) throw new Error(`no option ${username}`);
  fireEvent.change(select, { target: { value: option.value } });
}

async function actFor(username: string) {
  await pick(username);
  return await waitFor(() => {
    const banner = screen.getByTestId("acting-banner");
    expect(banner.textContent).toContain(`You are acting for ${username} `);
    return banner;
  });
}

/** A promise and the function that resolves it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function who(): Promise<string> {
  fireEvent.click(await screen.findByRole("button", { name: "Who" }));
  await waitFor(() => expect(screen.getByTestId("dev-out").textContent).not.toBe(""));
  return screen.getByTestId("dev-out").textContent ?? "";
}

describe("[ACTF] acting for a publisher account in the developer space", () => {
  it("[ACTF1] picking the group: the banner, developer calls with the delegate token on the group's endpoint, admin calls on the signed-in account", async () => {
    const api = new ActingLedger(acmeForOwner());
    const modules = [devProbe(), adminProbe()];
    renderShell({ path: "/developer/x-devprobe", modules, api });
    await signIn("owner");
    expect(await who()).toBe("as owner");
    expect(screen.queryByTestId("acting-banner")).toBeNull();
    const banner = await actFor("acme");
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain("You are acting for acme as its delegate owner. What you do here is recorded on acme's account in your name.");
    expect(screen.getByTestId("dev-publisher").textContent).toBe("acme|owner|owner");
    expect(await who()).toBe("as acme");
    const token = api.delegateTokens[0];
    expect(api.accountCalls.at(-1)).toEqual({ endpoint: "https://acme.mock.test/", token, path: "access-info" });
    // The token was checked with access-info before anything else was sent with it.
    const withToken = api.accountCalls.filter((c) => c.token === token);
    expect(withToken[0].path).toBe("access-info");
    // Outside the developer paths: refused before any request.
    const before = api.accountCalls.length;
    fireEvent.click(screen.getByRole("button", { name: "Outside" }));
    await waitFor(() => expect(screen.getByTestId("dev-out").textContent).toBe("refused acting-path-refused"));
    expect(api.accountCalls.length).toBe(before);
    // The tab keeps the choice, never the token.
    expect(JSON.parse(sessionStorage.getItem("platform-portal.publisher") ?? "null")).toEqual({ signedIn: "owner", acting: "acme" });
    expect(storedEverywhere()).not.toContain(token);
    expect(document.body.innerHTML).not.toContain(token);
    // A module never sees the token: the core's access-info answers it, the shell drops it.
    const info = (await (givenApis.at(-1) as ModuleApi).account<Record<string, unknown>>("access-info")) ?? {};
    expect(info.user).toEqual({ username: "acme" });
    expect(Object.keys(info)).not.toContain("token");
    expect(JSON.stringify(info)).not.toContain(token);
    // The admin space always calls the signed-in account, and shows no banner.
    fireEvent.click(screen.getByRole("link", { name: "Administration" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to the administration as owner" }));
    fireEvent.click(within(await screen.findByRole("navigation", { name: "Administration" })).getByRole("link", { name: "Admin probe" }));
    fireEvent.click(await screen.findByRole("button", { name: "Who here" }));
    // ... and its access-info has no token either (the personal one).
    await waitFor(() => expect(screen.getByTestId("admin-out").textContent).toBe("admin as owner"));
    expect(api.accountCalls.at(-1)?.endpoint).toBe("https://owner.mock.test/");
    expect(screen.queryByTestId("acting-banner")).toBeNull();
  });

  it("[ACTF2] a reload obtains the token again (only the choice was kept); sign-out drops it and logs out the personal token only", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    expect(api.delegateTokens).toHaveLength(1);
    // A new provider on the same storage: the page waits, the token is asked for again, the banner is back.
    cleanup();
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    expect(await screen.findByTestId("acting-banner")).toBeTruthy();
    expect(api.delegateTokens).toHaveLength(2);
    expect(await who()).toBe("as acme");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByLabelText("Username or email");
    await waitFor(() => expect(api.loggedOut).toHaveLength(1));
    expect(api.loggedOut).toEqual([api.personal[0]]);
    for (const t of api.delegateTokens) expect(api.loggedOut).not.toContain(t);
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
    expect(screen.queryByTestId("acting-banner")).toBeNull();
  });

  it("[ACTF3] an acting call the core no longer knows the token for: one new token, the call repeated once", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    api.expireActingTokens();
    expect(await who()).toBe("as acme");
    expect(api.delegateTokens).toHaveLength(2);
    expect(new Set(api.delegateTokens).size).toBe(2);
    const fresh = api.delegateTokens[1];
    expect(api.accountCalls.filter((c) => c.path === "access-info").map((c) => c.token).slice(-2)).toEqual([fresh, fresh]);
    expect(storedEverywhere()).not.toContain(fresh);
  });

  it("[ACTF4] the delegation ended (410): acting ends with a notice, the pages act for the signed-in account again", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    api.endDelegation("owner", "acme");
    fireEvent.click(screen.getByRole("button", { name: "Who" }));
    const notice = await screen.findByTestId("acting-notice");
    expect(notice.textContent).toContain("Your delegation for acme ended: the pages act for your own account again.");
    await waitFor(() => expect(screen.queryByTestId("acting-banner")).toBeNull());
    expect(screen.queryByTestId("publisher-switcher")).toBeNull();
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
    expect(await who()).toBe("as owner");
    expect(api.loggedOut).toEqual([]);
  });

  it("[ACTF5] switching publisher remounts the page: what was typed for one account is gone, and a page left never calls again", async () => {
    givenApis.length = 0;
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    fireEvent.change(await screen.findByLabelText("Draft"), { target: { value: "for acme only" } });
    const acmeApi = givenApis.at(-1) as ModuleApi;
    fireEvent.click(screen.getByRole("button", { name: "Back to my account" }));
    await waitFor(() => expect(screen.queryByTestId("acting-banner")).toBeNull());
    expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("");
    expect(screen.getByTestId("dev-publisher").textContent).toBe("owner||owner");
    // The api of the page left is refused, before any request (nothing goes to acme any more).
    const before = api.accountCalls.length;
    await expect(acmeApi.account("access-info")).rejects.toMatchObject({ status: 0, id: "publisher-changed" });
    expect(api.accountCalls.length).toBe(before);
    // And the other way: typed for the own account, gone once acting.
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "mine" } });
    const ownApi = givenApis.at(-1) as ModuleApi;
    await actFor("acme");
    expect(((await screen.findByLabelText("Draft")) as HTMLInputElement).value).toBe("");
    await expect(ownApi.account("access-info")).rejects.toMatchObject({ id: "publisher-changed" });
  });

  it("[ACTF6] a token whose access-info names another delegate is dropped: no banner, told, nothing else sent with it", async () => {
    const api = new ActingLedger(acmeForOwner());
    api.forgeAccessInfo = true;
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await pick("acme");
    const notice = await screen.findByTestId("acting-notice");
    expect(notice.textContent).toContain("acme could not be opened");
    expect(screen.queryByTestId("acting-banner")).toBeNull();
    const token = api.delegateTokens[0];
    expect(api.accountCalls.filter((c) => c.token === token).map((c) => c.path)).toEqual(["access-info"]);
    expect(notice.textContent).not.toContain(token);
    expect(await who()).toBe("as owner");
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
    expect(api.loggedOut).toEqual([]);
  });

  it("[ACTF8] another account of the list whose delegation ended: told, left out of the list; the account acted for stays", async () => {
    const scenario = acmeForOwner();
    scenario.delegations?.owner.push({ relId: "rel-owner-bigco", username: "bigco", hostSlug: "mock-test", status: "active" });
    const api = new ActingLedger(scenario);
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    api.endDelegation("owner", "bigco");
    await pick("bigco");
    expect((await screen.findByTestId("acting-notice")).textContent).toContain("Your delegation for bigco ended: it is no longer offered.");
    expect(screen.getByTestId("acting-banner").textContent).toContain("You are acting for acme");
    const options = [...(screen.getByTestId("publisher-switcher") as HTMLSelectElement).options].map((o) => o.value);
    expect(options).toEqual(["", "rel-owner-acme"]);
    expect(await who()).toBe("as acme");
  });

  it("[ACTF9] renewals are per account: across a double switch (acme, bigco, back to acme) a call is never repeated on another account", async () => {
    givenApis.length = 0;
    const scenario = acmeForOwner();
    scenario.delegations?.owner.push({ relId: "rel-owner-bigco", username: "bigco", hostSlug: "mock-test", status: "active" });
    const api = new ActingLedger(scenario);
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    const acmeApi = givenApis.at(-1) as ModuleApi;
    const settle = (p: Promise<{ user: { username: string } }>) => p.then((r) => r.user.username, (e: unknown) => `refused ${(e as ApiError).id}`);
    // X, for acme: the core no longer knows the token, and the new one is slow to come.
    api.expireActingTokens();
    const slow = deferred();
    api.holdToken = { username: "acme", gate: slow.promise };
    const x = settle(acmeApi.account("access-info"));
    await waitFor(() => expect(api.holdToken).toBeNull());
    // Switch to bigco; its token is unknown to the core too when Y is sent.
    await actFor("bigco");
    const bigcoApi = givenApis.at(-1) as ModuleApi;
    api.expireActingTokens();
    const y = settle(bigcoApi.account("access-info"));
    // Y renews bigco's own token: it never waits on acme's renewal, and never lands on acme.
    expect(await Promise.race([y, new Promise((r) => setTimeout(() => r("stuck on another account's renewal"), 2000))])).toBe("bigco");
    // Back to acme, then acme's slow renewal ends: X goes to acme (its own account), Y stays bigco's.
    await actFor("acme");
    slow.resolve();
    expect(["acme", "refused publisher-changed"]).toContain(await x);
    expect(await y).toBe("bigco");
    const bigcoTokens = new Set(api.accountCalls.filter((c) => c.endpoint === "https://bigco.mock.test/").map((c) => c.token));
    for (const c of api.accountCalls.filter((c) => c.endpoint === "https://acme.mock.test/")) expect(bigcoTokens.has(c.token)).toBe(false);
  });

  it("[ACTF10] sign-out while acting, then another account signs in in the same tab: nothing of the first carries over", async () => {
    givenApis.length = 0;
    const scenario = acmeForOwner();
    if (scenario.delegations != null) scenario.delegations.developer = [{ relId: "rel-dev-acme", username: "acme", hostSlug: "mock-test", status: "active" }];
    const api = new ActingLedger(scenario);
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    const ownerAcmeApi = givenApis.at(-1) as ModuleApi;
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByLabelText("Username or email");
    // A choice stored for the first account (as a restored tab could hold) does not apply to another.
    sessionStorage.setItem("platform-portal.publisher", JSON.stringify({ signedIn: "owner", acting: "acme" }));
    await signIn("developer");
    // The sign-out by hand went to the space's home: the probe is opened from there.
    fireEvent.click(within(await screen.findByRole("main")).getByRole("link", { name: "Dev probe" }));
    expect(await who()).toBe("as developer");
    expect(screen.queryByTestId("acting-banner")).toBeNull();
    const options = [...((await screen.findByTestId("publisher-switcher")) as HTMLSelectElement).options].map((o) => o.value);
    expect(options).toEqual(["", "rel-dev-acme"]);
    const before = api.accountCalls.length;
    await expect(ownerAcmeApi.account("access-info")).rejects.toMatchObject({ id: "publisher-changed" });
    // Even once the new account acts for the same group, the first account's page never calls with its token.
    await actFor("acme");
    const now = api.accountCalls.length;
    await expect(ownerAcmeApi.account("access-info")).rejects.toMatchObject({ id: "publisher-changed" });
    expect(api.accountCalls.length).toBe(now);
    expect(before).toBeLessThanOrEqual(now);
    expect(screen.getByTestId("acting-banner").textContent).toContain("as its delegate developer");
  });

  it("[ACTF17] a renewal that ends after a switch to another account changes nothing: the call is refused, the account acted for stays", async () => {
    givenApis.length = 0;
    const scenario = acmeForOwner();
    scenario.delegations?.owner.push({ relId: "rel-owner-bigco", username: "bigco", hostSlug: "mock-test", status: "active" });
    const api = new ActingLedger(scenario);
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    const acmeApi = givenApis.at(-1) as ModuleApi;
    api.expireActingTokens();
    const slow = deferred();
    api.holdToken = { username: "acme", gate: slow.promise };
    const x = acmeApi.account("access-info").then(
      () => "answered",
      (e: unknown) => `refused ${(e as ApiError).id}`,
    );
    await waitFor(() => expect(api.holdToken).toBeNull());
    await actFor("bigco");
    const before = api.accountCalls.filter((c) => c.endpoint === "https://acme.mock.test/" && c.path === "access-info").length;
    slow.resolve();
    expect(await x).toBe("refused publisher-changed");
    expect(screen.getByTestId("acting-banner").textContent).toContain("You are acting for bigco ");
    expect(await who()).toBe("as bigco");
    // Only the renewal's own check reached acme: the call was not repeated there.
    expect(api.accountCalls.filter((c) => c.endpoint === "https://acme.mock.test/" && c.path === "access-info").length).toBe(before + 1);
  });

  it("[ACTF16] a call of the first account's page answered after another account signed in never renews with the new account", async () => {
    givenApis.length = 0;
    const scenario = acmeForOwner();
    if (scenario.delegations != null) scenario.delegations.developer = [{ relId: "rel-dev-acme", username: "acme", hostSlug: "mock-test", status: "active" }];
    const api = new ActingLedger(scenario);
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    const ownerAcmeApi = givenApis.at(-1) as ModuleApi;
    // X leaves while acme's core is slow to answer it.
    const slow = deferred();
    api.holdActingCall = slow.promise;
    const x = ownerAcmeApi.account("access-info").then(
      () => "answered",
      (e: unknown) => `refused ${(e as ApiError).id}`,
    );
    await waitFor(() => expect(api.holdActingCall).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await signIn("developer");
    await actFor("acme");
    const issued = api.delegateTokens.length;
    // The core no longer knows owner's token when it reads X: X is refused, no token is asked with developer's sign-in for it.
    api.expireActingTokens();
    slow.resolve();
    expect(await x).toBe("refused publisher-changed");
    expect(api.delegateTokens.length).toBe(issued);
  });

  it("[ACTF11] while acting, a setup step's first administrator is still the signed-in account (personal token)", async () => {
    function Step() {
      const { api } = usePortal();
      const [out, setOut] = useState("");
      return (
        <>
          <button type="button" onClick={() => api.setupFirstAdmin().then(() => setOut("done"), (e: unknown) => setOut(`refused ${(e as ApiError).id}`))}>
            First admin
          </button>
          <p data-testid="step-out">{out}</p>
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
    const api = new ActingLedger({ ...acmeForOwner(), setup: "pending" });
    renderShell({ path: "/setup", modules: [step, devProbe()], api });
    fireEvent.change(await screen.findByLabelText(/Setup code/), { target: { value: MOCK_SETUP_CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Start the setup" }));
    // The step's link: in the page's list, or "1. Step" in the steps' navigation when the shell already opened the
    // step (both lead to the same page).
    fireEvent.click((await within(await screen.findByRole("main")).findAllByRole("link", { name: /^(1\. )?Step$/ }))[0]);
    await signIn("owner");
    await screen.findByRole("button", { name: "First admin" });
    // In the developer space (its pages wait for the setup), act for acme.
    fireEvent.click(screen.getByRole("link", { name: "Developers" }));
    await actFor("acme");
    fireEvent.click(await screen.findByRole("link", { name: "Open the setup" }));
    fireEvent.click((await within(await screen.findByRole("main")).findAllByRole("link", { name: /^(1\. )?Step$/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "First admin" }));
    await waitFor(() => expect(screen.getByTestId("step-out").textContent).toBe("done"));
    expect(api.firstAdminTokens).toEqual([api.personal[0]]);
    expect(api.delegateTokens).toHaveLength(1);
    expect(api.firstAdminTokens).not.toContain(api.delegateTokens[0]);
  });

  it("[ACTF12] the idle lock while acting: signed out, the personal token logged out only, the choice removed", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    // Last activity far past the idle limit, then a reload.
    sessionStorage.setItem("platform-portal.activity", "0");
    cleanup();
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    expect(await screen.findByText("You were signed out after a period of inactivity.")).toBeTruthy();
    await waitFor(() => expect(api.loggedOut).toEqual([api.personal[0]]));
    for (const t of api.delegateTokens) expect(api.loggedOut).not.toContain(t);
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
    expect(screen.queryByTestId("acting-banner")).toBeNull();
  });

  it("[ACTF13] the access-info check answering 404 is a failure to open, not the end of the delegation", async () => {
    const api = new ActingLedger(acmeForOwner());
    api.accessInfoMissing = true;
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await pick("acme");
    expect((await screen.findByTestId("acting-notice")).textContent).toContain("acme could not be opened: Not found");
    expect(screen.queryByTestId("acting-banner")).toBeNull();
    const options = [...(screen.getByTestId("publisher-switcher") as HTMLSelectElement).options].map((o) => o.value);
    expect(options).toEqual(["", "rel-owner-acme"]);
  });

  it("[ACTF14] a renewed token that fails the check ends acting, told", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    api.forgeAccessInfo = true;
    api.expireActingTokens();
    fireEvent.click(screen.getByRole("button", { name: "Who" }));
    expect((await screen.findByTestId("acting-notice")).textContent).toContain("acme could not be opened");
    await waitFor(() => expect(screen.queryByTestId("acting-banner")).toBeNull());
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
  });

  it("[ACTF18] a renewed token the core refuses too ends acting, told, without asking again", async () => {
    const api = new ActingLedger(acmeForOwner());
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    await actFor("acme");
    const asked = api.calls.filter((c) => c === "delegateToken acme").length;
    api.refuseDelegateTokens = true;
    fireEvent.click(screen.getByRole("button", { name: "Who" }));
    expect((await screen.findByTestId("acting-notice")).textContent).toContain("acme could not be opened");
    await waitFor(() => expect(screen.queryByTestId("acting-banner")).toBeNull());
    expect(sessionStorage.getItem("platform-portal.publisher")).toBeNull();
    expect(api.calls.filter((c) => c === "delegateToken acme").length).toBe(asked + 1);
    expect(await who()).toBe("as owner");
  });

  it("[ACTF15] the list could not be read: the header says so and offers to read it again", async () => {
    const api = new ActingLedger(acmeForOwner());
    api.failListOnce = true;
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    expect((await screen.findByTestId("publisher-list-failed")).textContent).toBe("The accounts you act for could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh the list" }));
    await actFor("acme");
  });

  it("[ACTF7] an account that controls nothing (or a core without delegation) sees no switcher", async () => {
    const api = new ActingLedger({ mfa: [], delegations: {} });
    renderShell({ path: "/developer/x-devprobe", modules: [devProbe()], api });
    await signIn("owner");
    expect(await who()).toBe("as owner");
    expect(api.calls).toContain("listControlled");
    expect(screen.queryByTestId("publisher-switcher")).toBeNull();
    expect(screen.queryByTestId("acting-banner")).toBeNull();
  });
});
