import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { ApiError } from "../../contract";
import { defineMock } from "../../contract/mock";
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
  it("[PCOB1] shows each setting with where it comes from, the headers by count and fingerprint, the restart notice and this core's status", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    await screen.findByRole("table");
    // As the core answers it: through the URL parser.
    expect(within(row("Endpoint (OTLP)")).getByText("https://otel.mock.test:4318/")).toBeTruthy();
    expect(within(row("Endpoint (OTLP)")).getByText("Platform store")).toBeTruthy();
    expect(within(row("Log level")).getByText("This core's files")).toBeTruthy();
    expect(within(row("OTLP headers")).getByText("Set: 1 header, fingerprint 4c5d6e7f, entered for the stored endpoint")).toBeTruthy();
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
    // Every change needs a recent second factor, not only an endpoint change.
    expect(within(dialog).getByText(/You will be asked to confirm your sign-in/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(stateOf(h).stored).toEqual({ ...seedObservability().stored, appName: "Lab platform", flushIntervalSeconds: 600 });
    expect(stateOf(h).headers).toBe("db");
  });

  it("[PCOB15] a new endpoint while headers are stored: the first confirmation says the headers go, and one act does both", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://collector.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the endpoint and remove the stored OTLP headers?" });
    expect(within(dialog).getByText("Endpoint (OTLP): https://otel.mock.test:4318/ -> https://collector.example.org")).toBeTruthy();
    expect(within(dialog).getByTestId("clears-headers").textContent).toMatch(/^This also removes the 1 stored OTLP header: it holds/);
    expect(within(dialog).getByText("This cannot be undone.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove them and change the endpoint" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(stateOf(h).stored.endpoint).toBe("https://collector.example.org");
    expect(stateOf(h).headers).toBeNull();
    // One write, no refusal on the way.
    expect(h.calls.filter((c) => c === "admin PUT admin/observability")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Remove the stored headers and change the endpoint" })).toBeNull();
  });

  it("[PCOB3] a core that does not say whether headers are stored (an earlier release): the refusal is explained, and the headers are removed only after a confirmation", async () => {
    const state = { ...seedObservability(), earlierRelease: true } as unknown as Record<string, unknown>;
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL, state });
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
    // The confirmation restates the change it sends.
    expect(within(clear).getByText("Endpoint (OTLP): https://otel.mock.test:4318/ -> https://collector.example.org")).toBeTruthy();
    fireEvent.click(within(clear).getByRole("button", { name: "Remove them and change the endpoint" }));
    expect(await screen.findByText("Saved. Each core loads the change at its next restart.")).toBeTruthy();
    expect(stateOf(h).stored.endpoint).toBe("https://collector.example.org");
    expect(stateOf(h).headers).toBeNull();
    await waitFor(() => expect(within(row("OTLP headers")).getByText("Not set")).toBeTruthy());
  });

  it("[PCOB16] the settings cannot be read because the core does not answer: said as such, with a way to try again", async () => {
    let down = true;
    const mock = defineMock({
      ...observabilityMock,
      admin: (observabilityMock.admin ?? []).map((r) =>
        r.method === "GET" && r.path === "admin/observability"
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
    renderModulePage(<ObservabilityPage />, { mock, permissions: ALL });
    expect(await screen.findByText(/^Could not reach core-a/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Change the settings" })).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Change the settings" })).toBeTruthy();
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

  it("[PCOB6] without observability:write: no form and no removal", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ["observability:read"] });
    expect(await screen.findByText(/not change them \(observability:write/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("[PCOB9] locked read-only on this core, with observability:write held: no form and no removal", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL, readOnly: true });
    expect(await screen.findByText(/The operator locked observability on this core/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("[PCOB10] the headers button goes with the refused change: an edit of the form drops it", async () => {
    const state = { ...seedObservability(), earlierRelease: true } as unknown as Record<string, unknown>;
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL, state });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://a.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the telemetry settings?" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "Remove the stored headers and change the endpoint" })).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "https://b.example.org" } });
    expect(screen.queryByRole("button", { name: "Remove the stored headers and change the endpoint" })).toBeNull();
    expect(stateOf(h).stored.endpoint).toBe("https://otel.mock.test:4318");
    expect(stateOf(h).headers).toBe("db");
  });

  it("[PCOB11] a stored value this core's files override is said to apply to the other cores", async () => {
    const state = { ...seedObservability(), local: { logLevel: "warn", flushIntervalSeconds: 120 } } as unknown as Record<string, unknown>;
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: ALL, state });
    const form = await screen.findByRole("form", { name: "Change the settings" });
    fireEvent.change(within(form).getByLabelText(/Reporting interval/), { target: { value: "900" } });
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: "Lab platform" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the telemetry settings?" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Saved\. .* This core's files set Reporting interval: they keep their value on this core/)).toBeTruthy();
    expect(screen.queryByText(/files set .*App name/)).toBeNull();
    expect(stateOf(h).stored.flushIntervalSeconds).toBe(900);
  });

  it("[PCOB12] a write the core refuses for its lockdown, or out of reach, is told; a bad body is refused before the step-up", async () => {
    const refusals = [new ApiError(403, "admin-lockdown-capability", "locked"), new ApiError(404, "unknown-resource", "Not found")];
    const mock = defineMock({
      ...observabilityMock,
      admin: (observabilityMock.admin ?? []).map((r) =>
        r.method === "PUT"
          ? {
              ...r,
              handle: () => {
                throw refusals.shift();
              },
            }
          : r,
      ),
    });
    const h = renderModulePage(<ObservabilityPage />, { mock, permissions: ALL });
    for (const text of [/The operator locked observability on this core: the settings cannot be changed here/, /Your roles do not let you do this on this core/]) {
      fireEvent.click(await screen.findByRole("button", { name: "Remove the stored value of App name" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored value of App name?" })).getByRole("button", { name: "Remove" }));
      expect(await screen.findByText(text)).toBeTruthy();
    }
    await expect(h.call("admin", "admin/observability", { method: "PUT", body: JSON.stringify({ headers: { a: "b" } }) })).rejects.toMatchObject({ status: 400 });
  });

  it("[PCOB13] in the portal: a cancelled step-up says so, and nothing is stored", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/observability"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const form = await screen.findByRole("form", { name: "Change the settings" });
    api.expireStepUp();
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: "Lab platform" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the telemetry settings?" })).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Confirm your sign-in" })).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Cancelled: your sign-in was not confirmed, nothing was changed.")).toBeTruthy();
    expect(within(row("App name")).getByText("Mock Platform")).toBeTruthy();
  });

  it("[PCOB14] in the portal: a body the core refuses answers 400 before any step-up prompt", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/observability"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const form = await screen.findByRole("form", { name: "Change the settings" });
    api.expireStepUp();
    // An endpoint the form lets through and the core refuses (cleartext to a public host).
    fireEvent.change(within(form).getByLabelText(/Endpoint/), { target: { value: "http://collector.example.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    // Headers are stored: the confirmation includes their removal, in the same act.
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Change the endpoint and remove the stored OTLP headers?" })).getByRole("button", { name: "Remove them and change the endpoint" }),
    );
    expect(await screen.findByText(/The core refused the values: `endpoint`: cleartext http/)).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Confirm your sign-in" })).toBeNull();
    expect(api.calls).not.toContain("stepUpAdminSession");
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
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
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
