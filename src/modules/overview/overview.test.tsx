import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { defineMock } from "../../contract/mock";
import { MockPortalApi } from "../../shell/api/mock";
import { renderModulePage } from "../config/testHarness";
import { secretDrift } from "./drift";
import Overview from "./Overview";

const FP = { "auth.adminAccessKey": "1a2b3c4d", "cluster.peerKey": "5e6f7a8b" };

function coresMock(cores: unknown[]) {
  return defineMock({ admin: [{ method: "GET", path: "admin/cores", permission: "cores:read", handle: () => ({ cores }) }] });
}

const core = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.mock.test/`, hosting: "eu-1", available: true, userCount: 3, ...extra });

describe("[OVSD] cores: release and shared secrets", () => {
  it("[OVSD1] the owner sees each secret the same on every core, or which cores differ; a core without fingerprints does not publish them", async () => {
    const mock = coresMock([
      core("core-a", { release: "2.0.0-rc.99", secretFingerprints: FP }),
      core("core-b", { release: "2.0.0-rc.99", secretFingerprints: { ...FP, "cluster.peerKey": "99999999" } }),
      core("core-c", { release: null }),
    ]);
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "config:security"] });
    const secrets = await screen.findByRole("region", { name: "Shared secrets" });
    expect(within(secrets).getByText("The cores do not hold the same secret for: cluster.peerKey. Copy the right value into the files of the cores that differ, then restart them.")).toBeTruthy();
    const peer = within(secrets).getByText("cluster.peerKey").closest("tr") as HTMLElement;
    expect(within(peer).getByText("differs")).toBeTruthy();
    expect(within(peer).getByText("5e6f7a8b: core-a")).toBeTruthy();
    expect(within(peer).getByText("99999999: core-b")).toBeTruthy();
    expect(within(peer).getByText("not published by core-c")).toBeTruthy();
    const admin = within(secrets).getByText("auth.adminAccessKey").closest("tr") as HTMLElement;
    expect(within(admin).getByText("same")).toBeTruthy();
    const pii = within(secrets).getByText("platform.piiHmacKey").closest("tr") as HTMLElement;
    expect(within(pii).getByText("not published")).toBeTruthy();
    // The release column; a core without one shows a dash.
    expect(screen.getAllByText("2.0.0-rc.99")).toHaveLength(2);
  });

  it("[OVSD2] without config:security, no fingerprint: the drift is said to be the owner's", async () => {
    renderModulePage(<Overview />, { mock: coresMock([core("core-a"), core("core-b")]), permissions: ["cores:read"] });
    const secrets = await screen.findByRole("region", { name: "Shared secrets" });
    expect(within(secrets).getByText("Whether the cores hold the same secrets is visible to the owner (config:security).")).toBeTruthy();
    expect(within(secrets).queryByRole("table")).toBeNull();
  });

  it("[OVSD3] the owner, with no core publishing fingerprints (older releases): said so", async () => {
    renderModulePage(<Overview />, { mock: coresMock([core("core-a"), core("core-b")]), permissions: ["cores:read", "config:security"] });
    expect(await screen.findByText(/No core publishes the fingerprints of its secrets/)).toBeTruthy();
  });

  it("[OVSD5] a core may publish none (`{}`) or only some: what is missing is not published, never a difference", async () => {
    const mock = coresMock([core("core-a", { secretFingerprints: FP }), core("core-b", { secretFingerprints: {} }), core("core-c", { secretFingerprints: { "auth.adminAccessKey": "1a2b3c4d" } })]);
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "config:security"] });
    const secrets = await screen.findByRole("region", { name: "Shared secrets" });
    expect(within(secrets).getByText("Every core that publishes a secret's fingerprint holds the same secret.")).toBeTruthy();
    const peer = within(secrets).getByText("cluster.peerKey").closest("tr") as HTMLElement;
    expect(within(peer).getByText("not published by core-b, core-c")).toBeTruthy();
  });

  it("[OVSD6] the mock platform: its owner holds config:security and gets the fingerprints, another administrator does not", async () => {
    const read = async (username: string, permissions: Record<string, Record<string, string[]>>) => {
      const api = new MockPortalApi({ mfa: [], permissions });
      const signed = await api.login(username, "pw");
      if (signed.kind !== "signed-in") throw new Error("not signed in");
      const session = await api.openAdminSession(signed.account);
      return (await api.adminCall<{ cores: Array<{ secretFingerprints?: unknown }> }>(session, api.scenario.cores[0], "admin/cores")).cores[0].secretFingerprints;
    };
    expect(await read("owner", new MockPortalApi().scenario.permissions)).toMatchObject({ "auth.adminAccessKey": "1a2b3c4d" });
    expect(await read("reader", { reader: { "core-a": ["cores:read"] } })).toEqual({});
  });

  it("[OVSD4] fingerprints of another shape are ignored; all equal is 'same'", () => {
    const rows = secretDrift([
      { id: "a", secretFingerprints: { "auth.adminAccessKey": "1a2b3c4d", "x.other": "abcdef01", bad: "NOT-HEX" } },
      { id: "b", secretFingerprints: { "auth.adminAccessKey": "1a2b3c4d" } },
    ]);
    expect(rows.find((r) => r.key === "auth.adminAccessKey")).toEqual({ key: "auth.adminAccessKey", state: "same", groups: [{ fingerprint: "1a2b3c4d", cores: ["a", "b"] }], unpublished: [] });
    expect(rows.map((r) => r.key)).toContain("x.other");
    expect(rows.map((r) => r.key)).not.toContain("bad");
  });
});
