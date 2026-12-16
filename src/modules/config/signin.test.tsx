import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoreRef } from "../../contract";
import { defineMock, type MockRoute } from "../../contract/mock";
import { fileGroups } from "../config-effective/api";
import ConfigPage from "./ConfigPage";
import configMock, { seedConfig, type ConfigMockState } from "./mock";
import { SIGN_IN_FLOOR_KEYS, TRUSTED_APPS_KEY, sectionOf } from "./keys";
import { renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "configEffective:read", "oauthClients:write"];
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const BY = { kind: "session", userId: "id-owner", coreId: "core-a" };
const MIN_LENGTH = "auth.passwordComplexityMinLength";

/** The sign-in policy sections and how many keys of the core's release each lists. */
const SECTIONS: Record<string, number> = { passwords: 5, "signin-attempts": 6, sessions: 2, "trusted-apps": 1, "admin-sessions": 3, "second-factor": 19 };

const asState = (s: ConfigMockState) => s as unknown as Record<string, unknown>;
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

function rowOf(key: string): HTMLElement {
  return screen.getByText(key, { selector: "code" }).closest("tr") as HTMLElement;
}

function codesIn(section: string): string[] {
  const root = document.querySelector(`[data-section="${section}"]`);
  return root == null ? [`no section ${section}`] : Array.from(root.querySelectorAll("tbody code")).map((c) => c.textContent ?? "");
}

async function openEditor(key: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
  return screen.findByRole("form", { name: `Change ${key}` });
}

async function typeAndSave(key: string, value: string): Promise<HTMLElement> {
  const form = await openEditor(key);
  fireEvent.change(within(form).getByRole("textbox"), { target: { value } });
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
  return form;
}

async function confirmation(): Promise<HTMLElement> {
  return (await screen.findByRole("button", { name: "Change it" })).closest('[role="dialog"]') as HTMLElement;
}

const effectiveRoute: MockRoute = {
  method: "GET",
  path: "admin/config/effective",
  permission: "configEffective:read",
  handle: () => ({
    configMeta: { coreId: "core-a" },
    keys: {
      [MIN_LENGTH]: { value: 12, source: "base-file", scope: "platform" },
      "services.mfa.mode": { value: "optional", source: "built-in", scope: "platform" },
    },
  }),
};

describe("[PBSI] sign-in policy: sections", () => {
  it("[PBSI1] every sign-in policy key of the core is in its section; the account policy link shows them with what stays in the files", async () => {
    const all = Object.keys(seedConfig().keys);
    for (const key of [...SIGN_IN_FLOOR_KEYS, TRUSTED_APPS_KEY]) {
      expect([key, all.includes(key), Object.keys(SECTIONS).includes(sectionOf(key))]).toEqual([key, true, true]);
    }
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: OWNER, path: "/page?section=account-policy" });
    await screen.findByText(MIN_LENGTH, { selector: "code" });
    for (const [section, count] of Object.entries(SECTIONS)) expect([section, codesIn(section).length]).toEqual([section, count]);
    expect(document.querySelector('[data-section="account-policy-files"]')).toBeTruthy();
    // Only the group's sections: not the identity of the platform.
    expect(document.querySelector('[data-section="identity"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Account policy" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Password rules" })).toBeNull();
  });

  it("[PBSI2] a core of an earlier release (no sign-in key in its list): the sign-in policy is shown read-only from its files", async () => {
    const state = seedConfig();
    for (const key of [...SIGN_IN_FLOOR_KEYS, TRUSTED_APPS_KEY]) delete state.keys[key];
    // Nor the second factor's keys without an order (the SMS method).
    for (const key of Object.keys(state.keys)) if (key.startsWith("services.mfa.")) delete state.keys[key];
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, state: asState(state), permissions: OWNER, path: "/page?section=account-policy" });
    const files = await waitFor(() => {
      const el = document.querySelector('[data-section="account-policy-files"]');
      expect(el?.textContent).toContain(MIN_LENGTH);
      return el as HTMLElement;
    });
    expect(within(files).getByText("12")).toBeTruthy();
    expect(document.querySelector('[data-section="passwords"]')).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
  });
});

describe("[PBSF] sign-in policy: each core's own minimum", () => {
  it("[PBSF1] a store value laxer than a core's own value: that core keeps its value, named per core; the order is said", async () => {
    const state = seedConfig();
    state.localByCore = { "core-b": { [MIN_LENGTH]: 12 } };
    state.rows[MIN_LENGTH] = { value: 8, updatedAt: 1, updatedBy: BY };
    renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, cores: CORES, path: "/page?section=passwords" });
    await screen.findByText(MIN_LENGTH, { selector: "code" });
    const row = rowOf(MIN_LENGTH);
    expect(within(row).getByText("A higher value is stricter")).toBeTruthy();
    expect(within(row).getByText("8 characters")).toBeTruthy();
    expect(
      await within(row).findByText("core-b keeps its stricter value 12 characters (set in its files): the platform value 8 characters does not apply there"),
    ).toBeTruthy();
  });

  it("[PBSF2] on the core read through: its own stricter value applies, the store value is said not to; a core's own value without a store value is said", async () => {
    const state = seedConfig();
    state.localByCore = { "core-a": { [MIN_LENGTH]: 12 }, "core-b": { "auth.sessionMaxAge": 3600000 } };
    state.rows[MIN_LENGTH] = { value: 8, updatedAt: 1, updatedBy: BY };
    renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, cores: CORES, path: "/page?section=account-policy" });
    await screen.findByText(MIN_LENGTH, { selector: "code" });
    const row = rowOf(MIN_LENGTH);
    expect(within(row).getByText("12 characters")).toBeTruthy();
    expect(within(row).getByText("This core's files")).toBeTruthy();
    expect(within(row).getByTestId("clamped-here").textContent).toBe(
      "This core keeps its stricter value 12 characters (set in its files): the platform value 8 characters does not apply here",
    );
    // The core's raw reason is not repeated beside it.
    expect(within(row).queryByText(/^Not applied on this core/)).toBeNull();
    const session = rowOf("auth.sessionMaxAge");
    expect(within(session).getByText("A lower value is stricter")).toBeTruthy();
    expect(await within(session).findByText(/^The files of core-b set 1 hour \(3600000 ms\): a platform value laxer than it does not apply there$/)).toBeTruthy();
  });

  it("[PBSF3] before a change, every core is asked: the confirmation names the cores where the value would not apply", async () => {
    const state = seedConfig();
    state.localByCore = { "core-b": { [MIN_LENGTH]: 12 } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, cores: CORES, path: "/page?section=passwords" });
    await typeAndSave(MIN_LENGTH, "8");
    const dialog = await confirmation();
    const where = within(dialog).getByTestId("not-applied-cores");
    expect(within(where).getByText("Where it would not apply:")).toBeTruthy();
    expect(within(where).getByText("core-b keeps its stricter value 12 characters (set in its files): the platform value 8 characters does not apply there")).toBeTruthy();
    expect(h.calls).toContain(`admin PUT admin/platform-config/${MIN_LENGTH} @core-b`);
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows[MIN_LENGTH]?.value).toBe(8));
  });

  it("[PBSF4] the limiters: bounded by the core's schema, the release's default on the lax side; expiry 0 or 30 days at least", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=account-policy" });
    await screen.findByText(MIN_LENGTH, { selector: "code" });
    expect(within(rowOf("auth.passwordAgeMaxDays")).getByText("0 (no expiry)")).toBeTruthy();
    expect(within(rowOf("auth.passwordAttempts.maxSeconds")).getByText("5 minutes (300 s)")).toBeTruthy();
    let form = await typeAndSave("auth.passwordAttempts.freeFailures", "6");
    expect(await within(form).findByText("Enter a value from 0 to 5.")).toBeTruthy();
    expect(within(form).getByText(/The release's default is the laxest value the platform store may hold/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    form = await typeAndSave("auth.passwordAttempts.perIp.maxFailures", "0");
    expect(await within(form).findByText("Enter a value from 3 to 30.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    form = await typeAndSave("services.mfa.attempts.backoff.baseSeconds", "1");
    expect(await within(form).findByText("Enter a value from 2 seconds to 5 minutes.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    form = await typeAndSave("auth.passwordAgeMaxDays", "10");
    expect(await within(form).findByText("Enter 0, or a value from 30 days to 3650 days.")).toBeTruthy();
    // Nothing was asked of the core.
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
  });

  it("[PBSF5] a second-factor switch is set to its strict value for every core: no off switch", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=second-factor" });
    const form = await openEditor("services.mfa.methods.totp.active");
    expect(within(form).queryByRole("checkbox")).toBeNull();
    expect(within(form).getByText("Saving turns it on for every core.")).toBeTruthy();
    expect(within(form).getByText(/To turn it off on a core, set it in that core's files/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    await waitFor(() => expect(stateOf(h).rows["services.mfa.methods.totp.active"]?.value).toBe(true));
  });
});

describe("[PBS2] the administrators' second factor", () => {
  it("[PBS21] a session without a second factor is warned in the form, and the core's refusal is shown: nothing is written", async () => {
    const state = seedConfig();
    state.secondFactor = false;
    const h = renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, path: "/page?section=admin-sessions" });
    const form = await openEditor("admin.session.requireMfa");
    expect((await within(form).findByTestId("second-factor-warning")).textContent).toMatch(/^Your sign-in did not pass a second factor/);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const lockout = await within(form).findByTestId("lockout");
    expect(lockout.textContent).toContain("Your sign-in did not pass a second factor, and with this value administrators need one. Refused by:");
    expect(lockout.textContent).toContain("sign in again with your second factor");
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(stateOf(h).rows["admin.session.requireMfa"]).toBeUndefined();
  });

  it("[PBS22] a session with a second factor sees no warning", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=admin-sessions" });
    const form = await openEditor("admin.session.requireMfa");
    await new Promise((r) => setTimeout(r, 50));
    expect(within(form).queryByTestId("second-factor-warning")).toBeNull();
  });

  it("[PBS23] turning the second factor on through the home core where it is off: accepted, with the core's warning before and after", async () => {
    const state = seedConfig();
    state.secondFactor = false;
    state.localByCore = { "core-a": { "services.mfa.active": false } };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, path: "/page?section=second-factor" });
    const form = await openEditor("services.mfa.active");
    expect(await within(form).findByTestId("second-factor-warning")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warnings").textContent).toContain("enrol one in the account app before your next sign-in");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect((await screen.findByTestId("answer-warning")).textContent).toContain("enrol one in the account app");
    expect(stateOf(h).rows["services.mfa.active"]?.value).toBe(true);
  });
});

describe("[PBST] trusted apps", () => {
  it("[PBST1] one row per entry; this portal's entry is marked and cannot be removed while it is the only one", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=trusted-apps" });
    const form = await openEditor(TRUSTED_APPS_KEY);
    expect(within(form).getAllByTestId("trusted-row")).toHaveLength(3);
    expect((within(form).getByLabelText("App id of entry 1") as HTMLInputElement).value).toBe("pryv-platform-portal");
    expect((within(form).getByLabelText("Origin pattern of entry 1") as HTMLInputElement).value).toBe("http://localhost:*");
    expect(within(form).getByText("This portal's entry: keep it, or first add another that trusts this portal")).toBeTruthy();
    expect((within(form).getByRole("button", { name: "Remove entry 1" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(form).getByRole("button", { name: "Remove entry 3" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(form).getByText(/No platform store value yet/)).toBeTruthy();
    // A second entry that trusts this portal: the first may go.
    fireEvent.click(within(form).getByRole("button", { name: "Add an entry" }));
    fireEvent.change(within(form).getByLabelText("App id of entry 4"), { target: { value: "*" } });
    fireEvent.change(within(form).getByLabelText("Origin pattern of entry 4"), { target: { value: window.location.origin } });
    expect((within(form).getByRole("button", { name: "Remove entry 1" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("[PBST2] an entry for every origin is refused in the form; a wildcard entry is named before the confirmation; the list is written as one text", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=trusted-apps" });
    const form = await openEditor(TRUSTED_APPS_KEY);
    fireEvent.click(within(form).getByRole("button", { name: "Add an entry" }));
    fireEvent.change(within(form).getByLabelText("App id of entry 4"), { target: { value: "my-app" } });
    fireEvent.change(within(form).getByLabelText("Origin pattern of entry 4"), { target: { value: "*" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/"my-app@\*" trusts every origin/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Origin pattern of entry 4"), { target: { value: "https://*.com" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/trusts every host under a public or hosting domain/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Origin pattern of entry 4"), { target: { value: "https://*.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByTestId("write-warnings").textContent).toContain("the entry of my-app trusts every host under example.org");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    await waitFor(() =>
      expect(stateOf(h).rows[TRUSTED_APPS_KEY]?.value).toBe(
        "pryv-platform-portal@http://localhost:*,pryv-platform-portal@https://*.backloop.dev,pryv-app-web-user-account@https://account.mock.test,my-app@https://*.example.org",
      ),
    );
  });

  it("[PBST3] a value that would no longer trust this portal is refused by the core: shown as a lock-out, nothing written", async () => {
    const state = seedConfig();
    state.requestOrigin = "https://admin.example.org";
    const h = renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, path: "/page?section=trusted-apps" });
    const form = await openEditor(TRUSTED_APPS_KEY);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const lockout = await within(form).findByTestId("lockout");
    expect(lockout.textContent).toContain("This change would stop this portal (pryv-platform-portal from https://admin.example.org) from signing in");
    expect(within(lockout).queryByRole("button", { name: /^Add / })).toBeNull();
    expect(stateOf(h).rows[TRUSTED_APPS_KEY]).toBeUndefined();
  });

  it("[PBST4] the cores that pin the key to their own files are named in the form", async () => {
    const state = seedConfig();
    state.pinnedByCore = { "core-b": [TRUSTED_APPS_KEY] };
    renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, cores: CORES, path: "/page?section=trusted-apps" });
    const form = await openEditor(TRUSTED_APPS_KEY);
    expect((await within(form).findByTestId("trusted-pinned")).textContent).toContain("Pinned to their own files on core-b: an origin added here is not trusted there.");
  });

  it("[PBST5] take over from the files: refused by the core when the copied list would not trust this portal", async () => {
    const state = seedConfig();
    state.requestOrigin = "https://admin.example.org";
    const h = renderModulePage(<ConfigPage />, { mock: configMock, state: asState(state), permissions: OWNER, path: "/page?section=trusted-apps" });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Trusted apps" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Trusted apps" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy 1 key" }));
    expect(await within(dialog).findByText(/This change would stop this portal \(pryv-platform-portal from https:\/\/admin\.example\.org\)/)).toBeTruthy();
    expect(stateOf(h).rows[TRUSTED_APPS_KEY]).toBeUndefined();
  });
});

describe("[PBSL] configuration files: a sign-in policy line is never one to remove", () => {
  it("[PBSL1] a line an earlier release reports removable is kept with this core's minimum; the others are unchanged", () => {
    const groups = fileGroups({
      [MIN_LENGTH]: { status: "removable", reason: "equal to the default", layers: ["override-file"] },
      "services.mfa.active": { status: "floor", reason: "this line is this core's minimum", layers: ["override-file"] },
      "service.name": { status: "removable", reason: "equal to the platform store row", layers: ["override-file"] },
    });
    expect(groups.removable.map((l) => l.key)).toEqual(["service.name"]);
    expect(groups.floor.map((l) => [l.key, l.kept === true])).toEqual([
      [MIN_LENGTH, true],
      ["services.mfa.active", false],
    ]);
  });
});
