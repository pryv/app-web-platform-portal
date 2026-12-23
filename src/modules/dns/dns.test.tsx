import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules";
import App from "../../shell/App";
import { MockPortalApi } from "../../shell/api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "../../shell/localSettings";
import { ShellProvider } from "../../shell/ShellProvider";
import { ApiError, ModuleContext, type CoreRef, type ModuleApi, type PortalModuleContext } from "../../contract";
import { defineMock, matchPattern, type MockCall, type MockMethod, type MockRoute } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import { apexValueFromForm, caaOf, isIPv6, mergeApex, mxOf, parseZone, recordOf, refusalOf, servingOf } from "./api";
import DnsPage from "./DnsPage";
import dnsMock, { seedDns, type DnsMockState } from "./mock";

const ALL = ["dns:read", "dns:write"];
const ZONE = [...ALL, "dns:zone"];
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as DnsMockState;

/** The records list (its own section: the page holds other tables). */
async function recordsTable() {
  return within(await screen.findByRole("region", { name: "Records" })).findByRole("table");
}

async function openNew() {
  fireEvent.click(await screen.findByRole("button", { name: "Add a record" }));
  return screen.findByRole("form", { name: "New record" });
}

/** Types `value` as the values of record type `type`, adding that type to the form first when it has none. */
function fill(form: HTMLElement, type: "a" | "aaaa" | "cname" | "txt", value: string) {
  const label = { a: /^A \(IPv4\)/, aaaa: /^AAAA \(IPv6\)/, cname: /^CNAME/, txt: /^TXT/ }[type];
  let field = within(form).queryByLabelText(label);
  if (field == null) {
    fireEvent.click(within(form).getByRole("button", { name: "Add a type" }));
    fireEvent.change(within(form).getAllByLabelText("Type").at(-1) as HTMLElement, { target: { value: type } });
    field = within(form).getByLabelText(label);
  }
  fireEvent.change(field, { target: { value } });
}

const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];

/**
 * The DNS page on a platform of two cores (the module harness has one): each
 * call goes to the mock as the named core, after the admin gate's permission
 * check and the step-up (always recent here). Writes go through core-a.
 */
function renderTwoCores(opts: { state?: DnsMockState; permissions?: string[]; refusedPermissions?: string[] } = {}) {
  const state = (opts.state ?? seedDns()) as unknown as Record<string, unknown>;
  const permissions = opts.permissions ?? ZONE;
  const calls: string[] = [];
  const bodies: unknown[] = [];
  function dispatch(core: CoreRef, path: string, init?: RequestInit): Promise<unknown> {
    const [bare, query = ""] = path.split("?");
    const method = (init?.method ?? "GET").toUpperCase() as MockMethod;
    calls.push(`${core.id} ${method} ${bare}`);
    const body = typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : null;
    if (body != null) bodies.push(body);
    for (const route of (dnsMock.admin ?? []) as MockRoute[]) {
      if (route.method !== method) continue;
      const params = matchPattern(route.path, bare);
      if (params == null) continue;
      if (route.permission != null && !permissions.includes(route.permission)) return Promise.reject(new ApiError(404, "unknown-resource", "Not found"));
      const call: MockCall = { method, path: bare, params, query: new URLSearchParams(query), body, core, cores: CORES, username: "owner", permissions, stepUpFresh: true, state };
      try {
        route.check?.(call);
        return Promise.resolve(route.handle(call));
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return Promise.reject(new ApiError(404, "unknown-resource", `no route ${method} ${bare}`));
  }
  const refused = () => Promise.reject(new ApiError(0, "not-here", "not used"));
  const api: ModuleApi = {
    admin: <T,>(path: string, init?: RequestInit) => dispatch(CORES[0], path, init) as Promise<T>,
    adminOn: <T,>(core: CoreRef, path: string, init?: RequestInit) => dispatch(core, path, init) as Promise<T>,
    account: refused,
    setup: refused,
    setupFirstAdmin: refused,
  };
  const value: PortalModuleContext = {
    space: "admin",
    username: "owner",
    core: CORES[0],
    cores: CORES,
    context: { coreId: "core-a", hosting: "eu-1", setup: "ready", capabilities: ["dns"], lockdown: {}, lockdownKeys: [], refusedPermissions: opts.refusedPermissions, permissions, denied: [], localPolicy: null },
    readOnly: false,
    setup: null,
    developer: null,
    accountAppUrl: null,
    api,
  };
  render(
    <MemoryRouter>
      <ModuleContext.Provider value={value}>
        <DnsPage />
      </ModuleContext.Provider>
    </MemoryRouter>,
  );
  return { state: state as unknown as DnsMockState, calls, bodies };
}

const appliedOn = () => within(screen.getByRole("region", { name: "Applied on" }));
const bareDomain = () => screen.findByRole("region", { name: /^Bare domain/ });

describe("[PCDN] DNS records", () => {
  it("[PCDN0] a new record: its type from a list of the types the core serves, the value field after it; each type once", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    const options = (select: HTMLElement) => within(select).getAllByRole("option").map((o) => o.textContent);
    const first = within(form).getByLabelText("Type");
    expect(options(first)).toEqual(["A (IPv4)", "AAAA (IPv6)", "CNAME", "TXT", "MX (mail)", "CAA (certificate authorities)"]);
    expect(within(form).getByText("One address per line.")).toBeTruthy();
    fireEvent.change(first, { target: { value: "cname" } });
    expect((within(form).getByLabelText(/^CNAME/) as HTMLTextAreaElement).placeholder).toBe("host.example.com");
    expect(within(form).getByText("One host name.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add a type" }));
    const second = within(form).getAllByLabelText("Type")[1];
    expect(options(second)).toEqual(["A (IPv4)", "AAAA (IPv6)", "TXT", "MX (mail)", "CAA (certificate authorities)"]);
    fireEvent.click(within(form).getByRole("button", { name: "Remove the CNAME values" }));
    expect(within(form).getAllByLabelText("Type")).toHaveLength(1);
  });

  it("[PCDN1] lists the records; a new one is confirmed with its values, then stored", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const table = await recordsTable();
    expect(within(table).getByText("status")).toBeTruthy();
    expect(within(table).getByText("10.0.0.10, 10.0.0.11")).toBeTruthy();
    // The bare domain's row is not a record of the list.
    expect(within(table).queryByText("@")).toBeNull();
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "Docs" } });
    fill(form, "a", "192.0.2.1\n192.0.2.2");
    fill(form, "txt", "v=spf1 -all");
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
    fill(form, "cname", "elsewhere.example.net");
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
    fill(form, "cname", "");
    fill(form, "txt", "status-page");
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
    const table = await recordsTable();
    const acme = within(table).getByText("_acme-challenge.www").closest("tr") as HTMLElement;
    expect(within(acme).getByText("Written by the certificate renewal")).toBeTruthy();
    expect(within(acme).queryByRole("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit status" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/a certificate for that platform name can be issued/);
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "_ACME-challenge.docs" } });
    fill(form, "txt", "x");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/An ACME challenge record is written by the platform's certificate renewal/)).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1); // the form only: no confirmation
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
      fill(form, "a", "192.0.2.9");
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: `Add the record ${name}?` })).getByRole("button", { name: "Add" }));
      expect(await screen.findByText(new RegExp(`the platform answers ${name} itself`))).toBeTruthy();
      expect(stateOf(h).records[name]).toBeUndefined();
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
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
    // The standard closing line says how to undo it.
    expect(within(dialog).getByText("Undo: add the record again with the values above (Add a record).")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Record status deleted.")).toBeTruthy();
    expect(stateOf(h).records.status).toBeUndefined();
  });

  it("[PCDN30] the record editor: Cancel on the left, Save on the right", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    const buttons = within(form).getAllByRole("button").map((b) => b.textContent);
    expect(buttons.slice(-2)).toEqual(["Cancel", "Save"]);
  });

  it("[PCDN5] values the core refuses are caught before any call", async () => {
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "bad name" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/Lower-case labels of letters/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "ok" } });
    fill(form, "a", "300.1.1.1");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/An A record holds IPv4 addresses/)).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1); // the form only: no confirmation
    expect(h.calls.filter((c) => c.startsWith("admin POST"))).toEqual([]);
    expect(recordOf({ subdomain: "x.", a: "", aaaa: "2001:db8::1", cname: "", txt: "" })).toEqual({ record: { subdomain: "x", records: { aaaa: "2001:db8::1" } }, problem: null });
    expect(recordOf({ subdomain: "x", a: "", aaaa: "", cname: "", txt: "" }).problem).toBe("form.empty");
  });

  it("[PCDN6] without dns:write: the list only", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ["dns:read"] });
    expect(await screen.findByText(/not change them \(dns:write/)).toBeTruthy();
    await recordsTable();
    await bareDomain();
    expect(screen.queryByRole("button", { name: /^(Edit|Delete|Add|Take over|Back to|Move)/ })).toBeNull();
  });

  it("[PCDN10] locked read-only on this core, with dns:write held: the list only", async () => {
    renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ZONE, readOnly: true });
    expect(await screen.findByText(/The operator locked DNS records on this core/)).toBeTruthy();
    await recordsTable();
    await bareDomain();
    expect(screen.queryByRole("button", { name: /^(Edit|Delete|Add|Take over|Back to|Move)/ })).toBeNull();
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
    expect(refusalOf(new ApiError(409, "dns-cores-not-ready", "m", { cores: ["core-c"] }))).toEqual({ kind: "cores-not-ready", cores: ["core-c"] });
    expect(refusalOf(new ApiError(403, "forbidden", "m", { permission: "dns:zone" }))).toEqual({ kind: "needs-zone" });
    expect(refusalOf(new ApiError(403, "admin-lockdown-permission", "m", { permission: "dns:zone" }))).toEqual({ kind: "zone-locked" });
  });

  it("[PCDN15] MX and CAA: validated as the core does, typed as rows, listed as values", async () => {
    const mx = (priority: string, exchange: string) => mxOf([{ priority, exchange }]).problem;
    expect(mx("10", "mail.example.net")).toBeNull();
    expect(mxOf([{ priority: "10", exchange: "Mail.Example.NET." }]).value).toEqual([{ priority: 10, exchange: "mail.example.net" }]);
    expect(mx("65536", "mail.example.net")).toBe("form.mxPriority");
    expect(mx("-1", "mail.example.net")).toBe("form.mxPriority");
    expect(mx("10", "192.0.2.1")).toBe("form.mxExchange");
    expect(mx("10", "bad host")).toBe("form.mxExchange");
    // The null MX: priority 0, alone.
    expect(mxOf([{ priority: "0", exchange: "." }])).toEqual({ value: [{ priority: 0, exchange: "." }], problem: null });
    expect(mx("10", ".")).toBe("form.mxNull");
    expect(mxOf([{ priority: "0", exchange: "." }, { priority: "10", exchange: "mail.example.net" }]).problem).toBe("form.mxNull");
    expect(mxOf(Array.from({ length: 17 }, () => ({ priority: "1", exchange: "m.example.net" }))).problem).toBe("form.mxTooMany");
    // A row left blank is not a record.
    expect(mxOf([{ priority: "10", exchange: "" }])).toEqual({ value: [], problem: null });
    const caa = (tag: "issue" | "issuewild" | "iodef", value: string, critical = false) => caaOf([{ critical, tag, value }]);
    expect(caa("issue", "letsencrypt.org", true)).toEqual({ value: [{ flags: 128, tag: "issue", value: "letsencrypt.org" }], problem: null });
    expect(caa("issue", ";").problem).toBeNull();
    expect(caa("issue", "letsencrypt.org; validationmethods=dns-01").problem).toBeNull();
    expect(caa("issuewild", "192.0.2.1").problem).toBe("form.caaIssuer");
    expect(caa("issue", "letsencrypt.org; bad param").problem).toBe("form.caaIssuer");
    expect(caa("iodef", "mailto:security@example.net").problem).toBeNull();
    expect(caa("iodef", "https://example.net/report").problem).toBeNull();
    expect(caa("iodef", "http://example.net/report").problem).toBe("form.caaIodef");
    expect(caa("issue", "letséncrypt.org").problem).toBe("form.caaValue");
    expect(caa("issue", "x".repeat(256)).problem).toBe("form.caaValue");
    expect(recordOf({ subdomain: "x", a: "", aaaa: "", cname: "y.example.net", txt: "", mx: [{ priority: "10", exchange: "m.example.net" }] }).problem).toBe("form.cnameAlone");

    // In the form: an MX row the core refuses is caught before any call; a valid one is stored and listed.
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL });
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "mailer" } });
    fireEvent.change(within(form).getByLabelText("Type"), { target: { value: "mx" } });
    fireEvent.change(within(form).getByLabelText("Mail server 1"), { target: { value: "mx.example.net" } });
    fireEvent.change(within(form).getByLabelText("Priority 1"), { target: { value: "70000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("An MX priority is a whole number from 0 to 65535.")).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin POST"))).toEqual([]);
    fireEvent.change(within(form).getByLabelText("Priority 1"), { target: { value: "5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add a type" }));
    fireEvent.change(within(form).getAllByLabelText("Type").at(-1) as HTMLElement, { target: { value: "caa" } });
    fireEvent.click(within(form).getByLabelText("Critical 1"));
    fireEvent.change(within(form).getByLabelText("Tag 1"), { target: { value: "iodef" } });
    fireEvent.change(within(form).getByLabelText("Value 1"), { target: { value: "letsencrypt.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("An iodef value is a mailto: or https: URL.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Tag 1"), { target: { value: "issue" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Add the record mailer?" })).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Record mailer saved.")).toBeTruthy();
    expect(stateOf(h).records.mailer).toEqual({ mx: [{ priority: 5, exchange: "mx.example.net" }], caa: [{ flags: 128, tag: "issue", value: "letsencrypt.org" }] });
    // The list is read again after the write and its table drawn anew: looked up again until it lists the record.
    await waitFor(async () => expect(within(await recordsTable()).getByText("5 mx.example.net")).toBeTruthy());
    expect(within(await recordsTable()).getByText('128 issue "letsencrypt.org"')).toBeTruthy();
  });

  it("[PCDN16] the bare domain: sources shown; an edit writes the whole @ row, the stored types kept; a take-over writes the files' value", async () => {
    const h = renderTwoCores();
    const card = within(await bareDomain());
    const row = (label: RegExp) => card.getAllByRole("row").find((r) => label.test(r.textContent ?? "")) as HTMLElement;
    await waitFor(() => expect(within(row(/^CAA/)).getByText("platform")).toBeTruthy());
    expect(within(row(/^MX/)).getByText("files")).toBeTruthy();
    expect(within(row(/^AAAA/)).getByText("none")).toBeTruthy();
    expect(within(row(/^NS/)).getByText("generated")).toBeTruthy();
    expect(within(row(/^MX/)).getByText("10 mail.mock.test")).toBeTruthy();

    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's MX (mail)" }));
    const form = await screen.findByRole("form", { name: "Bare domain: MX (mail)" });
    expect((within(form).getByLabelText("Mail server 1") as HTMLInputElement).value).toBe("mail.mock.test");
    fireEvent.change(within(form).getByLabelText("Mail server 1"), { target: { value: "mx.example.net" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the bare domain's records?" });
    expect(within(dialog).getByText("10 mx.example.net")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The bare domain's MX (mail) saved.")).toBeTruthy();
    // The row is written whole: the stored CAA kept, the server's time not sent back.
    expect(h.bodies.at(-1)).toEqual({ subdomain: "@", records: { caa: [{ flags: 0, tag: "issue", value: "letsencrypt.org" }], mx: [{ priority: 10, exchange: "mx.example.net" }] } });
    expect(h.state.records["@"]).toMatchObject({ caa: [{ flags: 0, tag: "issue", value: "letsencrypt.org" }], mx: [{ priority: 10, exchange: "mx.example.net" }] });

    // TXT comes from the files: taken over as served.
    await waitFor(() => expect(within(row(/^MX/)).getByText("platform")).toBeTruthy());
    fireEvent.click(await card.findByRole("button", { name: "Take over TXT from the files" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Taken over from the files: TXT.")).toBeTruthy();
    expect((h.bodies.at(-1) as { records: unknown }).records).toEqual({
      caa: [{ flags: 0, tag: "issue", value: "letsencrypt.org" }],
      mx: [{ priority: 10, exchange: "mx.example.net" }],
      txt: ["v=spf1 mx -all"],
    });
    // Remove the stored value: the type leaves the row.
    await waitFor(() => expect(within(row(/^TXT/)).getByText("platform")).toBeTruthy());
    fireEvent.click(await card.findByRole("button", { name: "Remove the stored value of MX (mail)" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The stored value of the bare domain's MX (mail) is removed: each core serves its files' value (or the generated one).")).toBeTruthy();
    expect(Object.keys((h.bodies.at(-1) as { records: object }).records).sort()).toEqual(["caa", "txt"]);
    // The merge itself.
    expect(mergeApex({ a: ["192.0.2.1"], soa: { minimum: 30 } }, { soa: undefined, ns: ["core-a.mock.test"] })).toEqual({ a: ["192.0.2.1"], ns: ["core-a.mock.test"] });
    expect(apexValueFromForm("soa", { text: "", mx: [], caa: [], soa: { admin: "", refresh: "", retry: "", expiration: "", minimum: "" } })).toEqual({ value: undefined, problem: null });
    expect(apexValueFromForm("soa", { text: "", mx: [], caa: [], soa: { admin: "dns@example.org", refresh: "", retry: "x", expiration: "", minimum: "" } }).problem).toBe("form.soaNumber");
  });

  it("[PCDN17] a CAA set that stops the certificate renewal, an NS set that delegates away: explained, sent again with the acknowledgement once confirmed", async () => {
    const h = renderTwoCores();
    const card = within(await bareDomain());
    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's CAA (certificate authorities)" }));
    const form = await screen.findByRole("form", { name: "Bare domain: CAA (certificate authorities)" });
    fireEvent.change(within(form).getByLabelText("Value 1"), { target: { value: "pki.example.net" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    const ack = await screen.findByRole("dialog", { name: "This CAA set stops the certificate renewal" });
    expect(h.state.records["@"].caa).toEqual([{ flags: 0, tag: "issue", value: "letsencrypt.org" }]);
    fireEvent.click(within(ack).getByRole("button", { name: "Save anyway" }));
    expect(await screen.findByText("The bare domain's CAA (certificate authorities) saved.")).toBeTruthy();
    expect(h.bodies.slice(-2)).toEqual([
      { subdomain: "@", records: { caa: [{ flags: 0, tag: "issue", value: "pki.example.net" }] } },
      { subdomain: "@", records: { caa: [{ flags: 0, tag: "issue", value: "pki.example.net" }] }, acknowledge: ["caa-blocks-certificates"] },
    ]);

    // NS, under "Advanced": the row is written whole, so the stored CAA set is acknowledged again first; then the NS set is refused.
    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's NS (name servers)" }));
    const ns = await screen.findByRole("form", { name: "Bare domain: NS (name servers)" });
    const field = within(ns).getByLabelText(/^NS/) as HTMLTextAreaElement;
    expect(field.value).toBe("");
    expect(field.placeholder).toBe("core-a.mock.test\ncore-b.mock.test");
    fireEvent.change(field, { target: { value: "ns1.example.org" } });
    fireEvent.click(within(ns).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "This CAA set stops the certificate renewal" })).getByRole("button", { name: "Save anyway" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "This NS set delegates the zone away" })).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/Not saved: the NS set would delegate the zone away/)).toBeTruthy();
    expect(h.state.records["@"].ns).toBeUndefined();
    expect((h.bodies.at(-1) as { acknowledge: string[] }).acknowledge).toEqual(["caa-blocks-certificates"]);
  });

  it("[PCDN31] an NS set that delegates the zone away is saved only once the domain is typed; a CAA set keeps the plain confirmation", async () => {
    const h = renderTwoCores();
    const card = within(await bareDomain());
    // CAA: the plain danger confirmation (no field), with how to undo it.
    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's CAA (certificate authorities)" }));
    const caa = await screen.findByRole("form", { name: "Bare domain: CAA (certificate authorities)" });
    fireEvent.change(within(caa).getByLabelText("Value 1"), { target: { value: "pki.example.net" } });
    fireEvent.click(within(caa).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    const caaAck = await screen.findByRole("dialog", { name: "This CAA set stops the certificate renewal" });
    expect(within(caaAck).queryByRole("textbox")).toBeNull();
    expect(within(caaAck).getByText(/^Undo: edit the bare domain's CAA again/)).toBeTruthy();
    fireEvent.click(within(caaAck).getByRole("button", { name: "Save anyway" }));
    expect(await screen.findByText("The bare domain's CAA (certificate authorities) saved.")).toBeTruthy();
    // NS: the domain is typed before "Save anyway" is enabled.
    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's NS (name servers)" }));
    const ns = await screen.findByRole("form", { name: "Bare domain: NS (name servers)" });
    fireEvent.change(within(ns).getByLabelText(/^NS/), { target: { value: "ns1.example.org" } });
    fireEvent.click(within(ns).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "This CAA set stops the certificate renewal" })).getByRole("button", { name: "Save anyway" }));
    const nsAck = await screen.findByRole("dialog", { name: "This NS set delegates the zone away" });
    expect(within(nsAck).getByText(/^Undo: set the NS back here and at the registrar/)).toBeTruthy();
    const save = within(nsAck).getByRole("button", { name: "Save anyway" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(nsAck).getByLabelText("Type mock.test to confirm"), { target: { value: "mock.tes" } });
    expect(save.disabled).toBe(true);
    fireEvent.change(within(nsAck).getByLabelText("Type mock.test to confirm"), { target: { value: "mock.test" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(h.state.records["@"].ns).toEqual(["ns1.example.org"]));
    expect((h.bodies.at(-1) as { acknowledge: string[] }).acknowledge).toEqual(["caa-blocks-certificates", "ns-delegates-away"]);
  });

  it("[PCDN32] an NS set that delegates the zone away, with the zone's domain not read: refused, never a plain confirmation", async () => {
    const h = renderTwoCores({ state: { ...seedDns(), coreDomains: { "core-a": "", "core-b": "mock-old.test" } } });
    const card = within(await bareDomain());
    fireEvent.click(await card.findByRole("button", { name: "Edit the bare domain's NS (name servers)" }));
    const ns = await screen.findByRole("form", { name: "Bare domain: NS (name servers)" });
    fireEvent.change(within(ns).getByLabelText(/^NS/), { target: { value: "ns1.example.org" } });
    fireEvent.click(within(ns).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Change the bare domain's records?" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^Not saved: the NS set would delegate the zone away from the platform, and the zone's domain could not be read/)).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "This NS set delegates the zone away" })).toBeNull();
    expect(h.state.records["@"].ns).toBeUndefined();
    expect(h.bodies.some((b) => ((b as { acknowledge?: string[] }).acknowledge ?? []).includes("ns-delegates-away"))).toBe(false);
  });

  it("[PCDN18] applied on: every core reloads after a write; a core still serving the previous records is told, with a retry", async () => {
    const state = { ...seedDns(), lagging: ["core-b"] };
    const h = renderTwoCores({ state });
    await waitFor(() => expect(appliedOn().getByText("core-b: serves the current records")).toBeTruthy());
    const form = await openNew();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "docs" } });
    fill(form, "a", "192.0.2.7");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Add the record docs?" })).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Record docs saved.")).toBeTruthy();
    expect(h.calls.filter((c) => c.includes("POST admin/dns/refresh"))).toEqual(["core-a POST admin/dns/refresh", "core-b POST admin/dns/refresh"]);
    expect(await appliedOn().findByText("Core core-b still serves the previous records.")).toBeTruthy();
    expect(appliedOn().getByText("core-a: serves the current records")).toBeTruthy();
    // The core catches up: a retry asks it to reload again.
    h.state.lagging = [];
    fireEvent.click(appliedOn().getByRole("button", { name: "Retry core-b" }));
    expect(await appliedOn().findByText("core-b: serves the current records")).toBeTruthy();
  });

  it("[PCDN18b] applied on: a DNS server that did not answer is never ticked, a core without one is said so", async () => {
    const z = (extra: Record<string, unknown>) => parseZone({ zone: { digest: "d", ...extra } });
    expect(servingOf(z({ dnsServer: true }))).toBe("served");
    expect(servingOf(z({ dnsServer: false }))).toBe("no-dns-server");
    expect(servingOf(z({ dnsServer: false, noAnswer: true }))).toBe("no-answer");
    expect(servingOf(z({}))).toBe("no-dns-server");
    renderTwoCores({ state: { ...seedDns(), noAnswer: ["core-b"], noDnsServer: ["core-a"] } });
    expect(await appliedOn().findByText("Core core-b did not confirm: its DNS server did not answer in time.")).toBeTruthy();
    expect(appliedOn().getByText("core-a: no DNS server on this core")).toBeTruthy();
    expect(appliedOn().queryByText(/serves the current records/)).toBeNull();
    expect(appliedOn().getByRole("button", { name: "Retry core-b" })).toBeTruthy();
  });

  it("[PCDN19] without dns:zone the bare domain and the files' entries are read-only; cores of an earlier release grey out the bare domain, MX and CAA", async () => {
    renderTwoCores({ permissions: ALL });
    expect(await screen.findByText(/changing them needs the permission dns:zone/)).toBeTruthy();
    const card = within(await bareDomain());
    await waitFor(() => expect(card.getByText("10 mail.mock.test")).toBeTruthy());
    expect(card.queryAllByRole("button")).toEqual([]);
    expect(await screen.findByRole("region", { name: "Configuration files of core-a" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull();
    // Records stay editable (dns:write).
    expect(screen.getByRole("button", { name: "Edit status" })).toBeTruthy();
  });

  it("[PCDN19c] dns:zone refused by the core's lockdown: the bare domain and the files' entries are read-only for an owner, and the page says why", async () => {
    renderTwoCores({ refusedPermissions: ["dns:zone"] });
    expect(await screen.findByText(/The operator refuses the permission dns:zone on this core/)).toBeTruthy();
    expect(screen.queryByText(/changing them needs the permission dns:zone/)).toBeNull();
    const card = within(await bareDomain());
    await waitFor(() => expect(card.getByText("10 mail.mock.test")).toBeTruthy());
    expect(card.queryAllByRole("button")).toEqual([]);
    expect(await screen.findByRole("region", { name: "Configuration files of core-a" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull();
    // Records stay editable (dns:write).
    expect(screen.getByRole("button", { name: "Edit status" })).toBeTruthy();
  });

  it("[PCDN19b] a core of an earlier release listed: the bare domain, MX and CAA cannot be changed, and the page says why", async () => {
    renderTwoCores({ state: { ...seedDns(), coresNotReady: ["core-c"] } });
    expect(await screen.findByText(/Cores of an earlier release: core-c/)).toBeTruthy();
    const card = within(await bareDomain());
    await waitFor(() => expect(card.getByText("10 mail.mock.test")).toBeTruthy());
    expect(card.queryAllByRole("button")).toEqual([]);
    const form = await openNew();
    expect(within(form).getByText(/MX and CAA cannot be added while cores of an earlier release are listed \(core-c\)/)).toBeTruthy();
    const options = within(within(form).getByLabelText("Type")).getAllByRole("option") as HTMLOptionElement[];
    expect(options.filter((o) => o.disabled).map((o) => o.value)).toEqual(["mx", "caa"]);
  });

  it("[PCDN20] each core's static entries with their state; one is moved to the platform; a core serving another domain is in red; the generated names", async () => {
    const h = renderTwoCores();
    const filesA = within(await screen.findByRole("region", { name: "Configuration files of core-a" }));
    const filesB = within(await screen.findByRole("region", { name: "Configuration files of core-b" }));
    const rowOf = (files: typeof filesA, name: string) => within(files.getByText(name).closest("tr") as HTMLElement);
    expect(rowOf(filesA, "status").getByText("Same value")).toBeTruthy();
    expect(rowOf(filesA, "status").queryByRole("button")).toBeNull();
    expect(rowOf(filesA, "www").getByText("Absent")).toBeTruthy();
    expect(rowOf(filesB, "status").getByText("Another value: core-b serves its file's")).toBeTruthy();
    fireEvent.click(rowOf(filesA, "www").getByRole("button", { name: "Move www of core-a to the platform" }));
    const dialog = await screen.findByRole("dialog", { name: "Move www to the platform?" });
    expect(within(dialog).getByText(/configuration files of core-a, which keeps serving/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to the platform" }));
    expect(await screen.findByText("www moved to the platform.")).toBeTruthy();
    expect(h.state.records.www).toEqual({ cname: "core-a.mock.test" });
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Configuration files of core-a" })).getAllByText("Same value")).toHaveLength(2));
    // core-b serves another domain than the recorded one.
    expect(screen.getByText(/Core core-b serves the domain mock-old\.test, but the platform recorded mock\.test/)).toBeTruthy();
    const generated = within(screen.getByRole("region", { name: "Answered by the platform" }));
    expect(generated.getByText("reg")).toBeTruthy();
    expect(generated.getByText("sso")).toBeTruthy();
    expect(generated.getByText("Hosted sites")).toBeTruthy();
  });

  it("[PCDN21] moving a static entry needs dns:zone at the core too", async () => {
    const state = seedDns() as unknown as Record<string, unknown>;
    const h = renderModulePage(<DnsPage />, { mock: dnsMock, permissions: ALL, state });
    await recordsTable();
    await expect(h.call("admin", "admin/dns/records", { method: "POST", body: JSON.stringify({ subdomain: "www", records: { cname: "x.example.net" } }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "dns:zone" },
    });
    await expect(h.call("admin", "admin/dns/records", { method: "POST", body: JSON.stringify({ subdomain: "@", records: { txt: ["x"] } }) })).rejects.toMatchObject({ status: 403 });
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
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const form = await openNew();
    api.expireStepUp();
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "docs" } });
    fill(form, "cname", "docs.example.net");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Add the record docs?" })).getByRole("button", { name: "Add" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.change(within(stepUp).getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Record docs saved.")).toBeTruthy();
    expect(api.calls).toContain("stepUpAdminSession");
    await waitFor(async () => expect(within(await recordsTable()).getByText("docs")).toBeTruthy());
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
    fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete status" }));
    api.expireStepUp();
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete the record status?" })).getByRole("button", { name: "Delete" }));
    const stepUp = await screen.findByRole("dialog", { name: "Confirm your sign-in" });
    fireEvent.click(within(stepUp).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Cancelled: your sign-in was not confirmed, nothing was changed.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("renew it with POST");
    expect(within(await recordsTable()).getByText("status")).toBeTruthy();
  });
});
