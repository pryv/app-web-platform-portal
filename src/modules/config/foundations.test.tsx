import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock } from "../../contract/mock";
import ConfigPage from "./ConfigPage";
import { parseHistory, writeFailure } from "./api";
import configMock, { type ConfigMockState } from "./mock";
import { applyOnAllCores, RESTART_TIMING, type RestartDeps, type RestartStep } from "./restart";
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
  fireEvent.click(await screen.findByRole("button", { name: /^Restart the workers of \d+ cores?\.\.\.$/ }));
  const dialog = await screen.findByRole("dialog", { name: "Restart the workers of 2 cores?" });
  expect(within(dialog).getByText("core-a")).toBeTruthy();
  expect(within(dialog).getByText("core-b")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Restart the workers" }));
}

describe("[PBRS] restart needed: apply on all cores", () => {
  it("[PBRS1] the banner names the cores to restart; Apply restarts them one after the other, with progress", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, cores: CORES, state: restartState() as unknown as Record<string, unknown> });
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText("Worker restart needed")).toBeTruthy();
    expect(within(banner).getByText(/core-a, core-b/)).toBeTruthy();
    expect(within(banner).queryByText(/service\.eventTypes/)).toBeNull();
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
    await waitFor(() => expect(within(screen.getByTestId("restart-banner")).queryByText("Worker restart needed")).toBeNull());
  });

  it("[PBRS2] a core whose restart fails stops the run: the cores after it are not touched", async () => {
    const state = restartState();
    state.restartPlan = { "core-a": "fail" };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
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
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
    await applyAll();
    expect(await screen.findByText("core-b: it cannot restart its workers itself: restart the service on its host")).toBeTruthy();
    expect(screen.getByText("core-a: done")).toBeTruthy();
  });

  it("[PBRS4] read-only: without cores:write, or with the cores locked, no Apply button; host restarts are only said", async () => {
    const state = restartState();
    state.hostRestartRev = 4;
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ["config:read", "config:write", "cores:read"], cores: CORES, state: state as unknown as Record<string, unknown> });
    const banner = await screen.findByTestId("restart-banner");
    expect(within(banner).getByText("Restarting the workers of a core needs cores:write on it.")).toBeTruthy();
    expect(within(banner).queryByRole("button", { name: /^Restart the workers of \d+ cores?\.\.\.$/ })).toBeNull();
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
    expect(within(banner).queryByRole("button", { name: /^Restart the workers of \d+ cores?\.\.\.$/ })).toBeNull();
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
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: older, permissions: ALL, state: restartState() as unknown as Record<string, unknown> });
    const keys = await screen.findByTestId("restart-keys");
    // It cannot tell whether a restart is owed: information, never a warning that stays after the restart.
    expect(keys.closest("[data-tone]")?.getAttribute("data-tone")).toBe("info");
    expect(keys.textContent).toMatch(/^This core's release does not say whether a worker restart is pending\. These stored values are read at worker start: .+\. If you changed one, restart its workers\.$/);
    expect(screen.queryByTestId("restart-banner")).toBeNull();
  });

  /** A run on core-a alone, against scripted answers: `status` gives its states in order (the first is read before the POST, the last repeats). */
  async function runOn(script: { status: Array<Record<string, unknown> | Error>; start?: () => unknown; pending?: string[] }) {
    const steps: RestartStep[] = [];
    let reads = 0;
    let starts = 0;
    const deps: RestartDeps = {
      start: async () => {
        starts += 1;
        return script.start != null ? script.start() : { restart: { state: "running", startedAt: 20, masterStartedAt: 10 } };
      },
      status: async () => {
        const next = script.status[Math.min(reads, script.status.length - 1)];
        reads += 1;
        if (next instanceof Error) throw next;
        return { coreId: "core-a", restart: next };
      },
      pending: async () => script.pending ?? [],
      sleep: async () => undefined,
      onStep: (s) => steps.push(s),
    };
    const outcome = await applyOnAllCores(["core-a"], CORES, deps);
    return { outcome, steps, last: steps.at(-1), reads, starts };
  }
  const IDLE = { state: "idle", masterStartedAt: 10 };
  const RUN = { state: "running", startedAt: 20, masterStartedAt: 10, total: 2, replaced: 1 };
  const DONE = { state: "done", startedAt: 20, masterStartedAt: 10, total: 2, replaced: 2 };
  const refuse = (status: number, id: string, data: unknown) => () => {
    throw new ApiError(status, id, "refused", data);
  };
  const NO_ANSWER = refuse(503, "core-restart-unavailable", { coreId: "core-a", noAnswer: true });

  it("[PBRS7] the run: a restart already running is waited for, errors while a worker is replaced are retried, a core still listed fails", async () => {
    const r = await runOn({
      status: [RUN, new ApiError(0, "unreachable", "no answer"), DONE],
      start: refuse(409, "core-restart-running", { restart: RUN }),
      pending: ["core-a"],
    });
    expect(r.outcome).toBe("failed");
    expect(r.reads).toBe(3);
    expect(r.last).toEqual({ coreId: "core-a", status: "failed", reason: "still-pending" });
  });

  it("[PBRS8] the run: a core not listed, not joined or not answering is left out, a core closed to new accounts is restarted, the others go on; no end seen in time is a timeout", async () => {
    const calls: string[] = [];
    const deps = (onStep: (s: RestartStep) => void): RestartDeps => ({
      start: async (c) => {
        calls.push(`start ${c.id}`);
        return { restart: RUN };
      },
      status: async (c) => {
        calls.push(`status ${c.id}`);
        if (c.id === "core-z") throw new DOMException("signal timed out", "TimeoutError");
        return { restart: calls.includes(`start ${c.id}`) ? DONE : IDLE };
      },
      pending: async () => [],
      sleep: async () => undefined,
      onStep,
    });
    const cores: CoreRef[] = [
      ...CORES,
      { ...CORES[0], id: "core-y", available: false, joined: false },
      { ...CORES[0], id: "core-z" },
      // Closed to new accounts: it still runs, its workers are restarted.
      { ...CORES[0], id: "core-w", available: false, joined: true },
    ];
    const steps: RestartStep[] = [];
    expect(await applyOnAllCores(["core-x", "core-y", "core-z", "core-w", "core-a"], cores, deps((s) => steps.push(s)))).toBe("partial");
    expect(steps.filter((s) => s.status === "failed").map((s) => [s.coreId, s.reason])).toEqual([
      ["core-x", "unlisted"],
      ["core-y", "not-joined"],
      ["core-z", "unreachable"],
    ]);
    expect(steps.filter((s) => s.status === "done").map((s) => s.coreId)).toEqual(["core-w", "core-a"]);
    // Nothing is asked of a core left out, but the one state read of a core that does not answer.
    expect(calls).toEqual(["status core-z", "status core-w", "start core-w", "status core-w", "status core-a", "start core-a", "status core-a"]);
    RESTART_TIMING.maxPolls = 3;
    const r = await runOn({ status: [IDLE, RUN] });
    expect(r.outcome).toBe("failed");
    expect(r.last?.reason).toBe("timeout");
  });

  it("[PBRS9] idle after the request: a later start of the main process means the service restarted (done), the same one that nothing started", async () => {
    const restarted = await runOn({ status: [IDLE, RUN, { state: "idle", masterStartedAt: 50 }] });
    expect(restarted.outcome).toBe("done");
    expect(restarted.last).toMatchObject({ coreId: "core-a", status: "done" });
    const nothing = await runOn({ status: [IDLE, IDLE] });
    expect(nothing.outcome).toBe("failed");
    expect(nothing.last).toEqual({ coreId: "core-a", status: "failed", reason: "not-started" });
    // Read a few times before saying so, far below the poll budget.
    expect(nothing.reads).toBe(1 + RESTART_TIMING.unseenReads + 1);
  });

  it("[PBRS10] POST 503 noAnswer: the state is read, the POST not repeated; an earlier run is not taken for this one", async () => {
    const started = await runOn({ status: [IDLE, RUN, DONE], start: NO_ANSWER });
    expect([started.outcome, started.starts]).toEqual(["done", 1]);
    const earlier = { ...DONE, startedAt: 12 };
    const lost = await runOn({ status: [earlier], start: NO_ANSWER });
    expect([lost.last?.reason, lost.starts]).toEqual(["not-started", 1]);
    const failedEarlier = await runOn({ status: [{ ...earlier, state: "failed", error: "old" }, RUN, DONE], start: NO_ANSWER });
    expect(failedEarlier.outcome).toBe("done");
    // A POST whose answer is lost on the way is read the same way.
    const dropped = await runOn({ status: [IDLE, RUN, DONE], start: refuse(0, "unreachable", null) });
    expect([dropped.outcome, dropped.starts]).toEqual(["done", 1]);
    // Without noAnswer there is no main process to ask.
    const noMaster = await runOn({ status: [{ state: "unavailable" }], start: refuse(503, "core-restart-unavailable", { coreId: "core-a" }) });
    expect(noMaster.last?.reason).toBe("no-master");
  });

  it("[PBRS11] a state the main process does not answer in time is read again, and said after many", async () => {
    const once = await runOn({ status: [IDLE, { state: "unavailable" }, DONE] });
    expect(once.outcome).toBe("done");
    const always = await runOn({ status: [IDLE, { state: "unavailable" }] });
    expect(always.last?.reason).toBe("no-answer");
  });

  it("[PBRS12] on the page: a core that does not answer is left out, the other one is restarted, the banner says what is left", async () => {
    const state = restartState();
    state.restartPlan = { "core-a": "unreachable" };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
    await applyAll();
    expect(await screen.findByText("core-a: it does not answer, left out")).toBeTruthy();
    expect(await screen.findByText("core-b: done")).toBeTruthy();
    expect(await screen.findByText("The cores that could not be reached were left out: they still need a worker restart, unless they left the platform.")).toBeTruthy();
    expect(h.calls).not.toContain("admin POST admin/core/restart-workers");
    expect((h.state as unknown as ConfigMockState).bootRevs).toEqual({ "core-a": 3, "core-b": 4 });
    await waitFor(() => expect(within(screen.getByTestId("restart-banner")).getByText(/a value they read at start: core-a\./)).toBeTruthy());
  });

  it("[PBRS13] on the page: a 503 noAnswer that did start, then a service restarted on its host, both end done", async () => {
    const state = restartState();
    state.restartPlan = { "core-a": "no-answer", "core-b": "service-restart" };
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, cores: CORES, state: state as unknown as Record<string, unknown> });
    await applyAll();
    expect(await screen.findByText("Every core listed runs the current platform configuration.")).toBeTruthy();
    expect(screen.getByText("core-a: done")).toBeTruthy();
    expect(screen.getByText("core-b: done")).toBeTruthy();
    expect(h.calls.filter((c) => c === "admin POST admin/core/restart-workers")).toHaveLength(1);
  });
});

describe("[PBHI] history of changes, revert", () => {
  async function openHistory(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole("button", { name: "History of changes" }));
    return screen.findByRole("dialog", { name: "History of changes" });
  }

  it("[PBHI1] lists the changes newest first; Revert of a first value removes the stored value, confirmed first", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
    const history = await openHistory();
    expect(await within(history).findByText("Revision 3, 2023-11-14 22:13 UTC")).toBeTruthy();
    expect(within(history).getByText("(the configuration files) → Mock Platform")).toBeTruthy();
    expect(within(history).getByText("by id-owner through core-a")).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: "Revert service.name to before revision 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Revert service.name to before revision 3?" });
    expect(within(dialog).getByText(/the stored value is removed/)).toBeTruthy();
    expect(within(dialog).getByText("Pryv Lab")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    // service.name is required at boot: the removal is confirmed once more after the core's refusal.
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name anyway?" })).getByRole("button", { name: "Remove anyway" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.name"]).toBeUndefined());
    expect(h.calls).toContain("admin DELETE admin/platform-config/service.name");
    // The history is read again: the revert is the newest change, the first one cannot be undone any more.
    expect(await within(history).findByText("Mock Platform → (the configuration files)")).toBeTruthy();
    expect(within(history).getByText("Cannot be reverted: changed since: revert the later changes first, or write the value")).toBeTruthy();
  });

  it("[PBHI2] Revert of a changed value writes the value before, checked by the core first", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL });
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
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ["config:read"], state: state as unknown as Record<string, unknown> });
    const history = await openHistory();
    expect(await within(history).findByText("(the configuration files) → (hidden: sensitive, fingerprint ab12 cd34)")).toBeTruthy();
    expect(within(history).getByText("Cannot be reverted: a sensitive value: its history keeps a fingerprint only")).toBeTruthy();
    expect(within(history).getByText("on the command line of core-b")).toBeTruthy();
    expect(within(history).getByText("Read-only")).toBeTruthy();
    expect(within(history).queryByRole("button", { name: /^Revert/ })).toBeNull();
  });

  it("[PBHI5] a value the history does not hold ({ set: true }, a key the core does not know) is hidden and never revertible", async () => {
    const entry = (change: Record<string, unknown>) => ({ entries: [{ rev: 5, at: 1, updatedBy: null, changes: [change] }] });
    expect(parseHistory(entry({ key: "x.later", before: null, after: { set: true }, revertible: true }))[0].changes[0]).toMatchObject({ after: { set: true }, revertible: false });
    expect(parseHistory(entry({ key: "service.name", before: null, after: { value: "a" }, revertible: true }))[0].changes[0].revertible).toBe(true);
    const state = configMock.seed?.() as unknown as ConfigMockState;
    state.history.push({ rev: 4, at: 1_700_000_100_000, updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" }, changes: [{ key: "x.later", before: { set: true }, after: null }] });
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    const history = await openHistory();
    expect(await within(history).findByText("(hidden) → (the configuration files)")).toBeTruthy();
    expect(within(history).getByText("Cannot be reverted: not a key of this release")).toBeTruthy();
    expect(within(history).queryByRole("button", { name: "Revert x.later to before revision 4" })).toBeNull();
  });

  it("[PBHI6] removing the row of a key the core does not know needs config:security, told as an owner-only refusal", async () => {
    const seeded = () => {
      const s = configMock.seed?.() as unknown as ConfigMockState;
      s.rows["x.later"] = { value: 1, updatedAt: 1, updatedBy: { kind: "cli", coreId: "core-a" } };
      return s as unknown as Record<string, unknown>;
    };
    const operator = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, state: seeded() });
    const err: unknown = await operator.call("admin", "admin/platform-config/x.later", { method: "DELETE" }).catch((e: unknown) => e);
    expect(writeFailure(err)).toEqual({ kind: "owner-only" });
    expect((operator.state as unknown as ConfigMockState).rows["x.later"]).toBeTruthy();
    const owner = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: [...ALL, "config:security"], state: seeded() });
    expect(await owner.call("admin", "admin/platform-config/x.later", { method: "DELETE" })).toMatchObject({ key: "x.later", deleted: true });
  });

  it("[PBHI4] a core without the history route says so", async () => {
    const mock = defineMock({ ...configMock, admin: configMock.admin!.filter((r) => r.path !== "admin/platform-config/history") });
    renderModulePage(<ConfigPage />, { path: "/page?section=all", mock, permissions: ALL });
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
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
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
    const first = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: ALL, state: state() });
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
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: [...ALL, "config:security"], state: s as unknown as Record<string, unknown> });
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
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: older, permissions: ALL });
    await change("service.home", "https://example.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    await waitFor(() => expect((h.state as unknown as ConfigMockState).rows["service.home"].value).toBe("https://example.com/"));
  });
});
