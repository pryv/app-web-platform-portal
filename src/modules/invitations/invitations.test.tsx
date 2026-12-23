import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import { parseList } from "./api";
import InvitationsPage from "./InvitationsPage";
import invitationsMock, { listedId, mockId, seedInvitations, type InvitationMockRow, type InvitationsMockState } from "./mock";

const ALL = ["invitations:read", "invitations:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as InvitationsMockState;
const asState = (s: InvitationsMockState) => s as unknown as Record<string, unknown>;
const short = (s: InvitationsMockState, r: InvitationMockRow) => (listedId(s, r) ?? "").slice(0, 12);

/** The seed's rows without the configuration one, with the configuration's `invitationTokens` as given. */
function twoRows(configTokens: InvitationsMockState["configTokens"]): InvitationsMockState {
  const s = seedInvitations();
  return { ...s, rows: s.rows.slice(1), configTokens };
}

async function deleteRow(id: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Delete token ${id}` }));
  const dialog = await screen.findByRole("dialog", { name: `Delete the token ${id}?` });
  const body = dialog.textContent ?? "";
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  return body;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("[PCIV] invitation tokens", () => {
  it("[PCIV12] while new tokens are shown, a portal link asks first: kept on the page, or left when confirmed", async () => {
    const h = renderModulePage(
      <>
        <a href="/overview">Overview</a>
        <InvitationsPage />
      </>,
      { mock: invitationsMock, permissions: ALL },
    );
    const form = await screen.findByRole("form", { name: "Create invitation tokens" });
    fireEvent.change(within(form).getByLabelText(/How many/), { target: { value: "1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Create" }));
    await screen.findByRole("region", { name: "1 new token" });
    const token = stateOf(h).rows.at(-1)?.token ?? "?";
    // A link outside the panel: held, the dialog asks.
    const link = screen.getByRole("link", { name: "Overview" });
    const first = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(true);
    const ask = await screen.findByRole("dialog", { name: "Leave without the new tokens?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((screen.getByLabelText(/Tokens, one per line/) as HTMLTextAreaElement).value).toBe(token);
    // Closed: links are free again.
    fireEvent.click(screen.getByRole("button", { name: "I have copied them, close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "1 new token" })).toBeNull());
    const after = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.addEventListener("click", (e) => e.preventDefault(), { once: true });
    link.dispatchEvent(after);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("[PCIV1] lists the tokens by id with their consumed state; no token is on the page", async () => {
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const table = await screen.findByRole("table");
    const s = stateOf(h);
    expect(within(table).getByText(s.rows[1].id.slice(0, 12))).toBeTruthy();
    // The configuration's row is listed under its keyed id, never the token's own hash.
    expect(within(table).getByText(short(s, s.rows[0]))).toBeTruthy();
    expect(within(table).queryByText(s.rows[0].id.slice(0, 12))).toBeNull();
    expect(within(table).getAllByText("Not used")).toHaveLength(2);
    expect(within(table).getByText(/^Used on .* by alice$/)).toBeTruthy();
    expect(screen.getByText("3 stored tokens, 2 not used")).toBeTruthy();
    expect(document.body.textContent).not.toContain("mock-invite-welcome");
    expect(document.body.textContent).not.toContain("mock-config-token");
  });

  it("[PCIV2] a creation is confirmed, shows the new tokens once with a copy action, and they are gone when closed", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Create invitation tokens" });
    fireEvent.change(within(form).getByLabelText(/How many/), { target: { value: "3" } });
    fireEvent.change(within(form).getByLabelText(/Description/), { target: { value: "Spring cohort" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    const dialog = await screen.findByRole("dialog", { name: "Create 3 invitation tokens?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    const panel = await screen.findByRole("region", { name: "3 new tokens" });
    expect(within(panel).getByText(/not shown again/)).toBeTruthy();
    expect(within(panel).queryByText(/this portal could read/)).toBeNull();
    const tokens = stateOf(h).rows.slice(-3).map((r) => r.token);
    expect((within(panel).getByLabelText(/Tokens, one per line/) as HTMLTextAreaElement).value).toBe(tokens.join("\n"));
    expect(stateOf(h).rows.slice(-3).every((r) => r.description === "Spring cohort")).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Copy" }));
    expect(await within(panel).findByText("Copied to the clipboard.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(tokens.join("\n"));
    expect(await screen.findByText("6 stored tokens, 5 not used")).toBeTruthy();
    // A second creation waits until the tokens are put away; leaving the tab asks first.
    expect((within(form).getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(true);
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "I have copied them, close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "3 new tokens" })).toBeNull());
    expect(document.body.textContent).not.toContain(tokens[0]);
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it("[PCIV3] a count outside 1 to 100 is refused before any call", async () => {
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Create invitation tokens" });
    for (const value of ["0", "101", "2.5", "x"]) {
      fireEvent.change(within(form).getByLabelText(/How many/), { target: { value } });
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
      expect(await within(form).findByText("A whole number from 1 to 100.")).toBeTruthy();
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.calls.filter((c) => c.startsWith("admin POST"))).toEqual([]);
  });

  it("[PCIV4] a deletion is confirmed; the last token is kept by the core and the page says why", async () => {
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, state: asState(twoRows("unset")) });
    const [first, second] = stateOf(h).rows.map((r) => r.id.slice(0, 12));
    await deleteRow(first);
    expect(await screen.findByText(`Token ${first} deleted.`)).toBeTruthy();
    expect(stateOf(h).rows).toHaveLength(1);
    expect(await deleteRow(second)).toMatch(/already used/);
    expect(await screen.findByText(/This is the last stored token: without it registration would fall back to invitationTokens/)).toBeTruthy();
    expect(stateOf(h).rows).toHaveLength(1);
  });

  it("[PCIV11] the last token is kept also when the configuration lists static tokens, and goes when it is []", async () => {
    for (const [configTokens, kept] of [
      ["static", true],
      ["closed", false],
    ] as const) {
      const s = twoRows(configTokens);
      s.rows = s.rows.slice(0, 1);
      const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, state: asState(s) });
      const id = s.rows[0].id.slice(0, 12);
      await deleteRow(id);
      if (kept) expect(await screen.findByText(/its static tokens reusable when it lists some/)).toBeTruthy();
      else expect(await screen.findByText(`Token ${id} deleted.`)).toBeTruthy();
      expect(stateOf(h).rows).toHaveLength(kept ? 1 : 0);
      cleanup();
    }
  });

  it("[PCIV5] without invitations:write: the list only", async () => {
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ["invitations:read"] });
    expect(await screen.findByText(/not create or delete them \(invitations:write, given at scope platform only\)/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("[PCIV6] a capability locked read-only on this core disables every write", async () => {
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, readOnly: true });
    expect(await screen.findByText(/The operator locked invitation tokens on this core/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("[PCIV7] a usable configuration token without a key on the core: listed without id and not deletable; with a key, deleted by its keyed id", async () => {
    const noKey = { ...seedInvitations(), ledgerKey: false };
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, state: asState(noKey) });
    const table = await screen.findByRole("table");
    const row = within(table).getByText("No id").closest("tr") as HTMLElement;
    expect(within(row).getByText("Seeded from the configuration: not deletable here")).toBeTruthy();
    expect(within(row).queryByRole("button")).toBeNull();
    expect(screen.getByText("3 stored tokens, 2 not used")).toBeTruthy();
    expect(screen.getByText(/This core has no key to list it under a deletable id/)).toBeTruthy();
    cleanup();

    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const s = stateOf(h);
    const keyed = short(s, s.rows[0]);
    expect(await deleteRow(keyed)).toMatch(/Nobody can register with this token any more/);
    expect(await screen.findByText(`Token ${keyed} deleted.`)).toBeTruthy();
    expect(stateOf(h).rows.some((r) => r.token === "mock-config-token")).toBe(false);
  });

  it("[PCIV8] the core's consumed flag decides: a row with an account and no time reads used", async () => {
    const s = seedInvitations();
    s.rows[1] = { ...s.rows[1], consumedBy: "bobby", consumedAt: null };
    s.rows[2] = { ...s.rows[2], consumedBy: "(deleted)" };
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, state: asState(s) });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Used by bobby")).toBeTruthy();
    expect(within(table).getByText(/^Used on .* by an account since deleted$/)).toBeTruthy();
    expect(screen.getByText("3 stored tokens, 1 not used")).toBeTruthy();
    expect(await deleteRow(s.rows[1].id.slice(0, 12))).toMatch(/already used/);
    // From the answer alone: `consumed` wins; without it, either field counts.
    const id = mockId("x");
    const [a, b, c, d] = parseList({
      invitations: [
        { id, consumed: true, consumedAt: null },
        { id, consumedBy: "x", consumedAt: null },
        { id: null, consumed: false, consumedAt: null },
        { id: "not-an-id", consumed: false },
      ],
    });
    expect([a.consumed, b.consumed, c.consumed, c.id, d]).toEqual([true, true, false, null, undefined]);
    expect(a.consumedBy).toBeUndefined();
  });

  it("[PCIV9] a reader without the platform-wide read sees no account names, never 'by -'", async () => {
    const s = { ...seedInvitations(), platformWide: false };
    s.rows.push({ ...s.rows[1], token: "mock-invite-legacy", id: mockId("mock-invite-legacy"), consumedBy: "(deleted)", consumedAt: null });
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL, state: asState(s) });
    const table = await screen.findByRole("table");
    expect(within(table).getByText(/^Used on /).textContent).not.toMatch(/ by /);
    expect(document.body.textContent).not.toContain("by -");
    expect(document.body.textContent).not.toContain("alice");
    expect(within(table).getByText("Used")).toBeTruthy();
  });

  it("[PCIV10] a creation answer this portal reads in part is told as a danger, with what was read", async () => {
    const mock = defineMock({
      ...invitationsMock,
      admin: (invitationsMock.admin ?? []).map((r) =>
        r.method === "POST"
          ? {
              ...r,
              handle: (call: MockCall) => {
                const answer = r.handle(call) as { invitations: Array<Record<string, unknown>> };
                return { invitations: answer.invitations.map((x, i) => (i === 0 ? { ...x, token: undefined } : x)) };
              },
            }
          : r,
      ),
    });
    renderModulePage(<InvitationsPage />, { mock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Create invitation tokens" });
    fireEvent.change(within(form).getByLabelText(/How many/), { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Create 2 invitation tokens?" })).getByRole("button", { name: "Create" }));
    const panel = await screen.findByRole("region", { name: "1 new token" });
    expect(within(panel).getByText(/You asked for 2 tokens; the core's answer held 2, and this portal could read 1/)).toBeTruthy();
  });

  it("[PCIV12] a write the core refuses for its lockdown, or out of reach, is told", async () => {
    const refusals = [
      new ApiError(403, "admin-lockdown-capability", "locked"),
      new ApiError(403, "admin-lockdown-invalid", "invalid lockdown"),
      new ApiError(404, "unknown-resource", "Not found"),
    ];
    const mock = defineMock({
      ...invitationsMock,
      admin: (invitationsMock.admin ?? []).map((r) =>
        r.method === "DELETE"
          ? {
              ...r,
              handle: () => {
                throw refusals.shift();
              },
            }
          : r,
      ),
    });
    const h = renderModulePage(<InvitationsPage />, { mock, permissions: ALL });
    const id = stateOf(h).rows[1].id.slice(0, 12);
    for (const text of [/cannot be changed here/, /cannot be changed here/, /Your roles do not let you do this on this core/]) {
      await deleteRow(id);
      expect(await screen.findByText(text)).toBeTruthy();
      await waitFor(() => expect((screen.getByRole("button", { name: `Delete token ${id}` }) as HTMLButtonElement).disabled).toBe(false));
    }
  });

  it("[PCIV13] a list that cannot be read for want of an answer: said as such, creation held, tried again on request", async () => {
    let down = true;
    const mock = defineMock({
      ...invitationsMock,
      admin: (invitationsMock.admin ?? []).map((r) =>
        r.method === "GET"
          ? {
              ...r,
              handle: (call: MockCall) => {
                if (down) throw new ApiError(0, "unreachable", "Failed to fetch");
                return r.handle(call);
              },
            }
          : r,
      ),
    });
    renderModulePage(<InvitationsPage />, { mock, permissions: ALL });
    expect(await screen.findByText(/^Could not reach core-a/)).toBeTruthy();
    expect(screen.queryByText(/The core refused/)).toBeNull();
    const form = screen.getByRole("form", { name: "Create invitation tokens" });
    expect((within(form).getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(true);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect((within(form).getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("[PCIV14] a deletion ends with the standard line; dates in the portal's one format", async () => {
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const id = stateOf(h).rows[1].id.slice(0, 12);
    expect((await screen.findAllByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/)).length).toBeGreaterThan(0);
    const body = await deleteRow(id);
    expect(body).toMatch(/any more\.This cannot be undone\.Cancel/);
  });
});
