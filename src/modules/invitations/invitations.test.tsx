import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderModulePage } from "../config/testHarness";
import InvitationsPage from "./InvitationsPage";
import invitationsMock, { type InvitationsMockState } from "./mock";

const ALL = ["invitations:read", "invitations:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as InvitationsMockState;

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("[PCIV] invitation tokens", () => {
  it("[PCIV1] lists the tokens by id with their consumed state; no token is on the page", async () => {
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const table = await screen.findByRole("table");
    const s = stateOf(h);
    expect(within(table).getByText(s.rows[0].id.slice(0, 12))).toBeTruthy();
    expect(within(table).getByText("Not used")).toBeTruthy();
    expect(within(table).getByText(/^Used on .* by alice$/)).toBeTruthy();
    expect(screen.getByText("2 stored tokens, 1 not used")).toBeTruthy();
    expect(document.body.textContent).not.toContain("mock-invite-welcome");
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
    const tokens = stateOf(h).rows.slice(-3).map((r) => r.token);
    expect((within(panel).getByLabelText(/Tokens, one per line/) as HTMLTextAreaElement).value).toBe(tokens.join("\n"));
    expect(stateOf(h).rows.slice(-3).every((r) => r.description === "Spring cohort")).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Copy" }));
    expect(await within(panel).findByText("Copied to the clipboard.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(tokens.join("\n"));
    expect(await screen.findByText("5 stored tokens, 4 not used")).toBeTruthy();
    // A second creation waits until the tokens are put away.
    expect((within(form).getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "I have copied them, close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "3 new tokens" })).toBeNull());
    expect(document.body.textContent).not.toContain(tokens[0]);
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
    const h = renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ALL });
    const [first, second] = stateOf(h).rows.map((r) => r.id.slice(0, 12));
    fireEvent.click(await screen.findByRole("button", { name: `Delete token ${first}` }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: `Delete the token ${first}?` })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(`Token ${first} deleted.`)).toBeTruthy();
    expect(stateOf(h).rows).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: `Delete token ${second}` }));
    const dialog = await screen.findByRole("dialog", { name: `Delete the token ${second}?` });
    expect(within(dialog).getByText(/already used/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/This is the last stored token, and the configuration does not set invitationTokens/)).toBeTruthy();
    expect(stateOf(h).rows).toHaveLength(1);
  });

  it("[PCIV5] without invitations:write, or locked read-only: the list only", async () => {
    renderModulePage(<InvitationsPage />, { mock: invitationsMock, permissions: ["invitations:read"] });
    expect(await screen.findByText(/not create or delete them \(invitations:write\)/)).toBeTruthy();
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
});
