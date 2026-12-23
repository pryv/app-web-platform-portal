import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoreRef } from "../../contract";
import { SERVER_ROUTES } from "../../shell/serverNames";
import { parseHistory } from "./api";
import ConfigPage from "./ConfigPage";
import { coreHistoryPath } from "./coreConfig";
import configMock, { type ConfigMockState, type MockHistoryEntry } from "./mock";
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

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;
const change = (rev: number, key: string, before: MockHistoryEntry["changes"][number]["before"], after: MockHistoryEntry["changes"][number]["after"]): MockHistoryEntry => ({
  rev,
  at: 1_700_000_000_000 + rev,
  updatedBy: by,
  changes: [{ key, before, after }],
});

/** The history dialog of a core, once its list is read. */
async function historyOf(core: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `History of ${core}` }));
  const dialog = await screen.findByRole("dialog", { name: `History of ${core}` });
  await within(dialog).findByRole("list", { name: `History of ${core}` });
  return dialog;
}

const changeOf = (dialog: HTMLElement, rev: number, key: string) => dialog.querySelector(`[data-change="${rev}:${key}"]`) as HTMLElement;

describe("[PCHY] per-core history", () => {
  it("[PCHY1] each core's history is read at that core's address and listed newest first: when, by whom, the key, before and after", async () => {
    const h = open({
      state: seeded((s) => {
        s.coreRows["core-b"] = { "limits.batch.maxTotalItems": { value: 500, updatedAt: 2, updatedBy: by } };
        s.coreHistory["core-b"] = [change(5, "limits.batch.maxTotalItems", null, { value: 300 }), change(7, "limits.batch.maxTotalItems", { value: 300 }, { value: 500 })];
      }),
    });
    const dialog = await historyOf("core-b");
    expect(h.calls).toContain("admin GET admin/core-config/core-b/history @core-b");
    const items = within(within(dialog).getByRole("list", { name: "History of core-b" })).getAllByRole("listitem").filter((li) => li.parentElement?.tagName === "OL");
    expect(items.map((li) => /Revision (\d+)/.exec(li.textContent ?? "")?.[1])).toEqual(["7", "5"]);
    expect(items[0].textContent).toContain("by id-owner through core-a");
    const last = changeOf(dialog, 7, "limits.batch.maxTotalItems");
    expect(within(last).getByText("limits.batch.maxTotalItems")).toBeTruthy();
    expect(within(last).getByText("300 → 500")).toBeTruthy();
    expect(within(changeOf(dialog, 5, "limits.batch.maxTotalItems")).getByText("(the configuration files) → 300")).toBeTruthy();
    // The other core's history is its own.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: "History of core-a" }));
    const other = await screen.findByRole("dialog", { name: "History of core-a" });
    expect(await within(other).findByText("No change recorded yet.")).toBeTruthy();
    expect(within(other).queryByText(/Revision/)).toBeNull();
    expect(h.calls).toContain("admin GET admin/core-config/core-a/history");
  });

  it("[PCHY2] a secret's change is shown by its fingerprint only, never its value, and cannot be reverted", async () => {
    const h = open();
    await h.call("admin", "admin/core-config/core-a/services.email.key", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value: "very-secret-mail-key", ifRev: stateOf(h).rev }),
    });
    const fp = (stateOf(h).coreRows["core-a"]["services.email.key"].value as { fp: string }).fp;
    const dialog = await historyOf("core-a");
    const row = changeOf(dialog, stateOf(h).rev, "services.email.key");
    expect(row.textContent).toContain(`fingerprint ${fp.slice(0, 4)} ${fp.slice(4)}`);
    expect(dialog.textContent).not.toContain("very-secret-mail-key");
    expect(within(row).getByText("Cannot be reverted: a sensitive value: its history keeps a fingerprint only")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /Revert/ })).toBeNull();
  });

  it("[PCHY3] Revert is offered only on a change the core marks revertible, and only where the administrator may write the key", async () => {
    open({
      permissions: OPERATOR,
      state: seeded((s) => {
        s.permissionsByCore = { "core-a": OPERATOR, "core-b": OPERATOR };
        s.coreRows["core-b"] = {
          "limits.batch.maxTotalItems": { value: 500, updatedAt: 2, updatedBy: by },
          "http.trustedProxies": { value: ["10.0.0.1"], updatedAt: 2, updatedBy: by },
        };
        s.coreHistory["core-b"] = [
          change(4, "limits.batch.maxTotalItems", null, { value: 300 }),
          change(5, "limits.batch.maxTotalItems", { value: 300 }, { value: 500 }),
          change(6, "http.trustedProxies", null, { value: ["10.0.0.1"] }),
          change(8, "no.such.key", null, { value: 1 }),
        ];
      }),
    });
    const dialog = await historyOf("core-b");
    expect(within(changeOf(dialog, 5, "limits.batch.maxTotalItems")).getByRole("button", { name: "Revert limits.batch.maxTotalItems to before revision 5" })).toBeTruthy();
    // Changed since: the core says why.
    const older = changeOf(dialog, 4, "limits.batch.maxTotalItems");
    expect(within(older).queryByRole("button")).toBeNull();
    expect(within(older).getByText("Cannot be reverted: changed since: revert the later changes first, or write the value")).toBeTruthy();
    // Revertible for the core, but an owner-only key this administrator may not write there.
    const proxies = changeOf(dialog, 6, "http.trustedProxies");
    expect(within(proxies).queryByRole("button")).toBeNull();
    expect(within(proxies).getByText("Needs coreConfig:security on core-b")).toBeTruthy();
    expect(within(changeOf(dialog, 8, "no.such.key")).getByText("Cannot be reverted: not a per-core key of this release")).toBeTruthy();
  });

  it("[PCHY4] Revert: the core's dry run, the confirmation with the value before, the second factor, then the write there; the history lists the revert", async () => {
    let fresh = false;
    const h = open({
      stepUpFresh: () => fresh,
      onStepUp: () => {
        fresh = true;
      },
      state: seeded((s) => {
        s.coreRows["core-b"] = { "cluster.apiWorkers": { value: 4, updatedAt: 2, updatedBy: by } };
        s.coreHistory["core-b"] = [change(9, "cluster.apiWorkers", { value: 3 }, { value: 4 })];
        s.rev = 9;
      }),
    });
    const dialog = await historyOf("core-b");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert cluster.apiWorkers to before revision 9" }));
    const confirm = await screen.findByRole("dialog", { name: "Revert cluster.apiWorkers on core-b to before revision 9?" });
    expect(h.calls).toContain("admin PUT admin/core-config/core-b/cluster.apiWorkers @core-b");
    expect(within(confirm).getByText("The value this change replaced is written back on core-b.")).toBeTruthy();
    expect(within(confirm).getByText("4")).toBeTruthy();
    expect(within(confirm).getByText("3")).toBeTruthy();
    expect(within(confirm).getByTestId("undo-line").textContent).toBe("Undo: History of core-b (at the top of its column), Revert.");
    expect(stateOf(h).coreRows["core-b"]["cluster.apiWorkers"].value).toBe(4);
    expect(h.calls).not.toContain("stepUp");
    fireEvent.click(within(confirm).getByRole("button", { name: "Revert" }));
    expect(
      await within(dialog).findByText("cluster.apiWorkers on core-b is reverted to before revision 9. It applies on core-b after a service restart on its host (from its shell)."),
    ).toBeTruthy();
    expect(h.calls).toContain("stepUp");
    expect(stateOf(h).coreRows["core-b"]["cluster.apiWorkers"].value).toBe(3);
    expect(stateOf(h).coreRows["core-a"]).toBeUndefined();
    // Read again: the revert is the newest change, and it can be reverted in turn.
    const revert = await waitFor(() => {
      const el = changeOf(dialog, 10, "cluster.apiWorkers");
      expect(el).not.toBeNull();
      return el;
    });
    expect(within(revert).getByText("4 → 3")).toBeTruthy();
    expect(await within(dialog).findByRole("button", { name: "Revert cluster.apiWorkers to before revision 10" })).toBeTruthy();
    expect(within(changeOf(dialog, 9, "cluster.apiWorkers")).getByText(/^Cannot be reverted: changed since/)).toBeTruthy();
  });

  it("[PCHY5] a revert the core refuses says why, nothing written; a change that added the row reverts to its removal", async () => {
    const h = open({
      state: seeded((s) => {
        s.localByCore["core-b"] = { "accesses.deletionRecords.retentionDays": 60 };
        s.coreRows["core-b"] = {
          "accesses.deletionRecords.retentionDays": { value: 90, updatedAt: 2, updatedBy: by },
          "limits.streams.maxDepth": { value: 20, updatedAt: 2, updatedBy: by },
        };
        s.coreHistory["core-b"] = [change(3, "accesses.deletionRecords.retentionDays", { value: 30 }, { value: 90 }), change(4, "limits.streams.maxDepth", null, { value: 20 })];
      }),
    });
    const dialog = await historyOf("core-b");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert accesses.deletionRecords.retentionDays to before revision 3" }));
    expect(
      await within(dialog).findByText("Refused by core-b: its row may not keep them less long than its own files (60 days). To keep them shorter, change the line in its files."),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /^Revert accesses/ })).toBeNull();
    expect(stateOf(h).coreRows["core-b"]["accesses.deletionRecords.retentionDays"].value).toBe(90);
    // No row before: the revert removes it, with the removal's confirmation.
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert limits.streams.maxDepth to before revision 4" }));
    const confirm = await screen.findByRole("dialog", { name: "Revert limits.streams.maxDepth on core-b to before revision 4?" });
    expect(within(confirm).getByText("There was no stored value of core-b before this change: its stored value is removed.")).toBeTruthy();
    expect(within(confirm).getByText(/^core-b reads (its files' value again|the same value)/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Revert" }));
    expect(await within(dialog).findByText("limits.streams.maxDepth on core-b is reverted to before revision 4. It applies at once on core-b.")).toBeTruthy();
    expect(h.calls).toContain("admin DELETE admin/core-config/core-b/limits.streams.maxDepth @core-b");
    expect(stateOf(h).coreRows["core-b"]["limits.streams.maxDepth"]).toBeUndefined();
  });

  it("[PCHY6] the mock serves the core's route and shape: before `:key`, config:read, wrong core refused, each write recorded", async () => {
    const snap = SERVER_ROUTES.find((r) => r.path === "/system/admin/core-config/:coreId/history");
    expect(snap).toMatchObject({ method: "GET", permission: "config:read" });
    const routes = (configMock.admin ?? []).filter((r) => r.path.startsWith("admin/core-config/:coreId/"));
    const mine = routes.findIndex((r) => r.method === "GET" && r.path === "admin/core-config/:coreId/history");
    expect(mine).toBeGreaterThanOrEqual(0);
    expect(routes[mine].permission).toBe("config:read");
    expect(mine).toBeLessThan(routes.findIndex((r) => r.method === "GET" && r.path === "admin/core-config/:coreId/:key"));
    expect(coreHistoryPath("core-a")).toBe("admin/core-config/core-a/history");

    const h = open();
    const put = (key: string, value: unknown) =>
      h.call("admin", `admin/core-config/core-a/${key}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value, ifRev: stateOf(h).rev }) });
    await put("limits.batch.maxTotalItems", 700);
    await h.call("admin", `admin/core-config/core-a/limits.batch.maxTotalItems?ifRev=${stateOf(h).rev}`, { method: "DELETE" });
    const body = (await h.call("admin", coreHistoryPath("core-a"))) as { coreId: string; entries: Array<Record<string, unknown>> };
    expect(body.coreId).toBe("core-a");
    expect(body.entries[0]).toMatchObject({
      coreId: "core-a",
      updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" },
      changes: [{ key: "limits.batch.maxTotalItems", before: { value: 700 }, after: null, revertible: true }],
    });
    expect(body.entries[1]).toMatchObject({ changes: [{ key: "limits.batch.maxTotalItems", before: null, after: { value: 700 }, revertible: false, notRevertible: expect.stringMatching(/^changed since/) }] });
    expect(typeof body.entries[0].rev).toBe("number");
    expect(typeof body.entries[0].at).toBe("number");
    // The portal parses it as the platform history.
    expect(parseHistory(body).map((e) => e.changes[0].revertible)).toEqual([true, false]);
    // Asked of another core than the one called: refused as the core does.
    await expect(h.call("admin", coreHistoryPath("core-b"))).rejects.toMatchObject({ status: 409, id: "core-config-wrong-core" });
  });
});
