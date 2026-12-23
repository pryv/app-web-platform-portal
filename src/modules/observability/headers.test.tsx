import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoreRef } from "../../contract";
import type { MockCall, MockRoute, ModuleMock } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import { headersOf, headersShown, parseView } from "./api";
import observabilityMock, { seedObservability, type ObservabilityMockState } from "./mock";
import ObservabilityPage from "./ObservabilityPage";

const OWNER = ["observability:read", "observability:write", "config:security"];
const WRITER = ["observability:read", "observability:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ObservabilityMockState;
/** Typed in the tests: never kept by the page nor by the mock store, never answered. */
const NAME = "X-Canary-Name-4e1";
const VALUE = "canary-header-value-8c2d";
const HEADERS_PUT = "admin PUT admin/observability/headers";
const CORE_A: CoreRef = { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true };
const CORE_B: CoreRef = { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true };

/** The observability mock with one route's answer wrapped (an answer held back). */
function wrapped(method: MockRoute["method"], path: string, wrap: (call: MockCall, handle: () => unknown) => unknown): ModuleMock {
  return {
    ...observabilityMock,
    admin: (observabilityMock.admin ?? []).map((r) => (r.method === method && r.path === path ? { ...r, handle: (call: MockCall) => wrap(call, () => r.handle(call)) } : r)),
  };
}

/** Type one header in the dialog and send it. */
function typeAndSend(dialog: HTMLElement, save: string) {
  fireEvent.change(within(dialog).getByLabelText("Name of header 1"), { target: { value: NAME } });
  fireEvent.change(within(dialog).getByLabelText("Value of header 1"), { target: { value: VALUE } });
  fireEvent.click(within(dialog).getByRole("button", { name: save }));
}

function seeded(edit: (s: ObservabilityMockState) => void): Record<string, unknown> {
  const s = seedObservability();
  edit(s);
  return s as unknown as Record<string, unknown>;
}

function headersRow(): HTMLElement {
  const cell = screen.getAllByRole("cell").find((c) => c.textContent === "OTLP headers");
  return cell?.closest("tr") as HTMLElement;
}

async function stateText(): Promise<string> {
  return (await screen.findByTestId("headers-state")).textContent ?? "";
}

describe("[PBOH] telemetry headers", () => {
  it("[PBOH1] the owner sets the headers in a dialog never prefilled: password values, a second factor first, sent once, then the count and fingerprint only", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER });
    await screen.findByRole("table");
    expect(await stateText()).toBe("Set: 1 header, fingerprint 4c5d6e7f, entered for the stored endpoint");
    fireEvent.click(within(headersRow()).getByRole("button", { name: "Replace headers" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the OTLP headers" });
    // Never prefilled: the core answers neither names nor values.
    expect((within(dialog).getByLabelText("Name of header 1") as HTMLInputElement).value).toBe("");
    const value = within(dialog).getByLabelText("Value of header 1") as HTMLInputElement;
    expect(value.value).toBe("");
    expect(value.type).toBe("password");
    expect(within(dialog).getByText(/Bound to the stored endpoint \(this core sends to https:\/\/otel\.mock\.test:4318\/\)/)).toBeTruthy();
    expect(within(dialog).getByText(/^Set headers once every core runs this release: a core of an earlier release cannot open them/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Name of header 1"), { target: { value: NAME } });
    fireEvent.change(value, { target: { value: VALUE } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a header" }));
    fireEvent.change(within(dialog).getByLabelText("Name of header 2"), { target: { value: "authorization" } });
    fireEvent.change(within(dialog).getByLabelText("Value of header 2"), { target: { value: "Bearer abc" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace them" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Replace the OTLP headers" })).toBeNull());
    // The second factor before the write, which is sent once (never repeated after a step-up).
    expect(h.calls.indexOf("stepUp")).toBeGreaterThanOrEqual(0);
    expect(h.calls.indexOf("stepUp")).toBeLessThan(h.calls.indexOf(HEADERS_PUT));
    expect(h.calls.filter((c) => c === HEADERS_PUT)).toHaveLength(1);
    expect(h.onceCalls).toEqual([HEADERS_PUT]);
    expect((await screen.findByTestId("headers-done")).textContent).toMatch(/2 headers, fingerprint [0-9a-f]{8}, bound to the stored endpoint/);
    await waitFor(() => expect(screen.getByTestId("headers-state").textContent).toMatch(/^Set: 2 headers,/));
    // Kept nowhere: the page (its fields), the mock store; the core is not asked for them either.
    for (const s of [NAME, VALUE, "Bearer abc"]) {
      expect(document.body.innerHTML).not.toContain(s);
      expect([...document.querySelectorAll("input")].map((i) => i.value)).not.toContain(s);
      expect(JSON.stringify(h.state)).not.toContain(s);
    }
    expect(stateOf(h).headersRow).toMatchObject({ count: 2, endpoint: "https://otel.mock.test:4318" });
  });

  it("[PBOH2] the states: entered for another endpoint (not sent), set from a shell (not bound), not opened here, in the files", async () => {
    const cases: Array<[(s: ObservabilityMockState) => void, RegExp]> = [
      [(s) => (s.headersRow = { count: 2, fingerprint: "0a0b0c0d", endpoint: "https://former.example:4318" }), /^Entered for another endpoint: not sent \(2 headers, fingerprint 0a0b0c0d\)/],
      [(s) => (s.headersRow = { count: 1, fingerprint: "0a0b0c0d", endpoint: null }), /^Set from a core's shell, not bound to an endpoint/],
      [(s) => (s.headersUnopened = true), /^Stored, but this core cannot open them/],
      [(s) => (s.headers = "local"), /^Set in this core's configuration files/],
    ];
    for (const [edit, text] of cases) {
      renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, state: seeded(edit) });
      expect(await stateText()).toMatch(text);
      cleanup();
    }
  });

  it("[PBOH3] a core of the former release: its `headersSet` read, no button (its shell only)", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, state: seeded((s) => (s.earlierRelease = true)) });
    expect(await stateText()).toBe("Set (this core does not say more: an earlier release)");
    expect(within(headersRow()).getByText(/Set on a core's shell \(bin\/observability\.js set-header\)/)).toBeTruthy();
    expect(within(headersRow()).queryByRole("button")).toBeNull();
    const view = parseView({ observability: { headersSet: true, origins: {} } });
    expect(view.headers).toBeNull();
    expect(headersShown(view)).toBe("legacySet");
  });

  it("[PBOH4] refusals: the owner's only; the dialog's checks before any call; no stored endpoint refused by the core, the rows kept to try again", async () => {
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: WRITER });
    await screen.findByRole("table");
    expect(within(headersRow()).getByText("Set by the owner (config:security)")).toBeTruthy();
    expect(within(headersRow()).queryByRole("button")).toBeNull();
    cleanup();

    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, state: seeded((s) => ((s.headers = null), (s.headersRow = null), delete s.stored.endpoint)) });
    fireEvent.click(within(await waitFor(() => headersRow())).getByRole("button", { name: "Set headers" }));
    const dialog = await screen.findByRole("dialog", { name: "Set the OTLP headers" });
    expect(within(dialog).getByText(/No endpoint is stored/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Name of header 1"), { target: { value: "bad name" } });
    fireEvent.change(within(dialog).getByLabelText("Value of header 1"), { target: { value: VALUE } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set them" }));
    expect((await within(dialog).findByTestId("headers-error")).textContent).toBe("Header 1: not a header name (letters, digits and !#$%&'*+.^_`|~-, 100 at most).");
    expect(h.calls.filter((c) => c.includes("observability/headers"))).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText("Name of header 1"), { target: { value: "x-api-key" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set them" }));
    await waitFor(() => expect(within(dialog).getByTestId("headers-error").textContent).toMatch(/No endpoint is stored: the headers are bound to the endpoint they are entered for/));
    // Refused: what was typed stays in the dialog to try again, and nothing is stored; no text repeats it.
    expect((within(dialog).getByLabelText("Value of header 1") as HTMLInputElement).value).toBe(VALUE);
    expect(within(dialog).getByTestId("headers-error").textContent).not.toContain(VALUE);
    expect(document.body.textContent).not.toContain(VALUE);
    expect(stateOf(h).headersRow).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Set the OTLP headers" })).toBeNull());
    expect([...document.querySelectorAll("input")].map((i) => i.value)).not.toContain(VALUE);
  });

  it("[PBOH5] the stored headers are removed after a confirmation", async () => {
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER });
    await screen.findByRole("table");
    fireEvent.click(within(headersRow()).getByRole("button", { name: "Remove the stored OTLP headers" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove the stored OTLP headers?" })).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText(/The stored OTLP headers are removed/)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("headers-state").textContent).toBe("Not set"));
    expect(h.calls).toContain("admin DELETE admin/observability/headers");
    expect(stateOf(h).headers).toBeNull();
  });

  it("[PBOH6] the dialog's helper: rows left empty skipped, names checked, each name once, a value without a line break", () => {
    expect(headersOf([{ name: "", value: "" }])).toEqual({ error: "headersDialog.invalid.none" });
    expect(headersOf([{ name: "a", value: "1" }, { name: "", value: "" }, { name: "b", value: "2" }])).toEqual({ headers: { a: "1", b: "2" } });
    expect(headersOf([{ name: "a", value: "1" }, { name: "A", value: "2" }])).toEqual({ error: "headersDialog.invalid.twice", row: 2 });
    expect(headersOf([{ name: "a", value: "x\ny" }])).toEqual({ error: "headersDialog.invalid.value", row: 1 });
    expect(headersOf([{ name: "a", value: "" }])).toEqual({ error: "headersDialog.invalid.value", row: 1 });
    expect(headersOf(Array.from({ length: 17 }, (_, i) => ({ name: `h${i}`, value: "v" })))).toEqual({ error: "headersDialog.invalid.many" });
  });

  it("[PBOH7] a second factor expired before the write: the headers are sent once, not again after a step-up; the refusal says so, without a value; tried again, they go", async () => {
    let fresh = true;
    let stepUps = 0;
    // The first confirmation is already stale when the write reaches the core; the next one is recent.
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, stepUpFresh: () => fresh, onStepUp: () => ((stepUps += 1), (fresh = stepUps > 1)) });
    await screen.findByRole("table");
    fresh = false;
    fireEvent.click(within(headersRow()).getByRole("button", { name: "Replace headers" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the OTLP headers" });
    typeAndSend(dialog, "Replace them");
    const error = await within(dialog).findByTestId("headers-error");
    expect(error.textContent).toBe("The sign-in confirmation expired before the write: nothing was stored; confirm your sign-in, then try again.");
    expect(h.calls.filter((c) => c === "stepUp")).toHaveLength(1);
    expect(h.calls.filter((c) => c === HEADERS_PUT)).toHaveLength(1);
    expect(h.onceCalls).toEqual([HEADERS_PUT]);
    expect((within(dialog).getByLabelText("Value of header 1") as HTMLInputElement).value).toBe(VALUE);
    for (const s of [NAME, VALUE]) expect(document.body.textContent).not.toContain(s);
    expect(stateOf(h).headersRow).toMatchObject({ count: 1, fingerprint: "4c5d6e7f" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace them" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Replace the OTLP headers" })).toBeNull());
    expect(h.calls.filter((c) => c === HEADERS_PUT)).toHaveLength(2);
    expect(h.onceCalls).toEqual([HEADERS_PUT, HEADERS_PUT]);
    await screen.findByTestId("headers-done");
    for (const s of [NAME, VALUE]) {
      expect(document.body.innerHTML).not.toContain(s);
      expect(JSON.stringify(h.state)).not.toContain(s);
    }
  });

  it("[PBOH8] headers are set once every core runs this release: another core of an earlier release, or one that does not answer, keeps the buttons off and is named", async () => {
    // core-b of an earlier release: no `headers` object in its answer.
    const h = renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, cores: [CORE_A, CORE_B], state: seeded((s) => (s.earlierCores = ["core-b"])) });
    await screen.findByRole("table");
    expect((await within(headersRow()).findByTestId("headers-release")).textContent).toMatch(/^Set headers once every core runs this release: core-b runs an earlier release/);
    expect(within(headersRow()).queryByRole("button", { name: "Replace headers" })).toBeNull();
    // Removing them writes no row an earlier core cannot open.
    expect(within(headersRow()).getByRole("button", { name: "Remove the stored OTLP headers" })).toBeTruthy();
    expect(h.calls).toContain("admin GET admin/observability @core-b");
    cleanup();

    // core-b does not answer.
    const failing = wrapped("GET", "admin/observability", (call, handle) => {
      if (call.core?.id === "core-b") throw new Error("unreachable");
      return handle();
    });
    renderModulePage(<ObservabilityPage />, { mock: failing, permissions: OWNER, cores: [CORE_A, CORE_B] });
    await screen.findByRole("table");
    expect((await within(headersRow()).findByTestId("headers-release")).textContent).toMatch(/^Set headers once every core runs this release: core-b did not say which release it runs/);
    expect(within(headersRow()).queryByRole("button", { name: "Replace headers" })).toBeNull();
    cleanup();

    // Every core on this release: offered.
    renderModulePage(<ObservabilityPage />, { mock: observabilityMock, permissions: OWNER, cores: [CORE_A, CORE_B] });
    await screen.findByRole("table");
    expect(await within(headersRow()).findByRole("button", { name: "Replace headers" })).toBeTruthy();
    expect(within(headersRow()).queryByTestId("headers-release")).toBeNull();
  });

  it("[PBOH9] the headers dialog is not closed while its write is on its way", async () => {
    let answer: () => void = () => undefined;
    const held = new Promise<void>((r) => (answer = r));
    renderModulePage(<ObservabilityPage />, { mock: wrapped("PUT", "admin/observability/headers", (_call, handle) => held.then(handle)), permissions: OWNER });
    await screen.findByRole("table");
    fireEvent.click(within(headersRow()).getByRole("button", { name: "Replace headers" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the OTLP headers" });
    typeAndSend(dialog, "Replace them");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    await waitFor(() => expect(cancel.disabled).toBe(true));
    fireEvent.click(cancel);
    expect(screen.getByRole("dialog", { name: "Replace the OTLP headers" })).toBeTruthy();
    answer();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Replace the OTLP headers" })).toBeNull());
    expect(await screen.findByTestId("headers-done")).toBeTruthy();
  });
});
