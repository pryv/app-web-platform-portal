import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { SERVER_PERMISSIONS } from "../../shell/serverNames";
import { ShellProvider } from "../../shell/ShellProvider";

function renderShell(path: string, scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={[path]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username = "owner") {
  fireEvent.change(await screen.findByLabelText("Username"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

const section = (core: string) => screen.getByRole("region", { name: core });
const card = (title: string) => screen.getByRole("region", { name: title });

describe("[USRS] accounts module", () => {
  it("[USRS1] one section per core, each with its own accounts and count; pages", async () => {
    const api = renderShell("/users");
    await signIn();
    expect(await screen.findByText("1 to 50 of 58 on this core.")).toBeTruthy();
    expect(within(section("core-a")).getByRole("link", { name: "alice" })).toBeTruthy();
    expect(await within(section("core-b")).findByText("1 to 2 of 2 on this core.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("51 to 58 of 58 on this core.")).toBeTruthy();
    expect(api.calls).toContain("admin core-b admin/users?limit=50&skip=50");
  });

  it("[USRS2] the username prefix is searched on every core", async () => {
    renderShell("/users");
    await signIn();
    await screen.findByText("1 to 50 of 58 on this core.");
    fireEvent.change(screen.getByLabelText(/Username starts with/), { target: { value: "Car" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await within(section("core-b")).findByRole("link", { name: "carol" })).toBeTruthy();
    expect(await within(section("core-a")).findByText("0 matching accounts on this core.")).toBeTruthy();
  });

  it("[USRS3] a core the roles do not reach says so", async () => {
    renderShell("/users", { permissions: { support: { "core-a": ["cores:read", "users:read"], "core-b": [] } } });
    await signIn("support");
    expect(await within(await screen.findByRole("region", { name: "core-a" })).findByRole("link", { name: "alice" })).toBeTruthy();
    expect(await within(section("core-b")).findByText(/Your roles do not reach this core/)).toBeTruthy();
  });

  it("[USRS4] account page: the information is read on request; second-factor reset after a confirmation", async () => {
    const api = renderShell("/users/account?core=core-a&username=bob");
    await signIn();
    expect(await screen.findByRole("heading", { name: "Account bob" })).toBeTruthy();
    expect(api.calls.some((c) => c.includes("user-info"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Read the account information" }));
    expect(await screen.findByRole("cell", { name: "pryv-platform-portal" })).toBeTruthy();
    expect(api.calls).toContain("admin core-a user-info/bob");
    fireEvent.click(within(card("Second factor")).getByRole("button", { name: "Reset the second factor" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset the second factor" }));
    expect(await screen.findByText("The second factor of bob is removed.")).toBeTruthy();
  });

  it("[USRS5] platform registration: preview first, then a typed confirmation and the step-up", async () => {
    const api = renderShell("/users/account?core=core-a&username=bob");
    await signIn();
    const box = await screen.findByRole("region", { name: "Platform registration" });
    const remove = within(box).getByRole("button", { name: "Remove the platform registration" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(within(box).getByRole("button", { name: "Preview the removal" }));
    expect(await within(box).findByText(/Nothing was changed/)).toBeTruthy();
    api.expireStepUp({ sessionsOnly: true });
    fireEvent.click(remove);
    const dialog = await screen.findByRole("dialog", { name: "Remove the platform registration of bob?" });
    fireEvent.change(within(dialog).getByLabelText("Type bob to confirm"), { target: { value: "bob" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the platform registration" }));
    expect(await within(box).findByText("The platform registration of bob is removed.")).toBeTruthy();
    expect(api.calls).toEqual(expect.arrayContaining(["admin core-a users/bob?onlyReg=true&dryRun=true", "admin core-a users/bob?onlyReg=true", "stepUpAdminSession"]));
  });

  it("[USRS6] auto-deletion reset: a holder's date is refused with its reason; a schedule restarts", async () => {
    renderShell("/users/account?core=core-a&username=alice");
    await signIn();
    const box = await screen.findByRole("region", { name: "Pending auto-deletion" });
    fireEvent.change(within(box).getByLabelText(/^Reason/), { target: { value: "holder called support" } });
    fireEvent.click(within(box).getByRole("button", { name: "Reset the schedule" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset the schedule" }));
    expect(await within(box).findByText(/The holder chose a date/)).toBeTruthy();
    fireEvent.click(within(box).getByRole("checkbox"));
    fireEvent.click(within(box).getByRole("button", { name: "Reset the schedule" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the auto-deletion setting of alice?" })).getByRole("button", { name: "Reset the schedule" }));
    expect(await within(box).findByText("Done.")).toBeTruthy();
    expect(within(box).getByText(/Recorded in the account's trail/)).toBeTruthy();
  });

  it("[USRS7] external id release: sent on, past the cores that redirect, to the one holding it", async () => {
    const api = renderShell("/users");
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Release an external id" })).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("Namespace"), { target: { value: "school" } });
    fireEvent.change(within(form).getByLabelText(/^Blinded value/), { target: { value: "blind-1" } });
    fireEvent.change(within(form).getByLabelText(/^Reason/), { target: { value: "claimed by mistake" } });
    fireEvent.click(within(form).getByRole("button", { name: "Release the id" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release the id" }));
    expect(await within(form).findByText(/Released on core core-b/)).toBeTruthy();
    expect(api.calls.filter((c) => c.endsWith("admin/ext-id/release"))).toEqual(["admin core-a admin/ext-id/release", "admin core-b admin/ext-id/release"]);
    fireEvent.click(within(form).getByRole("button", { name: "Release the id" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release the id" }));
    expect(await within(form).findByText(/No account holds this id/)).toBeTruthy();
  });

  it("[USRS8] lockdown read-only disables the acts; a missing permission hides one", async () => {
    const all = SERVER_PERMISSIONS.filter((p) => p !== "users:resetMfa");
    renderShell("/users/account?core=core-a&username=bob", {
      lockdown: { users: "readonly" },
      permissions: { owner: { "core-a": [...all], "core-b": [...all] } },
    });
    await signIn();
    const box = await screen.findByRole("region", { name: "Platform registration" });
    expect((within(box).getByRole("button", { name: "Preview the removal" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("region", { name: "Second factor" })).toBeNull();
    await waitFor(() => expect(screen.getByText(/read-only here/)).toBeTruthy());
  });

  it("[USRS9] an account of another core: acts go to that core", async () => {
    const api = renderShell("/users");
    await signIn();
    fireEvent.click(await within(await screen.findByRole("region", { name: "core-b" })).findByRole("link", { name: "carol" }));
    expect(await screen.findByRole("heading", { name: "Account carol" })).toBeTruthy();
    expect(screen.getByText(/This is not your current core/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read the account information" }));
    await waitFor(() => expect(api.calls).toContain("admin core-b user-info/carol"));
  });
});
