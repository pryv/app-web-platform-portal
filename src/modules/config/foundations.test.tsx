import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import configMock, { type ConfigMockState } from "./mock";
import { applyOnAllCores, RESTART_TIMING, type RestartStep } from "./restart";
import { renderModulePage } from "./testHarness";

const ALL = ["config:read", "config:write", "cores:read", "cores:write", "configEffective:read", "oauthClients:write"];
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];

/** A seeded state where a value read at start changed (revision 4) after both cores' workers started (revision 3). */
function restartState(): ConfigMockState {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  s.rev = 4;
  s.restartRev = 4;
  s.coreRevs = { "core-a": 4, "core-b": 4 };
  s.rows["service.eventTypes"] = { value: "https://example.com/types.json", updatedAt: 1, updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" } };
  return s;
}

const saved = { ...RESTART_TIMING };
beforeEach(() => {
  RESTART_TIMING.pollMs = 0;
});
afterEach(() => {
  Object.assign(RESTART_TIMING, saved);
});

async function applyAll() {
  fireEvent.click(await screen.findByRole("button", { name: "Apply on all cores" }));
  const dialog = await screen.findByRole("dialog", { name: "Restart the workers of 2 cores?" });
  expect(within(dialog).getByText("core-a")).toBeTruthy();
  expect(within(dialog).getByText("core-b")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Restart the workers" }));
}

describe("[PBRS] restart needed: apply on all cores", () => {
  it("[PBRS1] the banner names the cores to restart; Apply restarts them one after the other, with progress", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, cores: CORES, state: restartState() as unknown as Record<string, unknown> });
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText("Restart needed")).toBeTruthy();
    expect(within(banner).getByText(/core-a, core-b/)).toBeTruthy();
    expect(within(banner).getByText(/service\.eventTypes/)).toBeTruthy();
    await applyAll();
    const progress = await screen.findByRole("list", { name: "Restart progress" });
    expect(await within(progress).findByText("core-b: done")).toBeTruthy();
    expect(within(progress).getByText("core-a: done")).toBeTruthy();
    expect(await screen.findByText("Every core listed runs the current platform configuration.")).toBeTruthy();
    // Core after core: core-b is started only once core-a left the list of cores to restart.
    const startA = h.calls.indexOf("admin POST admin/core/restart-workers");
    const startB = h.calls.indexOf("admin POST admin/core/restart-workers @core-b");
    expect(startA).toBeGreaterThanOrEqual(0);
    expect(startB).toBeGreaterThan(startA);
    expect(h.calls.slice(startA, startB)).toContain("admin GET admin/platform-config");
    const s = h.state as unknown as ConfigMockState;
    expect(s.bootRevs).toEqual({ "core-a": 4, "core-b": 4 });
    await waitFor(() => expect(within(screen.getByTestId("restart-banner")).queryByText("Restart needed")).toBeNull());
  });

  it("[PBRS2] a core whose restart fails stops the run: the cores after it are not touched", async () => {
    const state = restartState();
    state.restartPlan = { "core-a": "fail" };
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
    await applyAll();
    expect(await screen.findByText("core-a: the restart failed, its previous workers keep serving: a new worker exited before it listened")).toBeTruthy();
    expect(screen.getByText("core-b: not restarted")).toBeTruthy();
    expect(screen.getByText("Stopped: the cores after the one that failed were not restarted.")).toBeTruthy();
    expect(h.calls).not.toContain("admin POST admin/core/restart-workers @core-b");
    // Still listed: the banner offers the run again.
    expect(within(screen.getByTestId("restart-banner")).getByText(/core-a, core-b/)).toBeTruthy();
  });

  it("[PBRS3] a core that cannot restart its workers itself (503) says to restart the service on its host", async () => {
    const state = restartState();
    state.restartPlan = { "core-b": "no-master" };
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
    await applyAll();
    expect(await screen.findByText("core-b: it cannot restart its workers itself: restart the service on its host")).toBeTruthy();
    expect(screen.getByText("core-a: done")).toBeTruthy();
  });

  it("[PBRS4] read-only: without cores:write, or with the cores locked, no Apply button; host restarts are only said", async () => {
    const state = restartState();
    state.hostRestartRev = 4;
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ["config:read", "config:write", "cores:read"], cores: CORES, state: state as unknown as Record<string, unknown> });
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText("Restarting the workers of a core needs cores:write on it.")).toBeTruthy();
    expect(within(banner).queryByRole("button", { name: "Apply on all cores" })).toBeNull();
    const host = within(banner).getByTestId("host-restart");
    expect(within(host).getByText(/core-a: restart the service on its host/)).toBeTruthy();
    expect(within(host).getByText(/core-b: restart the service on its host/)).toBeTruthy();
  });

  it("[PBRS5] with the cores locked read-only by the operator, no Apply button", async () => {
    renderModulePage(<ConfigPage />, {
      mock: configMock,
      permissions: ALL,
      cores: CORES,
      context: { lockdown: { cores: "readonly" } },
      state: restartState() as unknown as Record<string, unknown>,
    });
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText(/The operator locked the cores on this core/)).toBeTruthy();
    expect(within(banner).queryByRole("button", { name: "Apply on all cores" })).toBeNull();
  });

  it("[PBRS6] a core that does not tell which cores need a restart: the former notice of values read at start", async () => {
    const list = configMock.admin!.find((r) => r.method === "GET" && r.path === "admin/platform-config")!;
    const older = defineMock({
      ...configMock,
      admin: configMock.admin!.map((r) =>
        r !== list
          ? r
          : {
              ...r,
              handle(call) {
                const { restartPending: _w, hostRestartPending: _h, ...rest } = r.handle(call) as Record<string, unknown>;
                return rest;
              },
            },
      ),
    });
    renderModulePage(<ConfigPage />, { mock: older, permissions: ALL, state: restartState() as unknown as Record<string, unknown> });
    expect(await screen.findByTestId("restart-keys")).toBeTruthy();
    expect(screen.queryByTestId("restart-banner")).toBeNull();
  });

  it("[PBRS7] the run: a restart already running is waited for, errors while a worker is replaced are retried, a core still listed fails", async () => {
    const core = CORES[0];
    const steps: RestartStep[] = [];
    let reads = 0;
    const ok = await applyOnAllCores(["core-a"], [core], {
      start: async () => {
        throw new ApiError(409, "core-restart-running", "running", { restart: { state: "running", total: 2, replaced: 1 } });
      },
      status: async () => {
        reads += 1;
        if (reads === 1) throw new ApiError(0, "unreachable", "no answer");
        return { restart: { state: "done", total: 2, replaced: 2 } };
      },
      pending: async () => ["core-a"],
      sleep: async () => undefined,
      onStep: (s) => steps.push(s),
    });
    expect(ok).toBe(false);
    expect(reads).toBe(2);
    expect(steps.at(-1)).toEqual({ coreId: "core-a", status: "failed", reason: "still-pending" });
  });

  it("[PBRS8] the run: a core not listed, or unavailable, fails before any call; no end seen in time is a timeout", async () => {
    const calls: string[] = [];
    const deps = (onStep: (s: RestartStep) => void) => ({
      start: async (c: CoreRef) => {
        calls.push(`start ${c.id}`);
        return { restart: { state: "running" } };
      },
      status: async () => ({ restart: { state: "running" } }),
      pending: async () => [],
      sleep: async () => undefined,
      onStep,
    });
    const a: RestartStep[] = [];
    expect(await applyOnAllCores(["core-x", "core-a"], CORES, deps((s) => a.push(s)))).toBe(false);
    expect(a.filter((s) => s.status === "failed")).toEqual([{ coreId: "core-x", status: "failed", reason: "unlisted" }]);
    expect(a.at(-1)).toEqual({ coreId: "core-a", status: "skipped" });
    expect(calls).toEqual([]);
    const b: RestartStep[] = [];
    expect(await applyOnAllCores(["core-a"], [{ ...CORES[0], available: false }], deps((s) => b.push(s)))).toBe(false);
    expect(b.at(-1)?.reason).toBe("unavailable");
    RESTART_TIMING.maxPolls = 3;
    const c: RestartStep[] = [];
    expect(await applyOnAllCores(["core-a"], CORES, deps((s) => c.push(s)))).toBe(false);
    expect(c.at(-1)?.reason).toBe("timeout");
  });
});

describe("[PBHI] history of changes, revert", () => {
  async function openHistory(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole("button", { name: "History of changes" }));
    return screen.findByRole("dialog", { name: "History of changes" });
  }

  it("[PBHI1] lists the changes newest first; Revert of a first value removes the store value, confirmed first", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL });
    const history = await openHistory();
    expect(await within(history).findByText("Revision 3, " + new Date(1_700_000_000_000).toLocaleString())).toBeTruthy();
    expect(within(history).getByText("(the configuration files) → Mock Platform")).toBeTruthy();
    expect(within(history).getByText("by id-owner through core-a")).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: "Revert service.name to before revision 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Revert service.name to before revision 3?" });
    expect(within(dialog).getByText(/the store value is removed/)).toBeTruthy();
    expect(within(dialog).getByText("Pryv Lab")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.name"]).toBeUndefined());
    expect(h.calls).toContain("admin DELETE admin/platform-config/service.name");
    // The history is read again: the revert is the newest change, the first one cannot be undone any more.
    expect(await within(history).findByText("Mock Platform → (the configuration files)")).toBeTruthy();
    expect(within(history).getByText("Cannot be reverted: changed since: revert the later changes first, or write the value")).toBeTruthy();
  });

  it("[PBHI2] Revert of a changed value writes the value before, checked by the core first", async () => {
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL });
    await screen.findByText("Platform name");
    for (const value of ["https://one.test/", "https://two.test/"]) {
      await h.call("admin", "admin/platform-config/service.home", { method: "PUT", body: JSON.stringify({ value }) });
    }
    const history = await openHistory();
    // The page was read at revision 3: the core's check refuses, the page is stale until reloaded.
    fireEvent.click(await within(history).findByRole("button", { name: "Revert service.home to before revision 5" }));
    expect(await within(history).findByText(/Another administrator changed the platform configuration/)).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(within(history).queryByText(/Another administrator changed/)).toBeNull());
    fireEvent.click(await within(history).findByRole("button", { name: "Revert service.home to before revision 5" }));
    const dialog = await screen.findByRole("dialog", { name: "Revert service.home to before revision 5?" });
    expect(within(dialog).getByText("https://one.test/")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.home"].value).toBe("https://one.test/"));
    // Two writes from outside the page, the refused check, then the check and the write.
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/service.home")).toHaveLength(5);
  });

  it("[PBHI3] read-only without config:write; a sensitive change shows a fingerprint and cannot be reverted", async () => {
    const state = configMock.seed?.() as unknown as ConfigMockState;
    state.history.push({
      rev: 4,
      at: 1_700_000_100_000,
      updatedBy: { kind: "cli", coreId: "core-b" },
      changes: [{ key: "service.support", before: null, after: { set: true, fingerprint: "ab12cd34" } }],
    });
    renderModulePage(<ConfigPage />, { mock: configMock, permissions: ["config:read"], state: state as unknown as Record<string, unknown> });
    const history = await openHistory();
    expect(await within(history).findByText("(the configuration files) → (hidden: sensitive, fingerprint ab12cd34)")).toBeTruthy();
    expect(within(history).getByText("Cannot be reverted: a sensitive value: its history keeps a fingerprint only")).toBeTruthy();
    expect(within(history).getByText("on the command line of core-b")).toBeTruthy();
    expect(within(history).getByText("Read-only")).toBeTruthy();
    expect(within(history).queryByRole("button", { name: /^Revert/ })).toBeNull();
  });

  it("[PBHI4] a core without the history route says so", async () => {
    const mock = defineMock({ ...configMock, admin: configMock.admin!.filter((r) => r.path !== "admin/platform-config/history") });
    renderModulePage(<ConfigPage />, { mock, permissions: ALL });
    const history = await openHistory();
    expect(await within(history).findByText(/This core keeps no change history/)).toBeTruthy();
  });
});

describe("[PBVO] the core checks a value before the confirmation", () => {
  async function change(key: string, value: string) {
    fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
    const form = await screen.findByRole("form", { name: `Change ${key}` });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    return form;
  }

  it("[PBVO1] a value the core's configuration would not accept (cross-check) is refused in the form", async () => {
    const state = configMock.seed?.() as unknown as ConfigMockState;
    state.keys["service.home"].crossCheck = (v) => (v === "https://bad.test/" ? ["portal.url would point outside the platform"] : []);
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    const form = await change("service.home", "https://bad.test/");
    expect(await within(form).findByText("The core refused this value, its configuration would not be valid with it: portal.url would point outside the platform")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change it" })).toBeNull();
    expect((h.state as unknown as ConfigMockState).rows["service.home"]).toBeUndefined();
  });

  it("[PBVO2] an owner-only key needs config:security: blocked without it, written with it", async () => {
    const state = () => {
      const s = configMock.seed?.() as unknown as ConfigMockState;
      s.keys["service.terms"].ownerOnly = true;
      return s as unknown as Record<string, unknown>;
    };
    const first = renderModulePage(<ConfigPage />, { mock: configMock, permissions: ALL, state: state() });
    const row = (await screen.findByText("service.terms", { selector: "code" })).closest("tr") as HTMLElement;
    expect(within(row).getByText("Needs config:security")).toBeTruthy();
    expect(within(row).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    // Another administrator without it, through the API: the core's refusal.
    await expect(first.call("admin", "admin/platform-config/service.terms", { method: "PUT", body: JSON.stringify({ value: "https://x.test/" }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "config:security" },
    });
  });

  it("[PBVO3] with config:security an owner-only key is changed", async () => {
    const s = configMock.seed?.() as unknown as ConfigMockState;
    s.keys["service.terms"].ownerOnly = true;
    const h = renderModulePage(<ConfigPage />, { mock: configMock, permissions: [...ALL, "config:security"], state: s as unknown as Record<string, unknown> });
    await change("service.terms", "https://example.com/terms");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.terms"].value).toBe("https://example.com/terms"));
  });

  it("[PBVO4] a core that does not know validateOnly refuses the parameter: the confirmation is asked as before, the write goes through", async () => {
    const put = configMock.admin!.find((r) => r.method === "PUT")!;
    const older = defineMock({
      ...configMock,
      admin: configMock.admin!.map((r) =>
        r !== put
          ? r
          : {
              ...r,
              handle(call) {
                if ("validateOnly" in (call.body as Record<string, unknown>)) {
                  throw new ApiError(400, "invalid-parameters-format", "Unknown parameter(s): validateOnly.", { parameters: ["validateOnly"] });
                }
                return r.handle(call);
              },
            },
      ),
    });
    const h = renderModulePage(<ConfigPage />, { mock: older, permissions: ALL });
    await change("service.home", "https://example.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.home"].value).toBe("https://example.com/"));
  });
});
