import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { writeFailure } from "./api";
import ConfigPage from "./ConfigPage";
import { coreBlocked, parseCoreList, valueAfterCoreRemoval, type CoreConfigEntry } from "./coreConfig";
import { coreGroupOf, hostingEditor } from "./keys";
import { defineMock, type MockCall, type MockMethod, type ModuleMock } from "../../contract/mock";
import configMock, { type ConfigMockState } from "./mock";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security", "cores:read", "cores:write"];
const OPERATOR = ["config:read", "config:write", "coreConfig:write", "cores:read", "cores:write"];
const CONTEXT = { capabilities: ["config", "coreConfig"] };
const PAGE = "/page?tab=per-core";
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

function open(opts: Partial<HarnessOptions> = {}) {
  return renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, cores: CORES, context: CONTEXT, path: PAGE, ...opts });
}

const cellOf = (core: string, key: string) => document.querySelector(`[data-cell="${core}:${key}"]`) as HTMLElement | null;

/** The cell once its core answered. */
async function cell(core: string, key: string): Promise<HTMLElement> {
  await waitFor(() => {
    const c = cellOf(core, key);
    expect(c).not.toBeNull();
    expect(c?.textContent).not.toContain("Loading");
  });
  return cellOf(core, key) as HTMLElement;
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

/** The configuration mock with one route's answer changed (`over` may call the mock's own answer, `next`). */
function overridden(method: MockMethod, path: string, over: (call: MockCall, next: () => unknown) => unknown): ModuleMock {
  return defineMock({
    admin: (configMock.admin ?? []).map((r) => (r.method === method && r.path === path ? { ...r, handle: (call: MockCall) => over(call, () => r.handle(call)) } : r)),
    seed: configMock.seed,
  });
}
const CORE_KEY_PATH = "admin/core-config/:coreId/:key";
const isDryRun = (call: MockCall) => (call.body as { validateOnly?: unknown } | null)?.validateOnly === true;
const revMoved = () => new ApiError(409, "platform-config-rev-moved", "The platform configuration changed since this revision.", { rev: 99 });

describe("[PBPC] per-core configuration", () => {
  it("[PBPC1] the tab is offered by a core with per-core rows: one column per core, the keys by group, the value and where it comes from", async () => {
    open({
      state: seeded((s) => {
        s.coreRows["core-b"] = { "limits.batch.maxTotalItems": { value: 500, updatedAt: 1, updatedBy: by } };
      }),
    });
    expect(await screen.findByRole("link", { name: "Per core" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Platform-wide" }).getAttribute("href")).toBe("/page");
    const table = await screen.findByTestId("per-core");
    for (const group of ["Placement", "Processes", "Limits and access requests", "Network and DNS", "Mail delivery and sender", "Sessions and records"]) {
      expect(within(table).getByRole("columnheader", { name: group })).toBeTruthy();
    }
    expect(table.querySelector('[data-core="core-a"]')).not.toBeNull();
    expect(table.querySelector('[data-core="core-b"]')).not.toBeNull();
    const a = await cell("core-a", "limits.batch.maxTotalItems");
    expect(within(a).getByText("10000")).toBeTruthy();
    expect(within(a).getByText("Its files")).toBeTruthy();
    expect(within(a).queryByRole("button", { name: /Remove the stored value/ })).toBeNull();
    const b = await cell("core-b", "limits.batch.maxTotalItems");
    expect(within(b).getByText("500")).toBeTruthy();
    expect(within(b).getByText("This core's row")).toBeTruthy();
    expect(within(b).getByText("Its files say 10000 (replaced by its row)")).toBeTruthy();
    expect(within(b).getByRole("button", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b" })).toBeTruthy();
    // The hosting of each core, from its files.
    expect(within(await cell("core-a", "core.hosting")).getByText("eu-1")).toBeTruthy();
    expect(within(await cell("core-b", "core.hosting")).getByText("eu-2")).toBeTruthy();
    const row = table.querySelector('[data-key="core.hosting"]') as HTMLElement;
    expect(within(row).getByText("A change needs config:security from a role granted at scope platform (it decides which scoped grants cover the core)")).toBeTruthy();
  });

  it("[PBPC1b] a core without per-core rows (capability coreConfig not offered) shows no tab, and the link opens the platform-wide values", async () => {
    open({ context: { capabilities: ["config"] } });
    expect(await screen.findByText("Platform name")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Per core" })).toBeNull();
    expect(screen.queryByTestId("per-core")).toBeNull();
  });

  it("[PBPC2] a cell is changed through its core: the core's dry run, the confirmation, then the write there only", async () => {
    const h = open();
    fireEvent.click(await screen.findByRole("button", { name: "Change limits.batch.maxTotalItems on core-b" }));
    const form = await screen.findByRole("form", { name: "Change limits.batch.maxTotalItems on core-b" });
    // The form's own bounds first.
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "0" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 to 1000000.")).toBeTruthy();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "500" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change limits.batch.maxTotalItems on core-b?" });
    expect(within(dialog).getByText("10000")).toBeTruthy();
    expect(within(dialog).getByText("500")).toBeTruthy();
    expect(within(dialog).getByText("It applies at once on core-b.")).toBeTruthy();
    // The dry run went to core-b, nothing written yet.
    expect(h.calls).toContain("admin PUT admin/core-config/core-b/limits.batch.maxTotalItems @core-b");
    expect(stateOf(h).coreRows["core-b"]?.["limits.batch.maxTotalItems"]).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText("limits.batch.maxTotalItems changed on core-b. It applies at once on core-b.")).toBeTruthy();
    expect(stateOf(h).coreRows["core-b"]["limits.batch.maxTotalItems"].value).toBe(500);
    expect(stateOf(h).coreRows["core-a"]).toBeUndefined();
    await waitFor(() => expect(within(cellOf("core-b", "limits.batch.maxTotalItems") as HTMLElement).queryByText("This core's row")).not.toBeNull());
    expect(h.calls.filter((c) => c === "admin PUT admin/core-config/core-b/limits.batch.maxTotalItems @core-b")).toHaveLength(2);
  });

  it("[PBPC3] the core's refusals are said in words: a retention shorter than the core's own, a step-up, the hosting's scope", async () => {
    // Retention: core-a keeps the access deletion records 30 days in its files.
    const h = open({
      state: seeded((s) => {
        s.localByCore["core-a"] = { "accesses.deletionRecords.retentionDays": 30 };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change accesses.deletionRecords.retentionDays on core-a" }));
    const form = await screen.findByRole("form", { name: "Change accesses.deletionRecords.retentionDays on core-a" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "10" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText("Refused by core-a: its row may not keep them less long than its own files (30 days). To keep them shorter, change the line in its files."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect(stateOf(h).coreRows["core-a"]).toBeUndefined();
  });

  it("[PBPC3b] without a recent second factor a step-up key is refused in words; the hosting needs config:security at scope platform", async () => {
    // The session says it holds config:security; the core refuses the hosting all the same (as for a grant scoped to the core).
    open({
      mock: overridden("PUT", CORE_KEY_PATH, (call, next) => {
        if (call.params.key === "core.hosting") throw new ApiError(403, "forbidden", "scope", { permission: "config:security" });
        return next();
      }),
      stepUpFresh: () => false,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change cluster.apiWorkers on core-a" }));
    let form = await screen.findByRole("form", { name: "Change cluster.apiWorkers on core-a" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "4" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change cluster.apiWorkers on core-a?" })).getByRole("button", { name: "Change it" }));
    // In the form, which stays open over the page.
    expect(await within(form).findByText("This change needs a recent second factor: confirm your sign-in, then try again.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Change core.hosting on core-a" }));
    form = await screen.findByRole("form", { name: "Change core.hosting on core-a" });
    // A choice of the hierarchy's hostings.
    const select = within(form).getByRole("combobox") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["eu-1", "eu-2"]);
    fireEvent.change(select, { target: { value: "eu-2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText("Refused by core-a: a core's hosting decides which scoped grants cover it, so a change needs config:security from a role granted at scope platform."),
    ).toBeTruthy();
  });

  it("[PBPC4] set on every core: each core checks it, then it is written core after core, each result shown", async () => {
    const h = open();
    fireEvent.click(await screen.findByRole("button", { name: "Set socketIO.maxConnectionsPerUser on every core" }));
    const form = await screen.findByRole("form", { name: "Set socketIO.maxConnectionsPerUser on every core" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Set socketIO.maxConnectionsPerUser on 2 cores?" });
    expect(within(dialog).getByTestId("every-order").textContent).toBe("core-acore-b");
    fireEvent.click(within(dialog).getByRole("button", { name: "Write on these cores" }));
    const results = await screen.findByTestId("every-results");
    expect(within(results).getByText("core-a: written")).toBeTruthy();
    expect(within(results).getByText("core-b: written")).toBeTruthy();
    expect(stateOf(h).coreRows["core-a"]["socketIO.maxConnectionsPerUser"].value).toBe(40);
    expect(stateOf(h).coreRows["core-b"]["socketIO.maxConnectionsPerUser"].value).toBe(40);
  });

  it("[PBPC4b] set on every core: a core that refuses it is said and not written; a core you may not write is left out; nothing is undone", async () => {
    const h = open({
      state: seeded((s) => {
        s.localByCore["core-a"] = { "accesses.deletionRecords.retentionDays": 30 };
        s.localByCore["core-b"] = { "accesses.deletionRecords.retentionDays": 60 };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Set accesses.deletionRecords.retentionDays on every core" }));
    const form = await screen.findByRole("form", { name: "Set accesses.deletionRecords.retentionDays on every core" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "45" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Set accesses.deletionRecords.retentionDays on 1 core?" });
    expect(within(dialog).getByTestId("every-order").textContent).toBe("core-a");
    expect(
      within(dialog).getByText(
        "core-b: not written. Refused by core-b: its row may not keep them less long than its own files (60 days). To keep them shorter, change the line in its files.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Write on these cores" }));
    expect(within(await screen.findByTestId("every-results")).getByText("core-a: written")).toBeTruthy();
    expect(stateOf(h).coreRows["core-a"]["accesses.deletionRecords.retentionDays"].value).toBe(45);
    expect(stateOf(h).coreRows["core-b"]).toBeUndefined();
  });

  it("[PBPC5] removing a core's row of the mail sender gives the platform value back there", async () => {
    const h = open({
      state: seeded((s) => {
        s.rows["services.email.from.name"] = { value: "Platform", updatedAt: 1, updatedBy: by };
        s.coreRows["core-b"] = { "services.email.from.name": { value: "Region B", updatedAt: 2, updatedBy: by } };
      }),
    });
    const a = await cell("core-a", "services.email.from.name");
    expect(within(a).getByText("Platform")).toBeTruthy();
    expect(within(a).getByText("Platform row")).toBeTruthy();
    const b = await cell("core-b", "services.email.from.name");
    expect(within(b).getByText("Region B")).toBeTruthy();
    expect(within(b).getByText("This core's row")).toBeTruthy();
    fireEvent.click(within(b).getByRole("button", { name: "Remove the stored value of services.email.from.name on core-b" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove the stored value of services.email.from.name on core-b?" });
    expect(within(dialog).getByText("core-b reads the platform value again.")).toBeTruthy();
    expect(within(dialog).getByText("Platform")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove this core's stored value" }));
    expect(await screen.findByText(/The stored value of services.email.from.name on core-b is removed\./)).toBeTruthy();
    expect(stateOf(h).coreRows["core-b"]["services.email.from.name"]).toBeUndefined();
    expect(stateOf(h).rows["services.email.from.name"].value).toBe("Platform");
  });

  it("[PBPC20] a row of one core is not in History of changes: each confirmation says where to set it back", async () => {
    open({
      state: seeded((s) => {
        s.coreRows["core-b"] = { "services.email.from.name": { value: "Region B", updatedAt: 2, updatedBy: by } };
      }),
    });
    // Change one core's value: the value before is shown, and how to set it back.
    fireEvent.click(await screen.findByRole("button", { name: "Change limits.batch.maxTotalItems on core-b" }));
    let form = await screen.findByRole("form", { name: "Change limits.batch.maxTotalItems on core-b" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "500" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    let dialog = await screen.findByRole("dialog", { name: "Change limits.batch.maxTotalItems on core-b?" });
    expect(within(dialog).getByTestId("undo-line").textContent).toBe(
      "Undo: change it back on core-b to the value shown under Now. A change of one core is not listed under History of changes.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // Set on every core.
    fireEvent.click(await screen.findByRole("button", { name: "Set socketIO.maxConnectionsPerUser on every core" }));
    form = await screen.findByRole("form", { name: "Set socketIO.maxConnectionsPerUser on every core" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    dialog = await screen.findByRole("dialog", { name: "Set socketIO.maxConnectionsPerUser on 2 cores?" });
    expect(within(dialog).getByTestId("undo-line").textContent).toBe(
      "Undo: on each core written, change it back or remove its stored value. A change of one core is not listed under History of changes.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // Remove one core's row.
    fireEvent.click(within(await cell("core-b", "services.email.from.name")).getByRole("button", { name: "Remove the stored value of services.email.from.name on core-b" }));
    dialog = await screen.findByRole("dialog", { name: "Remove the stored value of services.email.from.name on core-b?" });
    expect(within(dialog).getByTestId("undo-line").textContent).toBe(
      "Undo: set it again on core-b to the value shown under Now. A change of one core is not listed under History of changes.",
    );
  });

  it("[PBPC6] a cell is locked where the administrator lacks the permission there, where the operator locks it, or pins it; a core of an earlier release is said so", async () => {
    open({
      permissions: OPERATOR,
      state: seeded((s) => {
        s.permissionsByCore = { "core-a": OPERATOR, "core-b": ["config:read"] };
        s.coreConfigLocked = [];
        s.pinnedByCore["core-a"] = ["dns.defaultTTL"];
      }),
    });
    const b = await cell("core-b", "limits.batch.maxTotalItems");
    expect(within(b).getByText("Needs coreConfig:write on core-b")).toBeTruthy();
    expect(within(b).queryByRole("button")).toBeNull();
    // An operator: the hosting needs config:security at scope platform, an owner-only key coreConfig:security.
    expect(within(await cell("core-a", "core.hosting")).getByText("Needs config:security at scope platform")).toBeTruthy();
    expect(within(await cell("core-a", "http.trustedProxies")).getByText("Needs coreConfig:security on core-a")).toBeTruthy();
    expect(within(await cell("core-a", "dns.defaultTTL")).getByText("Pinned to the files of core-a")).toBeTruthy();
    expect(within(await cell("core-a", "limits.batch.maxTotalItems")).getByRole("button", { name: "Change limits.batch.maxTotalItems on core-a" })).toBeTruthy();
    // Set on every core is offered while one core may be written; it would go to core-a only.
    expect(screen.getByRole("button", { name: "Set limits.batch.maxTotalItems on every core" })).toBeTruthy();
  });

  it("[PBPC6b] the operator's lockdown of coreConfig, and a core of an earlier release", async () => {
    open({
      state: seeded((s) => {
        s.coreConfigLocked = ["core-a"];
        s.earlierRelease = ["core-b"];
      }),
    });
    expect(within(await cell("core-a", "limits.batch.maxTotalItems")).getByText("Locked on core-a by its operator")).toBeTruthy();
    expect(within(await cell("core-b", "limits.batch.maxTotalItems")).getByText("Not read: this core runs an earlier release, without per-core rows. Upgrade it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set limits.batch.maxTotalItems on every core" })).toBeNull();
  });

  it("[PBPC7] the platform tab: a key that also takes a row of a core says where it is overridden, with a link to the per-core tab", async () => {
    open({
      path: "/page?section=mail",
      state: seeded((s) => {
        s.coreRows["core-b"] = { "services.email.from.name": { value: "Region B", updatedAt: 2, updatedBy: by } };
      }),
    });
    const name = (await screen.findByText("services.email.from.name", { selector: "code" })).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(name).getByText(/Overridden on core-b \(Region B\)\./)).toBeTruthy());
    expect(within(name).getByRole("link", { name: "Open the per-core values" }).getAttribute("href")).toBe("/page?tab=per-core");
    const address = (await screen.findByText("services.email.from.address", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(address).getByRole("link", { name: "Also set per core" }).getAttribute("href")).toBe("/page?tab=per-core");
    // The state column says it with a short badge, its sentence as the tooltip.
    expect(within(address).getByText("A core may hold its own row of this key, which replaces this value there")).toBeTruthy();
  });

  it("[PBPC8] a row read at start: the restart banner names the core, its column says so", async () => {
    const h = open();
    fireEvent.click(await screen.findByRole("button", { name: "Change caching.isActive on core-b" }));
    const form = await screen.findByRole("form", { name: "Change caching.isActive on core-b" });
    fireEvent.click(within(form).getByLabelText("Access cache"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change caching.isActive on core-b?" });
    expect(within(dialog).getByText("It applies on core-b after a worker restart: the banner at the top of this tab offers it.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText("The workers of these cores started before a change of a value they read at start: core-b.")).toBeTruthy();
    expect(within(banner).queryByText(/Values read at start/)).toBeNull();
    expect(within(banner).getByRole("button", { name: /^Restart the workers of \d+ cores?\.\.\.$/ })).toBeTruthy();
    const header = document.querySelector('[data-core="core-b"]') as HTMLElement;
    expect(within(header).getByText("Worker restart needed")).toBeTruthy();
    expect(stateOf(h).coreRows["core-b"]["caching.isActive"].value).toBe(false);
  });

  it("[PBPC8b] a row read by the core's main process: the core is listed for a restart of its service on its host", async () => {
    open({
      state: seeded((s) => {
        s.rev = 4;
        s.coreRows["core-a"] = { "dns.defaultTTL": { value: 600, updatedAt: 1, updatedBy: by } };
        s.coreRestartRevs["core-a"] = { rev: 0, hostRev: 4 };
      }),
    });
    const host = await screen.findByTestId("host-restart");
    expect(within(host).getByText("core-a: restart the service on its host (systemd, Docker, Dokku): its main process reads a value that changed.")).toBeTruthy();
    expect(within(document.querySelector('[data-core="core-a"]') as HTMLElement).getByText("Service restart on the host needed")).toBeTruthy();
  });

  it("[PBPC9] take over from a core's files copies its own values to its rows (a recent second factor asked)", async () => {
    const h = open();
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files of core-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over from the files of core-a" });
    expect(dialog.querySelector('[data-take-over="cluster.apiWorkers"]')).not.toBeNull();
    expect(dialog.querySelector('[data-take-over="core.hosting"]')).not.toBeNull();
    // No files' value (the mail sender is empty): not offered.
    expect(dialog.querySelector('[data-take-over="services.email.from.name"]')).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy \d+ keys$/ }));
    expect(await screen.findByText("Copied to the rows of core-a: cluster.apiWorkers, core.hosting.")).toBeTruthy();
    // A value the release ships by default is not copied: the core says so.
    expect(screen.getByText("limits.batch.maxTotalItems not copied: default value: nothing to take over")).toBeTruthy();
    expect(h.calls).toContain("admin POST admin/core-config/core-a/seed");
    expect(stateOf(h).coreRows["core-a"]["cluster.apiWorkers"].value).toBe(2);
    expect(stateOf(h).coreRows["core-a"]["core.hosting"].value).toBe("eu-1");
    expect(stateOf(h).coreRows["core-b"]).toBeUndefined();
  });

  it("[PBPC10] helpers: the core's refusals, what a removal gives back, why a cell is locked, the hosting choice, the groups", () => {
    expect(writeFailure(new ApiError(409, "core-config-wrong-core", "This core is core-b", { coreId: "core-b" }))).toEqual({ kind: "wrong-core", answered: "core-b", message: "This core is core-b" });
    expect(writeFailure(new ApiError(409, "core-hosting-unknown", "x", { key: "core.hosting", hostings: ["eu-1", 3, "eu-2"] }))).toEqual({ kind: "hosting-unknown", hostings: ["eu-1", "eu-2"], message: "x" });
    expect(writeFailure(new ApiError(409, "platform-config-lengthen-only", "y", { key: "k", local: 30 }))).toMatchObject({ kind: "lengthen-only", key: "k", local: 30 });
    expect(writeFailure(new ApiError(403, "forbidden", "z", { permission: "coreConfig:security" }))).toEqual({ kind: "permission", message: "z", permission: "coreConfig:security" });
    expect(writeFailure(new ApiError(403, "forbidden", "z", { permission: "config:security" }))).toEqual({ kind: "owner-only" });
    const entry = (e: Partial<CoreConfigEntry>): CoreConfigEntry => ({
      key: "k",
      family: "core",
      effective: 1,
      source: "core-db",
      appliesAt: "live",
      sensitive: false,
      capability: "coreConfig",
      locked: false,
      ...e,
    });
    expect(valueAfterCoreRemoval(entry({ platformRow: { value: "P" } }))).toEqual({ value: "P", from: "platform" });
    expect(valueAfterCoreRemoval(entry({ localOverride: { value: 2 } }))).toEqual({ value: 2, from: "files" });
    expect(valueAfterCoreRemoval(entry({}))).toBe("same");
    expect(valueAfterCoreRemoval(entry({ source: "local" }))).toBe("same");
    const ctx = { permissions: ["coreConfig:write"], lockedThere: false };
    expect(coreBlocked(entry({}), ctx)).toBeNull();
    expect(coreBlocked(entry({}), { ...ctx, permissions: null })).toBeNull();
    expect(coreBlocked(entry({ locked: true }), ctx)).toEqual({ reason: "locked" });
    expect(coreBlocked(entry({}), { ...ctx, lockedThere: true })).toEqual({ reason: "locked" });
    expect(coreBlocked(entry({ pinnedLocal: true }), ctx)).toEqual({ reason: "pinned" });
    expect(coreBlocked(entry({}), { ...ctx, permissions: [] })).toEqual({ reason: "permission", permission: "coreConfig:write" });
    expect(coreBlocked(entry({ platformScope: true }), ctx)).toEqual({ reason: "platformScope", permission: "config:security" });
    expect(coreBlocked(entry({ ownerOnly: true }), ctx)).toEqual({ reason: "permission", permission: "coreConfig:security" });
    expect(coreBlocked(entry({ capability: "config" }), ctx)).toBeNull();
    expect(coreBlocked(entry({ capability: "mail" }), ctx)).toEqual({ reason: "permission", permission: "mail:write" });
    expect(hostingEditor(["eu-1", "eu-2"], "eu-9")).toEqual({ kind: "enum", options: ["eu-9", "eu-1", "eu-2"] });
    expect(hostingEditor([], null)).toEqual({ kind: "text" });
    expect(["core.hosting", "cluster.apiWorkers", "socketIO.maxMessageBytes", "dns.defaultTTL", "services.email.from.name", "oauth.audienceBoundSessions"].map(coreGroupOf)).toEqual([
      "placement",
      "processes",
      "limits",
      "network",
      "mail",
      "other",
    ]);
    expect(parseCoreList({ coreId: "a", rev: 3, entries: [{ key: "x" }, { nope: 1 }], restartPending: true })).toMatchObject({
      coreId: "a",
      rev: 3,
      restartPending: true,
      hostRestartPending: false,
    });
  });

  it("[PBPC11] the mock answers as the core: the wrong core, an unknown hosting, the hosting's scope, the step-up, a dry run writes nothing", async () => {
    const h = renderModulePage(<p>page</p>, { mock: configMock, permissions: OWNER, cores: CORES });
    const call = (path: string, init?: RequestInit) => h.call("admin", path, init);
    const put = (path: string, body: unknown) => call(path, { method: "PUT", body: JSON.stringify(body) });
    // The harness calls core-a: core-b's rows are refused there.
    await expect(call("admin/core-config/core-b")).rejects.toMatchObject({ status: 409, id: "core-config-wrong-core", data: { coreId: "core-a" } });
    await expect(put("admin/core-config/core-a/core.hosting", { value: "eu-9" })).rejects.toMatchObject({ status: 409, id: "core-hosting-unknown", data: { hostings: ["eu-1", "eu-2"] } });
    await expect(put("admin/core-config/core-a/core.hosting", { value: "eu-2", validateOnly: true })).resolves.toMatchObject({ valid: true, wouldApplyHere: true, stepUp: true });
    await expect(put("admin/core-config/core-a/no.such.key", { value: 1 })).rejects.toMatchObject({ status: 404 });
    const s = stateOf(h);
    expect(s.coreRows["core-a"]).toBeUndefined();
    await put("admin/core-config/core-a/core.hosting", { value: "eu-2", ifRev: s.rev });
    expect(s.coreRows["core-a"]["core.hosting"].value).toBe("eu-2");
    // A revision that moved.
    await expect(put("admin/core-config/core-a/limits.batch.maxTotalItems", { value: 5, ifRev: 1 })).rejects.toMatchObject({ status: 409, id: "platform-config-rev-moved" });
    // Without config:security, the hosting is refused whatever else is held.
    const op = renderModulePage(<p>page</p>, { mock: configMock, permissions: [...OPERATOR, "coreConfig:security"], cores: CORES });
    await expect(op.call("admin", "admin/core-config/core-a/core.hosting", { method: "PUT", body: JSON.stringify({ value: "eu-2" }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "config:security" },
    });
    // The seed always asks a recent second factor.
    const stale = renderModulePage(<p>page</p>, { mock: configMock, permissions: OWNER, cores: CORES, stepUpFresh: () => false });
    await expect(stale.call("admin", "admin/core-config/core-a/seed", { method: "POST", body: JSON.stringify({ keys: ["cluster.apiWorkers"] }) })).rejects.toMatchObject({
      status: 403,
      data: { stepUp: true },
    });
  });

  it("[PBPC12] the mock refuses as the core called: the permissions its session holds there (permissionsByCore), at the gate and in the method", async () => {
    const h = renderModulePage(<p>page</p>, {
      mock: configMock,
      permissions: OWNER,
      cores: CORES,
      state: seeded((s) => {
        s.permissionsByCore = { "core-a": ["config:read"] };
      }),
    });
    await expect(h.call("admin", "admin/core-config/core-a")).resolves.toMatchObject({ coreId: "core-a" });
    await expect(h.call("admin", "admin/core-config/core-a/dns.defaultTTL", { method: "PUT", body: JSON.stringify({ value: 600 }) })).rejects.toMatchObject({ status: 404 });
    const op = renderModulePage(<p>page</p>, {
      mock: configMock,
      permissions: OWNER,
      cores: CORES,
      state: seeded((s) => {
        s.permissionsByCore = { "core-a": OPERATOR };
      }),
    });
    await expect(op.call("admin", "admin/core-config/core-a/http.trustedProxies", { method: "PUT", body: JSON.stringify({ value: ["10.0.0.1"] }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "coreConfig:security" },
    });
  });
});

describe("[PBPC] per-core configuration: failures and locks", () => {
  it("[PBPC13] set on every core: a cancelled second factor stops the run (one prompt, no other core written)", async () => {
    const h = open({ stepUpFresh: () => false });
    fireEvent.click(await screen.findByRole("button", { name: "Set cluster.apiWorkers on every core" }));
    const form = await screen.findByRole("form", { name: "Set cluster.apiWorkers on every core" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "4" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Set cluster.apiWorkers on 2 cores?" })).getByRole("button", { name: "Write on these cores" }));
    const results = await screen.findByTestId("every-results");
    expect(within(results).getByText("core-a: not written. This change needs a recent second factor: confirm your sign-in, then try again.")).toBeTruthy();
    expect(within(results).getByText("core-b: not written (the second factor was not confirmed: the run stopped)")).toBeTruthy();
    // core-b: its dry run only, no write (so no second prompt).
    expect(h.calls.filter((c) => c === "admin PUT admin/core-config/core-b/cluster.apiWorkers @core-b")).toHaveLength(1);
    expect(stateOf(h).coreRows["core-a"]).toBeUndefined();
    expect(stateOf(h).coreRows["core-b"]).toBeUndefined();
  });

  it("[PBPC14] set on every core: a revision moved at one core stops the run, the cores after it are not written", async () => {
    const cores = [...CORES, { id: "core-c", url: "https://core-c.mock.test/", hosting: "eu-1", available: true }];
    const h = open({
      cores,
      mock: overridden("PUT", CORE_KEY_PATH, (call, next) => {
        if (call.core?.id === "core-b" && !isDryRun(call)) throw revMoved();
        return next();
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Set socketIO.maxConnectionsPerUser on every core" }));
    const form = await screen.findByRole("form", { name: "Set socketIO.maxConnectionsPerUser on every core" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Set socketIO.maxConnectionsPerUser on 3 cores?" })).getByRole("button", { name: "Write on these cores" }));
    const results = await screen.findByTestId("every-results");
    expect(within(results).getByText("core-a: written")).toBeTruthy();
    expect(within(results).getByText(/^core-b: not written\. The platform configuration changed since these values were read/)).toBeTruthy();
    expect(within(results).getByText("core-c: not written (the configuration changed meanwhile: reload, then try again)")).toBeTruthy();
    expect(within(results).getByText("The cores written keep their row: remove it there to undo.")).toBeTruthy();
    expect(stateOf(h).coreRows["core-c"]).toBeUndefined();
  });

  it("[PBPC15] a write refused after the confirmation is said in the open form; a revision moved closes it and shows the reload", async () => {
    let refusal: ApiError = new ApiError(403, "admin-lockdown-capability", "locked");
    open({
      mock: overridden("PUT", CORE_KEY_PATH, (call, next) => {
        if (!isDryRun(call)) throw refusal;
        return next();
      }),
    });
    const change = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Change dns.defaultTTL on core-b" }));
      const form = await screen.findByRole("form", { name: "Change dns.defaultTTL on core-b" });
      fireEvent.change(within(form).getAllByRole("textbox")[0], { target: { value: "10" } });
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Change dns.defaultTTL on core-b?" })).getByRole("button", { name: "Change it" }));
      return form;
    };
    const form = await change();
    expect(await within(form).findByText("The operator of core-b refuses this change there (its lockdown).")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    refusal = revMoved();
    await change();
    expect(await screen.findByText("The platform configuration changed since these values were read: reload them before changing anything.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("form", { name: "Change dns.defaultTTL on core-b" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByText(/reload them before changing anything/)).toBeNull());
  });

  it("[PBPC16] a column whose address answers as another core says so", async () => {
    open({
      mock: overridden("GET", "admin/core-config/:coreId", (call, next) => {
        if (call.core?.id === "core-b") throw new ApiError(409, "core-config-wrong-core", "This core is core-c", { coreId: "core-c" });
        return next();
      }),
    });
    expect(
      within(await cell("core-b", "dns.defaultTTL")).getByText(
        "The address of core-b answered as core core-c: the rows of a core are changed through that core only. Check the core list (the address of core-b).",
      ),
    ).toBeTruthy();
    expect(within(await cell("core-a", "dns.defaultTTL")).getByRole("button", { name: "Change dns.defaultTTL on core-a" })).toBeTruthy();
  });

  it("[PBPC17] each core's own lockdown: a config lockdown of the current core (read-only page) locks no column; its coreConfig lockdown locks its own column only", async () => {
    open({ readOnly: true });
    expect(within(await cell("core-a", "dns.defaultTTL")).getByRole("button", { name: "Change dns.defaultTTL on core-a" })).toBeTruthy();
    expect(within(await cell("core-b", "dns.defaultTTL")).getByRole("button", { name: "Change dns.defaultTTL on core-b" })).toBeTruthy();
    cleanup();
    open({ context: { ...CONTEXT, lockdown: { coreConfig: "readonly" } } });
    expect(within(await cell("core-a", "dns.defaultTTL")).getByText("Locked on core-a by its operator")).toBeTruthy();
    expect(within(await cell("core-b", "dns.defaultTTL")).getByRole("button", { name: "Change dns.defaultTTL on core-b" })).toBeTruthy();
  });

  it("[PBPC18] take over: a core's hosting outside the hierarchy is not offered (the core would refuse the whole copy)", async () => {
    open({ cores: [CORES[0], { ...CORES[1], hosting: "eu-9" }] });
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files of core-b" }));
    const b = await screen.findByRole("dialog", { name: "Take over from the files of core-b" });
    expect(b.querySelector('[data-take-over="cluster.apiWorkers"]')).not.toBeNull();
    expect(b.querySelector('[data-take-over="core.hosting"]')).toBeNull();
    fireEvent.click(within(b).getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Take over from the files of core-a" }));
    expect((await screen.findByRole("dialog", { name: "Take over from the files of core-a" })).querySelector('[data-take-over="core.hosting"]')).not.toBeNull();
  });

  it("[PBPC19] the integrity check interval: a row is 1 minute to 1 day (no 0: turning it off stays a file line)", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Change storages.platform.integrityCheckIntervalMs on core-a" }));
    const form = await screen.findByRole("form", { name: "Change storages.platform.integrityCheckIntervalMs on core-a" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "0" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter a value from 1 minute to 1 day.")).toBeTruthy();
  });
});
