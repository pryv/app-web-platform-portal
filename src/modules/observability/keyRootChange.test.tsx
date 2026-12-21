import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../contract";
import { renderModulePage } from "../config/testHarness";
import { refusalOf } from "./api";
import observabilityMock, { seedObservability, type ObservabilityMockState } from "./mock";
import ObservabilityPage from "./ObservabilityPage";

const OWNER = ["observability:read", "observability:write", "config:security"];
const HEADERS_PUT = "admin PUT admin/observability/headers";
const VALUE = "PBKR-canary-header-1b7";

function headersRow(): HTMLElement {
  const cell = screen.getAllByRole("cell").find((c) => c.textContent === "OTLP headers");
  return cell?.closest("tr") as HTMLElement;
}

describe("[PBKR] the telemetry headers during a declared change of the key root", () => {
  it("[PBKR2] refused with the core's reason; the owner confirms, the headers are sent again with force and the warning said", async () => {
    const state = seedObservability();
    state.keyRootChangeDeclared = true;
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, state: state as unknown as Record<string, unknown> });
    await screen.findByRole("table");
    fireEvent.click(within(headersRow()).getByRole("button", { name: "Replace headers" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the OTLP headers" });
    fireEvent.change(within(dialog).getByLabelText("Name of header 1"), { target: { value: "Authorization" } });
    fireEvent.change(within(dialog).getByLabelText("Value of header 1"), { target: { value: VALUE } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace them" }));
    let confirmBox = await screen.findByRole("dialog", { name: "Set the OTLP headers during the change of the key root?" });
    expect(within(confirmBox).getByTestId("key-root-change").textContent).toContain("A change of the key root is declared");
    fireEvent.click(within(confirmBox).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(within(dialog).getByTestId("headers-error").textContent).toMatch(/^Refused: A change of the key root is declared/));
    expect((h.state as unknown as ObservabilityMockState).headersRow?.fingerprint).toBe("4c5d6e7f");
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace them" }));
    confirmBox = await screen.findByRole("dialog", { name: "Set the OTLP headers during the change of the key root?" });
    fireEvent.click(within(confirmBox).getByRole("button", { name: "Set them anyway" }));
    const done = await screen.findByTestId("headers-done");
    expect(within(done).getByTestId("headers-warning").textContent).toContain("written during a declared change of the key root (forced)");
    expect(h.onceCalls.filter((c) => c === HEADERS_PUT)).toHaveLength(3);
    expect((h.state as unknown as ObservabilityMockState).headersRow?.fingerprint).not.toBe("4c5d6e7f");
    expect(document.body.innerHTML).not.toContain(VALUE);
    expect(JSON.stringify(h.state)).not.toContain(VALUE);
  });

  it("[PBKR6] an administrator who is not the owner gets no headers dialog, so is never offered to write them anyway", async () => {
    const state = seedObservability();
    state.keyRootChangeDeclared = true;
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ["observability:read", "observability:write"], state: state as unknown as Record<string, unknown> });
    await screen.findByRole("table");
    expect(within(headersRow()).queryByRole("button", { name: "Replace headers" })).toBeNull();
    expect(within(headersRow()).getByText("Set by the owner (config:security)")).toBeTruthy();
  });

  it("[PBKR4] the refusal is read by its id", () => {
    expect(refusalOf(new ApiError(409, "platform-config-key-root-change-declared", "declared"))).toEqual({ kind: "key-root-change", message: "declared" });
  });
});
