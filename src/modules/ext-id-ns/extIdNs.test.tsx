import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderModulePage } from "../config/testHarness";
import ExtIdNsPage from "./ExtIdNsPage";
import extIdMock, { type ExtIdNsMockState } from "./mock";

const ALL = ["extId:read", "extId:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ExtIdNsMockState;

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
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete the namespace national-id?" })).getByRole("button", { name: "Delete" }));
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
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Accounts still hold ids of national-id" })).getByRole("button", { name: "Cancel" }));
    expect(stateOf(h).namespaces).toHaveLength(2);
  });

  it("[PBXN5] without extId:write the namespaces are read-only", async () => {
    renderModulePage(<ExtIdNsPage />, { mock: extIdMock, permissions: ["extId:read"] });
    expect((await screen.findAllByText("Read-only")).length).toBe(2);
    expect(screen.queryByRole("button", { name: "Add a namespace" })).toBeNull();
  });
});
