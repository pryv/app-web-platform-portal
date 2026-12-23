import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { defineMock, type MockCall, type MockMethod, type ModuleMock } from "../../contract/mock";
import { writeFailure } from "./api";
import { BootCacheState } from "./BootCache";
import ConfigPage from "./ConfigPage";
import { parseBootCache, parseCoreList } from "./coreConfig";
import configMock, { type ConfigMockState } from "./mock";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];
const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security", "cores:read", "cores:write"];
const CONTEXT = { capabilities: ["config", "coreConfig"] };
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
const TIP = /Read at boot from the boot cache before the store answers/;

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

function open(opts: Partial<HarnessOptions> = {}) {
  return renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, cores: CORES, context: CONTEXT, ...opts });
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

/** The configuration mock with one route's answer changed (`over` may call the mock's own answer, `next`). */
function overridden(method: MockMethod, path: string, over: (call: MockCall, next: () => unknown) => unknown): ModuleMock {
  return defineMock({
    admin: (configMock.admin ?? []).map((r) => (r.method === method && r.path === path ? { ...r, handle: (call: MockCall) => over(call, () => r.handle(call)) } : r)),
    seed: configMock.seed,
  });
}

/** The row of the platform tab's table that holds a key. */
async function platformRow(key: string): Promise<HTMLElement> {
  const code = await screen.findByText(key, { selector: "code" });
  return code.closest("tr") as HTMLElement;
}

/** A per-core column header once its core answered. */
async function header(core: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-core="${core}"] [data-testid="boot-cache"]`)).not.toBeNull());
  return document.querySelector(`[data-core="${core}"]`) as HTMLElement;
}

describe("[PBBC] boot cache, keys read at boot, boot-required removals", () => {
  it("[PBBC1] platform tab: a key read at boot carries the badge and its tooltip; another key does not", async () => {
    open({ path: "/page?section=all" });
    const early = await platformRow("integrity.isActive.events");
    const badge = within(early).getByTestId("early-badge");
    expect(badge.textContent).toMatch(/^Read at boot/);
    expect(badge.getAttribute("title")).toMatch(TIP);
    expect(within(await platformRow("service.name")).queryByTestId("early-badge")).toBeNull();
  });

  it("[PBBC2] per-core tab: the badge on a core key read at boot; each column says its boot cache", async () => {
    open({ path: "/page?tab=per-core" });
    const table = await screen.findByTestId("per-core");
    await header("core-a");
    const logs = table.querySelector('[data-key="logs.console.level"]') as HTMLElement;
    expect(within(logs).getByTestId("early-badge").getAttribute("title")).toMatch(TIP);
    expect(within(table.querySelector('[data-key="cluster.apiWorkers"]') as HTMLElement).queryByTestId("early-badge")).toBeNull();
    for (const core of ["core-a", "core-b"]) {
      const cache = within(await header(core)).getByTestId("boot-cache");
      expect(within(cache).getByText(`Boot cache: revision 3, written 2023-11-14 22:13 UTC`)).toBeTruthy();
      expect(within(cache).getByText("Started on its boot cache (revision 3)")).toBeTruthy();
    }
  });

  it("[PBBC3] a core without a boot cache does not apply a row read at boot; a file it cannot use and entries left out are said", async () => {
    open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.bootCacheByCore["core-a"] = { enabled: false };
        s.bootCacheByCore["core-b"] = {
          present: false,
          rev: null,
          writtenAt: null,
          problem: "its mac does not match (edited, truncated, written by another core or platform, or the admin key changed since)",
          usedAtBoot: false,
          bootRev: null,
          dropped: ["core:logs.file.level"],
        };
        s.coreRows["core-a"] = { "logs.console.level": { value: "debug", updatedAt: 1, updatedBy: by } };
      }),
    });
    const a = within(await header("core-a")).getByTestId("boot-cache");
    expect(within(a).getByText("Boot cache: off (its rows of keys read at boot do not apply there)")).toBeTruthy();
    expect(within(a).queryByText(/Started on its boot cache/)).toBeNull();
    const b = within(await header("core-b")).getByTestId("boot-cache");
    expect(within(b).getByText(/^Boot cache not usable: its mac does not match/)).toBeTruthy();
    expect(within(b).getByText("Left out at its start: core:logs.file.level")).toBeTruthy();
    const cell = document.querySelector('[data-cell="core-a:logs.console.level"]') as HTMLElement;
    expect(within(cell).getByText(/^Its row is not applied: this core has no boot cache/)).toBeTruthy();
    expect(within(cell).getByText("info")).toBeTruthy();
  });

  it("[PBBC3b] a core with a boot cache but no file yet; a core of an earlier release says nothing of it", () => {
    render(<BootCacheState cache={{ enabled: true, present: false, rev: null, writtenAt: null, problem: null, usedAtBoot: false, bootRev: null, dropped: [] }} />);
    expect(screen.getByText("Boot cache: no file yet (written after its next load of the platform store)")).toBeTruthy();
    expect(parseCoreList({ coreId: "core-a", rev: 1, entries: [] }).bootCache).toBeNull();
  });

  it("[PBBC4] platform tab: a boot-required removal cancelled at the core's refusal removes nothing and is not forced", async () => {
    const forced: Array<string | null> = [];
    const h = open({
      path: "/page?section=all",
      mock: overridden("DELETE", "admin/platform-config/:key", (call, next) => {
        forced.push(call.query.get("force"));
        return next();
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of service.name" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name?" })).getByRole("button", { name: "Remove the stored value" }));
    const anyway = await screen.findByRole("dialog", { name: "Remove the stored value of service.name anyway?" });
    // The core's own words, in the portal's dialog.
    expect(within(anyway).getByTestId("boot-required").textContent).toMatch(/Repeat with `force=true` to remove it anyway\./);
    fireEvent.click(within(anyway).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove the stored value of service.name anyway?" })).toBeNull());
    expect(stateOf(h).rows["service.name"]).toBeDefined();
    expect(forced).toEqual([null]);
    // Confirmed this time: sent again with force=true.
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of service.name" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name?" })).getByRole("button", { name: "Remove the stored value" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name anyway?" })).getByRole("button", { name: "Remove anyway" }));
    await waitFor(() => expect(stateOf(h).rows["service.name"]).toBeUndefined());
    expect(forced).toEqual([null, null, "true"]);
  });

  it("[PBBC5] per-core tab: a removal the core refuses as boot-required is confirmed in the portal, then sent again forced to that core", async () => {
    const forced: Array<string | null> = [];
    const h = open({
      path: "/page?tab=per-core",
      state: seeded((s) => {
        s.coreRows["core-b"] = { "limits.batch.maxTotalItems": { value: 500, updatedAt: 1, updatedBy: by } };
      }),
      mock: overridden("DELETE", "admin/core-config/:coreId/:key", (call, next) => {
        forced.push(call.query.get("force"));
        if (call.query.get("force") !== "true") throw new ApiError(409, "core-config-boot-required", `"${call.params.key}" is required at boot: the words of the core.`, { key: call.params.key });
        return next();
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b?" })).getByRole("button", { name: "Remove this core's stored value" }));
    const anyway = await screen.findByRole("dialog", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b anyway?" });
    expect(within(anyway).getByText('"limits.batch.maxTotalItems" is required at boot: the words of the core.')).toBeTruthy();
    expect(stateOf(h).coreRows["core-b"]["limits.batch.maxTotalItems"]).toBeDefined();
    fireEvent.click(within(anyway).getByRole("button", { name: "Remove anyway" }));
    expect(await screen.findByText(/limits\.batch\.maxTotalItems on core-b is removed\./)).toBeTruthy();
    expect(stateOf(h).coreRows["core-b"]["limits.batch.maxTotalItems"]).toBeUndefined();
    expect(forced).toEqual([null, "true"]);
    expect(h.calls.filter((c) => c === "admin DELETE admin/core-config/core-b/limits.batch.maxTotalItems @core-b")).toHaveLength(2);
  });

  it("[PBBC6] mock as the core: 409 core-config-boot-required unless force=true, 400 on a malformed force, on both routes; the helpers", async () => {
    const h = open({
      path: "/page?section=all",
      state: seeded((s) => {
        s.rows["service.assets.definitions"] = { value: "https://mock.test/a.json", updatedAt: 1, updatedBy: by };
        // A boot-required platform key that also takes a row of a core (none does in this release: the guard is the same).
        s.keys["service.home"].perCore = true;
        s.coreRows["core-a"] = { "service.home": { value: "https://home.test/", updatedAt: 1, updatedBy: by } };
      }),
    });
    await screen.findByText("Platform name");
    const refused = await h.call("admin", "admin/platform-config/service.name?ifRev=3", { method: "DELETE" }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(409);
    expect((refused as ApiError).id).toBe("core-config-boot-required");
    expect(writeFailure(refused)).toEqual({ kind: "boot-required", key: "service.name", message: (refused as ApiError).message });
    const malformed = await h.call("admin", "admin/platform-config/service.name?force=yes", { method: "DELETE" }).catch((e: unknown) => e);
    expect((malformed as ApiError).status).toBe(400);
    expect(stateOf(h).rows["service.name"]).toBeDefined();
    await h.call("admin", "admin/platform-config/service.name?ifRev=3&force=true", { method: "DELETE" });
    expect(stateOf(h).rows["service.name"]).toBeUndefined();
    // A key the boot checks do not require, and a boot-required key without a row, go without force.
    await h.call("admin", "admin/platform-config/service.assets.definitions", { method: "DELETE" });
    await h.call("admin", "admin/platform-config/service.terms", { method: "DELETE" });
    expect(stateOf(h).rows["service.assets.definitions"]).toBeUndefined();
    // The per-core route: the same guard.
    const core = await h.call("admin", "admin/core-config/core-a/service.home", { method: "DELETE" }).catch((e: unknown) => e);
    expect((core as ApiError).id).toBe("core-config-boot-required");
    await h.call("admin", "admin/core-config/core-a/service.home?force=true", { method: "DELETE" });
    expect(stateOf(h).coreRows["core-a"]["service.home"]).toBeUndefined();
    // The list's boot cache, parsed; anything else is not one.
    expect(parseBootCache({ enabled: true, present: true, rev: 4, writtenAt: 9, problem: "", usedAtBoot: true, bootRev: 4, dropped: ["platform:x", 3] })).toEqual({
      enabled: true,
      present: true,
      rev: 4,
      writtenAt: 9,
      problem: null,
      usedAtBoot: true,
      bootRev: 4,
      dropped: ["platform:x"],
    });
    expect(parseBootCache([])).toBeNull();
    expect(parseBootCache("x")).toBeNull();
  });

  it("[PBBC8] platform tab: the forced removal itself refused, or answered again as boot-required: one notice, no further dialog, the row kept", async () => {
    for (const [refusal, notice] of [
      [new ApiError(403, "forbidden", "refused for the test", { permission: "x:write" }), "The change failed: refused for the test"],
      [new ApiError(409, "core-config-boot-required", "still required for the test", { key: "service.name" }), "The change failed: still required for the test"],
    ] as const) {
      const forced: Array<string | null> = [];
      const h = open({
        path: "/page?section=all",
        mock: overridden("DELETE", "admin/platform-config/:key", (call, next) => {
          forced.push(call.query.get("force"));
          if (call.query.get("force") === "true") throw refusal;
          return next();
        }),
      });
      fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of service.name" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name?" })).getByRole("button", { name: "Remove the stored value" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of service.name anyway?" })).getByRole("button", { name: "Remove anyway" }));
      expect(await screen.findByText(notice)).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(forced).toEqual([null, "true"]);
      expect(stateOf(h).rows["service.name"]).toBeDefined();
      cleanup();
    }
  });

  it("[PBBC9] per-core tab: cancel at the boot-required dialog removes nothing; the forced removal refused, or boot-required again, is said once", async () => {
    const cases: Array<{ forcedAnswer: ApiError | null; notice: string | null }> = [
      { forcedAnswer: null, notice: null },
      { forcedAnswer: new ApiError(403, "forbidden", "owner", { permission: "coreConfig:security" }), notice: "Refused by core-b: this needs the permission coreConfig:security there." },
      { forcedAnswer: new ApiError(409, "core-config-boot-required", "still required for the test", { key: "limits.batch.maxTotalItems" }), notice: "The change failed: still required for the test" },
    ];
    for (const c of cases) {
      const forced: Array<string | null> = [];
      const h = open({
        path: "/page?tab=per-core",
        state: seeded((s) => {
          s.coreRows["core-b"] = { "limits.batch.maxTotalItems": { value: 500, updatedAt: 1, updatedBy: by } };
        }),
        mock: overridden("DELETE", "admin/core-config/:coreId/:key", (call) => {
          forced.push(call.query.get("force"));
          if (call.query.get("force") !== "true") throw new ApiError(409, "core-config-boot-required", "required for the test", { key: call.params.key });
          throw c.forcedAnswer;
        }),
      });
      fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b?" })).getByRole("button", { name: "Remove this core's stored value" }));
      const anyway = await screen.findByRole("dialog", { name: "Remove the stored value of limits.batch.maxTotalItems on core-b anyway?" });
      if (c.forcedAnswer == null) {
        fireEvent.click(within(anyway).getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(forced).toEqual([null]);
      } else {
        fireEvent.click(within(anyway).getByRole("button", { name: "Remove anyway" }));
        expect(await screen.findByText(c.notice as string)).toBeTruthy();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(forced).toEqual([null, "true"]);
      }
      expect(stateOf(h).coreRows["core-b"]["limits.batch.maxTotalItems"]).toBeDefined();
      cleanup();
    }
  });

  it("[PBBC10] platform tab: the boot-required dialog repeats what each core reads once the row is removed", async () => {
    open({
      path: "/page?section=all",
      state: seeded((s) => {
        s.requestOrigin = null;
        s.rows["auth.trustedApps"] = { value: "pryv-platform-portal@http://localhost:*", updatedAt: 1, updatedBy: by };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of auth.trustedApps" }));
    const first = await screen.findByRole("dialog", { name: "Remove the stored value of auth.trustedApps?" });
    expect(within(first).getByTestId("removal-by-core")).toBeTruthy();
    fireEvent.click(within(first).getByRole("button", { name: "Remove the stored value" }));
    const anyway = await screen.findByRole("dialog", { name: "Remove the stored value of auth.trustedApps anyway?" });
    const preview = within(anyway).getByTestId("removal-by-core");
    expect(within(preview).getByText(/^core-a reads /)).toBeTruthy();
    expect(within(preview).getByText(/^core-b reads /)).toBeTruthy();
  });

  it("[PBBC11] per-core log levels: the editor offers warn, info and debug (error stays a line of the files); the mock refuses error in a row", async () => {
    const h = open({ path: "/page?tab=per-core" });
    fireEvent.click(await screen.findByRole("button", { name: "Change logs.console.level on core-a" }));
    const form = await screen.findByRole("form", { name: "Change logs.console.level on core-a" });
    expect([...(within(form).getByRole("combobox") as HTMLSelectElement).options].map((o) => o.value)).toEqual(["warn", "info", "debug"]);
    const refused = await h
      .call("admin", "admin/core-config/core-a/logs.console.level", { method: "PUT", body: JSON.stringify({ value: "error", validateOnly: true }) })
      .catch((e: unknown) => e);
    expect((refused as ApiError).status).toBe(400);
  });

  it("[PBBC7] an early row's dry run on a core without a boot cache says it would not apply there", async () => {
    const h = open({ path: "/page?section=all", state: seeded((s) => (s.bootCacheByCore["core-a"] = { enabled: false })) });
    await screen.findByText("Platform name");
    const dry = (await h.call("admin", "admin/platform-config/integrity.isActive.events", {
      method: "PUT",
      body: JSON.stringify({ value: true, validateOnly: true }),
    })) as { wouldApplyHere: boolean; notApplied?: string };
    expect(dry.wouldApplyHere).toBe(false);
    expect(dry.notApplied).toMatch(/no boot cache/);
  });
});
