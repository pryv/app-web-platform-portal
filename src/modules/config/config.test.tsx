import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { defineMock, type MockRoute } from "../../contract/mock";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { MODULES } from "../../modules";
import ConfigPage from "./ConfigPage";
import configMock, { type ConfigMockState } from "./mock";
import { renderModulePage } from "./testHarness";

const ALL = ["config:read", "config:write", "configEffective:read", "oauthClients:write"];

function rowOf(key: string): HTMLElement {
  return screen.getByText(key, { selector: "code" }).closest("tr") as HTMLElement;
}

async function change(key: string, value: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
  const form = await screen.findByRole("form", { name: `Change ${key}` });
  const field = within(form).getByRole("textbox");
  fireEvent.change(field, { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
}

/** The confirmation of a write (it opens once the core checked the value first). */
async function confirmation(): Promise<HTMLElement> {
  return (await screen.findByRole("button", { name: "Change it" })).closest('[role="dialog"]') as HTMLElement;
}

async function confirmChange() {
  fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
}

const effectiveRoute: MockRoute = {
  method: "GET",
  path: "admin/config/effective",
  permission: "configEffective:read",
  handle: () => ({
    configMeta: { coreId: "core-a" },
    keys: {
      "auth.passwordComplexityMinLength": { value: 12, source: "base-file", scope: "platform" },
      "services.mfa.mode": { value: "optional", source: "built-in", scope: "platform" },
      invitationTokens: { redacted: true, class: "secret", set: false, type: "null", source: "built-in", scope: "platform" },
      "hostings.regions.europe.zones.ch.hostings.eu-1.name": { value: "Europe 1", source: "base-file", scope: "platform" },
    },
  }),
};

describe("[PBCF] platform configuration editor", () => {
  it("[PBCF1] lists the store keys with their source, lock, pin, not-applied and step-up states", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    expect(await screen.findByText("Platform name")).toBeTruthy();
    const name = rowOf("service.name");
    expect(within(name).getByText("Mock Platform")).toBeTruthy();
    expect(within(name).getByText("Platform store")).toBeTruthy();
    expect(within(name).getByText("This core's files say Pryv Lab (replaced by the platform store)")).toBeTruthy();
    expect(within(rowOf("service.home")).getByText("This core's files")).toBeTruthy();
    expect(within(rowOf("service.eventTypes")).getByText("Applies after a worker restart")).toBeTruthy();
    expect(within(rowOf("service.eventTypes")).getByText("A change needs a recent second factor")).toBeTruthy();
    const disabled = rowOf("portal.modules.disabled");
    expect(within(disabled).getByText("Locked on this core: managed outside the API")).toBeTruthy();
    expect(within(disabled).queryByRole("button", { name: /Change/ })).toBeNull();
    const pinned = rowOf("oauth.clientRegistration.levels.nonValidated.consent");
    expect(within(pinned).getByText("Pinned to this core's files: a store value does not apply here")).toBeTruthy();
    expect(within(pinned).getByText("Change it on a core that does not pin it")).toBeTruthy();
  });

  it("[PBCF19] sections fold away; an 'i' opens what a key does (a level key reads its setting's text)", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    expect(await screen.findByText("Platform name")).toBeTruthy();
    const about = within(rowOf("service.name")).getByRole("button", { name: "What service.name does" });
    fireEvent.click(about);
    expect(within(rowOf("service.name")).getByText(/shown by apps, the sign-in pages and the mails/)).toBeTruthy();
    fireEvent.click(within(rowOf("oauth.clientRegistration.levels.nonValidated.consent")).getByRole("button", { name: /What .* does/ }));
    expect(screen.getByText(/Whether accounts may consent to an app of this level/)).toBeTruthy();
    const identity = screen.getByRole("button", { name: "Identity of the platform" });
    expect(identity.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(identity);
    expect(identity.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Platform name")).toBeNull();
  });

  it("[PBCF2] a change is confirmed with before, after and when it applies, and carries the revision read", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    await change("service.home", "https://example.com/");
    const dialog = await screen.findByRole("dialog", { name: "Change service.home?" });
    expect(within(dialog).getByText("https://mock.test/")).toBeTruthy();
    expect(within(dialog).getByText("https://example.com/")).toBeTruthy();
    expect(within(dialog).getByText("It applies at once on this core, and on the others at their next check.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/service\.home changed\./)).toBeTruthy();
    const s = h.state as unknown as ConfigMockState;
    expect(s.rows["service.home"].value).toBe("https://example.com/");
    expect(s.rev).toBe(4);
    expect(await screen.findByTestId("cores-behind")).toBeTruthy();
    expect(screen.getByText("core-b: revision 3")).toBeTruthy();
    await waitFor(() => expect(within(rowOf("service.home")).getByText("Platform store")).toBeTruthy());
  });

  it("[PBCF3] a write after another administrator's answers 409: the form closes, the page says it is stale until reloaded", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    await screen.findByText("Platform name");
    // Another administrator changes a key after this page was read.
    await h.call("admin", "admin/platform-config/service.support", {
      method: "PUT",
      body: JSON.stringify({ value: "https://other.test/help" }),
    });
    await change("service.home", "https://example.com/");
    // The check before the confirmation already carries the revision read: no confirmation is asked.
    expect(await screen.findByText(/Another administrator changed the platform configuration/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect((h.state as unknown as ConfigMockState).rows["service.home"]).toBeUndefined();
    // The form would hide the notice and its Reload button: it is closed; the other changes stay disabled until reloaded.
    expect(screen.queryByRole("form", { name: "Change service.home" })).toBeNull();
    expect((screen.getByRole("button", { name: "Change service.home" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(within(rowOf("service.support")).getByText("https://other.test/help")).toBeTruthy());
    expect(screen.queryByText(/Another administrator changed/)).toBeNull();
  });

  it("[PBCF20] a write refused after the confirmation is said in the open form, not behind it", async () => {
    const put = configMock.admin!.find((r) => r.method === "PUT" && r.path === "admin/platform-config/:key")!;
    const refusing = defineMock({
      ...configMock,
      admin: configMock.admin!.map((r) =>
        r !== put
          ? r
          : {
              ...r,
              handle(call) {
                if ((call.body as Record<string, unknown>).validateOnly !== true) throw new ApiError(403, "forbidden", "refused at the write");
                return put.handle(call);
              },
            },
      ),
    });
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: refusing, permissions: ALL });
    await change("service.home", "https://example.com/");
    await confirmChange();
    const form = await screen.findByRole("form", { name: "Change service.home" });
    expect(await within(form).findByText("The change failed: refused at the write")).toBeTruthy();
  });

  it("[PBCF4] a write is never sent without the revision read: a core refusing ifRev refuses the write, nothing is retried", async () => {
    const put = configMock.admin!.find((r) => r.method === "PUT")!;
    const strict = defineMock({
      ...configMock,
      admin: configMock.admin!.map((r) =>
        r !== put
          ? r
          : {
              ...r,
              handle(call) {
                const body = call.body as Record<string, unknown>;
                if ("ifRev" in body) throw new ApiError(400, "invalid-parameters-format", "Unknown parameter(s): ifRev.", { parameters: ["ifRev"] });
                return r.handle(call);
              },
            },
      ),
    });
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: strict, permissions: ALL });
    await change("service.terms", "https://example.com/terms");
    // Refused at the check before the confirmation, shown in the form.
    expect(await screen.findByText(/Unknown parameter\(s\): ifRev/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/service.terms")).toHaveLength(1);
    expect((h.state as unknown as ConfigMockState).rows["service.terms"]).toBeUndefined();
  });

  it("[PBCF16] a sensitive key: its value is masked in the table, the summary and the form", async () => {
    const state = configMock.seed?.() as unknown as ConfigMockState;
    state.keys["service.support"].sensitive = true;
    state.rows["service.support"] = { value: "https://secret.test/s3cr3t", updatedAt: 1, updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" } };
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    const row = (await screen.findByText("service.support", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(row).getAllByText(/\(hidden: sensitive\)/).length).toBeGreaterThan(0);
    expect(within(row).getByText("Sensitive: its value is not shown")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Change service.support" }));
    const form = await screen.findByRole("form", { name: "Change service.support" });
    expect((within(form).getByRole("textbox") as HTMLInputElement).value).toBe("");
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "https://secret.test/new" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getAllByText("(hidden: sensitive)").length).toBe(2);
    expect(document.body.textContent).not.toContain("s3cr3t");
    expect(document.body.textContent).not.toContain("https://secret.test/new");
  });

  it("[PBCF17] a step-up key without a recent second factor: the core's refusal comes before the revision check", async () => {
    let fresh = false;
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, stepUpFresh: () => fresh });
    await change("service.eventTypes", "https://example.com/types.json");
    // The check before the confirmation asks no second factor (nothing is written).
    await confirmChange();
    expect(await screen.findByText("This change needs a recent second factor: confirm your sign-in, then try again.")).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).rows["service.eventTypes"]).toBeUndefined();
    // A key without step-up is written as before.
    fresh = false;
    await change("service.terms", "https://example.com/terms");
    await confirmChange();
    expect(await screen.findByText(/service\.terms changed\./)).toBeTruthy();
  });

  it("[PBCF5] a key of another capability needs that capability's write permission too", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ["config:read", "config:write"] });
    const mode = (await screen.findByText("oauth.clientRegistration.mode", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(mode).getByText("Needs oauthClients:write")).toBeTruthy();
    expect(within(rowOf("service.name")).getByRole("button", { name: "Change service.name" })).toBeTruthy();
  });

  it("[PBCF6] without config:write nothing can be changed", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ["config:read"] });
    expect(await screen.findByText(/not change it \(config:write\)/)).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
  });

  it("[PBCF15] with the capability locked read-only by the operator, nothing can be changed", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, readOnly: true });
    expect((await screen.findAllByText("Read-only")).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
  });

  it("[PBCF7] a value the core refuses shows its schema errors; a key in the core's lockdown list is locked", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, context: { lockdownKeys: ["service.terms"] } });
    await screen.findByText("Platform name");
    expect(within(rowOf("service.terms")).getByText("Locked on this core: managed outside the API")).toBeTruthy();
    expect(within(rowOf("service.terms")).queryByRole("button", { name: /Change/ })).toBeNull();
    await change("service.support", "not a url");
    // Refused by the core's check before any confirmation, in the form.
    const form = await screen.findByRole("form", { name: "Change service.support" });
    expect(await within(form).findByText("The core refused this value: must be an http(s) URL")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
  });

  it("[PBCF8] giving a key back to the files deletes the row with the revision read", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of service.name" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove the stored value of service.name?" });
    expect(within(dialog).getByText("Pryv Lab")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the stored value" }));
    // A key the boot checks require: the core refuses (409 core-config-boot-required), its words in the portal's confirmation.
    const anyway = await screen.findByRole("dialog", { name: "Remove the stored value of service.name anyway?" });
    expect(within(anyway).getByText(/"service.name" is required at boot/)).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).rows["service.name"]).toBeDefined();
    fireEvent.click(within(anyway).getByRole("button", { name: "Remove anyway" }));
    expect(await screen.findByText("The stored value of service.name is removed: each core reads its own files again.", { exact: false })).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).rows["service.name"]).toBeUndefined();
    // The refused removal, then the forced one.
    expect(h.calls.filter((c) => c === "admin DELETE admin/platform-config/service.name")).toHaveLength(2);
  });

  it("[PBCF9] a section of the list: app registration, with an enum editor; a row that cannot apply here says why", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, path: "/page?section=apps" });
    expect(await screen.findByText("oauth.clientRegistration.mode", { selector: "code" })).toBeTruthy();
    expect(screen.queryByText("service.name", { selector: "code" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change oauth.clientRegistration.mode" }));
    const form = await screen.findByRole("form");
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "delegated" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("A change needs a recent second factor")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/Not applied on this core: no OAuth extension/)).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).rows["oauth.clientRegistration.mode"].value).toBe("delegated");
  });

  it("[PBCF10] account policy: what stays in the files is shown read-only; a key the core holds in the store leaves it for its own section", async () => {
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: ALL, path: "/page?section=account-policy" });
    const files = await waitFor(() => {
      const el = document.querySelector('[data-section="account-policy-files"]');
      expect(el?.textContent).toContain("services.mfa.mode");
      return el as HTMLElement;
    });
    expect(within(files).queryByText("auth.passwordComplexityMinLength")).toBeNull();
    expect(within(files).queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
    // The store key is in its own section, with its change button (owner only: config:security is not held here).
    expect(within(document.querySelector('[data-section="passwords"]') as HTMLElement).getByText("auth.passwordComplexityMinLength", { selector: "code" })).toBeTruthy();
  });

  it("[PBCF11] registration policy: open or by invitation, the hostings, a link to the invitation tokens", async () => {
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: ALL, path: "/page?section=registration" });
    expect((await screen.findByTestId("registration-mode")).textContent).toBe("Registration is open: anyone may create an account.");
    expect(screen.getByText(/set in the configuration files \(invitationTokens; hostings too, on a core that does not list them under Hostings\); then a service restart on the host applies it/)).toBeTruthy();
    // This core lists `hostings` in the platform store (its own section): its leaves are not shown here.
    expect(screen.queryByText("hostings.regions.europe.zones.ch.hostings.eu-1.name")).toBeNull();
    // No invitation tokens capability nor permission here: no action.
    expect(screen.queryByRole("link", { name: "Manage invitation tokens" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
  });

  it("[PBCF11b] a core of an earlier release, without `hostings` in the store: the hierarchy is shown with the registration policy", async () => {
    const state = configMock.seed?.() as unknown as ConfigMockState;
    delete state.keys.hostings;
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: ALL, path: "/page?section=registration", state: state as unknown as Record<string, unknown> });
    expect(await screen.findByText("hostings.regions.europe.zones.ch.hostings.eu-1.name")).toBeTruthy();
  });

  it("[PBCF13] registration by invitation (a redacted list): tokens never shown, the tokens page offered with invitations:read", async () => {
    const byInvitation: MockRoute = {
      ...effectiveRoute,
      handle: () => ({ keys: { invitationTokens: { redacted: true, class: "secret", set: true, type: "array", size: 2, source: "base-file" } } }),
    };
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, byInvitation] });
    renderModulePage(<ConfigPage />, {
      mock,
      permissions: [...ALL, "invitations:read"],
      context: { capabilities: ["config", "invitations"] },
      path: "/page?section=registration",
    });
    expect((await screen.findByTestId("registration-mode")).textContent).toBe("Registration needs an invitation token.");
    expect(screen.getByRole("link", { name: "Manage invitation tokens" })).toBeTruthy();
  });

  it("[PBCF14] account policy links to what stays on the command line", async () => {
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: ALL, path: "/page?section=account-policy" });
    expect(await screen.findByRole("link", { name: "What stays on the command line" })).toBeTruthy();
  });

  it("[PBCF12] in the shell: the page is reached from the navigation with the mock platform", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/config"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Platform configuration" })).toBeTruthy();
    expect(await screen.findByText("Mock Platform")).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/platform-config");
  });

  it("[PBCF18] in the shell: a step-up key asks the administrator to confirm the sign-in, then the write goes through", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/config"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Mock Platform");
    api.expireStepUp();
    await change("service.eventTypes", "https://example.com/types.json");
    await confirmChange();
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText(/Password/), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/service\.eventTypes changed\./)).toBeTruthy();
    // The check first (no step-up asked), the write refused for the step-up, the write repeated after it.
    expect(api.calls.filter((c) => c === "admin core-a admin/platform-config/service.eventTypes")).toHaveLength(3);
  });

  it("[PBCF20] without a section asked, the first section only; every section stays one link away; one legend says what the badges mean", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL });
    await screen.findByText("Platform name");
    expect(document.querySelector('[data-section="identity"]')).not.toBeNull();
    expect(document.querySelector('[data-section="apps"]')).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(within(nav).getByRole("link", { name: "Identity of the platform" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "All" }).getAttribute("href")).toBe("/page?section=all");
    expect(screen.getByTestId("state-legend").textContent).toContain("no badge: applies at once");
  });

  it("[PBCF21] the state of a key as short badges, each with its sentence as tooltip; the source and the per-core link under the value", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, path: "/page?section=identity" });
    await screen.findByText("Platform name");
    const types = within(rowOf("service.eventTypes")).getByTestId("key-badges");
    const twoFa = within(types).getByText("2FA").closest("[title]") as HTMLElement;
    expect(twoFa.getAttribute("title")).toBe("A change needs a recent second factor");
    expect((within(types).getByText("Restart").closest("[title]") as HTMLElement).getAttribute("title")).toBe("Applies after a worker restart");
    // A key that applies at once has no badge for it: said to screen readers only.
    const home = within(rowOf("service.home")).getByTestId("key-badges");
    expect(within(home).queryByText("Restart")).toBeNull();
    expect(within(home).getByText("Applies at once").className).toContain("sr-only");
    // The key breaks only after its dots: its text stays the key, whole.
    expect(rowOf("service.eventTypes").querySelectorAll("code wbr")).toHaveLength(1);
    expect(within(rowOf("service.home")).getByText("This core's files")).toBeTruthy();
  });

  it("[PBCF22] the change dialog: named in words with the key under it, Cancel before Save, Save waits for a change of a stored value", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, path: "/page?section=identity" });
    fireEvent.click(await screen.findByRole("button", { name: "Change service.name" }));
    const dialog = await screen.findByRole("dialog", { name: "Change Platform name" });
    expect(within(dialog).getByTestId("edit-key").textContent).toBe("service.name");
    const buttons = within(dialog).getAllByRole("button").map((b) => b.textContent);
    expect(buttons.indexOf("Cancel")).toBeLessThan(buttons.indexOf("Save"));
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Another name" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // A key read from the files: saving the value shown writes a stored value, so Save is offered at once.
    fireEvent.click(await screen.findByRole("button", { name: "Change service.home" }));
    const files = await screen.findByRole("dialog", { name: "Change Home page" });
    expect((within(files).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("[PBCF23] a confirmation of a change says how to undo it", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, path: "/page?section=identity" });
    await change("service.support", "https://support.example.com/");
    expect(within(await confirmation()).getByText("Undo: History of changes, Revert.")).toBeTruthy();
  });
});
