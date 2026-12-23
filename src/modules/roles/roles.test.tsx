import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { MODULES } from "../../modules";
import type { AdminSession } from "../../shell/api/types";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { SERVER_PERMISSIONS } from "../../shell/serverNames";
import { ShellProvider } from "../../shell/ShellProvider";
import { grantNotHere } from "./api";

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/roles"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username = "owner") {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("[ROLE] administrators module", () => {
  it("[ROLE1] lists every grant, with orphan scopes and accounts of another core", async () => {
    renderShell();
    await signIn();
    expect(await screen.findByRole("heading", { name: "Administrators" })).toBeTruthy();
    const table = await screen.findByRole("table");
    expect(within(table).getAllByText("owner").length).toBeGreaterThan(1);
    expect(within(table).getByText(/zone:gone \(names nothing/)).toBeTruthy();
    expect(within(table).getByText("account of another core")).toBeTruthy();
    expect(within(table).getByText("id-carol")).toBeTruthy();
  });

  it("[ROLE2] revoking asks a built-in confirmation, then a step-up, then revokes", async () => {
    const api = renderShell();
    await signIn();
    const button = await screen.findByRole("button", { name: "Revoke auditor at core:core-b of id-carol" });
    api.expireStepUp();
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Revoke auditor of id-carol?" });
    // Not an owner grant nor the administrator's own: no typed name, the way back is said.
    expect(within(dialog).queryByLabelText(/^Type /)).toBeNull();
    expect(within(dialog).getByText("To give it back: Grant a role to an account, below.")).toBeTruthy();
    expect(within(dialog).queryByText(/This is your own grant/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("id-carol no longer holds auditor at scope core:core-b.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("id-carol")).toBeNull());
    expect(api.calls).toContain("admin core-a admin/roles/id-carol?role=auditor&scope=core%3Acore-b");
    expect(api.calls).toContain("stepUpAdminSession");
  });

  it("[ROLE3] the last lasting owner grant cannot be revoked: the page says why", async () => {
    renderShell();
    await signIn();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke owner at platform of owner" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Type owner to confirm"), { target: { value: "owner" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    expect(await screen.findByText(/This is the last lasting owner grant of the platform/)).toBeTruthy();
  });

  it("[RLRV1] an owner grant, or the administrator's own grant, is revoked only with the name typed, and the own grant is flagged", async () => {
    const api = renderShell();
    await signIn();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke owner at platform of owner" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke owner of owner?" });
    expect(within(dialog).getByText("This is your own grant: you lose it at your next request and may be signed out.")).toBeTruthy();
    expect(within(dialog).getByText("To give it back: Grant a role to an account, below.")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Revoke" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type owner to confirm"), { target: { value: "own" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.calls.some((c) => c.startsWith("admin core-a admin/roles/id-owner"))).toBe(false);
  });

  it("[RLRV2] two grants of one account are told apart by their scope in the buttons' names", async () => {
    renderShell();
    await signIn();
    expect(await screen.findByRole("button", { name: "Revoke support at hosting:eu-1 of support" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke support at zone:gone of support" })).toBeTruthy();
  });

  it("[RLRV3] the roles cannot be read because the core does not answer: said as such, with a way to try again", async () => {
    let down = true;
    class Down extends MockPortalApi {
      override async adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T> {
        if (down && path === "admin/roles" && (init?.method ?? "GET") === "GET") throw new ApiError(0, "unreachable", "Failed to fetch");
        return await super.adminCall<T>(session, core, path, init);
      }
    }
    const api = new Down({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/roles"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    await signIn();
    expect(await screen.findByText(/^Could not reach core-a/)).toBeTruthy();
    expect(screen.queryByText(/refused/i)).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  it("[RLRV4] the expiry is typed in local time and shown in UTC under the field", async () => {
    renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Grant a role to an account" })).closest("form") as HTMLElement;
    expect(within(form).queryByTestId("expires-utc")).toBeNull();
    const local = "2030-01-02T03:04";
    fireEvent.change(within(form).getByLabelText(/^Expires \(your local time\)/), { target: { value: local } });
    const utc = new Date(local).toISOString().replace("T", " ").slice(0, 16);
    expect(within(form).getByTestId("expires-utc").textContent).toBe(`That is ${utc} UTC.`);
  });

  it("[ROLE4] inviting an administrator makes a one-time code, shown once", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Invite an administrator" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Role the code gives"), { target: { value: "support" } });
    fireEvent.change(within(form).getByLabelText(/^Scope/), { target: { value: "region:" } });
    expect((within(form).getByRole("button", { name: "Make the code" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText(/^Scope/), { target: { value: "hosting:eu-1" } });
    fireEvent.change(within(form).getByLabelText(/Valid for/), { target: { value: "30" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make the code" }));
    const dialog = await screen.findByRole("dialog", { name: "Make a code for support at scope hosting:eu-1?" });
    expect(api.calls).not.toContain("admin core-a admin/claim-codes");
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the code" }));
    expect((await screen.findByTestId("claim-code")).textContent).toBe("MOCK-INVITE-1");
    expect(screen.getByText(/Code for support at scope hosting:eu-1/)).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/claim-codes");
    // The one-time panel: a new code waits until this one is put away.
    const panel = screen.getByRole("region", { name: "New administrator code" });
    expect((within(form).getByRole("button", { name: "Make the code" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "I have copied it, close" }));
    expect(screen.queryByTestId("claim-code")).toBeNull();
    expect((within(form).getByRole("button", { name: "Make the code" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("[ROLE7] an owner code is confirmed as a danger; cancelling makes no code", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Invite an administrator" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Role the code gives"), { target: { value: "owner" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make the code" }));
    const dialog = await screen.findByRole("dialog", { name: "Make a code for owner at scope platform?" });
    expect(within(dialog).getByText(/becomes an owner at scope platform/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("claim-code")).toBeNull();
    expect(api.calls).not.toContain("admin core-a admin/claim-codes");
  });

  it("[ROLE5] granting to an account of another core reads its id on its home core, then grants there (a core grants its own accounts only)", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Grant a role to an account" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Username"), { target: { value: "Carol" } });
    fireEvent.change(within(form).getByLabelText("Role"), { target: { value: "operator" } });
    fireEvent.click(within(form).getByRole("button", { name: "Grant" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Grant operator to carol?" })).getByRole("button", { name: "Grant" }));
    expect(await screen.findByText("carol holds operator at scope platform.")).toBeTruthy();
    expect(api.calls.filter((c) => c.includes("admin/roles/"))).toEqual([
      "admin core-a admin/roles/by-username/carol",
      "admin core-b admin/roles/by-username/carol",
      "admin core-b admin/roles/id-carol",
    ]);
  });

  it("[ROLE7] a core refusing the grant (404: the account is not on that core) says so, not 'unknown account'", async () => {
    class MovedAway extends MockPortalApi {
      override async adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T> {
        if (init?.method === "PUT" && path === "admin/roles/id-developer") {
          this.calls.push(`admin ${core.id} ${path}`);
          throw new ApiError(404, "unknown-resource", 'Unknown account "id-developer"');
        }
        return await super.adminCall<T>(session, core, path, init);
      }
    }
    const api = new MovedAway({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/roles"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Grant a role to an account" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Username"), { target: { value: "developer" } });
    fireEvent.click(within(form).getByRole("button", { name: "Grant" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Grant" }));
    expect(await screen.findByText("The account developer is not on core core-a: nothing was granted. Look it up again.")).toBeTruthy();
    expect(screen.queryByText(/No account developer/)).toBeNull();
  });

  it("[ROLE9] the account's core refusing the administrator (no roles:grant there): said so, not 'not on that core'", async () => {
    const all = SERVER_PERMISSIONS.filter((p) => p !== "roles:grant");
    const api = renderShell({ permissions: { owner: { "core-a": [...SERVER_PERMISSIONS], "core-b": all } } });
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Grant a role to an account" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Username"), { target: { value: "carol" } });
    fireEvent.click(within(form).getByRole("button", { name: "Grant" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Grant" }));
    expect(await screen.findByText(/Your roles do not allow granting roles on core core-b, which holds the account carol/)).toBeTruthy();
    expect(screen.queryByText(/is not on core/)).toBeNull();
    expect(api.calls).toContain("admin core-b admin/roles/id-carol");
  });

  it("[ROLE10] a grant's 404 is read from the core's answer: the account not there, the admin gate, or neither said", () => {
    expect(grantNotHere(new ApiError(404, "unknown-resource", 'Unknown account "u1"'))).toBe("account");
    expect(grantNotHere(new ApiError(404, "unknown-resource", "Unknown resource"))).toBe("gate");
    expect(grantNotHere(new ApiError(404, "unknown-resource", "Unknown user"))).toBeNull();
    expect(grantNotHere(new ApiError(400, "invalid-operation", "Unknown account"))).toBeNull();
  });

  it("[ROLE8] granting to an account with a delegate: the core refuses, the page says why and grants nothing", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Grant a role to an account" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Username"), { target: { value: "acme" } });
    fireEvent.click(within(form).getByRole("button", { name: "Grant" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Grant" }));
    // The page's own wording (the core's message says less): how to lift it, and that nothing was granted.
    expect(await screen.findByText(/from a sign-in of its own\. Nothing was granted\./)).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/roles/id-acme");
    expect(screen.queryByText(/acme holds/)).toBeNull();
  });

  it("[ROLE6] without roles:grant and claimCodes:mint: the list only", async () => {
    renderShell({ permissions: { owner: { "core-a": ["roles:read", "cores:read"], "core-b": ["roles:read"] } } });
    await signIn();
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Revoke/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Invite an administrator" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Grant a role to an account" })).toBeNull();
  });
});
