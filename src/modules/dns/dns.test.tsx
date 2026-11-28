import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { renderModulePage } from "../config/testHarness";
import { recordOf } from "./api";
import DnsPage from "./DnsPage";
import dnsMock, { type DnsMockState } from "./mock";

const ALL = ["dns:read", "dns:write"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DnsMockState;

async function openNew() {
  fireEvent.click(await screen.findByRole("button", { name: "Add a record" }));
  return screen.findByRole("form", { name: "New record" });
}

describe("[PCDN] DNS records", () => {
  it("[PCDN1] lists the records; a new one is confirmed with its values, then stored", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("status")).toBeTruthy();
    expect(within(table).getByText("10.0.0.10, 10.0.0.11")).toBeTruthy();
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "Docs" } });
    fireEvent.change(within(form).getByLabelText(/^A \(IPv4\)/), { target: { value: "192.0.2.1\n192.0.2.2" } });
    fireEvent.change(within(form).getByLabelText(/^TXT/), { target: { value: "v=spf1 -all" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Add the record docs?" });
    expect(within(dialog).getByText("192.0.2.1, 192.0.2.2")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Record docs saved.")).toBeTruthy();
    expect(stateOf(h).records.docs).toEqual({ a: ["192.0.2.1", "192.0.2.2"], txt: "v=spf1 -all" });
  });

  it("[PCDN2] a name an account holds is refused by the core, and the page says why", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "alice" } });
    fireEvent.change(within(form).getByLabelText(/^CNAME/), { target: { value: "elsewhere.example.net" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Add the record alice?" })).getByRole("button", { name: "Add" }));
    expect(await screen.findByText(/An account holds the name alice: a record answers before account names/)).toBeTruthy();
    expect(stateOf(h).records.alice).toBeUndefined();
  });

  it("[PCDN3] an edit replaces the record after a confirmation; an _acme-challenge record is flagged", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Edit _acme-challenge" }));
    const form = await screen.findByRole("form", { name: "Record _acme-challenge" });
    expect((within(form).getByLabelText(/^Name/) as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(within(form).getByLabelText(/^TXT/), { target: { value: "new-token" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the record _acme-challenge?" });
    expect(within(dialog).getByText(/a certificate for that platform name can be issued/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Record _acme-challenge saved.")).toBeTruthy();
    expect(stateOf(h).records["_acme-challenge"]).toEqual({ txt: "new-token" });
  });

  it("[PCDN4] a deletion is confirmed as a danger act", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Delete status" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the record status?" });
    expect(within(dialog).getByText(/stops reaching it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Record status deleted.")).toBeTruthy();
    expect(stateOf(h).records.status).toBeUndefined();
  });

  it("[PCDN5] values the core refuses are caught before any call", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "bad name" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/Lower-case labels of letters/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "ok" } });
    fireEvent.change(within(form).getByLabelText(/^A \(IPv4\)/), { target: { value: "300.1.1.1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/An A record holds IPv4 addresses/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.calls.filter((c) => c.startsWith("admin POST"))).toEqual([]);
    expect(recordOf({ subdomain: "x.", a: "", aaaa: "2001:db8::1", cname: "", txt: "" })).toEqual({ record: { subdomain: "x", records: { aaaa: "2001:db8::1" } }, problem: null });
    expect(recordOf({ subdomain: "x", a: "", aaaa: "", cname: "", txt: "" }).problem).toBe("form.empty");
  });

  it("[PCDN6] without dns:write, or locked read-only: the list only", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ["dns:read"] });
    expect(await screen.findByText(/not change them \(dns:write/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /^(Edit|Delete|Add)/ })).toBeNull();
  });

  it("[PCDN7] in the portal: a new record asks for a recent second factor, then is stored once", async () => {
    const api = new MockPortalApi({ mfa: [] });
    render(
      <MemoryRouter initialEntries={["/dns"]}>
        <ShellProvider api={api} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
          <App modules={MODULES} />
        </ShellProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const form = await openNew();
    api.expireStepUp();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "docs" } });
    fireEvent.change(within(form).getByLabelText(/^CNAME/), { target: { value: "docs.example.net" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Add the record docs?" })).getByRole("button", { name: "Add" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Record docs saved.")).toBeTruthy();
    expect(api.calls).toContain("stepUpAdminSession");
    await waitFor(() => expect(within(screen.getByRole("table")).getByText("docs")).toBeTruthy());
  });
});
