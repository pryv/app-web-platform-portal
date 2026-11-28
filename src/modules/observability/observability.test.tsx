import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { renderModulePage } from "../config/testHarness";
import { changeOf, endpointProblem, parseView } from "./api";
import observabilityMock, { seedObservability, type ObservabilityMockState } from "./mock";
import ObservabilityPage from "./ObservabilityPage";

const ALL = ["observability:read", "observability:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ObservabilityMockState;

function row(name: string): HTMLElement {
  const cell = screen.getAllByRole("cell").find((c) => c.textContent === name);
  if (cell == null) throw new Error(`no row ${name}`);
  return cell.closest("tr") as HTMLElement;
}

describe("[PCOB] observability", () => {
  it("[PCOB1] shows each setting with where it comes from, the headers as set only, the restart notice and this core's status", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    await screen.findByRole("table");
    expect(within(row("Endpoint (OTLP)")).getByText("https://otel.mock.test:4318")).toBeTruthy();
    expect(within(row("Endpoint (OTLP)")).getByText("Platform store")).toBeTruthy();
    expect(within(row("Log level")).getByText("This core's files")).toBeTruthy();
    expect(within(row("OTLP headers")).getByText("Set")).toBeTruthy();
    expect(within(row("Reporting interval")).getByText("Default (300 seconds)")).toBeTruthy();
    expect(screen.getByText(/applies when each core restarts/)).toBeTruthy();
    const status = await screen.findByRole("region", { name: "Status of core core-a" });
    expect(await within(status).findByText("1.4.0")).toBeTruthy();
    expect(await within(status).findByText(/0 since .*, all processes of the core/)).toBeTruthy();
  });

  it("[PCOB2] a change is confirmed with each value before and after, and only the changed fields are sent", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: "Lab platform" } });
    fireEvent.change(within(form).getByLabelText(/Reporting interval/), { target: { value: "600" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the telemetry settings?" });
    expect(within(dialog).getByText("App name: Mock Platform -> Lab platform")).toBeTruthy();
    expect(within(dialog).getByText("Reporting interval: Default (300 seconds) -> 600 seconds")).toBeTruthy();
    expect(within(dialog).queryByText(/decides where every core sends/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(stateOf(h).stored).toEqual({ ...seedObservability().stored, appName: "Lab platform", flushIntervalSeconds: 600 });
    expect(stateOf(h).headers).toBe("db");
  });

  it("[PCOB3] a new endpoint while headers are stored: the refusal is explained, and the headers are removed only after a confirmation", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://collector.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the telemetry settings?" });
    expect(within(dialog).getByText(/decides where every core sends its telemetry/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/OTLP headers are stored for the current endpoint/)).toBeTruthy();
    expect(stateOf(h).stored.endpoint).toBe("https://otel.mock.test:4318");
    fireEvent.click(screen.getByRole("button", { name: "Remove the stored headers and change the endpoint" }));
    const clear = await screen.findByRole("dialog", { name: "Remove the stored OTLP headers?" });
    fireEvent.click(within(clear).getByRole("button", { name: "Remove them and change the endpoint" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(stateOf(h).stored.endpoint).toBe("https://collector.example.org");
    expect(stateOf(h).headers).toBeNull();
    await waitFor(() => expect(within(row("OTLP headers")).getByText("Not set")).toBeTruthy());
  });

  it("[PCOB4] headers set in this core's files: a new stored endpoint is refused and the page points to the files", async () => {
    const state = { ...seedObservability(), headers: "local" as const } as unknown as Record<string, unknown>;
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL, state });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://collector.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/This core's configuration files set the OTLP headers but not the endpoint/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove the stored headers and change the endpoint" })).toBeNull();
  });

  it("[PCOB5] a stored value is removed after a confirmation; form values the core refuses are caught first", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of App name" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of App name?" })).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect("appName" in stateOf(h).stored).toBe(false);
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://user:secret@otel.example.com" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/No user name or password in the URL/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(1);
  });

  it("[PCOB6] without observability:write, or locked read-only: no form and no removal", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ["observability:read"] });
    expect(await screen.findByText(/not change them \(observability:write/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("[PCOB7] the change form helpers: only changed fields, emptied values removed, endpoint checks", () => {
    const view = parseView({
      observability: { enabled: true, endpoint: "https://a.test", flushIntervalSeconds: 120, appName: "x", logLevel: "info", headersSet: false, origins: {}, appliesAt: "restart" },
    });
    expect(changeOf(view, { enabled: true, endpoint: "", flushIntervalSeconds: "", appName: "x", logLevel: "info" })).toEqual({
      change: { endpoint: null, flushIntervalSeconds: null },
      problem: null,
    });
    expect(changeOf(view, { enabled: false, endpoint: "https://a.test", flushIntervalSeconds: "30", appName: "", logLevel: "info" }).problem).toEqual({
      field: "flushIntervalSeconds",
      key: "form.intervalInvalid",
    });
    expect(endpointProblem("https://otel.example.com:4318")).toBeNull();
    expect(endpointProblem("https://otel.example.com/?k=v")).toBe("form.endpointQuery");
    expect(endpointProblem("ftp://otel.example.com")).toBe("form.endpointInvalid");
  });

  it("[PCOB8] in the portal: a change asks for a recent second factor, then runs once", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/observability"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const form = await screen.findByRole("form", { name: "Change the settings" });
    api.expireStepUp();
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: "Lab platform" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the telemetry settings?" })).getByRole("button", { name: "Save" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(api.calls).toContain("stepUpAdminSession");
    await waitFor(() => expect(within(row("App name")).getByText("Lab platform")).toBeTruthy());
  });
});
