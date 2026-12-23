import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseDryRun, parseWriteAnswer, writeFailure } from "./api";
import { ApiError } from "../../contract";
import ConfigPage from "./ConfigPage";
import configMock, { type ConfigMockState } from "./mock";
import { renderModulePage } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security"];
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
const sealed = (fp: string, sealedFor: string) => ({ value: { sealed: "v1", fp, sealedFor }, updatedAt: 1, updatedBy: by });

/**
 * A platform secret bound to a platform key (no key of this release is: the guard is generic), with its platform row,
 * this core's own row of it and another core's.
 */
function seeded(): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  const text = (v: unknown) => (typeof v === "string" && v !== "" ? null : "must be a host");
  s.keys["x.host"] = { local: "a.example", appliesAt: "live", capability: "config", check: text };
  s.keys["x.secret"] = { local: null, appliesAt: "live", capability: "config", sensitive: true, stepUp: true, ownerOnly: true, perCore: true, check: text, secret: { boundTo: ["x.host"] } };
  s.rows["x.host"] = { value: "a.example", updatedAt: 1, updatedBy: by };
  s.rows["x.secret"] = sealed("11112222", "platform");
  s.coreRows["core-a"] = { "x.secret": sealed("33334444", "core-a") };
  s.coreRows["core-b"] = { "x.secret": sealed("55556666", "core-b") };
  return s as unknown as Record<string, unknown>;
}

const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;

describe("[PBDG] the destination guard of a platform key", () => {
  it("[PBDG1] a change or a removal of a destination: the bound secrets removed with it once confirmed, the rows of other cores left and said, the answer's lines shown", async () => {
    const h = renderModulePage(<ConfigPage />, { path: "/page?section=all", mock: configMock, permissions: OWNER, state: seeded() });
    // A change: the core's refusal, then its dry run with the removal, in the confirmation.
    fireEvent.click(await screen.findByRole("button", { name: "Change x.host" }));
    const form = await screen.findByRole("form", { name: "Change x.host" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "b.example" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = (await screen.findByRole("button", { name: "Change it" })).closest('[role="dialog"]') as HTMLElement;
    const clears = within(dialog).getByTestId("clears-secrets");
    expect(clears.textContent).toMatch(/x\.host says where the stored x\.secret is sent: this change removes that stored secret in the same write/);
    expect(clears.textContent).toMatch(/Rows of other cores entered for the former destination are left as they are \(only their core removes them\): x\.secret \(core-b\)/);
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/x.host")).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    const lines = await screen.findAllByTestId("bound-secrets");
    expect(lines.map((l) => l.textContent)).toEqual([
      "The stored x.secret was removed with it: set it again for the new destination.",
      "Rows of other cores left, not applied there now: x.secret (core-b).",
    ]);
    const s = stateOf(h);
    expect(s.rows["x.host"].value).toBe("b.example");
    expect(s.rows["x.secret"]).toBeUndefined();
    expect(s.coreRows["core-a"]["x.secret"]).toBeUndefined();
    expect(s.coreRows["core-b"]["x.secret"]).toBeDefined();

    // A removal: refused, confirmed, then sent again with the removal of the secrets.
    s.rows["x.secret"] = sealed("77778888", "platform");
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of x.host" }));
    fireEvent.click(within((await screen.findByRole("button", { name: "Remove the stored value" })).closest('[role="dialog"]') as HTMLElement).getByRole("button", { name: "Remove the stored value" }));
    const bound = await screen.findByTestId("secret-bound");
    expect(bound.textContent).toMatch(/Removing its stored value moves the destination to each core's files, so the stored secret is removed in the same call/);
    expect(bound.textContent).toMatch(/x\.secret \(core-b\)/);
    fireEvent.click(within(bound.closest('[role="dialog"]') as HTMLElement).getByRole("button", { name: "Remove both" }));
    await waitFor(() => expect(stateOf(h).rows["x.host"]).toBeUndefined());
    expect(stateOf(h).rows["x.secret"]).toBeUndefined();
    expect(stateOf(h).coreRows["core-b"]["x.secret"]).toBeDefined();
    expect(h.calls.filter((c) => c === "admin DELETE admin/platform-config/x.host")).toHaveLength(2);

    // The answer's fields as the page reads them (the core's shapes).
    expect(parseDryRun({ wouldClearSecrets: ["x.secret"], leftSecrets: [{ coreId: "core-b", key: "x.secret" }, { coreId: 3 }], wouldNotApplySecrets: ["y"] })).toMatchObject({
      wouldClearSecrets: ["x.secret"],
      leftSecrets: [{ coreId: "core-b", key: "x.secret" }],
      wouldNotApplySecrets: ["y"],
    });
    expect(parseWriteAnswer({ leftSecrets: [{ coreId: "core-b", key: "x.secret" }], wouldNotApplySecrets: ["y"] })).toMatchObject({ leftSecrets: [{ coreId: "core-b", key: "x.secret" }], wouldNotApplySecrets: ["y"] });
    expect(writeFailure(new ApiError(409, "platform-config-secret-bound", "m", { key: "x.host", secrets: ["x.secret"], leftSecrets: [{ coreId: "core-b", key: "x.secret" }] }))).toEqual({
      kind: "secret-bound",
      key: "x.host",
      secrets: ["x.secret"],
      left: [{ coreId: "core-b", key: "x.secret" }],
      message: "m",
    });
  });
});
