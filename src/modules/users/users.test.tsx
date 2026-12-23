import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import type { AdminSession } from "../../shell/api/types";
import { bytes, erasureRefusal, homeCoreUrlOf } from "./api";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { SERVER_PERMISSIONS } from "../../shell/serverNames";
import { ShellProvider } from "../../shell/ShellProvider";

/** Every address the router went to, query string and fragment apart. */
const visited: Array<{ pathname: string; search: string; hash: string }> = [];
function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  visited.push({ pathname, search, hash });
  return null;
}

function renderShell(path: string, scenario: Partial<MockScenario> = {}) {
  visited.length = 0;
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

/** The mock API recording the bodies of the admin calls, with refusals a test adds. */
class Recording extends MockPortalApi {
  readonly bodies: unknown[] = [];
  readonly refusals: ApiError[] = [];
  refuse: (path: string, body: Record<string, unknown> | null) => ApiError | null = () => null;
  /** The account named by the checked id is no longer the one the name names. */
  renameAccount: { from: string; to: string } | null = null;
  /** An answer a test sends instead of the mock's (undefined: the mock answers). */
  answer: (path: string, body: Record<string, unknown> | null) => unknown = () => undefined;
  override async adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T> {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (body != null) this.bodies.push(body);
    const refusal = this.refuse(path, body);
    if (refusal != null) {
      this.calls.push(`admin ${core.id} ${path}`);
      throw refusal;
    }
    const answered = this.answer(path, body);
    if (answered !== undefined) {
      this.calls.push(`admin ${core.id} ${path}`);
      return answered as T;
    }
    if (path === "admin/users/erase" && this.renameAccount != null && body?.userId === this.renameAccount.from) {
      this.calls.push(`admin ${core.id} ${path}`);
      throw new ApiError(400, "invalid-operation", "The name now resolves to another account than the one given by `userId`.", { id: "account-changed" });
    }
    return await super.adminCall<T>(session, core, path, init);
  }
}

/** An owner holding every permission (`users:erase` included), the calls recorded. */
function renderErase(path: string, refuse?: (path: string, body: Record<string, unknown> | null) => ApiError | null) {
  const all = [...SERVER_PERMISSIONS];
  const api = new Recording({ mfa: [], permissions: { owner: { "core-a": all, "core-b": all } } });
  if (refuse != null) api.refuse = refuse;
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
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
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
    // Each core pages on its own; a core with one page has no pager.
    expect(within(section("core-b")).queryByRole("button", { name: /^Next page/ })).toBeNull();
    fireEvent.click(within(section("core-a")).getByRole("button", { name: "Next page of core-a" }));
    expect(await screen.findByText("51 to 58 of 58 on this core.")).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/users?limit=50&skip=50");
    expect(api.calls).not.toContain("admin core-b admin/users?limit=50&skip=50");
    expect(await within(section("core-b")).findByText("1 to 2 of 2 on this core.")).toBeTruthy();
    fireEvent.click(within(section("core-a")).getByRole("button", { name: "Previous page of core-a" }));
    expect(await screen.findByText("1 to 50 of 58 on this core.")).toBeTruthy();
  });

  it("[USRS2] the username prefix is searched on every core", async () => {
    renderShell("/users");
    await signIn();
    await screen.findByText("1 to 50 of 58 on this core.");
    fireEvent.change(screen.getByLabelText(/Username starts with/), { target: { value: "Car" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await within(section("core-b")).findByRole("link", { name: "carol" })).toBeTruthy();
    // An empty answer in one line, not "No account." and a count under it.
    expect(await within(section("core-a")).findByText("No account starts with car on this core.")).toBeTruthy();
    expect(within(section("core-a")).queryByText("No account.")).toBeNull();
    expect(within(section("core-a")).queryByText(/matching accounts on this core/)).toBeNull();
  });

  it("[USRS21] cores can be left out; with one core left, its accounts are listed all at once", async () => {
    const api = renderShell("/users");
    await signIn();
    await screen.findByText("1 to 50 of 58 on this core.");
    expect(screen.queryByRole("button", { name: "List all" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Cores" })).getByLabelText("core-b"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "core-b" })).toBeNull());
    api.calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "List all" }));
    expect(await screen.findByText("All 58 matching accounts on this core.")).toBeTruthy();
    expect(within(section("core-a")).getByRole("link", { name: "member-55" })).toBeTruthy();
    expect(api.calls.filter((c) => c.includes("admin/users?"))).toEqual(["admin core-a admin/users?limit=1000&skip=0"]);
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Cores" })).getByLabelText("core-a"));
    expect(await screen.findByText("Select at least one core.")).toBeTruthy();
  });

  it("[USRS22] the page size is chosen; columns are added and removed among the fields the core sends", async () => {
    const api = renderShell("/users");
    await signIn();
    await screen.findByText("1 to 50 of 58 on this core.");
    fireEvent.change(screen.getByLabelText("Per page"), { target: { value: "25" } });
    expect(await screen.findByText("1 to 25 of 58 on this core.")).toBeTruthy();
    expect(api.calls).toContain("admin core-a admin/users?limit=25&skip=0");
    const sectionA = section("core-a");
    expect(within(sectionA).queryByRole("columnheader", { name: "Account id" })).toBeNull();
    const chooser = screen.getByRole("group", { name: "Columns" });
    expect((within(chooser).getByLabelText("Username") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(chooser).getByLabelText("Account id"));
    fireEvent.click(within(chooser).getByLabelText("Core"));
    fireEvent.click(within(chooser).getByLabelText("Email"));
    expect(within(sectionA).getByRole("columnheader", { name: "Account id" })).toBeTruthy();
    expect(within(sectionA).getByRole("cell", { name: "id-alice" })).toBeTruthy();
    expect(within(sectionA).getAllByRole("cell", { name: "core-a" }).length).toBe(25);
    expect(within(sectionA).queryByRole("columnheader", { name: "Email" })).toBeNull();
    // A field beyond the known ones, with parts.
    fireEvent.click(within(chooser).getByLabelText("Storage used"));
    expect(within(sectionA).getAllByRole("cell", { name: "Records (streams and events): 12, Attached files: 0 bytes" }).length).toBe(25);
  });

  it("[USRS23] sizes in bytes read with their unit", () => {
    expect(bytes(0)).toBe("0 bytes");
    expect(bytes(1000)).toBe("1000 bytes");
    expect(bytes(2048)).toBe("2 KB");
    expect(bytes(1536 * 1024)).toBe("1.5 MB");
  });

  it("[USRS3] a core the roles do not reach says so", async () => {
    renderShell("/users", { permissions: { support: { "core-a": ["cores:read", "users:read"], "core-b": [] } } });
    await signIn("support");
    expect(await within(await screen.findByRole("region", { name: "core-a" })).findByRole("link", { name: "alice" })).toBeTruthy();
    expect(await within(section("core-b")).findByText(/^No answer: it runs \S+, the newest listed: either this needs a later release, or your roles do not reach this core\.$/)).toBeTruthy();
  });

  it("[USRS4] account page: the information is read on request; second-factor reset after a confirmation", async () => {
    const api = renderShell("/users/account#core=core-a&username=bobby");
    await signIn();
    expect(await screen.findByRole("heading", { name: "Account bobby" })).toBeTruthy();
    expect(api.calls.some((c) => c.includes("user-info"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Read the account information" }));
    expect(await screen.findByRole("cell", { name: "pryv-platform-portal" })).toBeTruthy();
    expect(api.calls).toContain("admin core-a user-info/bobby");
    // Storage parts with labels and units; the last use in the portal's one date format.
    const info = card("Information");
    expect(within(info).getByText("Storage used: Records (streams and events)").nextElementSibling?.textContent).toBe("120");
    expect(within(info).getByText("Storage used: Attached files").nextElementSibling?.textContent).toBe("2 KB");
    expect(within(info).getByText("2023-11-14 22:13 UTC")).toBeTruthy();
    fireEvent.click(within(card("Second factor")).getByRole("button", { name: "Reset the second factor" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Undo: the holder sets up a second factor again from their account settings.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset the second factor" }));
    expect(await screen.findByText("The second factor of bobby is removed.")).toBeTruthy();
  });

  it("[USRS24] a core that does not answer is said to be out of reach, not to refuse", async () => {
    class Down extends MockPortalApi {
      override async adminCall<T>(session: AdminSession, core: CoreRef, path: string, init?: RequestInit): Promise<T> {
        if (path.startsWith("user-info/")) throw new ApiError(0, "unreachable", "Failed to fetch");
        return await super.adminCall<T>(session, core, path, init);
      }
    }
    render(
      <MemoryRouter initialEntries={["/users/account#core=core-a&username=bobby"]}>
        <ShellProvider api={new Down({ mfa: [] })} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    await signIn();
    fireEvent.click(await screen.findByRole("button", { name: "Read the account information" }));
    expect(await within(card("Information")).findByText(/^Could not reach core-a/)).toBeTruthy();
  });

  it("[USRS5] platform registration: preview first, then a typed confirmation and the step-up", async () => {
    const api = renderShell("/users/account#core=core-a&username=bobby");
    await signIn();
    const box = await screen.findByRole("region", { name: "Platform registration" });
    const remove = within(box).getByRole("button", { name: "Remove the platform registration" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(within(box).getByRole("button", { name: "Preview the removal" }));
    expect(await within(box).findByText(/Nothing was changed/)).toBeTruthy();
    api.expireStepUp({ sessionsOnly: true });
    fireEvent.click(remove);
    const dialog = await screen.findByRole("dialog", { name: "Remove the platform registration of bobby?" });
    fireEvent.change(within(dialog).getByLabelText("Type bobby to confirm"), { target: { value: "bobby" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove the platform registration" }));
    expect(await within(box).findByText("The platform registration of bobby is removed.")).toBeTruthy();
    expect(api.calls).toEqual(expect.arrayContaining(["admin core-a users/bobby?onlyReg=true&dryRun=true", "admin core-a users/bobby?onlyReg=true", "stepUpAdminSession"]));
  });

  it("[USRS6] auto-deletion reset: a holder's date is refused with its reason; a schedule restarts", async () => {
    renderShell("/users/account#core=core-a&username=alice");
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

  it("[USRS7] the release of an external id is no longer on the accounts page (it is with the namespaces)", async () => {
    renderShell("/users");
    await signIn();
    await screen.findByText("1 to 50 of 58 on this core.");
    expect(screen.queryByRole("heading", { name: "Release an external id" })).toBeNull();
  });

  it("[USRS8] lockdown read-only disables the acts; a missing permission hides one", async () => {
    const all = SERVER_PERMISSIONS.filter((p) => p !== "users:resetMfa");
    renderShell("/users/account#core=core-a&username=bobby", {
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

  it("[USRS10] account names and core ids ride in the URL fragment, never in a page's query string", async () => {
    renderShell("/users");
    await signIn();
    await within(await screen.findByRole("region", { name: "core-a" })).findByRole("link", { name: "alice" });
    const links = within(section("core-a")).getAllByRole("link");
    expect(links.length).toBeGreaterThan(1);
    for (const link of links) {
      const href = link.getAttribute("href") ?? "";
      expect(href, href).not.toContain("?");
      expect(href, href).toMatch(/^\/users\/account#core=core-a&username=[a-z0-9-]+$/);
    }
    fireEvent.click(within(section("core-a")).getByRole("link", { name: "alice" }));
    expect(await screen.findByRole("heading", { name: "Account alice" })).toBeTruthy();
    expect(visited.at(-1)).toEqual({ pathname: "/users/account", search: "", hash: "#core=core-a&username=alice" });
    expect(visited.every((v) => !/username|alice|core-a/.test(v.search))).toBe(true);
  });

  it("[USRS11] without a selection (a link that lost its fragment): no act, pick the account again", async () => {
    renderShell("/users/account");
    await signIn();
    expect(await screen.findByText(/pick the account again from the list/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Platform registration" })).toBeNull();
  });

  it("[USRS13] a name the core would refuse: no act is offered", async () => {
    renderShell("/users/account#core=core-a&username=Bob%20Smith");
    await signIn();
    expect(await screen.findByText(/This is not an account name/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset the second factor" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Platform registration" })).toBeNull();
  });

  it("[USRS14] erase: a dry run names the account, then a typed confirmation and a recent second factor; the dry run's id goes with the erasure", async () => {
    const api = renderErase("/users/account#core=core-a&username=bobby");
    await signIn();
    const box = await screen.findByRole("region", { name: "Erase account" });
    const erase = within(box).getByRole("button", { name: "Erase the account" }) as HTMLButtonElement;
    expect(erase.disabled).toBe(true);
    fireEvent.click(within(box).getByRole("button", { name: "Check the erasure" }));
    expect(await within(box).findByText("Checked on core core-a: the name bobby names the account id-bobby. Nothing blocks its erasure.")).toBeTruthy();
    expect(api.bodies.at(-1)).toEqual({ username: "bobby", dryRun: true });
    api.expireStepUp({ sessionsOnly: true });
    fireEvent.click(erase);
    const dialog = await screen.findByRole("dialog", { name: "Erase the account bobby for good?" });
    const confirm = within(dialog).getByRole("button", { name: "Erase the account" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type bobby to confirm"), { target: { value: "bobb" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type bobby to confirm"), { target: { value: "bobby" } });
    fireEvent.click(confirm);
    expect(await within(box).findByText("The account bobby is erased.")).toBeTruthy();
    expect(api.bodies.at(-1)).toEqual({ username: "bobby", userId: "id-bobby" });
    expect(api.calls).toContain("stepUpAdminSession");
    expect(api.calls.filter((c) => c === "admin core-a admin/users/erase")).toHaveLength(3);
  });

  it("[USRS15] erase: hidden without users:erase; a cancelled step-up erases nothing", async () => {
    const noErase = SERVER_PERMISSIONS.filter((p) => p !== "users:erase");
    renderShell("/users/account#core=core-a&username=bobby", { permissions: { owner: { "core-a": noErase, "core-b": noErase } } });
    await signIn();
    await screen.findByRole("region", { name: "Platform registration" });
    expect(screen.queryByRole("region", { name: "Erase account" })).toBeNull();
    cleanup();
    const api = renderErase("/users/account#core=core-a&username=bobby");
    await signIn();
    const box = await screen.findByRole("region", { name: "Erase account" });
    api.expireStepUp();
    fireEvent.click(within(box).getByRole("button", { name: "Check the erasure" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Confirm your sign-in" })).getByRole("button", { name: "Cancel" }));
    expect(await within(box).findByText("This act needs you to confirm your sign-in.")).toBeTruthy();
    expect((within(box).getByRole("button", { name: "Erase the account" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("[USRS16] erase: an account of another core is checked and erased on its home core, which the core names", async () => {
    const api = renderErase("/users/account#core=core-a&username=carol");
    await signIn();
    const box = await screen.findByRole("region", { name: "Erase account" });
    fireEvent.click(within(box).getByRole("button", { name: "Check the erasure" }));
    expect(await within(box).findByText(/Checked on core core-b: the name carol names the account id-carol/)).toBeTruthy();
    fireEvent.click(within(box).getByRole("button", { name: "Erase the account" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Type carol to confirm"), { target: { value: "carol" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Erase the account" }));
    expect(await within(box).findByText("The account carol is erased.")).toBeTruthy();
    // The erasure itself goes straight to the core the check found.
    expect(api.calls.filter((c) => c.endsWith("admin/users/erase"))).toEqual([
      "admin core-a admin/users/erase",
      "admin core-b admin/users/erase",
      "admin core-b admin/users/erase",
    ]);
  });

  it("[USRS17] erase refusals: a guard says what blocks and how to lift it; switched off; the name naming another account since the check", async () => {
    const api = renderErase("/users/account#core=core-a&username=bobby", (path, body) =>
      path === "admin/users/erase" && body?.dryRun === true && api.refusals.length > 0 ? (api.refusals.shift() ?? null) : null,
    );
    api.refusals.push(new ApiError(400, "invalid-operation", "This account is the last owner of the platform.", { id: "last-owner", guard: "admin-last-owner" }));
    api.refusals.push(new ApiError(403, "forbidden", "switched off", { setting: "user-account.delete" }));
    await signIn();
    const box = await screen.findByRole("region", { name: "Erase account" });
    const check = within(box).getByRole("button", { name: "Check the erasure" });
    fireEvent.click(check);
    expect(await within(box).findByText("Blocked by a deletion guard (admin-last-owner):")).toBeTruthy();
    expect(within(box).getByText(/grant the owner role to another account first/)).toBeTruthy();
    fireEvent.click(check);
    expect(await within(box).findByText(/switched off on this core \(user-account.delete/)).toBeTruthy();
    expect((within(box).getByRole("button", { name: "Erase the account" }) as HTMLButtonElement).disabled).toBe(true);
    // Checked, then the name comes to name another account: the core refuses the erasure with the checked id.
    fireEvent.click(check);
    await within(box).findByText(/names the account id-bobby/);
    api.renameAccount = { from: "id-bobby", to: "id-bobby-2" };
    fireEvent.click(within(box).getByRole("button", { name: "Erase the account" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Type bobby to confirm"), { target: { value: "bobby" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Erase the account" }));
    expect(await within(box).findByText(/now names another account than the one checked: nothing was erased/)).toBeTruthy();
    expect((within(box).getByRole("button", { name: "Erase the account" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("[USRS18] the home-core refusals of a newer core are read from their data", () => {
    expect(homeCoreUrlOf(new ApiError(400, "invalid-operation", "x", { homeCoreUrl: "https://core-b.mock.test/" }))).toBe("https://core-b.mock.test/");
    expect(homeCoreUrlOf(new ApiError(400, "invalid-parameters-format", "x", { homeCoreUrl: "https://core-b.mock.test/" }))).toBeNull();
  });

  it("[USRS20] the erasure itself goes to the checked core only: a core naming another home core now means a new check; an unconfirmed 2xx says to check", async () => {
    const api = renderErase("/users/account#core=core-a&username=bobby", (path, body) =>
      path === "admin/users/erase" && body?.dryRun !== true && body?.userId != null && api.refusals.length > 0 ? (api.refusals.shift() ?? null) : null,
    );
    api.refusals.push(new ApiError(400, "invalid-operation", "This account's home core answers this request: send it there.", { homeCoreUrl: "https://core-b.mock.test/" }));
    await signIn();
    const box = await screen.findByRole("region", { name: "Erase account" });
    const eraseOnce = async () => {
      fireEvent.click(within(box).getByRole("button", { name: "Check the erasure" }));
      await within(box).findByText(/names the account id-bobby/);
      fireEvent.click(within(box).getByRole("button", { name: "Erase the account" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("Type bobby to confirm"), { target: { value: "bobby" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Erase the account" }));
    };
    await eraseOnce();
    expect(await within(box).findByText(/no longer serves this account \(it names another home core\): nothing was erased/)).toBeTruthy();
    expect(api.calls.filter((c) => c.endsWith("admin/users/erase"))).toEqual(["admin core-a admin/users/erase", "admin core-a admin/users/erase"]);
    // A 2xx without the erasure's confirmation: the account may be erased.
    api.answer = (path, body) => (path === "admin/users/erase" && body?.userId != null ? { ok: true } : undefined);
    await eraseOnce();
    expect(await within(box).findByText(/answered without confirming the erasure of bobby: it may be done/)).toBeTruthy();
    expect(within(box).queryByText(/nothing more is sent/)).toBeNull();
  });

  it("[USRS19] erase refusals are read in the core's shapes", () => {
    const op = (data: Record<string, unknown>) => new ApiError(400, "invalid-operation", "m", data);
    expect(erasureRefusal(op({ id: "account-changed" }))).toEqual({ kind: "account-changed" });
    expect(erasureRefusal(op({ id: "administrator-account" }))).toEqual({ kind: "administrator-account" });
    // An erasure already running (a dry run), or a running one withdrawn meanwhile: the account id only.
    expect(erasureRefusal(op({ userId: "u1" }))).toEqual({ kind: "in-progress" });
    expect(erasureRefusal(op({ id: "last-owner", guard: "admin-last-owner" }))).toMatchObject({ kind: "guard", id: "last-owner", guard: "admin-last-owner", unavailable: false });
    // A guard that could not decide names itself, without an id.
    expect(erasureRefusal(op({ guard: "cmc-controlled", unavailable: true }))).toMatchObject({ kind: "guard", id: null, guard: "cmc-controlled", unavailable: true });
    expect(erasureRefusal(new ApiError(403, "forbidden", "m", { setting: "user-account.delete" }))).toEqual({ kind: "switched-off" });
    // The step-up refusal and a home-core redirection are not erasure refusals.
    expect(erasureRefusal(new ApiError(403, "forbidden", "m", { stepUp: true }))).toBeNull();
    expect(erasureRefusal(op({ homeCoreUrl: "https://core-b.mock.test/" }))).toBeNull();
  });

});
