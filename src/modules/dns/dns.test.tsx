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
import { isIPv6, recordOf, refusalOf } from "./api";
import DnsPage from "./DnsPage";
import dnsMock, { seedDns, type DnsMockState } from "./mock";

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

  it("[PCDN3] an edit replaces the record after a confirmation", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Edit status" }));
    const form = await screen.findByRole("form", { name: "Record status" });
    expect((within(form).getByLabelText(/^Name/) as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(within(form).getByLabelText(/^CNAME/), { target: { value: "" } });
    fireEvent.change(within(form).getByLabelText(/^TXT/), { target: { value: "status-page" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the record status?" });
    expect(within(dialog).getByText(/Every core serves it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Record status saved.")).toBeTruthy();
    expect(stateOf(h).records.status).toEqual({ txt: "status-page" });
  });

  it("[PCDN8] an ACME challenge record is listed without an act, and a new one is refused before any call", async () => {
    const state = { ...seedDns(), records: { ...seedDns().records, "_acme-challenge.www": { txt: "renewal-token" } } };
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    const table = await screen.findByRole("table");
    const acme = within(table).getByText("_acme-challenge.www").closest("tr") as HTMLElement;
    expect(within(acme).getByText("Written by the certificate renewal")).toBeTruthy();
    expect(within(acme).queryByRole("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit status" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/a certificate for that platform name can be issued/);
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "_ACME-challenge.docs" } });
    fireEvent.change(within(form).getByLabelText(/^TXT/), { target: { value: "x" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/An ACME challenge record is written by the platform's certificate renewal/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.calls.filter((c) => c.startsWith("admin POST"))).toEqual([]);
    // A label that only starts with it is a plain name, as on the core.
    expect(recordOf({ subdomain: "www._acme-challenge", a: "", aaaa: "", cname: "", txt: "x" }).problem).toBeNull();
    // The mock refuses as the core does, on a write and on a deletion.
    await expect(h.call("admin", "admin/dns/records", { method: "POST", body: JSON.stringify({ subdomain: "_acme-challenge", records: { txt: "t" } }) })).rejects.toMatchObject({
      status: 409,
      id: "dns-name-reserved",
    });
    await expect(h.call("admin", "admin/dns/records/_acme-challenge.www", { method: "DELETE" })).rejects.toMatchObject({ status: 409, id: "dns-name-reserved" });
    expect(stateOf(h).records["_acme-challenge.www"]).toEqual({ txt: "renewal-token" });
  });

  it("[PCDN9] a new record under a name the platform answers is refused by the core, and the page says why", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    for (const name of ["reg", "core-a"]) {
      const form = await openNew();
      fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: name } });
      fireEvent.change(within(form).getByLabelText(/^A \(IPv4\)/), { target: { value: "192.0.2.9" } });
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: `Add the record ${name}?` })).getByRole("button", { name: "Add" }));
      expect(await screen.findByText(new RegExp(`the platform answers ${name} itself`))).toBeTruthy();
      expect(stateOf(h).records[name]).toBeUndefined();
      fireEvent.click(within(form).getByRole("button", { name: "Close" }));
    }
    // An existing record under such a name may change (the rule is for new records).
    stateOf(h).records.reg = { a: "192.0.2.1" };
    await expect(h.call("admin", "admin/dns/records", { method: "POST", body: JSON.stringify({ subdomain: "reg", records: { a: "192.0.2.2" } }) })).resolves.toBeTruthy();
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

  it("[PCDN6] without dns:write: the list only", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ["dns:read"] });
    expect(await screen.findByText(/not change them \(dns:write/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /^(Edit|Delete|Add)/ })).toBeNull();
  });

  it("[PCDN10] locked read-only on this core, with dns:write held: the list only", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL, readOnly: true });
    expect(await screen.findByText(/The operator locked DNS records on this core/)).toBeTruthy();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /^(Edit|Delete|Add)/ })).toBeNull();
  });

  it("[PCDN11] a write the core refuses for its lockdown, or out of reach, is told", async () => {
    const refusals = [new ApiError(403, "admin-lockdown-capability", "locked"), new ApiError(404, "unknown-resource", "Not found")];
    const mock = defineMock({
      ...dnsMock,
      admin: (dnsMock.admin ?? []).map((r) =>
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
    renderModulePage(<DnsPage />, { mock, permissions: ALL });
    for (const text of [/The operator locked DNS records on this core: they cannot be changed here/, /Your roles do not let you do this on this core/]) {
      fireEvent.click(await screen.findByRole("button", { name: "Delete status" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete the record status?" })).getByRole("button", { name: "Delete" }));
      expect(await screen.findByText(text)).toBeTruthy();
    }
  });

  it("[PCDN13] a record an earlier version stored under a raw name is deleted as listed, by the core", async () => {
    const state = { ...seedDns(), records: { ...seedDns().records, "Docs.": { cname: ["a.example.net", "b.example.net"] } } };
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    // Its edit shows the stored list and refuses it on save, instead of dropping it.
    fireEvent.click(await screen.findByRole("button", { name: "Edit Docs." }));
    const form = await screen.findByRole("form", { name: "Record Docs." });
    expect((within(form).getByLabelText(/^CNAME/) as HTMLTextAreaElement).value).toBe("a.example.net\nb.example.net");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("A CNAME record holds one host name.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete Docs." }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete the record Docs.?" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Record Docs. deleted.")).toBeTruthy();
    expect(h.calls).toContain("admin DELETE admin/dns/records/Docs.");
    expect(stateOf(h).records["Docs."]).toBeUndefined();
  });

  it("[PCDN14] the form helpers: IPv6 as the core reads it, a reserved refusal by its first label", () => {
    expect(isIPv6("2001:db8::1")).toBe(true);
    expect(isIPv6("::ffff:192.0.2.1")).toBe(true);
    expect(isIPv6("2001:db8::g")).toBe(false);
    expect(isIPv6("2001:db8:::1")).toBe(false);
    expect(isIPv6("1:2:3:4:5:6:7:8:9")).toBe(false);
    expect(recordOf({ subdomain: "x", a: "", aaaa: "fe80::1::2", cname: "", txt: "" }).problem).toBe("form.aaaaInvalid");
    const reserved = (subdomain: string) => new ApiError(409, "dns-name-reserved", "m", { subdomain });
    expect(refusalOf(reserved("_acme-challenge.www"))).toEqual({ kind: "reserved", acme: true });
    expect(refusalOf(reserved("reg"))).toEqual({ kind: "reserved", acme: false });
    expect(refusalOf(new ApiError(409, "dns-name-reserved", "m"), "_acme-challenge")).toEqual({ kind: "reserved", acme: true });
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

  it("[PCDN12] in the portal: a cancelled step-up says so, and nothing is stored", async () => {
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
    fireEvent.click(await screen.findByRole("button", { name: "Delete status" }));
    api.expireStepUp();
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete the record status?" })).getByRole("button", { name: "Delete" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Cancelled: the act needs a recent second factor.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("renew it with POST");
    expect(within(screen.getByRole("table")).getByText("status")).toBeTruthy();
  });
});
