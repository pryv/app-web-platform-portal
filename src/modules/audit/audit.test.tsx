import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import { subjectOf, type TrailEvent } from "./api";
import AuditPage from "./AuditPage";
import auditMock from "./mock";

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/audit"]}>
      <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  return api;
}

async function signIn(username = "owner") {
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

const region = (name: string) => screen.findByRole("region", { name });

describe("[AUDT] administration trail module", () => {
  it("[AUDT1] one trail per core, most recent first, with pages", async () => {
    const api = renderShell();
    await signIn();
    const a = await region("core-a");
    await waitFor(() => expect(within(a).getAllByRole("row")).toHaveLength(51));
    expect(within(a).getAllByText("id-owner (owner @ platform)").length).toBeGreaterThan(0);
    expect(within(a).getAllByText(/refused \(forbidden\)/).length).toBeGreaterThan(0);
    const b = await region("core-b");
    await waitFor(() => expect(within(b).getAllByRole("row")).toHaveLength(4));
    expect((within(b).getByRole("button", { name: "Older records" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(a).getByRole("button", { name: "Older records" }));
    await waitFor(() => expect(api.calls).toContain("admin core-a admin/audit?limit=50&skip=50"));
    await waitFor(() => expect(within(a).getAllByRole("row")).toHaveLength(51));
  });

  it("[AUDT2] search by account name: only for an administrator who may read accounts", async () => {
    renderShell({ permissions: { owner: { "core-a": ["cores:read", "audit:read"], "core-b": ["audit:read"] } } });
    await signIn();
    await region("core-a");
    expect(screen.queryByLabelText(/On the account named/)).toBeNull();
    expect(screen.getByLabelText(/^By/)).toBeTruthy();
  });

  it("[AUDT3] a stopped scan is continued earlier, without showing a record twice", async () => {
    const api = renderShell();
    await signIn();
    await region("core-a");
    fireEvent.change(screen.getByLabelText(/On the account named/), { target: { value: "Dave" } });
    fireEvent.change(screen.getByLabelText("Records per page"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const a = await region("core-a");
    expect(await within(a).findByText(/The search stopped before the page was full/)).toBeTruthy();
    expect(within(a).getAllByRole("row")).toHaveLength(3);
    expect(api.calls).toContain("admin core-a admin/audit?limit=25&skip=0&targetUsername=dave");
    fireEvent.click(within(a).getByRole("button", { name: "Continue earlier" }));
    await waitFor(() => expect(api.calls).toContain(`admin core-a admin/audit?limit=25&skip=0&toTime=${1_700_000_000 - 39 * 60}&targetUsername=dave`));
    await waitFor(() => expect(within(a).getAllByRole("row")).toHaveLength(2));
    expect(await within(await region("core-b")).findByText("No record matches.")).toBeTruthy();
  });

  it("[AUDT4] filters by act and by who acted reach every core", async () => {
    const api = renderShell();
    await signIn();
    await region("core-a");
    fireEvent.change(screen.getByLabelText(/^Act/), { target: { value: "system.roles.set" } });
    fireEvent.change(screen.getByLabelText(/^By/), { target: { value: "admin-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(api.calls).toEqual(
        expect.arrayContaining([
          "admin core-a admin/audit?limit=50&skip=0&methodId=system.roles.set&subject=admin-key",
          "admin core-b admin/audit?limit=50&skip=0&methodId=system.roles.set&subject=admin-key",
        ]),
      ),
    );
  });

  it("[AUDT6] a shortening of the erasure records' retention from a core's shell: the act, who ran it, the key and the values before and after", async () => {
    const record: TrailEvent = {
      id: "cli-1",
      time: 1_700_000_000,
      streamIds: ["access-platform-config-cli", "action-admin.cli.platformConfig.ledgerRetentionShortened"],
      content: {
        action: "admin.cli.platformConfig.ledgerRetentionShortened",
        source: { name: "platform-config-cli" },
        record: { subject: { via: "cli", osUser: "pryv" }, target: { key: "accountErasure.ledger.retentionDays" }, diff: { before: 3650, after: 1825 }, shortening: true },
      },
    };
    renderModulePage(<AuditPage />, { mock: auditMock, state: { trails: { "core-a": [record] } } });
    const row = (await screen.findByText("admin.cli.platformConfig.ledgerRetentionShortened")).closest("tr") as HTMLElement;
    expect(within(row).getByText("cli (pryv)")).toBeTruthy();
    expect(within(row).getByText("Shorten the erasure records' retention (shell)")).toBeTruthy();
    const chip = within(row).getByTestId("target-chip");
    expect(within(chip).getByText("key")).toBeTruthy();
    expect(within(chip).getByText("accountErasure.ledger.retentionDays")).toBeTruthy();
    expect(within(row).getByText("done")).toBeTruthy();
    expect(within(row).getByText("2023-11-14 22:13:20 UTC")).toBeTruthy();
    const details = JSON.parse(within(row).getByText(/"shortening": true/).textContent ?? "{}") as { source: unknown; record: Record<string, unknown> };
    expect(details.source).toEqual({ name: "platform-config-cli" });
    expect(details.record.diff).toEqual({ before: 3650, after: 1825 });
    expect(details.record.shortening).toBe(true);
    // A shell act whose OS user is not given shows the channel only.
    expect(subjectOf({ id: "x", time: 0, content: { record: { subject: { via: "cli" } } } })).toBe("cli");
  });

  it("[AUDT7] an act reads by its name with the method id under it, an unknown id as is; a refusal is a red badge; 'On' as chips", async () => {
    const records: TrailEvent[] = [
      { id: "r1", time: 1_700_000_100, content: { action: "system.deactivateMfa", id: "forbidden", record: { target: { userId: "id-bob", hashKeyId: "k1" } } } },
      { id: "r2", time: 1_700_000_000, content: { action: "system.somethingNew", record: { target: "core-b" } } },
    ];
    renderModulePage(<AuditPage />, { mock: auditMock, state: { trails: { "core-a": records } } });
    const refused = (await screen.findByText("Reset an account's second factor")).closest("tr") as HTMLElement;
    expect(within(refused).getByText("system.deactivateMfa")).toBeTruthy();
    expect(within(refused).getByText("refused (forbidden)").getAttribute("data-tone")).toBe("danger");
    expect(within(refused).getAllByTestId("target-chip").map((c) => c.textContent)).toEqual(["userIdid-bob", "hashKeyIdk1"]);
    const unknown = screen.getByText("system.somethingNew").closest("tr") as HTMLElement;
    expect(within(unknown).getByTestId("target-chip").textContent).toBe("core-b");
    // The "Act" filter offers the known method ids.
    const input = screen.getByLabelText(/^Act/) as HTMLInputElement;
    const list = document.getElementById(input.getAttribute("list") ?? "") as HTMLDataListElement;
    expect(Array.from(list.options).map((o) => o.value)).toContain("system.roles.set");
  });

  it("[AUDT8] a core that does not answer: said as such, and asked again on request", async () => {
    let down = true;
    const mock = defineMock({
      ...auditMock,
      admin: (auditMock.admin ?? []).map((r) => ({
        ...r,
        handle: (call: MockCall) => {
          if (down) throw new ApiError(0, "unreachable", "Failed to fetch");
          return r.handle(call);
        },
      })),
    });
    renderModulePage(<AuditPage />, { mock });
    expect(await screen.findByText(/^Could not reach core-a/)).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByRole("row").length).toBeGreaterThan(1));
  });

  it("[AUDT5] a core the roles do not reach says so", async () => {
    renderShell({ permissions: { owner: { "core-a": ["cores:read", "audit:read"], "core-b": [] } } });
    await signIn();
    expect(await within(await region("core-b")).findByText(/^No answer: it runs \S+, the newest listed: either this needs a later release, or your roles do not reach this core\.$/)).toBeTruthy();
  });
});
