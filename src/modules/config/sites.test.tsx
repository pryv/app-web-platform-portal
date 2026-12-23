import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError, type CoreRef } from "../../contract";
import { writeFailure } from "./api";
import ConfigPage from "./ConfigPage";
import configMock, { MOCK_ROUTES, MOCK_SITES, type ConfigMockState } from "./mock";
import { mergedParts, routesFromModel, routesProblem, routesText, routesToModel, sitesFromModel, sitesProblem, sitesText, sitesToModel, type SiteItem } from "./sites";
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
  type(form, `Proxied to (https): ${name}`, proxy);
  if (headers != null) type(form, `Response headers: ${name}`, headers);
}

const DOCS = { docs: { proxy: "https://docs.example.org/", headers: { "x-robots-tag": "noindex" }, frameAncestors: ["'self'"], hsts: "always" as const, forwardQuery: false } };
/** DOCS as the confirmation, the list and the history say it: every field the site sets. */
const DOCS_TEXT = "docs: https://docs.example.org/ (HSTS always, query not forwarded, framed by 'self', x-robots-tag: noindex)";
const WORDS = { staticFolder: "static folder", hsts: (m: string) => `HSTS ${m}`, noQuery: "query not forwarded", framedBy: (l: string) => `framed by ${l}` };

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
    expect(sitesText({ ...MOCK_SITES, ...DOCS }, WORDS)).toBe(`admin: static folder; ${DOCS_TEXT}`);
    // A field the form does not edit (a later core's, an hsts it does not offer) is carried through and shown.
    const later = { docs: { proxy: "https://docs.example.org/", hsts: "never", cachePolicy: "short" } };
    expect(sitesToModel(later)[0]).toMatchObject({ hsts: "", rest: { hsts: "never", cachePolicy: "short" } });
    expect(sitesFromModel(sitesToModel(later))).toEqual(later);
    expect(sitesText(later, WORDS)).toBe('docs: https://docs.example.org/ (HSTS never, cachePolicy: "short")');
    expect(routesFromModel(routesToModel({ maps: { paths: [], weight: 2 } }))).toEqual({ maps: { paths: [], weight: 2 } });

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
    const merged = { calendar: { upstream: "http://calendar:8080", paths: [] }, maps: { paths: [] }, cal2: { upstream: "http://cal2:8080" } };
    // A route the row names whose upstream the files give is one of the files' too.
    expect(mergedParts({ key: "adapterRoutes", value: { calendar: { paths: [] }, maps: { paths: [] } }, effective: merged, source: "platform-db" })).toEqual({
      row: ["calendar", "maps"],
      files: ["calendar", "cal2"],
      notServed: ["maps"],
    });
  });

  it("[PBHS1b] the boundaries: the largest values the core accepts pass, one more is refused", () => {
    const site = (n: number): SiteItem => ({ name: `s${n}`, proxy: "https://h.example.org/", headers: [], frameAncestors: [], hsts: "", forwardQuery: true });
    const sites = (count: number) => Array.from({ length: count }, (_, i) => site(i));
    expect(sitesProblem(sites(20))).toBeNull();
    expect(sitesProblem(sites(21))).toEqual({ error: "invalid.sitesTooMany" });
    const one = (patch: Partial<SiteItem>) => sitesProblem([{ ...site(0), ...patch }]);
    expect(one({ proxy: "https://h.example.org:8443/base/" })).toBeNull();
    expect(one({ proxy: "https://u@h.example.org/" })).toEqual({ error: "invalid.siteProxy", line: "s0" });
    expect(one({ proxy: "https://h.example.org/#x" })).toEqual({ error: "invalid.siteProxy", line: "s0" });
    expect(one({ name: "a".repeat(63) })).toBeNull();
    expect(one({ name: "a".repeat(64) })).toEqual({ error: "invalid.siteName", line: "a".repeat(64) });
    expect(one({ name: "-a" })).toEqual({ error: "invalid.siteName", line: "-a" });
    expect(one({ headers: ["cache-control: no-store", "content-security-policy: default-src 'self'", "cross-origin-embedder-policy: require-corp", "cross-origin-opener-policy: same-origin", "cross-origin-resource-policy: same-site", "permissions-policy: camera=()", "x-robots-tag: noindex"] })).toBeNull();
    expect(one({ headers: [`cache-control: ${"a".repeat(4096)}`] })).toBeNull();
    expect(one({ headers: [`cache-control: ${"a".repeat(4097)}`] })).toEqual({ error: "invalid.siteHeaderValue", line: "s0: cache-control" });
    expect(one({ headers: ["cache-control:"] })).toEqual({ error: "invalid.siteHeaderValue", line: "s0: cache-control" });
    expect(one({ headers: ["cache-control: a\u0007b"] })).toEqual({ error: "invalid.siteHeaderValue", line: "s0: cache-control" });
    const origins = (count: number) => Array.from({ length: count }, (_, i) => `https://o${i}.example.org`);
    expect(one({ frameAncestors: origins(20) })).toBeNull();
    expect(one({ frameAncestors: origins(21) })).toEqual({ error: "invalid.siteFrameAncestors", line: "s0" });
    expect(one({ frameAncestors: ["'self'", "'self'"] })).toEqual({ error: "invalid.siteFrameAncestors", line: "s0" });
    expect(one({ frameAncestors: ["https://a.example.org:8443", "'self'"] })).toBeNull();

    const route = (n: number, paths: string[] = []) => ({ name: `r${n}`, paths });
    expect(routesProblem(Array.from({ length: 50 }, (_, i) => route(i)))).toBeNull();
    expect(routesProblem(Array.from({ length: 51 }, (_, i) => route(i)))).toEqual({ error: "invalid.routesTooMany" });
    expect(routesProblem([])).toEqual({ error: "invalid.routesNone" });
    expect(routesProblem([route(0), route(0)])).toEqual({ error: "invalid.routeDuplicate", line: "r0" });
    expect(routesProblem([route(0)])).toBeNull();
    const paths = (count: number) => Array.from({ length: count }, (_, i) => `/adapter/m/p${i}/`);
    expect(routesProblem([{ name: "m", paths: paths(10) }])).toBeNull();
    expect(routesProblem([{ name: "m", paths: paths(11) }])).toEqual({ error: "invalid.routePaths", line: "m" });
    expect(routesProblem([{ name: "m", paths: ["/adapter/m/", "/adapter/m/"] }])).toEqual({ error: "invalid.routePaths", line: "m" });
    for (const bad of ["/adapter/m//x/", "/adapter/m/../", "/adapter/m/./x/", "/.well-known/acme-challenge/adapter/m/", "/.well-known/openid-configuration/adapter/m/", "/.well-known/Upper/adapter/m/", "/.well-known/x/adapter/n/"]) {
      expect(routesProblem([{ name: "m", paths: [bad] }])).toEqual({ error: "invalid.routePath", line: bad });
    }
    // 300 characters at most (the core's maxLength).
    expect(routesProblem([{ name: "m", paths: [`/adapter/m/${"a".repeat(288)}/`] }])).toBeNull();
    expect(routesProblem([{ name: "m", paths: [`/adapter/m/${"a".repeat(289)}/`] }])).toEqual({ error: "invalid.routePath", line: `/adapter/m/${"a".repeat(289)}/` });
    expect(routesProblem([{ name: "m", paths: ["/.well-known/oauth-protected-resource/adapter/m/"] }])).toBeNull();
  });

  it("[PBHS2] the section: the row and this core's own sites apart; the editor holds the row only, owner only", async () => {
    open({ state: seeded((s) => (s.rows.hostedSites = { value: DOCS, updatedAt: 1, updatedBy: by })) });
    const row = await rowOf("hostedSites");
    const value = within(row).getByTestId("merged-value");
    expect(within(value).getByText(`Platform row: ${DOCS_TEXT}`)).toBeTruthy();
    expect(within(value).getByText("This core's files also serve: admin")).toBeTruthy();
    expect(within(row).getByText("A change needs the owner's permission config:security")).toBeTruthy();
    expect(within(row).getByText("A change needs a recent second factor")).toBeTruthy();
    expect(within(row).getByText("Applies after a worker restart")).toBeTruthy();
    // Merged, not replaced: no "replaced by the platform store" line.
    expect(within(row).queryByText(/replaced by the platform store/)).toBeNull();
    const form = await openEditor("hostedSites");
    expect(within(form).getAllByTestId("site")).toHaveLength(1);
    expect((within(form).getByLabelText("Name of site 1") as HTMLInputElement).value).toBe("docs");
    expect((within(form).getByLabelText("Proxied to (https): docs") as HTMLInputElement).value).toBe("https://docs.example.org/");
    expect((within(form).getByLabelText("Strict-Transport-Security: docs") as HTMLSelectElement).value).toBe("always");
    expect((within(form).getByLabelText("Forward the query string: docs") as HTMLInputElement).checked).toBe(false);
    expect((within(form).getByLabelText("Who may frame it: docs") as HTMLTextAreaElement).value).toBe("'self'");
    // Each site is a group, the hint is the fields' description.
    const group = within(form).getByRole("group", { name: "Site docs" });
    const hint = within(form).getByText(/^Names of 1 to 63 lower-case letters/);
    expect(within(group).getByLabelText("Name of site 1").getAttribute("aria-describedby")).toBe(hint.id);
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
    // The new site's name takes the focus.
    fireEvent.click(within(form).getByRole("button", { name: "Add a site" }));
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText("Name of site 1")));
    type(form, "Name of site 1", "docs");
    type(form, "Proxied to (https): docs", "https://docs.example.org/");
    type(form, "Response headers: docs", "x-robots-tag: noindex");
    fireEvent.change(within(form).getByLabelText("Strict-Transport-Security: docs"), { target: { value: "always" } });
    // A new site forwards the query, as the core's default.
    expect((within(form).getByLabelText("Forward the query string: docs") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostedSites?" });
    expect(within(dialog).getByText("No platform row")).toBeTruthy();
    expect(within(dialog).getByText("docs: https://docs.example.org/ (HSTS always, x-robots-tag: noindex)")).toBeTruthy();
    expect(within(dialog).getByText(/The row's sites are added to each core's own/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/hostedSites changed\. It applies on each core after a worker restart: the banner at the top of this page offers it\./)).toBeTruthy();
    expect(stateOf(h).rows.hostedSites.value).toEqual({ docs: { proxy: "https://docs.example.org/", headers: { "x-robots-tag": "noindex" }, hsts: "always" } });
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/hostedSites")).toHaveLength(2);
    // What this core reads now: its files' site and the row's.
    await waitFor(() =>
      expect(within(screen.getByText("hostedSites", { selector: "code" }).closest("tr") as HTMLElement).getByText("Platform row: docs: https://docs.example.org/ (HSTS always, x-robots-tag: noindex)")).toBeTruthy(),
    );
  });

  it("[PBHS4] a site name an account or a core holds: the core's 409 names each one and its holder, nothing written, no reload notice", async () => {
    // A holder this release does not know is said generically.
    const h = open({ state: seeded((s) => (s.siteNamesHeld = { alice: "account", bob: "registry" as never })) });
    const form = await openEditor("hostedSites");
    addSite(form, 1, "alice", "https://alice.example.org/");
    addSite(form, 2, "core-a", "https://a.example.org/");
    addSite(form, 3, "bob", "https://b.example.org/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const alert = await within(form).findByText(/^Refused: a site would take a name the platform already uses/);
    expect(alert.textContent).toBe(
      'Refused: a site would take a name the platform already uses: "alice" (an account), "core-a" (a core id), "bob" (a name of the platform). Pick another site name, or rename the account first.',
    );
    expect(screen.queryByRole("dialog", { name: "Change hostedSites?" })).toBeNull();
    expect(screen.queryByText(/^Another administrator changed the platform configuration/)).toBeNull();
    expect(stateOf(h).rows.hostedSites).toBeUndefined();
  });

  it("[PBHS4b] a name taken between the dry run and the write: the write's 409 in the form, no reload notice, nothing written", async () => {
    const h = open();
    const form = await openEditor("hostedSites");
    addSite(form, 1, "docs", "https://docs.example.org/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostedSites?" });
    stateOf(h).siteNamesHeld = { docs: "account" };
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await within(form).findByText(/^Refused: a site would take a name the platform already uses: "docs" \(an account\)/)).toBeTruthy();
    expect(screen.queryByText(/^Another administrator changed the platform configuration/)).toBeNull();
    expect(stateOf(h).rows.hostedSites).toBeUndefined();
    expect(h.calls.filter((c) => c === "admin PUT admin/platform-config/hostedSites")).toHaveLength(2);
  });

  it("[PBHS10] a change of a site's header only: the confirmation, the history and the revert show what changes", async () => {
    const h = open({ state: seeded((s) => (s.rows.hostedSites = { value: DOCS, updatedAt: 1, updatedBy: by })) });
    const form = await openEditor("hostedSites");
    type(form, "Response headers: docs", "x-robots-tag: none");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const after = DOCS_TEXT.replace("x-robots-tag: noindex", "x-robots-tag: none");
    const dialog = await screen.findByRole("dialog", { name: "Change hostedSites?" });
    expect(within(dialog).getByText(DOCS_TEXT)).toBeTruthy();
    expect(within(dialog).getByText(after)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/hostedSites changed\./)).toBeTruthy();
    const rev = stateOf(h).rev;
    fireEvent.click(screen.getByRole("button", { name: "History of changes" }));
    const history = await screen.findByRole("dialog", { name: "History of changes" });
    expect(await within(history).findByText(`${DOCS_TEXT} → ${after}`)).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: `Revert hostedSites to before revision ${rev}` }));
    const revert = await screen.findByRole("dialog", { name: `Revert hostedSites to before revision ${rev}?` });
    expect(within(revert).getByText(after)).toBeTruthy();
    expect(within(revert).getByText(DOCS_TEXT)).toBeTruthy();
  });

  it("[PBHS12] removing a site keeps the next site's fields (stable items), the new route's name takes the focus", async () => {
    open();
    const form = await openEditor("hostedSites");
    addSite(form, 1, "one", "https://one.example.org/");
    addSite(form, 2, "two", "https://two.example.org/");
    const second = within(form).getByLabelText("Name of site 2");
    fireEvent.click(within(form).getByRole("button", { name: "Remove one" }));
    expect(within(form).getByLabelText("Name of site 1")).toBe(second);
    expect((second as HTMLInputElement).value).toBe("two");
    fireEvent.click(screen.getByRole("button", { name: "Change adapterRoutes" }));
    const routes = await screen.findByRole("form", { name: "Change adapterRoutes" });
    fireEvent.click(within(routes).getByRole("button", { name: "Add a route" }));
    await waitFor(() => expect(document.activeElement).toBe(within(routes).getByLabelText("Route 1")));
  });

  it("[PBHS11] both rows are checked on every core: where the row would not apply is said before the write", async () => {
    const state = seeded((s) => (s.localByCore["core-b"] = { hostedSites: { docs: { static: "/srv/docs/" } }, adapterRoutes: {} }));
    const h = open({ state, cores: CORES });
    const form = await openEditor("hostedSites");
    addSite(form, 1, "docs", "https://docs.example.org/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change hostedSites?" });
    expect(within(within(dialog).getByTestId("other-cores")).getByText(/^core-b: The core refused this value, its configuration would not be valid with it: hostedSites\.docs: a site of this core's files/)).toBeTruthy();
    expect(h.calls).toContain("admin PUT admin/platform-config/hostedSites @core-b");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Change adapterRoutes" }));
    const routes = await screen.findByRole("form", { name: "Change adapterRoutes" });
    fireEvent.click(within(routes).getByRole("button", { name: "Add a route" }));
    type(routes, "Route 1", "calendar");
    fireEvent.click(within(routes).getByRole("button", { name: "Save" }));
    const second = await screen.findByRole("dialog", { name: "Change adapterRoutes?" });
    expect(within(within(second).getByTestId("not-applied-cores")).getByText(/^Not applied on core-b: no route the row names \(calendar\) has an upstream/)).toBeTruthy();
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
    type(form, "Route 1", "calendar");
    type(form, "Paths it also claims: calendar", "/adapter/calendar/\n/.well-known/oauth-protected-resource/adapter/calendar/");
    fireEvent.click(within(form).getByRole("button", { name: "Add a route" }));
    type(form, "Route 2", "maps");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Change adapterRoutes?" });
    expect(within(dialog).getByText(/a route is served on a core whose files give its upstream/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change it" }));
    expect(await screen.findByText(/adapterRoutes changed\./)).toBeTruthy();
    expect(stateOf(h).rows.adapterRoutes.value).toEqual({ calendar: { paths: ["/adapter/calendar/", "/.well-known/oauth-protected-resource/adapter/calendar/"] }, maps: { paths: [] } });
    await waitFor(() => expect(within(screen.getByText("adapterRoutes", { selector: "code" }).closest("tr") as HTMLElement).getByText("Not served on this core (no upstream in its files): maps")).toBeTruthy());
    // The row gives calendar its paths, its files still give it its upstream: listed on both lines.
    const after = screen.getByText("adapterRoutes", { selector: "code" }).closest("tr") as HTMLElement;
    expect(within(after).getByText("Platform row: calendar (/adapter/calendar/, /.well-known/oauth-protected-resource/adapter/calendar/), maps")).toBeTruthy();
    expect(within(after).getByText("This core's files also declare: calendar")).toBeTruthy();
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
    type(form, "Route 1", "maps");
    type(form, "Paths it also claims: maps", "/api/maps/");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/^"\/api\/maps\/": a path starts with \/adapter\/<name>\//)).toBeTruthy();
    expect(h.calls.filter((c) => c.startsWith("admin PUT"))).toHaveLength(0);
    const refused = (await h
      .call("admin", "admin/platform-config/adapterRoutes", { method: "PUT", body: JSON.stringify({ value: { maps: { paths: ["/api/maps/"] } }, validateOnly: true }) })
      .catch((e: unknown) => e)) as ApiError;
    expect(refused.status).toBe(400);
    expect(refused.message).toBe('The value of "adapterRoutes" is refused: adapterRoutes.maps.paths: "/api/maps/" must start with /adapter/maps/ or /.well-known/<label>/adapter/maps/.');
    // As the core: a well-known path the core serves itself is refused.
    const served = (await h
      .call("admin", "admin/platform-config/adapterRoutes", { method: "PUT", body: JSON.stringify({ value: { maps: { paths: ["/.well-known/acme-challenge/adapter/maps/"] } }, validateOnly: true }) })
      .catch((e: unknown) => e)) as ApiError;
    expect(served.message).toBe('The value of "adapterRoutes" is refused: adapterRoutes.maps.paths: "/.well-known/acme-challenge/adapter/maps/" /.well-known/acme-challenge/ is served by the core.');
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
