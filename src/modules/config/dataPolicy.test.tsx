import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoreRef } from "../../contract";
import { defineMock, type MockRoute } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { seedConfig, type ConfigMockState } from "./mock";
import { STORE_SECTIONS, sectionOf } from "./keys";
import { enabledButton, renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "configEffective:read", "managedStorage:write"];
const OPERATOR = ["config:read", "config:write", "configEffective:read", "managedStorage:write"];
const MANAGED = { capabilities: ["config", "managedStorage"] };
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const BY = { kind: "session", userId: "id-owner", coreId: "core-a" };

/** The data policy sections and their keys, as the core's release lists them. */
const SECTIONS: Record<string, string[]> = {
  deletions: ["user-account.delete", "versioning.deletionMode", "versioning.forceKeepHistory"],
  uploads: ["uploads.maxFiles", "uploads.maxSizeMb"],
  webhooks: [
    "webhooks.maxPerAccess",
    "webhooks.maxPerUser",
    "webhooks.maxRetries",
    "webhooks.maxScopes",
    "webhooks.minIntervalMs",
    "webhooks.requestTimeoutMs",
  ],
  accounts: ["accessTracking.isActive", "account.maxEmails", "account.storageUsed.intervalHours", "auth.usernameChangeLimit", "updates.ignoreProtectedFields"],
  erasure: ["accountErasure.ledger.retentionDays", "managedStorage.onUserDelete", "managedStorage.retentionDays"],
};

const asState = (s: ConfigMockState) => s as unknown as Record<string, unknown>;
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

function rowOf(key: string): HTMLElement {
  return screen.getByText(key, { selector: "code" }).closest("tr") as HTMLElement;
}

async function openEditor(key: string): Promise<HTMLElement> {
  fireEvent.click(await enabledButton(`Change ${key}`));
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

function codesIn(section: string): string[] {
  const root = document.querySelector(`[data-section="${section}"]`);
  return root == null ? [`no section ${section}`] : Array.from(root.querySelectorAll("tbody code")).map((c) => c.textContent ?? "");
}

describe("[PBDP] data policy keys", () => {
  it("[PBDP1] every data policy key of the core is in its section; the managed store's keys only where the core offers it", async () => {
    // The keys of the mock are the core's data policy keys (the private webhook receivers stay in the files).
    const dataPolicy = ["deletions", "uploads", "webhooks", "accounts", "email-verification", "auto-deletion", "erasure"];
    const keys = Object.keys(seedConfig().keys).filter((k) => dataPolicy.includes(sectionOf(k)));
    expect(keys).toHaveLength(46);
    expect(keys).not.toContain("webhooks.allowedPrivateHosts");
    expect(STORE_SECTIONS.map((s) => s.id)).toEqual(expect.arrayContaining(["deletions", "uploads", "webhooks", "accounts", "email-verification", "auto-deletion", "erasure"]));
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, context: MANAGED });
    await screen.findByText("Platform name");
    for (const [section, list] of Object.entries(SECTIONS)) expect([section, codesIn(section)]).toEqual([section, list]);
    expect(codesIn("email-verification")).toHaveLength(13);
    expect(codesIn("auto-deletion")).toHaveLength(14);
    expect(codesIn("other")).toEqual(expect.not.arrayContaining(keys));
  });

  it("[PBDP2] without the managed store on this core, its keys are not listed", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=erasure" });
    expect(await screen.findByText("accountErasure.ledger.retentionDays", { selector: "code" })).toBeTruthy();
    expect(screen.queryByText("managedStorage.onUserDelete", { selector: "code" })).toBeNull();
    expect(screen.queryByText("managedStorage.retentionDays", { selector: "code" })).toBeNull();
  });

  it("[PBDP3] values are shown with their unit; null where it means none", async () => {
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, context: MANAGED });
    await screen.findByText("Platform name");
    expect(within(rowOf("uploads.maxSizeMb")).getByText("100 MB")).toBeTruthy();
    expect(within(rowOf("webhooks.requestTimeoutMs")).getByText("10 seconds (10000 ms)")).toBeTruthy();
    expect(within(rowOf("account.emailVerification.tokenMaxAgeMs")).getByText("1 day (86400000 ms)")).toBeTruthy();
    expect(within(rowOf("account.emailVerification.registrationCodeMaxAgeMs")).getByText("10 minutes (600000 ms)")).toBeTruthy();
    expect(within(rowOf("account.storageUsed.intervalHours")).getByText("24 hours")).toBeTruthy();
    expect(within(rowOf("accountErasure.ledger.retentionDays")).getByText("1825 days")).toBeTruthy();
    expect(within(rowOf("account.autoDeletion.reminders.leadDays")).getByText("60, 30, 7, 1 days")).toBeTruthy();
    expect(within(rowOf("account.autoDeletion.inactivity.defaultDays")).getByText("(none)")).toBeTruthy();
    expect(within(rowOf("managedStorage.retentionDays")).getByText("(none)")).toBeTruthy();
  });
});

describe("[PBDD] deletions and history", () => {
  it("[PBDD1] owner: what a deletion keeps is a select, applies at once (no restart notice)", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=deletions" });
    for (const key of ["versioning.deletionMode", "versioning.forceKeepHistory"]) {
      const row = await waitFor(() => rowOf(key));
      expect(within(row).getByText("Applies at once")).toBeTruthy();
      expect(within(row).queryByText("Applies after a worker restart")).toBeNull();
    }
    const form = await openEditor("versioning.deletionMode");
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "keep-authors" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("It applies at once on this core, and on the others at their next check.")).toBeTruthy();
    expect(within(dialog).getByText("A change needs a confirmed sign-in")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("versioning.deletionMode changed. It applies at once on this core, and on the others at their next check.")).toBeTruthy();
    expect(stateOf(h).rows["versioning.deletionMode"].value).toBe("keep-authors");
    await waitFor(() => rowOf("versioning.deletionMode"));
    expect(screen.queryByTestId("restart-banner")).toBeNull();
    expect(screen.queryByTestId("restart-keys")).toBeNull();
  });

  it("[PBDD2] who may delete an account: check boxes, sent as a list", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=deletions" });
    const form = await openEditor("user-account.delete");
    expect((within(form).getByRole("checkbox", { name: "adminToken" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(form).getByRole("checkbox", { name: "personalToken" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/user-account\.delete changed\./)).toBeTruthy();
    expect(stateOf(h).rows["user-account.delete"].value).toEqual(["adminToken", "personalToken"]);
  });

  it("[PBDD3] an operator without config:security reads the owner-only keys; the core refuses a write it sends anyway", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OPERATOR, context: MANAGED });
    await screen.findByText("Platform name");
    for (const key of [
      "versioning.deletionMode",
      "versioning.forceKeepHistory",
      "user-account.delete",
      "auth.usernameChangeLimit",
      "accessTracking.isActive",
      "managedStorage.onUserDelete",
      "accountErasure.ledger.retentionDays",
      "account.autoDeletion.enabled",
      "account.autoDeletion.reminders.leadDays",
    ]) {
      expect(within(rowOf(key)).getByText("Needs config:security")).toBeTruthy();
      expect(within(rowOf(key)).queryByRole("button", { name: /^Change/ })).toBeNull();
    }
    for (const key of ["uploads.maxSizeMb", "webhooks.maxRetries", "updates.ignoreProtectedFields", "account.emailVerification.codeMaxAttempts"]) {
      expect(within(rowOf(key)).getByRole("button", { name: `Change ${key}` })).toBeTruthy();
    }
    await expect(
      h.call("admin", "admin/platform-config/versioning.deletionMode", { method: "PUT", body: JSON.stringify({ value: "keep-everything" }) }),
    ).rejects.toMatchObject({ status: 403, data: { permission: "config:security" } });
    expect(stateOf(h).rows["versioning.deletionMode"]).toBeUndefined();
  });
});

describe("[PBDU] uploads", () => {
  it("[PBDU1] a number out of its bounds is refused in the form, before any call; a value in them is written and needs a restart", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=uploads" });
    const form = await typeAndSave("uploads.maxSizeMb", "2000");
    expect(await within(form).findByText("Enter a value from 1 MB to 1024 MB.")).toBeTruthy();
    expect(within(form).getByText("MB")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "12.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a whole number.")).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toEqual([]);
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "200" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("uploads.maxSizeMb changed. It applies on each core after a worker restart: the banner at the top of this page offers it.")).toBeTruthy();
    expect(stateOf(h).rows["uploads.maxSizeMb"].value).toBe(200);
    // The core does not say which value changed: the banner names the cores, not the keys.
    expect(within(await screen.findByTestId("restart-banner")).queryByText(/uploads\.maxSizeMb/)).toBeNull();
  });

  it("[PBDU2] a value the core's schema refuses (sent around the form) is refused by the mock as the core does", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=uploads" });
    await screen.findByText("uploads.maxFiles", { selector: "code" });
    await expect(h.call("admin", "admin/platform-config/uploads.maxFiles", { method: "PUT", body: JSON.stringify({ value: 101 }) })).rejects.toMatchObject({
      status: 400,
      data: { errors: [{ message: "must be <= 100" }] },
    });
  });

  it("[PBDU3] take over from the files copies this core's own value and skips the release's defaults", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=uploads" });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files: Uploads" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Uploads" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy \d+ keys?$/ }));
    expect(await screen.findByText("Copied to the platform store: uploads.maxSizeMb.")).toBeTruthy();
    expect(screen.getByText("uploads.maxFiles not copied: default value: nothing to take over")).toBeTruthy();
    expect(stateOf(h).rows["uploads.maxSizeMb"].value).toBe(100);
  });
});

describe("[PBDW] webhooks", () => {
  it("[PBDW1] a duration is an amount and a unit: shown in its largest whole unit, sent in milliseconds, refused out of its bounds", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=webhooks" });
    const form = await openEditor("webhooks.minIntervalMs");
    const amount = within(form).getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    const unit = within(form).getByRole("combobox", { name: "Unit" }) as HTMLSelectElement;
    expect([amount.value, unit.value]).toEqual(["5", "s"]);
    fireEvent.change(amount, { target: { value: "2" } });
    fireEvent.change(unit, { target: { value: "d" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 second to 1 day.")).toBeTruthy();
    fireEvent.change(unit, { target: { value: "min" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("2 minutes (120000 ms)")).toBeTruthy();
    expect(within(dialog).getByText("It applies at once on this core, and on the others at their next check.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/webhooks\.minIntervalMs changed\./)).toBeTruthy();
    expect(stateOf(h).rows["webhooks.minIntervalMs"].value).toBe(120000);
  });

  it("[PBDW2] the private receivers stay in the files: never offered for a change, even by a core that still lists them", async () => {
    const s = seedConfig();
    // A core build that still lists the key.
    s.keys["webhooks.allowedPrivateHosts"] = { local: [], localIsDefault: true, appliesAt: "live", capability: "config", stepUp: true, ownerOnly: true };
    s.localByCore = { "core-a": { "webhooks.allowedPrivateHosts": ["10.1.2.0/24"] } };
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=webhooks" });
    const row = await waitFor(() => rowOf("webhooks.allowedPrivateHosts"));
    expect(within(row).getByText("Set in each core's files")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /^Change/ })).toBeNull();
    expect(screen.getByText(/The private receivers webhooks may call stay in each core's files/)).toBeTruthy();
    // Nor copied by a take-over.
    fireEvent.click(screen.getByRole("button", { name: "Take over from the files: Webhooks" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files: Webhooks" });
    expect(within(dialog).getByRole("checkbox", { name: "webhooks.maxRetries" })).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox", { name: "webhooks.allowedPrivateHosts" })).toBeNull();
  });
});

describe("[PBDA] accounts", () => {
  it("[PBDA1] a true / false key is a check box; access tracking is owner only, applies after a restart and asks a second factor", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=accounts" });
    const form = await openEditor("updates.ignoreProtectedFields");
    const box = within(form).getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/updates\.ignoreProtectedFields changed\./)).toBeTruthy();
    expect(stateOf(h).rows["updates.ignoreProtectedFields"].value).toBe(true);
    const tracking = await waitFor(() => rowOf("accessTracking.isActive"));
    expect(within(tracking).getByText("Applies after a worker restart")).toBeTruthy();
    expect(within(tracking).getByText("A change needs a confirmed sign-in")).toBeTruthy();
    expect(within(tracking).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    expect(within(tracking).getByText("Needs config:security")).toBeTruthy();
  });

  it("[PBDA2] access tracking cannot be turned off while an auto-deletion preset needs it (the core's cross-check)", async () => {
    const s = seedConfig();
    s.rows["account.autoDeletion.inactivity.defaultDays"] = { value: 365, updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=accounts" });
    const form = await openEditor("accessTracking.isActive");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/defaultDays is set while accessTracking\.isActive is false/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(stateOf(h).rows["accessTracking.isActive"]).toBeUndefined();
  });
});

describe("[PBDE] email verification", () => {
  it("[PBDE1] registration needs a verified address: refused while the core's mail is not configured, else written with a second factor", async () => {
    const s = seedConfig();
    s.mailConfigured = false;
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, state: asState(s), path: "/page?section=email-verification" });
    const key = "account.emailVerification.requireAtRegistration";
    let form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/needs a complete mail configuration on this core/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    stateOf(h).mailConfigured = true;
    form = await openEditor(key);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await confirmation();
    expect(within(dialog).getByText("A change needs a confirmed sign-in")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(new RegExp(`${key.replace(/\./g, "\\.")} changed\\.`))).toBeTruthy();
    expect(stateOf(h).rows[key].value).toBe(true);
  });

  it("[PBDE3] the abuse limits ask a second factor and cannot be 0 (off) through the store", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=email-verification" });
    for (const key of [
      "account.emailVerification.resendCooldownMs",
      "account.emailVerification.registrationCodeResendCooldownMs",
      "account.emailVerification.registrationCodesPerIpPerHour",
      "account.emailVerification.addressesPerAccountPerDay",
    ]) {
      expect(within(await waitFor(() => rowOf(key))).getByText("A change needs a confirmed sign-in")).toBeTruthy();
    }
    const form = await typeAndSave("account.emailVerification.registrationCodesPerIpPerHour", "0");
    expect(await within(form).findByText("Enter a value from 1 to 10000.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    const cooldown = await openEditor("account.emailVerification.resendCooldownMs");
    for (const amount of ["0", "5"]) {
      fireEvent.change(within(cooldown).getByRole("textbox", { name: "Amount" }), { target: { value: amount } });
      fireEvent.change(within(cooldown).getByRole("combobox", { name: "Unit" }), { target: { value: "s" } });
      fireEvent.click(within(cooldown).getByRole("button", { name: "Save" }));
      expect(await within(cooldown).findByText("Enter a value from 10 seconds to 1 day.")).toBeTruthy();
    }
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toEqual([]);
    await expect(
      h.call("admin", "admin/platform-config/account.emailVerification.resendCooldownMs", { method: "PUT", body: JSON.stringify({ value: 5000 }) }),
    ).rejects.toMatchObject({ status: 400, data: { errors: [{ message: "must be >= 10000" }] } });
    await expect(
      h.call("admin", "admin/platform-config/account.emailVerification.addressesPerAccountPerDay", { method: "PUT", body: JSON.stringify({ value: 0 }) }),
    ).rejects.toMatchObject({ status: 400, data: { errors: [{ message: "must be >= 1" }] } });
  });

  it("[PBDE2] a lifetime below its bound is refused in the form", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OPERATOR, path: "/page?section=email-verification" });
    const form = await openEditor("account.emailVerification.tokenMaxAgeMs");
    fireEvent.change(within(form).getByRole("textbox", { name: "Amount" }), { target: { value: "30" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Unit" }), { target: { value: "s" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 minute to 30 days.")).toBeTruthy();
  });
});

describe("[PBDX] account auto-deletion", () => {
  it("[PBDX1] reminders: whole numbers in decreasing order, checked in the form; then written", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=auto-deletion" });
    const form = await typeAndSave("account.autoDeletion.reminders.leadDays", "7\n30");
    expect(await within(form).findByText("Each value must be smaller than the one before it.")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "90\n0" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 day to 36500 days.")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "90\n14\n3" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/account\.autoDeletion\.reminders\.leadDays changed\./)).toBeTruthy();
    expect(stateOf(h).rows["account.autoDeletion.reminders.leadDays"].value).toEqual([90, 14, 3]);
  });

  it("[PBDX2] a preset outside the shortest and longest periods is refused by the core's cross-check; none cannot be typed", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=auto-deletion" });
    const form = await typeAndSave("account.autoDeletion.inactivity.defaultDays", "30");
    expect(
      await within(form).findByText(
        "The core refused this value, its configuration would not be valid with it: account.autoDeletion.inactivity.defaultDays (30) is outside inactivity.minDays..maxDays (90..3650).",
      ),
    ).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/None is not a value of the store: cancel, then remove the stored value/)).toBeTruthy();
    expect(stateOf(h).rows["account.autoDeletion.inactivity.defaultDays"]).toBeUndefined();
  });

  it("[PBDX3] the deletion pass interval applies after a restart; a second factor not recent is asked again", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, stepUpFresh: () => false, path: "/page?section=auto-deletion" });
    expect(within(await waitFor(() => rowOf("account.autoDeletion.sweepIntervalMs"))).getByText("Applies after a worker restart")).toBeTruthy();
    const form = await openEditor("account.autoDeletion.maxDeletionsPerPass");
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "50" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("This change needs a confirmed sign-in: confirm your sign-in, then try again.")).toBeTruthy();
  });
});

describe("[PBDR] after an erasure", () => {
  it("[PBDR1] a retention of the erasure records below a core's files is not applied there, named per core", async () => {
    const s = seedConfig();
    s.localByCore = { "core-b": { "accountErasure.ledger.retentionDays": 3650 } };
    // A row put straight into the store, below this core's files (1825): not applied here.
    s.rows["accountErasure.ledger.retentionDays"] = { value: 365, updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, state: asState(s), path: "/page?section=erasure" });
    await waitFor(() =>
      expect(within(rowOf("accountErasure.ledger.retentionDays")).getByText(/Not applied on this core: this core keeps the erasure records 1825 days/)).toBeTruthy(),
    );
    // Lengthened to 2555: applies here, still not on core-b.
    await typeAndSave("accountErasure.ledger.retentionDays", "2555");
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/accountErasure\.ledger\.retentionDays changed\./)).toBeTruthy();
    expect(stateOf(h).rows["accountErasure.ledger.retentionDays"].value).toBe(2555);
    const row = await waitFor(() => rowOf("accountErasure.ledger.retentionDays"));
    expect(await within(row).findByText("2555 days")).toBeTruthy();
    expect(
      await within(row).findByText(
        "Not applied on core-b: this core keeps the erasure records 3650 days (its own files): a row applies here only when it keeps them at least as long",
      ),
    ).toBeTruthy();
    expect(within(row).queryByText(/Not applied on this core/)).toBeNull();
  });

  it("[PBDR4] the erasure records' retention may only be lengthened: the form shows the value in force, the core's refusal of a lowering or a removal is shown", async () => {
    const s = seedConfig();
    s.rows["accountErasure.ledger.retentionDays"] = { value: 2555, updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=erasure" });
    const key = "accountErasure.ledger.retentionDays";
    const form = await openEditor(key);
    expect(
      within(form).getByText(
        /The platform store keeps it 2555 days now: from the portal it may only be lengthened \(0 is forever\)\. To shorten it, on a core's shell: node bin\/platform-config\.js set accountErasure\.ledger\.retentionDays <days> --shorten-ledger-retention\./,
      ),
    ).toBeTruthy();
    // No check in the form: the core's dry run refuses the lowering.
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "1000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText(
        "Refused: this value may only be lengthened from the portal (the platform store keeps it 2555 days now). To shorten it or remove the stored value, run on a core's shell: node bin/platform-config.js set accountErasure.ledger.retentionDays <days> --shorten-ledger-retention (or unset accountErasure.ledger.retentionDays --shorten-ledger-retention); the act is recorded in that core's platform trail.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(h.calls).toContain(`admin PUT admin/platform-config/${key}`);
    expect(stateOf(h).rows[key].value).toBe(2555);
    // Longer: written.
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "3650" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    // The page's own end of the write (its notice), not the mock's state: the mock holds the row before the page has
    // its answer, and the removal below is offered again only once the page has read the list again.
    expect(await screen.findByText(/accountErasure\.ledger\.retentionDays changed\./)).toBeTruthy();
    expect(stateOf(h).rows[key].value).toBe(3650);
    // The removal is refused too, said in the page.
    fireEvent.click(await enabledButton(`Remove the stored value of ${key}`));
    fireEvent.click(within(await screen.findByRole("dialog", { name: `Remove the stored value of ${key}?`})).getByRole("button", { name: "Remove the stored value" }));
    expect(await screen.findByText(/Refused: this value may only be lengthened from the portal \(the platform store keeps it 3650 days now\)/)).toBeTruthy();
    expect(stateOf(h).rows[key].value).toBe(3650);
  });

  it("[PBDR5] forever (0) in force: a number of days is a lowering; the mock answers as the core", async () => {
    const s = seedConfig();
    s.rows["accountErasure.ledger.retentionDays"] = { value: 0, updatedAt: 1, updatedBy: BY };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, state: asState(s), path: "/page?section=erasure" });
    const key = "accountErasure.ledger.retentionDays";
    expect(within(await waitFor(() => rowOf(key))).getByText("forever (0)")).toBeTruthy();
    const form = await openEditor(key);
    expect(within(form).getByText(/The platform store keeps it forever \(0\) now/)).toBeTruthy();
    await expect(h.call("admin", `admin/platform-config/${key}`, { method: "PUT", body: JSON.stringify({ value: 36500 }) })).rejects.toMatchObject({
      status: 409,
      id: "platform-config-lengthen-only",
      data: { key, current: 0 },
      message: expect.stringContaining("bin/platform-config.js with --shorten-ledger-retention"),
    });
  });

  it("[PBDR6] no stored value yet: the hint says a first value applies where it keeps the records at least as long as the files", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: "/page?section=erasure" });
    const form = await openEditor("accountErasure.ledger.retentionDays");
    expect(within(form).getByText(/No stored value yet: it applies on a core only when it keeps the records at least as long as that core's files/)).toBeTruthy();
  });

  it("[PBDR2] the managed store's keys: a select, a number of days whose none is the files' value; owner only", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, context: MANAGED, path: "/page?section=erasure" });
    const form = await openEditor("managedStorage.onUserDelete");
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "erase" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await confirmation()).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/managedStorage\.onUserDelete changed\./)).toBeTruthy();
    expect(stateOf(h).rows["managedStorage.onUserDelete"].value).toBe("erase");
    const days = await openEditor("managedStorage.retentionDays");
    expect(within(days).getByText(/None is not a value of the store: remove the stored value for it/)).toBeTruthy();
    expect((within(days).getByRole("textbox") as HTMLInputElement).value).toBe("");
  });

  it("[PBDR3] the managed store's keys need managedStorage:write besides config:security", async () => {
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ["config:read", "config:write", "config:security"], context: MANAGED, path: "/page?section=erasure" });
    expect(await within(await waitFor(() => rowOf("managedStorage.onUserDelete"))).findByText("Needs managedStorage:write")).toBeTruthy();
    expect(within(rowOf("accountErasure.ledger.retentionDays")).getByRole("button", { name: "Change accountErasure.ledger.retentionDays" })).toBeTruthy();
  });
});

describe("[PBDF] data policy set in the files", () => {
  const effectiveRoute: MockRoute = {
    method: "GET",
    path: "admin/config/effective",
    permission: "configEffective:read",
    handle: () => ({
      configMeta: { coreId: "core-a" },
      keys: {
        "audit.active": { value: true, source: "built-in", scope: "platform" },
        "audit.onUserDelete": { value: "erase", source: "built-in", scope: "platform" },
        "audit.platformTrail.retentionDays": { value: null, source: "built-in", scope: "core" },
        "accountErasure.ledger.enabled": { value: true, source: "built-in", scope: "platform" },
        "integrity.isActive.events": { value: true, source: "built-in", scope: "platform" },
        "integrity.algorithm": { value: "sha256", source: "built-in", scope: "platform" },
        "storages.contentIndexes": { value: [], source: "built-in", scope: "platform" },
        "webhooks.allowedPrivateHosts": { value: ["10.1.2.0/24"], source: "base-file", scope: "platform" },
        "audit.syslog.active": { value: false, source: "built-in", scope: "core" },
        "uploads.maxSizeMb": { value: 100, source: "base-file", scope: "platform" },
      },
    }),
  };

  it("[PBDF1] audit, the erasure records' switch, integrity and content indexes are shown read-only, with why they stay in the files", async () => {
    const mock = defineMock({ ...configMock, admin: [...configMock.admin!, effectiveRoute] });
    renderModulePage(<ConfigPage />, { mock, permissions: OWNER, path: "/page?section=data-files" });
    expect(await screen.findByText("audit.active")).toBeTruthy();
    for (const key of ["audit.onUserDelete", "audit.platformTrail.retentionDays", "accountErasure.ledger.enabled", "integrity.algorithm", "storages.contentIndexes", "webhooks.allowedPrivateHosts"]) {
      expect(screen.getByText(key)).toBeTruthy();
    }
    // An integrity switch the core lists in the platform store is edited in its own section, not shown here.
    expect(screen.queryByText("integrity.isActive.events")).toBeNull();
    expect(screen.queryByText("audit.syslog.active")).toBeNull();
    expect(screen.queryByText("uploads.maxSizeMb")).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Change / })).toHaveLength(0);
    expect(screen.getByTestId("data-files-note").textContent).toMatch(/never through the platform store/);
  });
});
