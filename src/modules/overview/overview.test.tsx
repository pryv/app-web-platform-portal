import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RestartBanner from "../config/RestartBanner";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { defineMock } from "../../contract/mock";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { MODULES } from "../../modules";
import { renderModulePage } from "../config/testHarness";
import { availabilityAct, availabilityAnswer, availabilityState } from "./availability";
import { secretDrift } from "./drift";
import overviewMock, { type OverviewMockState } from "./mock";
import configMock, { type ConfigMockState } from "../config/mock";
import Overview from "./Overview";
import { compareRelease } from "./releases";

const FP = { "auth.adminAccessKey": "1a2b3c4d", "cluster.peerKey": "5e6f7a8b" };

function coresMock(cores: unknown[]) {
  return defineMock({ admin: [{ method: "GET", path: "admin/cores", permission: "cores:read", handle: () => ({ cores }) }] });
}

const core = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.mock.test/`, hosting: "eu-1", available: true, userCount: 3, ...extra });

describe("[OVSO] a portal served on a core's own origin", () => {
  function sitesMock(effective: unknown) {
    return defineMock({
      admin: [
        { method: "GET", path: "admin/cores", permission: "cores:read", handle: () => ({ cores: [core("core-a")] }) },
        { method: "GET", path: "admin/platform-config/:key", permission: "config:read", handle: (call) => ({ entry: { key: call.params.key, effective } }) },
      ],
    });
  }

  it("[OVSO1] path-served on a core that hosts other sites: a warning names them and says to serve the portal on its own host name", async () => {
    const h = renderModulePage(<Overview />, {
      mock: sitesMock({ admin: { static: "/app/admin/" }, calendar: { proxy: "https://cal.example.com/" }, docs: { static: "/app/docs/" } }),
      permissions: ["cores:read", "config:read"],
      servedUnder: "admin",
    });
    expect((await screen.findByTestId("shared-origin")).textContent).toBe(
      "This portal is served under admin/ on the address of core-a, which also hosts the sites calendar, docs there. Their pages share the portal's origin, and with it the session this tab keeps.",
    );
    expect(screen.getByText(/Serve the portal on a host name of its own/)).toBeTruthy();
    expect(h.calls).toContain("admin GET admin/platform-config/hostedSites");
  });

  it("[OVSO2] path-served, the portal the only site: no warning; served on its own origin: the sites are not even read", async () => {
    renderModulePage(<Overview />, { mock: sitesMock({ admin: { static: "/app/admin/" } }), permissions: ["cores:read", "config:read"], servedUnder: "admin" });
    await screen.findByText("core-a");
    expect(screen.queryByTestId("shared-origin")).toBeNull();
    cleanup();
    const h = renderModulePage(<Overview />, { mock: sitesMock({ admin: {}, docs: {} }), permissions: ["cores:read", "config:read"] });
    await screen.findByText("core-a");
    expect(screen.queryByTestId("shared-origin")).toBeNull();
    expect(h.calls).not.toContain("admin GET admin/platform-config/hostedSites");
  });

  it("[OVSO3] without config:read the hosted sites cannot be read: no warning, no call", async () => {
    const h = renderModulePage(<Overview />, { mock: sitesMock({ admin: {}, docs: {} }), permissions: ["cores:read"], servedUnder: "admin" });
    await screen.findByText("core-a");
    expect(screen.queryByTestId("shared-origin")).toBeNull();
    expect(h.calls).not.toContain("admin GET admin/platform-config/hostedSites");
  });
});

describe("[OVSD] cores: release and shared secrets", () => {
  it("[OVSD1] the owner sees each secret the same on every core, or which cores differ; a core without fingerprints does not publish them", async () => {
    const mock = coresMock([
      core("core-a", { release: "2.0.0-rc.99", secretFingerprints: FP }),
      core("core-b", { release: "2.0.0-rc.99", secretFingerprints: { ...FP, "cluster.peerKey": "99999999" } }),
      core("core-c", { release: null }),
    ]);
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "config:security"] });
    const secrets = await screen.findByRole("region", { name: "Secrets every core must hold alike" });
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

  it("[OVSD3] cores of different releases: the release column marks the cores behind the newest; the same release everywhere marks none", async () => {
    expect(compareRelease("2.0.0-rc.98", "2.0.0-rc.111")).toBeLessThan(0);
    expect(compareRelease("2.0.0", "2.0.0-rc.111")).toBeGreaterThan(0);
    expect(compareRelease("2.1.0", "2.0.9")).toBeGreaterThan(0);
    renderModulePage(<Overview />, {
      mock: coresMock([core("core-a", { release: "2.0.0-rc.111" }), core("core-b", { release: "2.0.0-rc.98" }), core("core-c", { release: null })]),
      permissions: ["cores:read"],
    });
    expect((await screen.findByTestId("release-behind-core-b")).textContent).toBe("earlier than 2.0.0-rc.111");
    expect(screen.queryByTestId("release-behind-core-a")).toBeNull();
    expect(screen.queryByTestId("release-behind-core-c")).toBeNull();
    cleanup();
    renderModulePage(<Overview />, { mock: coresMock([core("core-a", { release: "2.0.0-rc.111" }), core("core-b", { release: "2.0.0-rc.111" })]), permissions: ["cores:read"] });
    await screen.findAllByText("2.0.0-rc.111");
    expect(screen.queryByTestId("release-behind-core-b")).toBeNull();
  });

  it("[OVSD2] without config:security, no fingerprint: the drift is said to be the owner's", async () => {
    renderModulePage(<Overview />, { mock: coresMock([core("core-a"), core("core-b")]), permissions: ["cores:read"] });
    const secrets = await screen.findByRole("region", { name: "Secrets every core must hold alike" });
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
    const secrets = await screen.findByRole("region", { name: "Secrets every core must hold alike" });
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

  it("[OVSD7] the mock platform answers the core list from the overview's mock (without cores:read: refused)", async () => {
    const api = new MockPortalApi({ mfa: [], permissions: { reader: { "core-a": ["users:read"] } } });
    const signed = await api.login("reader", "pw");
    if (signed.kind !== "signed-in") throw new Error("not signed in");
    const session = await api.openAdminSession(signed.account);
    await expect(api.adminCall(session, api.scenario.cores[0], "admin/cores")).rejects.toMatchObject({ status: 404 });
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

  it("[OVSD8] each core's own key: set, not set (its secrets refused), the same as another core's (owner only), not said by an earlier release", async () => {
    const mock = coresMock([
      core("core-a", { secretsKey: true, secretsKeySharedWith: ["core-c"] }),
      core("core-b", { secretsKey: false, secretsKeySharedWith: [] }),
      core("core-c", { secretsKey: true, secretsKeySharedWith: ["core-a"] }),
      core("core-d", { secretsKey: true, secretsKeySharedWith: [] }),
      core("core-e"),
    ]);
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "config:security"] });
    const keys = await screen.findByRole("region", { name: "Each core's own key (core.secretsKey)" });
    expect(within(keys).getByTestId("core-key-core-a").textContent).toMatch(/^core-a: the same key as core-c \(copied files\?\)/);
    expect(within(keys).getByTestId("core-key-core-b").textContent).toMatch(/^core-b: not set\. Its own secrets cannot be stored/);
    expect(within(keys).getByTestId("core-key-core-d").textContent).toBe("core-d: set");
    expect(within(keys).getByTestId("core-key-core-e").textContent).toBe("core-e: not said (a core of an earlier release)");
    expect(within(keys).queryByText(/visible to the owner/)).toBeNull();
    cleanup();
    // Another administrator: the state, never which cores share a key (the core answers `[]`), and said whose it is.
    renderModulePage(<Overview />, { mock: coresMock([core("core-a", { secretsKey: true, secretsKeySharedWith: [] })]), permissions: ["cores:read"] });
    const other = await screen.findByRole("region", { name: "Each core's own key (core.secretsKey)" });
    expect(within(other).getByTestId("core-key-core-a").textContent).toBe("core-a: set");
    expect(within(other).getByText("Whether two cores hold the same key is visible to the owner (config:security).")).toBeTruthy();
  });
});

const CORES = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];

function overviewState(edit?: (s: OverviewMockState) => void): Record<string, unknown> {
  const s = overviewMock.seed?.() as unknown as OverviewMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

const statusOf = (id: string) => screen.getByTestId(`availability-${id}`).closest("td") as HTMLElement;

describe("[OVAV] cores: place in the hierarchy, open or closed to new accounts", () => {
  it("[OVAV1] each state has its words; the switch is offered only where the core would accept it", async () => {
    const mock = coresMock([
      core("c-open", { closed: false, closedInFiles: false, joined: true, place: { region: "europe", zone: "eu-west" }, hierarchy: true }),
      core("c-closed", { available: false, closed: true, closedAt: 1_700_000_000_000, closedBy: "id-owner", closedInFiles: false, joined: true, place: null, hierarchy: true, hosting: "eu-9" }),
      core("c-files", { available: false, closed: false, closedInFiles: true, joined: true, hierarchy: true }),
      core("c-join", { available: false, closed: false, closedInFiles: false, joined: false, hierarchy: true }),
      core("c-old", { available: false, closed: false, closedInFiles: false, joined: true, hierarchy: true }),
      core("c-legacy", { hosting: null }),
    ]);
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "cores:write", "cores:availability", "config:read"] });
    await screen.findByTestId("availability-c-open");
    expect(screen.getByTestId("availability-c-open").textContent).toBe("open");
    expect(within(statusOf("c-open")).getByRole("button", { name: "Close to new accounts: c-open" })).toBeTruthy();
    expect(screen.getByTestId("availability-c-closed").textContent).toBe("closed by an administrator");
    expect(within(statusOf("c-closed")).getByText(/^by id-owner, /)).toBeTruthy();
    expect(within(statusOf("c-closed")).getByRole("button", { name: "Reopen to new accounts: c-closed" })).toBeTruthy();
    expect(screen.getByTestId("availability-c-files").textContent).toBe("closed in this core's files");
    expect(within(statusOf("c-files")).queryByRole("button")).toBeNull();
    expect(screen.getByTestId("availability-c-join").textContent).toBe("joining the platform");
    expect(within(statusOf("c-join")).queryByRole("button")).toBeNull();
    expect(within(statusOf("c-old")).queryByRole("button")).toBeNull();
    expect(screen.getByTestId("availability-c-legacy").textContent).toBe("available");
    expect(within(statusOf("c-legacy")).queryByRole("button")).toBeNull();
    // The hosting and its place; one the hierarchy does not list is said so.
    const open = screen.getByText("c-open").closest("tr") as HTMLElement;
    expect(within(open).getByText("europe / eu-west")).toBeTruthy();
    expect(screen.getByTestId("unplaced-c-closed").textContent).toMatch(/^not in the hierarchy/);
    expect(screen.queryByTestId("unplaced-c-legacy")).toBeNull();
    expect(within(screen.getByText("c-legacy").closest("tr") as HTMLElement).getByText("default (none set)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit the hierarchy" }).getAttribute("href")).toBe("/config?section=hostings");
  });

  it("[OVAV2] without cores:write, or with the cores locked read-only, no switch", async () => {
    const rows = [core("c-open", { closed: false, closedInFiles: false, joined: true, hierarchy: false })];
    renderModulePage(<Overview />, { mock: coresMock(rows), permissions: ["cores:read"] });
    await screen.findByTestId("availability-c-open");
    expect(screen.queryByRole("button", { name: /to new accounts/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit the hierarchy" })).toBeNull();
  });

  it("[OVAV2b] the operator's lockdown of the cores: no switch", async () => {
    const rows = [core("c-open", { closed: false, closedInFiles: false, joined: true, hierarchy: false })];
    renderModulePage(<Overview />, { mock: coresMock(rows), permissions: ["cores:read", "cores:write", "cores:availability"], context: { lockdown: { cores: "readonly" } } });
    await screen.findByTestId("availability-c-open");
    expect(screen.queryByRole("button", { name: /to new accounts/ })).toBeNull();
  });

  it("[OVAV2c] without cores:availability, or with it refused by the operator (gitops), no switch; the workers' restart stays offered", async () => {
    const rows = [core("c-open", { closed: false, closedInFiles: false, joined: true, hierarchy: false })];
    renderModulePage(<Overview />, { mock: coresMock(rows), permissions: ["cores:read", "cores:write"] });
    await screen.findByTestId("availability-c-open");
    expect(screen.queryByRole("button", { name: /to new accounts/ })).toBeNull();
    cleanup();
    renderModulePage(<Overview />, {
      mock: coresMock(rows),
      permissions: ["cores:read", "cores:write", "cores:availability"],
      context: { refusedPermissions: ["cores:availability"] },
    });
    await screen.findByTestId("availability-c-open");
    expect(screen.queryByRole("button", { name: /to new accounts/ })).toBeNull();
    cleanup();
    renderModulePage(<RestartBanner pending={["core-a"]} hostPending={[]} onDone={() => undefined} />, {
      mock: coresMock(rows),
      permissions: ["cores:read", "cores:write"],
      context: { refusedPermissions: ["cores:availability"] },
    });
    expect(screen.getByRole("button", { name: "Restart the workers of 1 core..." })).toBeTruthy();
  });

  it("[OVAV3] a core is closed, then reopened, each confirmed; who closed it and when is shown", async () => {
    const h = renderModulePage(<Overview />, { mock: overviewMock, permissions: ["cores:read", "cores:write", "cores:availability"], cores: CORES, state: overviewState() });
    fireEvent.click(await screen.findByRole("button", { name: "Close to new accounts: core-b" }));
    const dialog = await screen.findByRole("dialog", { name: "Close core-b to new accounts?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close to new accounts" }));
    expect(await screen.findByText("core-b is closed to new accounts.")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("availability-core-b").textContent).toBe("closed by an administrator"));
    expect(within(statusOf("core-b")).getByText(/^by id-owner, /)).toBeTruthy();
    expect((h.state as unknown as OverviewMockState).closed["core-b"].by).toBe("id-owner");
    expect(h.calls).toContain("admin PUT admin/cores/core-b/availability");
    fireEvent.click(within(statusOf("core-b")).getByRole("button", { name: "Reopen to new accounts: core-b" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Reopen core-b to new accounts?" })).getByRole("button", { name: "Reopen" }));
    expect(await screen.findByText("core-b takes new accounts again.")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("availability-core-b").textContent).toBe("open"));
    expect((h.state as unknown as OverviewMockState).closed["core-b"]).toBeUndefined();
  });

  it("[OVAV4] the core's refusals are said in words (closed in its files, not joined)", async () => {
    const rows = [core("c-x", { available: false, closed: true, closedInFiles: false, joined: true, hierarchy: false })];
    let refusal = new ApiError(409, "core-closed-in-files", "files");
    const mock = defineMock({
      admin: [
        { method: "GET", path: "admin/cores", permission: "cores:read", handle: () => ({ cores: rows }) },
        {
          method: "PUT",
          path: "admin/cores/:coreId/availability",
          permission: "cores:write",
          stepUp: true,
          handle: () => {
            throw refusal;
          },
        },
      ],
    });
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "cores:write", "cores:availability"] });
    const reopen = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Reopen to new accounts: c-x" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Reopen c-x to new accounts?" })).getByRole("button", { name: "Reopen" }));
    };
    await reopen();
    expect(await screen.findByText(/Refused: this core is closed in its own files \(core\.available: false\)/)).toBeTruthy();
    refusal = new ApiError(409, "core-not-joined", "join");
    await reopen();
    expect(await screen.findByText("Refused: this core did not join yet; its join acknowledgement opens it.")).toBeTruthy();
  });

  it("[OVAV5] the mock refuses as the core: opening a core closed in its files or not joined (before the second factor); a recent second factor to act", async () => {
    const h = renderModulePage(<Overview />, {
      mock: overviewMock,
      permissions: ["cores:read", "cores:write", "cores:availability"],
      cores: CORES,
      stepUpFresh: () => false,
      state: overviewState((s) => {
        s.closedInFiles = ["core-a"];
        s.notJoined = ["core-b"];
      }),
    });
    await screen.findByTestId("availability-core-a");
    const put = (id: string, available: boolean) => h.call("admin", `admin/cores/${id}/availability`, { method: "PUT", body: JSON.stringify({ available }) });
    await expect(put("core-a", true)).rejects.toMatchObject({ status: 409, id: "core-closed-in-files" });
    await expect(put("core-b", true)).rejects.toMatchObject({ status: 409, id: "core-not-joined" });
    await expect(put("core-a", false)).rejects.toMatchObject({ status: 403, data: { stepUp: true } });
    await expect(put("core-x", false)).rejects.toMatchObject({ status: 404 });
  });

  it("[OVAV6] in the shell: closing a core asks the administrator to confirm the sign-in, then goes through", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/overview"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByTestId("availability-core-b")).textContent).toBe("open");
    expect(within(screen.getByText("core-b").closest("tr") as HTMLElement).getByText("europe / eu-west")).toBeTruthy();
    api.expireStepUp();
    fireEvent.click(screen.getByRole("button", { name: "Close to new accounts: core-b" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Close core-b to new accounts?" })).getByRole("button", { name: "Close to new accounts" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText(/Password/), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("core-b is closed to new accounts.")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("availability-core-b").textContent).toBe("closed by an administrator"));
  });

  it("[OVAV8] the mock, as the core, refuses the act without cores:availability (403 naming it), said in words; the answer's warnings are shown", async () => {
    const h = renderModulePage(<Overview />, { mock: overviewMock, permissions: ["cores:read", "cores:write"], cores: CORES, state: overviewState() });
    await screen.findByTestId("availability-core-a");
    await expect(h.call("admin", "admin/cores/core-a/availability", { method: "PUT", body: JSON.stringify({ available: false }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "cores:availability" },
    });
    cleanup();
    const rows = [core("c-x", { closed: false, closedInFiles: false, joined: true, hierarchy: false })];
    let answer: () => unknown = () => {
      throw new ApiError(403, "forbidden", "x", { permission: "cores:availability" });
    };
    const mock = defineMock({
      admin: [
        { method: "GET", path: "admin/cores", permission: "cores:read", handle: () => ({ cores: rows }) },
        { method: "PUT", path: "admin/cores/:coreId/availability", permission: "cores:write", stepUp: true, handle: () => answer() },
      ],
    });
    renderModulePage(<Overview />, { mock, permissions: ["cores:read", "cores:write", "cores:availability"] });
    const close = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Close to new accounts: c-x" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Close c-x to new accounts?" })).getByRole("button", { name: "Close to new accounts" }));
    };
    await close();
    expect(await screen.findByText(/also needs the permission cores:availability/)).toBeTruthy();
    answer = () => ({ core: { id: "c-x", available: false, closed: true, closedInFiles: false, joined: true }, warnings: ["every core of hosting eu-1 is closed"] });
    await close();
    expect((await screen.findByTestId("availability-warning")).textContent).toBe("Note: every core of hosting eu-1 is closed");
  });

  it("[OVAV7] the states and acts, and the answer read back", () => {
    expect(availabilityState({ available: true })).toBe("legacy-open");
    expect(availabilityState({ available: false })).toBe("legacy-closed");
    expect(availabilityState({ available: true, closed: false, joined: true, closedInFiles: false })).toBe("open");
    expect(availabilityState({ available: false, closed: true, joined: true, closedInFiles: true })).toBe("closedInFiles");
    expect(availabilityState({ available: false, closed: true, joined: false })).toBe("joining");
    expect(availabilityAct("open")).toBe("close");
    expect(availabilityAct("closed")).toBe("open");
    expect(availabilityAct("closedInFiles")).toBeNull();
    expect(availabilityAnswer({ core: { id: "a", available: false, closed: true, closedAt: 5, closedBy: "u", closedInFiles: false, joined: true } })).toEqual({
      available: false,
      closed: true,
      closedAt: 5,
      closedBy: "u",
      closedInFiles: false,
      joined: true,
    });
    expect(availabilityAnswer({ core: { available: "no" } })).toBeNull();
  });
});

/** The overview's mock and the configuration's (the rows of a core), on one state, as the mock platform answers them. */
const withRows = defineMock({
  admin: [...(overviewMock.admin ?? []), ...(configMock.admin ?? [])],
  seed: () => ({ ...overviewMock.seed?.(), ...configMock.seed?.() }),
});
const MOVER = ["cores:read", "config:read", "config:security", "coreConfig:write"];
const ROWS_CONTEXT = { capabilities: ["cores", "config", "coreConfig"] };

function rowsState(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = withRows.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

const hostingOf = (id: string) => (screen.getByText(id, { selector: "td" }).closest("tr") as HTMLElement).children[1] as HTMLElement;

describe("[OVHS] cores: the hosting of a core, a row of that core", () => {
  it("[OVHS1] the owner moves a core to another hosting of the hierarchy: the core's dry run, a confirmation, then the row written through that core", async () => {
    const h = renderModulePage(<Overview />, { mock: withRows, permissions: MOVER, cores: CORES, context: ROWS_CONTEXT, state: rowsState() });
    expect(await screen.findByText(/Change hosting writes a row of that core in the platform store/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-b" });
    const select = (await within(form).findByRole("combobox", { name: "New hosting of core-b" })) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["eu-1", "eu-2"]);
    expect(select.value).toBe("eu-2");
    expect(within(form).getByText(/Set in this core's files\./)).toBeTruthy();
    fireEvent.change(select, { target: { value: "eu-1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Move core-b to the hosting eu-1?" });
    // The dry run went to core-b, nothing written yet.
    expect(h.calls).toContain("admin PUT admin/core-config/core-b/core.hosting @core-b");
    expect((h.state as unknown as ConfigMockState).coreRows["core-b"]).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move it" }));
    expect(await screen.findByText(/^core-b is now under the hosting eu-1\./)).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).coreRows["core-b"]["core.hosting"].value).toBe("eu-1");
    expect((h.state as unknown as ConfigMockState).coreRows["core-a"]).toBeUndefined();
  });

  it("[OVHS2] without config:security, coreConfig:write or a core offering per-core rows, no change: the hosting is said to be in the files or a row", async () => {
    for (const opts of [
      { permissions: ["cores:read", "config:read", "coreConfig:write"], context: ROWS_CONTEXT },
      { permissions: ["cores:read", "config:read", "config:security"], context: ROWS_CONTEXT },
      { permissions: MOVER, context: { capabilities: ["cores", "config"] } },
    ]) {
      renderModulePage(<Overview />, { mock: withRows, cores: CORES, state: rowsState(), ...opts });
      expect(await screen.findByText(/A core's hosting \(core.hosting\) is set in its own files, or by a row of that core/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Change hosting of/ })).toBeNull();
      cleanup();
    }
  });

  it("[OVHS3] the core's refusal of a hosting its hierarchy does not list is said in words, with the hostings it knows", async () => {
    // core-b's own files declare a hierarchy with eu-1 only; the page offers the hostings core-a reads.
    const cores = [CORES[0], { ...CORES[1], hosting: "eu-1" }];
    const h = renderModulePage(<Overview />, {
      mock: withRows,
      permissions: MOVER,
      cores,
      context: ROWS_CONTEXT,
      state: rowsState((s) => {
        s.localByCore["core-b"] = { hostings: { regions: { europe: { zones: { "eu-west": { hostings: { "eu-1": {} } } } } } } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-b" });
    fireEvent.change(await within(form).findByRole("combobox"), { target: { value: "eu-2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Refused by core-b: this is not a hosting of the hierarchy. Name one of eu-1, or first list it under Hostings.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /Move core-b/ })).toBeNull();
    expect((h.state as unknown as ConfigMockState).coreRows["core-b"]).toBeUndefined();
  });

  it("[OVHS3b] a hosting the hierarchy does not list is shown first; the hosting a core already reads is not saved again as a row", async () => {
    const cores = [CORES[0], { ...CORES[1], hosting: "eu-9" }];
    renderModulePage(<Overview />, { mock: withRows, permissions: MOVER, cores, context: ROWS_CONTEXT, state: rowsState() });
    expect(within(await waitFor(() => hostingOf("core-b"))).getByText(/^not in the hierarchy/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-b" });
    const select = (await within(form).findByRole("combobox")) as HTMLSelectElement;
    // Its current hosting is listed first, so that the form does not change it silently.
    expect([...select.options].map((o) => o.value)).toEqual(["eu-9", "eu-1", "eu-2"]);
    expect(within(form).getByText(/^eu-9 is the hosting of its files already/)).toBeTruthy();
    expect((within(form).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: "eu-1" } });
    expect((within(form).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("[OVHS6] each core's own lockdown: the current core's lockdown of coreConfig locks its own hosting, not another core's", async () => {
    renderModulePage(<Overview />, {
      mock: withRows,
      permissions: MOVER,
      cores: CORES,
      readOnly: true,
      context: { ...ROWS_CONTEXT, lockdown: { coreConfig: "readonly" } },
      state: rowsState(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-a" }));
    const a = await screen.findByRole("form", { name: "Hosting of core-a" });
    expect(await within(a).findByText("The operator of core-a refuses this change there (its lockdown).")).toBeTruthy();
    expect(within(a).queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(within(a).getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const b = await screen.findByRole("form", { name: "Hosting of core-b" });
    expect(await within(b).findByRole("combobox")).toBeTruthy();
    expect(within(b).getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("[OVHS7] a revision moved meanwhile: said in the form, the core read again, a second Save goes through", async () => {
    let moved = true;
    const mock = defineMock({
      admin: (withRows.admin ?? []).map((r) =>
        r.method === "PUT" && r.path === "admin/core-config/:coreId/:key"
          ? {
              ...r,
              handle: (call: Parameters<typeof r.handle>[0]) => {
                if (moved && (call.body as { validateOnly?: unknown }).validateOnly !== true) {
                  moved = false;
                  throw new ApiError(409, "platform-config-rev-moved", "moved", { rev: 9 });
                }
                return r.handle(call);
              },
            }
          : r,
      ),
      seed: withRows.seed,
    });
    const h = renderModulePage(<Overview />, { mock, permissions: MOVER, cores: CORES, context: ROWS_CONTEXT, state: rowsState() });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-b" });
    fireEvent.change(await within(form).findByRole("combobox"), { target: { value: "eu-1" } });
    const save = async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Move core-b to the hosting eu-1?" })).getByRole("button", { name: "Move it" }));
    };
    await save();
    expect(
      await within(form).findByText("The platform configuration changed since the form was opened: the core was read again; check the hosting and save again."),
    ).toBeTruthy();
    await waitFor(() => expect(h.calls.filter((c) => c === "admin GET admin/core-config/core-b @core-b")).toHaveLength(2));
    expect(((await within(form).findByRole("combobox")) as HTMLSelectElement).value).toBe("eu-1");
    await save();
    expect(await screen.findByText(/^core-b is now under the hosting eu-1\./)).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).coreRows["core-b"]["core.hosting"].value).toBe("eu-1");
  });

  it("[OVHS4] a hosting set by a row goes back to the core's files; the core's scope refusal and the step-up are said in words", async () => {
    const h = renderModulePage(<Overview />, {
      mock: withRows,
      permissions: MOVER,
      cores: CORES,
      context: ROWS_CONTEXT,
      state: rowsState((s) => {
        s.coreRows["core-a"] = { "core.hosting": { value: "eu-2", updatedAt: 1, updatedBy: { kind: "session", userId: "id-owner", coreId: "core-a" } } };
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-a" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-a" });
    expect(await within(form).findByText(/Set by a row of this core in the platform store\./)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Remove the stored value" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored hosting of core-a?" })).getByRole("button", { name: "Remove the stored value" }));
    expect(await screen.findByText("core-a reads its hosting from its files again.")).toBeTruthy();
    expect((h.state as unknown as ConfigMockState).coreRows["core-a"]["core.hosting"]).toBeUndefined();
    cleanup();
    // The portal context says config:security, the core refuses it (a grant scoped to the core): said in words.
    const scoped = defineMock({
      admin: [
        ...(withRows.admin ?? []).filter((r) => !(r.method === "PUT" && r.path === "admin/core-config/:coreId/:key")),
        {
          method: "PUT",
          path: "admin/core-config/:coreId/:key",
          permission: "coreConfig:write",
          handle: () => {
            throw new ApiError(403, "forbidden", "scope", { permission: "config:security" });
          },
        },
      ],
      seed: withRows.seed,
    });
    renderModulePage(<Overview />, { mock: scoped, permissions: MOVER, cores: CORES, context: ROWS_CONTEXT, state: rowsState() });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form2 = await screen.findByRole("form", { name: "Hosting of core-b" });
    fireEvent.change(await within(form2).findByRole("combobox"), { target: { value: "eu-1" } });
    fireEvent.click(within(form2).getByRole("button", { name: "Save" }));
    expect(
      await within(form2).findByText("Refused: a core's hosting decides which scoped grants cover it, so a change needs config:security from a role granted at scope platform."),
    ).toBeTruthy();
    cleanup();
    // Without a recent second factor (the shell's prompt was cancelled or not given).
    renderModulePage(<Overview />, { mock: withRows, permissions: MOVER, cores: CORES, context: ROWS_CONTEXT, state: rowsState(), stepUpFresh: () => false });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form3 = await screen.findByRole("form", { name: "Hosting of core-b" });
    fireEvent.change(await within(form3).findByRole("combobox"), { target: { value: "eu-1" } });
    fireEvent.click(within(form3).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Move core-b to the hosting eu-1?" })).getByRole("button", { name: "Move it" }));
    expect(await within(form3).findByText("This change needs a recent second factor: confirm your sign-in, then try again.")).toBeTruthy();
  });

  it("[OVHS7] moving a core says how to move it back (a change of one core is not in History of changes)", async () => {
    renderModulePage(<Overview />, { mock: withRows, permissions: MOVER, cores: CORES, context: ROWS_CONTEXT, state: rowsState() });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    const form = await screen.findByRole("form", { name: "Hosting of core-b" });
    fireEvent.change(await within(form).findByRole("combobox"), { target: { value: "eu-1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Move core-b to the hosting eu-1?" });
    expect(within(dialog).getByText("Undo: move core-b back to eu-2 here (a change of one core is not listed under History of changes).")).toBeTruthy();
  });

  it("[OVHS5] a core of an earlier release keeps its hosting in its files: said so, no form", async () => {
    renderModulePage(<Overview />, {
      mock: withRows,
      permissions: MOVER,
      cores: CORES,
      context: ROWS_CONTEXT,
      state: rowsState((s) => {
        s.earlierRelease = ["core-b"];
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    // The core list says no release: both causes are said.
    expect(
      await screen.findByText("core-b keeps its hosting in its files here: an earlier release, or your roles do not reach this core (the core list does not say its release)."),
    ).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Hosting of core-b" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Change hosting of core-b" })).toBeTruthy();
  });

  it("[OVHS6] the core list names the releases: an earlier release is named, not the roles", async () => {
    renderModulePage(<Overview />, {
      mock: withRows,
      permissions: MOVER,
      cores: [{ ...CORES[0], release: "2.0.0-rc.112" }, { ...CORES[1], release: "2.0.0-rc.98" }],
      context: ROWS_CONTEXT,
      state: rowsState((s) => {
        s.earlierRelease = ["core-b"];
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change hosting of core-b" }));
    expect(await screen.findByText(/^core-b keeps its hosting in its files here: it runs 2\.0\.0-rc\.98/)).toBeTruthy();
    expect(screen.queryByText(/your roles/)).toBeNull();
  });
});
