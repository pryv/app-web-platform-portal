import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { defineMock } from "../../contract/mock";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi, type MockScenario } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { SERVER_PERMISSIONS } from "../../shell/serverNames";
import { ShellProvider } from "../../shell/ShellProvider";
import { renderModulePage } from "../config/testHarness";
import { isUnknownExtId } from "./api";
import ExtIdNsPage from "./ExtIdNsPage";
import extIdMock, { type ExtIdNsMockState } from "./mock";

const ALL = ["extId:read", "extId:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ExtIdNsMockState;

function renderShell(scenario: Partial<MockScenario> = {}) {
  const api = new MockPortalApi({ mfa: [], ...scenario });
  render(
    <MemoryRouter initialEntries={["/ext-id-ns"]}>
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

async function release(form: HTMLElement) {
  fireEvent.change(within(form).getByLabelText("Namespace"), { target: { value: "school" } });
  fireEvent.change(within(form).getByLabelText(/^Blinded value/), { target: { value: "blind-1" } });
  fireEvent.change(within(form).getByLabelText(/^Reason/), { target: { value: "claimed by mistake" } });
  fireEvent.click(within(form).getByRole("button", { name: "Release the id" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release the id" }));
}

describe("[PBXN] external id namespaces", () => {
  it("[PBXN1] creates a namespace after a confirmation; a malformed name is refused before any call", async () => {
    const h = renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Add a namespace" }));
    const form = await screen.findByRole("form", { name: "New namespace" });
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "Bad Name" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/The name is 2 to 63 lowercase letters/)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "insurance" } });
    fireEvent.change(within(form).getByLabelText(/^Label/), { target: { value: "Insurance number" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Create the namespace insurance?" })).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("insurance created.")).toBeTruthy();
    expect(stateOf(h).namespaces.find((n) => n.namespace === "insurance")?.label).toBe("Insurance number");
  });

  it("[PBXN2] changes the default mode of a namespace", async () => {
    const h = renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ALL });
    expect(await screen.findByText("2023-11-14 22:13 UTC")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Edit clinic-a" }));
    const form = await screen.findByRole("form", { name: "Namespace clinic-a" });
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "forced" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Change" }));
    expect(await screen.findByText("clinic-a changed.")).toBeTruthy();
    expect(stateOf(h).namespaces.find((n) => n.namespace === "clinic-a")?.defaultMode).toBe("forced");
  });

  it("[PBXN3] a namespace still in use: the deletion asks again, typed, before forcing it", async () => {
    const h = renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Delete national-id" }));
    const first = await screen.findByRole("dialog", { name: "Delete the namespace national-id?" });
    fireEvent.change(within(first).getByLabelText("Type national-id to confirm"), { target: { value: "national-id" } });
    fireEvent.click(within(first).getByRole("button", { name: "Delete" }));
    const force = await screen.findByRole("dialog", { name: "Accounts still hold ids of national-id" });
    const button = within(force).getByRole("button", { name: "Delete anyway" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(within(force).getByLabelText("Type national-id to confirm"), { target: { value: "national-id" } });
    fireEvent.click(button);
    expect(await screen.findByText("national-id deleted.")).toBeTruthy();
    expect(h.calls).toContain("admin DELETE admin/ext-id-ns/national-id");
    expect(stateOf(h).namespaces.map((n) => n.namespace)).toEqual(["clinic-a"]);
  });

  it("[PBXN4] cancelling the forced deletion keeps the namespace", async () => {
    const h = renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Delete national-id" }));
    const first = await screen.findByRole("dialog");
    fireEvent.change(within(first).getByLabelText("Type national-id to confirm"), { target: { value: "national-id" } });
    fireEvent.click(within(first).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Accounts still hold ids of national-id" })).getByRole("button", { name: "Cancel" }));
    expect(stateOf(h).namespaces).toHaveLength(2);
  });

  it("[PBXN6] a deletion says what happens to accounts already linked, is typed, and cannot be undone", async () => {
    const h = renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Delete clinic-a" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the namespace clinic-a?" });
    expect(within(dialog).getByText(/^Accounts already linked: when accounts still hold ids of this namespace, the core keeps it/)).toBeTruthy();
    expect(within(dialog).getByText("This cannot be undone.")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Type clinic-a to confirm"), { target: { value: "clinic-a" } });
    fireEvent.click(confirm);
    expect(await screen.findByText("clinic-a deleted.")).toBeTruthy();
    expect(stateOf(h).namespaces.map((n) => n.namespace)).toEqual(["national-id"]);
  });

  it("[PBXN5] without extId:write the namespaces are read-only", async () => {
    renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ["extId:read"] });
    expect((await screen.findAllByText("Read-only")).length).toBe(2);
    expect(screen.queryByRole("button", { name: "Add a namespace" })).toBeNull();
  });

  it("[PBXN7] the list not read because the core does not answer: said as such, and tried again on request", async () => {
    let down = true;
    const mock = defineMock({
      ...extIdMock,
      admin: (extIdMock.admin ?? []).map((r) =>
        r.method === "GET" && r.path === "admin/ext-id-ns"
          ? {
              ...r,
              handle: (call) => {
                if (down) throw new ApiError(0, "unreachable", "Failed to fetch");
                return r.handle(call);
              },
            }
          : r,
      ),
    });
    renderModulePage(<ExtIdNsPage />, { mock, permissions: ALL });
    expect(await screen.findByText(/^Could not reach core-a/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a namespace" })).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Add a namespace" })).toBeTruthy();
  });

  it("[PBXN8] external id release: on this page, sent on past the cores that redirect, to the one holding it", async () => {
    const api = renderShell();
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Release an external id" })).closest("form") as HTMLElement;
    await release(form);
    expect(await within(form).findByText(/Released on core core-b/)).toBeTruthy();
    expect(api.calls.filter((c) => c.endsWith("admin/ext-id/release"))).toEqual(["admin core-a admin/ext-id/release", "admin core-b admin/ext-id/release"]);
    fireEvent.click(within(form).getByRole("button", { name: "Release the id" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/This cannot be undone\.$/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Release the id" }));
    expect(await within(form).findByText(/No account holds this id/)).toBeTruthy();
  });

  it("[PBXN9] external id release: a core whose admin gate refuses is said to need a local grant, not 'not held'", async () => {
    const all = SERVER_PERMISSIONS.filter((p) => p !== "extId:release");
    const api = renderShell({ permissions: { owner: { "core-a": [...SERVER_PERMISSIONS], "core-b": [...all] } } });
    await signIn();
    const form = (await screen.findByRole("heading", { name: "Release an external id" })).closest("form") as HTMLElement;
    await release(form);
    expect(await within(form).findByText(/your grants do not allow it on core core-b/)).toBeTruthy();
    expect(within(form).queryByText(/No account holds this id/)).toBeNull();
    expect(api.calls.filter((c) => c.endsWith("admin/ext-id/release"))).toEqual(["admin core-a admin/ext-id/release", "admin core-b admin/ext-id/release"]);
  });

  it("[PBXN10] the release method's own 'unknown id' is told apart from an admin gate's 404", () => {
    expect(isUnknownExtId(new ApiError(404, "unknown-resource", "Unknown resource", { id: "unknown-external-id" }))).toBe(true);
    expect(isUnknownExtId(new ApiError(404, "unknown-resource", "Unknown external id"))).toBe(true);
    expect(isUnknownExtId(new ApiError(404, "unknown-resource", "Unknown resource"))).toBe(false);
  });
});
