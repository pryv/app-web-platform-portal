import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { writeFailure } from "./api";
import ConfigPage from "./ConfigPage";
import configMock, { MOCK_ROUTES, MOCK_SITES, type ConfigMockState } from "./mock";
import { mergedParts, routesFromModel, routesProblem, routesText, routesToModel, sitesFromModel, sitesProblem, sitesText, sitesToModel } from "./sites";
import { renderModulePage, type HarnessOptions } from "./testHarness";

const OWNER = ["config:read", "config:write", "config:security", "coreConfig:write", "coreConfig:security"];
const PAGE = "/page?section=sites";
const by = { kind: "session", userId: "id-owner", coreId: "core-a" };
const CORES: CoreRef[] = [
  { id: "core-a", url: "https://core-a.mock.test/", hosting: "eu-1", available: true },
  { id: "core-b", url: "https://core-b.mock.test/", hosting: "eu-2", available: true },
];

function seeded(edit?: (s: ConfigMockState) => void): Record<string, unknown> {
  const s = configMock.seed?.() as unknown as ConfigMockState;
  edit?.(s);
  return s as unknown as Record<string, unknown>;
}

const open = (opts: Partial<HarnessOptions> = {}) => renderModulePage(<ConfigPage />, { mock: configMock, permissions: OWNER, path: PAGE, ...opts });
const stateOf = (h: { state: Record<string, unknown> }) => h.state as unknown as ConfigMockState;
const type = (form: HTMLElement, label: string, value: string) => fireEvent.change(within(form).getByLabelText(label), { target: { value } });

async function rowOf(key: string): Promise<HTMLElement> {
  return (await screen.findByText(key, { selector: "code" })).closest("tr") as HTMLElement;
}

async function openEditor(key: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Change ${key}` }));
  return screen.findByRole("form", { name: `Change ${key}` });
}

/** Adds a site in the open form and fills it. */
function addSite(form: HTMLElement, n: number, name: string, proxy: string, headers?: string) {
  fireEvent.click(within(form).getByRole("button", { name: "Add a site" }));
  type(form, `Name of site ${n}`, name);
  type(form, `Address ${name} is proxied to`, proxy);
  if (headers != null) type(form, `Response headers of ${name}`, headers);
}

const DOCS = { docs: { proxy: "https://docs.example.org/", headers: { "x-robots-tag": "noindex" }, frameAncestors: ["'self'"], hsts: "always" as const, forwardQuery: false } };

describe("[PBHS] hosted sites and adapter routes as platform rows", () => {
  it("[PBHS1] the form's lists: a row round-trips, the core's value rules are checked", () => {
    const model = sitesToModel(DOCS);
    expect(model).toEqual([{ name: "docs", proxy: "https://docs.example.org/", headers: ["x-robots-tag: noindex"], frameAncestors: ["'self'"], hsts: "always", forwardQuery: false }]);
    expect(sitesFromModel(model)).toEqual(DOCS);
    expect(sitesProblem(model)).toBeNull();
    // The core forwards the query by default: only false is written (an explicit true reads the same, written without it).
    expect(sitesFromModel(sitesToModel({ docs: { proxy: "https://docs.example.org/", forwardQuery: true } }))).toEqual({ docs: { proxy: "https://docs.example.org/" } });
    const bad = (edit: (m: ReturnType<typeof sitesToModel>) => void) => {
      const m = sitesToModel(DOCS);
      edit(m);
      return sitesProblem(m);
    };
    expect(sitesProblem([])).toEqual({ error: "invalid.sitesNone" });
    expect(bad((m) => (m[0].name = "Docs"))).toEqual({ error: "invalid.siteName", line: "Docs" });
    expect(bad((m) => (m[0].name = ""))).toEqual({ error: "invalid.siteName", line: "(site 1)" });
    expect(bad((m) => m.push({ ...m[0] }))).toEqual({ error: "invalid.siteDuplicate", line: "docs" });
    expect(bad((m) => (m[0].name = "reg"))).toEqual({ error: "invalid.siteDistribution", line: "reg" });
    expect(bad((m) => (m[0].proxy = "http://docs.example.org/"))).toEqual({ error: "invalid.siteProxy", line: "docs" });
    expect(bad((m) => (m[0].proxy = "https://docs.example.org/?q=1"))).toEqual({ error: "invalid.siteProxy", line: "docs" });
    expect(bad((m) => (m[0].headers = ["x-frame-options: DENY"]))).toEqual({ error: "invalid.siteHeader", line: "docs: x-frame-options: DENY" });
    expect(bad((m) => (m[0].headers = ["cache-control: a", "Cache-Control: b"]))).toEqual({ error: "invalid.siteHeaderTwice", line: "docs" });
    expect(bad((m) => (m[0].frameAncestors = ["https://*.example.org"]))).toEqual({ error: "invalid.siteFrameAncestor", line: "docs: https://*.example.org" });
    expect(bad((m) => (m[0].frameAncestors = ["'none'", "'self'"]))).toEqual({ error: "invalid.siteFrameAncestors", line: "docs" });
    expect(sitesText({ ...MOCK_SITES, ...DOCS }, "static folder")).toBe("admin: static folder, docs: https://docs.example.org/");

    const routes = { calendar: { paths: ["/adapter/calendar/", "/.well-known/oauth-protected-resource/adapter/calendar/"] } };
    expect(routesFromModel(routesToModel(routes))).toEqual(routes);
    expect(routesProblem(routesToModel(routes))).toBeNull();
    expect(routesProblem([{ name: "adapter", paths: [] }])).toEqual({ error: "invalid.routeAdapter", line: "adapter" });
    expect(routesProblem([{ name: "maps", paths: ["/adapter/calendar/"] }])).toEqual({ error: "invalid.routePath", line: "/adapter/calendar/" });
    expect(routesProblem([{ name: "maps", paths: ["/adapter/maps/x"] }])).toEqual({ error: "invalid.routePath", line: "/adapter/maps/x" });
    expect(routesProblem([{ name: "maps", paths: ["/adapter/maps/%2e/"] }])).toEqual({ error: "invalid.routePath", line: "/adapter/maps/%2e/" });
    expect(routesText(routes)).toBe("calendar (/adapter/calendar/, /.well-known/oauth-protected-resource/adapter/calendar/)");

    // What a core reads, by name: the row's and its files' own; a route the row names without an upstream here.
    expect(mergedParts({ key: "hostedSites", value: DOCS, effective: { ...MOCK_SITES, ...DOCS }, source: "platform-db" })).toEqual({ row: ["docs"], files: ["admin"], notServed: [] });
    expect(mergedParts({ key: "hostedSites", value: DOCS, effective: MOCK_SITES, source: "local" })).toEqual({ row: ["docs"], files: ["admin"], notServed: [] });
    const merged = { calendar: { upstream: "http://calendar:8080", paths: [] }, maps: { paths: [] } };
    expect(mergedParts({ key: "adapterRoutes", value: { calendar: { paths: [] }, maps: { paths: [] } }, effective: merged, source: "platform-db" }).notServed).toEqual(["maps"]);
  });

  it("[PBHS2] the section: the row and this core's own sites apart; the editor holds the row only, owner only", async () => {
    open({ state: seeded((s) => (s.rows.hostedSites = { value: DOCS, updatedAt: 1, updatedBy: by })) });
    const row = await rowOf("hostedSites");
    const value = within(row).getByTestId("merged-value");
    expect(within(value).getByText("Platform row: docs: https://docs.example.org/")).toBeTruthy();
    expect(within(value).getByText("This core's files also serve: admin")).toBeTruthy();
    expect(within(row).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    expect(within(row).getByText("A change needs a recent second factor")).toBeTruthy();
    expect(within(row).getByText("Applies after a restart")).toBeTruthy();
    // Merged, not replaced: no "replaced by the platform store" line.
    expect(within(row).queryByText(/replaced by the platform store/)).toBeNull();
    const form = await openEditor("hostedSites");
    expect(within(form).getAllByTestId("site")).toHaveLength(1);
    expect((within(form).getByLabelText("Name of site 1") as HTMLInputElement).value).toBe("docs");
    expect((within(form).getByLabelText("Address docs is proxied to") as HTMLInputElement).value).toBe("https://docs.example.org/");
    expect((within(form).getByLabelText("Strict-Transport-Security of docs") as HTMLSelectElement).value).toBe("always");
    expect((within(form).getByLabelText("Forward the query string of docs") as HTMLInputElement).checked).toBe(false);
    expect(within(form).getByTestId("files-entries").textContent).toBe("This core's files also serve admin: a row cannot name them (they are changed in the files).");
  });

  it("[PBHS3] a site is added, checked by the core, confirmed with the row before and after, written as the row only", async () => {
    const h = open();
    const row = await rowOf("hostedSites");
    expect(within(row).getByText("No platform row")).toBeTruthy();
    // A row only adds: nothing to take over from the files.
    expect(screen.queryByRole("button", { name: "Take over from the files: Hosted sites and adapter routes" })).toBeNull();
    const form = await openEditor("hostedSites");
    expect(within(form).queryAllByTestId("site")).toHaveLength(0);
    addSite(form, 1, "docs", "https://docs.example.org/", "x-robots-tag: noindex");
    fireEvent.change(within(form).getByLabelText("Strict-Transport-Security of docs"), { target: { value: "always" } });
    // A new site forwards the query, as the core's default.
    expect((within(form).getByLabelText("Forward the query string of docs") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostedSites?" });
    expect(within(dialog).getByText("No platform row")).toBeTruthy();
    expect(within(dialog).getByText("docs: https://docs.example.org/")).toBeTruthy();
    expect(within(dialog).getByText(/The row's sites are added to each core's own/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/hostedSites changed\. It applies on each core after its next restart\./)).toBeTruthy();
    expect(stateOf(h).rows.hostedSites.value).toEqual({ docs: { proxy: "https://docs.example.org/", headers: { "x-robots-tag": "noindex" }, hsts: "always" } });
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/hostedSites")).toHaveLength(2);
    // What this core reads now: its files' site and the row's.
    await waitFor(() => expect(within(screen.getByText("hostedSites", { selector: "code" }).closest("tr") as HTMLElement).getByText("Platform row: docs: https://docs.example.org/")).toBeTruthy());
  });

  it("[PBHS4] a site name an account or a core holds: the core's 409 names each one and its holder, nothing written", async () => {
    const h = open({ state: seeded((s) => (s.siteNamesHeld = { alice: "account" })) });
    const form = await openEditor("hostedSites");
    addSite(form, 1, "alice", "https://alice.example.org/");
    addSite(form, 2, "core-a", "https://a.example.org/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const alert = await within(form).findByText(/^Refused: a site would take a name the platform already uses/);
    expect(alert.textContent).toBe('Refused: a site would take a name the platform already uses: "alice" (an account), "core-a" (a core id). Pick another site name, or rename the account first.');
    expect(screen.queryByRole("dialog", { name: "Change hostedSites?" })).toBeNull();
    expect(stateOf(h).rows.hostedSites).toBeUndefined();
  });

  it("[PBHS5] a row naming a site of this core's files: the core's cross-check reason in the form", async () => {
    const h = open();
    const form = await openEditor("hostedSites");
    addSite(form, 1, "admin", "https://admin.example.org/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/hostedSites\.admin: a site of this core's files \(static or proxy\): a row only adds sites/)).toBeTruthy();
    expect(stateOf(h).rows.hostedSites).toBeUndefined();
  });

  it("[PBHS6] a value the key's own check refuses (a private host): its reason in the form", async () => {
    open();
    const form = await openEditor("hostedSites");
    addSite(form, 1, "intra", "https://wiki.corp/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("The core refused this value: hostedSites.intra.proxy: wiki.corp is under .corp, not a public domain: name a public host")).toBeTruthy();
  });

  it("[PBHS7] a header a row may not set is refused in the form, nothing sent", async () => {
    const h = open();
    const form = await openEditor("hostedSites");
    addSite(form, 1, "docs", "https://docs.example.org/", "x-frame-options: DENY");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/^"docs: x-frame-options: DENY": a row sets only these headers/)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
  });

  it("[PBHS8] without config:security both keys are read-only", async () => {
    open({ permissions: ["config:read", "config:write"] });
    expect(within(await rowOf("hostedSites")).getByText("Needs config:security")).toBeTruthy();
    expect(within(await rowOf("adapterRoutes")).getByText("Needs config:security")).toBeTruthy();
  });

  it("[PBHS9] the refusals are read: 409 names with their holders, 400 errors with the place they name, a value check's reason alone", () => {
    expect(
      writeFailure(new ApiError(409, "hosted-site-name-in-use", "m", { key: "hostedSites", names: [{ name: "alice", heldBy: "account" }, { nope: 1 }, null, { name: "x" }] })),
    ).toEqual({ kind: "names-in-use", key: "hostedSites", names: [{ name: "alice", heldBy: "account" }, { name: "x", heldBy: "" }], message: "m" });
    expect(
      writeFailure(
        new ApiError(400, "invalid-parameters-format", 'The value of "hostedSites" does not match its schema.', {
          errors: [
            { code: "OBJECT_ADDITIONAL_PROPERTIES", message: "must NOT have additional properties", path: "#/docs/headers", params: ["x-frame-options"] },
            { code: "OBJECT_MISSING_REQUIRED_PROPERTY", message: "must have required property 'proxy'", path: "#/wiki/", params: ["proxy"] },
            { code: "ENUM_MISMATCH", message: "must be equal to one of the allowed values", path: "#" },
          ],
        }),
      ),
    ).toEqual({
      kind: "invalid",
      messages: ["docs/headers: must NOT have additional properties (x-frame-options)", "wiki: must have required property 'proxy'", "must be equal to one of the allowed values"],
    });
    const reason = "a row may not hide warnings (it holds one of warn, info, debug); set \"error\" in the configuration files";
    expect(
      writeFailure(new ApiError(400, "invalid-parameters-format", `The value of "logs.console.level" is refused: ${reason}.`, { errors: [{ code: "VALUE_REFUSED", message: reason, path: "#" }] })),
    ).toEqual({ kind: "invalid", messages: [reason] });
    // Without `data.errors`, the message says it.
    expect(writeFailure(new ApiError(400, "invalid-parameters-format", `The value of "x" is refused: why.`))).toEqual({ kind: "invalid", messages: ['The value of "x" is refused: why.'] });
  });
});

describe("[PBAR] adapter routes as a platform row", () => {
  it("[PBAR1] routes are written with their paths; a route without an upstream in this core's files is said not served here", async () => {
    const h = open();
    const row = await rowOf("adapterRoutes");
    expect(within(row).getByText("This core's files also declare: calendar")).toBeTruthy();
    const form = await openEditor("adapterRoutes");
    expect(within(form).getByTestId("files-entries").textContent).toBe("This core's files declare calendar: their upstream and limits stay there.");
    fireEvent.click(within(form).getByRole("button", { name: "Add a route" }));
    type(form, "Name of route 1", "calendar");
    type(form, "Paths of calendar", "/adapter/calendar/\n/.well-known/oauth-protected-resource/adapter/calendar/");
    fireEvent.click(within(form).getByRole("button", { name: "Add a route" }));
    type(form, "Name of route 2", "maps");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change adapterRoutes?" });
    expect(within(dialog).getByText(/a route is served on a core whose files give its upstream/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/adapterRoutes changed\./)).toBeTruthy();
    expect(stateOf(h).rows.adapterRoutes.value).toEqual({ calendar: { paths: ["/adapter/calendar/", "/.well-known/oauth-protected-resource/adapter/calendar/"] }, maps: { paths: [] } });
    await waitFor(() => expect(within(screen.getByText("adapterRoutes", { selector: "code" }).closest("tr") as HTMLElement).getByText("Not served on this core (no upstream in its files): maps")).toBeTruthy());
  });

  it("[PBAR2] a row none of whose routes has an upstream on a core: not applied there, in the core's words", async () => {
    const state = seeded((s) => {
      s.rows.adapterRoutes = { value: { maps: { paths: [] } }, updatedAt: 1, updatedBy: by };
    });
    open({ state, cores: CORES });
    const row = await rowOf("adapterRoutes");
    await waitFor(() => expect(within(row).getByText(/^Not applied on this core: no route the row names \(maps\) has an upstream in this core's files/)).toBeTruthy());
    expect(within(row).getByText(/^Not applied on core-b: no route the row names \(maps\)/)).toBeTruthy();
    expect(within(row).getByText("Platform row: maps")).toBeTruthy();
    expect(within(row).getByText("This core's files also declare: calendar")).toBeTruthy();
  });

  it("[PBAR3] a path outside the route's prefixes is refused in the form, nothing sent; the mock refuses it too", async () => {
    const h = open();
    const form = await openEditor("adapterRoutes");
    fireEvent.click(within(form).getByRole("button", { name: "Add a route" }));
    type(form, "Name of route 1", "maps");
    type(form, "Paths of maps", "/api/maps/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/^"\/api\/maps\/": a path starts with \/adapter\/<name>\//)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
    const refused = (await h
      .call("admin", "admin/platform-config/adapterRoutes", { method: "PUT", body: JSON.stringify({ value: { maps: { paths: ["/api/maps/"] } }, validateOnly: true }) })
      .catch((e: unknown) => e)) as ApiError;
    expect(refused.status).toBe(400);
    expect(refused.message).toBe('The value of "adapterRoutes" is refused: adapterRoutes.maps.paths: "/api/maps/" must start with /adapter/maps/ or /.well-known/<label>/adapter/maps/.');
    expect(MOCK_ROUTES.calendar.upstream).toBe("http://calendar:8080");
  });
});

describe("[PBLL] a row's log level the core refuses", () => {
  it("[PBLL1] a core whose files say error: the editor shows it, saving it shows the core's reason", async () => {
    const state = seeded((s) => (s.localByCore["core-a"] = { "logs.console.level": "error" }));
    open({ state, path: "/page?tab=per-core", cores: CORES, context: { capabilities: ["config", "coreConfig"] } });
    fireEvent.click(await screen.findByRole("button", { name: "Change logs.console.level on core-a" }));
    const form = await screen.findByRole("form", { name: "Change logs.console.level on core-a" });
    const select = within(form).getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("error");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText('The core refused this value: a row may not hide warnings (it holds one of warn, info, debug); set "error" in the configuration files'),
    ).toBeTruthy();
  });
});
