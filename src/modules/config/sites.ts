/**
 * The platform rows of the hosted sites (`hostedSites`) and of the adapter
 * routes (`adapterRoutes`), as the form edits them. Both are objects the
 * cores merge by name with their own files' value: a row only adds proxied
 * sites (a core whose files define one of its names does not apply it), and
 * gives the names and paths of routes whose upstream each core's files give.
 * The form edits the row alone, never the files' entries. The checks here
 * are the core's schema and value checks that need nothing but the value; the
 * core checks again, and also refuses a site name the platform already uses
 * (409 `hosted-site-name-in-use`) and a public host it cannot verify here.
 */

/** The response headers a row may set on a site (the core's allow-list). */
export const ROW_SITE_HEADERS: readonly string[] = [
  "cache-control",
  "content-security-policy",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "permissions-policy",
  "x-robots-tag",
];
export const MAX_ROW_SITES = 20;
export const MAX_ROW_ROUTES = 50;
export const MAX_ROUTE_PATHS = 10;

/** The keys whose row the cores merge with their files' value by name (the form edits the row only). */
export const MERGED_ROW_KEYS: readonly string[] = ["hostedSites", "adapterRoutes"];

/** A DNS label, as a site or a route names itself. */
const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** Names the distribution answers itself. */
const DISTRIBUTION_NAMES = ["reg", "access", "mfa", "lsc"];
// Control characters are refused apart (`hasControl`).
const PROXY_RE = /^https:\/\/[^\s"'<>\\@/?#]+(\/[^\s"'<>\\?#]*)?$/;
const FRAME_ANCESTOR_RE = /^('self'|'none'|https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?)$/;
const ROUTE_PATH_RE = /^\/[^\s?#%]*\/$/;
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v != null && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * A site of the row; `headers`: one `name: value` line each; `hsts` "": not
 * set (the core's default, `auto`); `forwardQuery`: the core's default is to
 * forward the query string, so only `false` is written.
 */
export interface SiteItem {
  name: string;
  proxy: string;
  headers: string[];
  frameAncestors: string[];
  hsts: "" | "auto" | "always";
  forwardQuery: boolean;
}

/** A route of the row: its name and the paths it claims besides `/adapter/<name>/`. */
export interface RouteItem {
  name: string;
  paths: string[];
}

/** A refusal of the form: a message key of `config:invalid.*`, and what it names. */
export type ModelProblem = { error: string; line?: string };

/** The names of an object value (a row, or what a core reads), none for anything else. */
export const namesOf = (value: unknown): string[] => (isObject(value) ? Object.keys(value) : []);

export function sitesToModel(value: unknown): SiteItem[] {
  if (!isObject(value)) return [];
  return Object.entries(value).map(([name, raw]) => {
    const site = isObject(raw) ? raw : {};
    const headers = isObject(site.headers) ? Object.entries(site.headers).map(([h, v]) => `${h}: ${typeof v === "string" ? v : JSON.stringify(v)}`) : [];
    return {
      name,
      proxy: typeof site.proxy === "string" ? site.proxy : "",
      headers,
      frameAncestors: strings(site.frameAncestors),
      hsts: site.hsts === "auto" || site.hsts === "always" ? site.hsts : "",
      forwardQuery: site.forwardQuery !== false,
    };
  });
}

/** A header line `name: value` (the name in lower case), or null when it is not one. */
function headerOf(line: string): { name: string; value: string } | null {
  const at = line.indexOf(":");
  if (at <= 0) return null;
  return { name: line.slice(0, at).trim().toLowerCase(), value: line.slice(at + 1).trim() };
}

const lines = (list: readonly string[]) => list.map((s) => s.trim()).filter((s) => s !== "");

export function sitesFromModel(model: readonly SiteItem[]): Obj {
  const out: Obj = {};
  for (const s of model) {
    const site: Obj = { proxy: s.proxy.trim() };
    const headers = lines(s.headers).flatMap((l) => headerOf(l) ?? []);
    if (headers.length > 0) site.headers = Object.fromEntries(headers.map((h) => [h.name, h.value]));
    const ancestors = lines(s.frameAncestors);
    if (ancestors.length > 0) site.frameAncestors = ancestors;
    if (s.hsts !== "") site.hsts = s.hsts;
    if (!s.forwardQuery) site.forwardQuery = false;
    out[s.name.trim()] = site;
  }
  return out;
}

/** A name of a site or a route, checked as the core does; `kind` for the messages. */
function nameProblem(raw: string, n: number, seen: Set<string>, kind: "site" | "route"): ModelProblem | null {
  const name = raw.trim();
  if (!NAME_RE.test(name)) return { error: `invalid.${kind}Name`, line: name === "" ? `(${kind} ${n})` : name };
  if (seen.has(name)) return { error: `invalid.${kind}Duplicate`, line: name };
  seen.add(name);
  return null;
}

/** Why the form's sites are refused, or null. */
export function sitesProblem(model: readonly SiteItem[]): ModelProblem | null {
  if (model.length === 0) return { error: "invalid.sitesNone" };
  if (model.length > MAX_ROW_SITES) return { error: "invalid.sitesTooMany" };
  const seen = new Set<string>();
  for (const [i, s] of model.entries()) {
    const p = nameProblem(s.name, i + 1, seen, "site");
    if (p != null) return p;
    const name = s.name.trim();
    if (DISTRIBUTION_NAMES.includes(name)) return { error: "invalid.siteDistribution", line: name };
    let url: URL | null = null;
    try {
      url = new URL(s.proxy.trim());
    } catch {
      url = null;
    }
    const proxy = s.proxy.trim();
    if (url == null || !PROXY_RE.test(proxy) || hasControl(proxy) || proxy.length > 2048) return { error: "invalid.siteProxy", line: name };
    for (const line of lines(s.headers)) {
      const h = headerOf(line);
      if (h == null || !ROW_SITE_HEADERS.includes(h.name)) return { error: "invalid.siteHeader", line: `${name}: ${line}` };
      if (h.value === "" || h.value.length > 4096 || hasControl(h.value)) return { error: "invalid.siteHeaderValue", line: `${name}: ${h.name}` };
    }
    const names = lines(s.headers).map((l) => headerOf(l)?.name);
    if (new Set(names).size !== names.length) return { error: "invalid.siteHeaderTwice", line: name };
    const ancestors = lines(s.frameAncestors);
    const bad = ancestors.find((a) => !FRAME_ANCESTOR_RE.test(a) || a.length > 270);
    if (bad != null) return { error: "invalid.siteFrameAncestor", line: `${name}: ${bad}` };
    if (new Set(ancestors).size !== ancestors.length || ancestors.length > 20 || (ancestors.includes("'none'") && ancestors.length > 1)) {
      return { error: "invalid.siteFrameAncestors", line: name };
    }
  }
  return null;
}

export function routesToModel(value: unknown): RouteItem[] {
  if (!isObject(value)) return [];
  return Object.entries(value).map(([name, raw]) => ({ name, paths: strings(isObject(raw) ? raw.paths : undefined) }));
}

export function routesFromModel(model: readonly RouteItem[]): Obj {
  return Object.fromEntries(model.map((r) => [r.name.trim(), { paths: lines(r.paths) }]));
}

/** As the core's check of a claimed path of route `name`: true when it is refused. */
function routePathProblem(p: string, name: string): boolean {
  if (!ROUTE_PATH_RE.test(p) || hasControl(p) || p.length > 300 || p.includes("//")) return true;
  if (p.slice(1, -1).split("/").some((s) => s === "." || s === "..")) return true;
  if (p.startsWith(`/adapter/${name}/`)) return false;
  return !new RegExp(`^/\\.well-known/[^/]+/adapter/${name}/`).test(p);
}

/** Why the form's routes are refused, or null. */
export function routesProblem(model: readonly RouteItem[]): ModelProblem | null {
  if (model.length === 0) return { error: "invalid.routesNone" };
  if (model.length > MAX_ROW_ROUTES) return { error: "invalid.routesTooMany" };
  const seen = new Set<string>();
  for (const [i, r] of model.entries()) {
    const p = nameProblem(r.name, i + 1, seen, "route");
    if (p != null) return p;
    const name = r.name.trim();
    if (name === "adapter") return { error: "invalid.routeAdapter", line: name };
    const paths = lines(r.paths);
    if (paths.length > MAX_ROUTE_PATHS || new Set(paths).size !== paths.length) return { error: "invalid.routePaths", line: name };
    const bad = paths.find((x) => routePathProblem(x, name));
    if (bad != null) return { error: "invalid.routePath", line: bad };
  }
  return null;
}

/** The sites of a value in one line: `docs: https://docs.example.com/, admin: static folder`; null when it is not an object. */
export function sitesText(value: unknown, staticWord: string): string | null {
  if (!isObject(value)) return null;
  return Object.entries(value)
    .map(([name, raw]) => {
      const site = isObject(raw) ? raw : {};
      return `${name}: ${typeof site.proxy === "string" ? site.proxy : typeof site.static === "string" ? staticWord : "?"}`;
    })
    .join(", ");
}

/** The routes of a value in one line: `calendar (/adapter/calendar/, ...)`; null when it is not an object. */
export function routesText(value: unknown): string | null {
  if (!isObject(value)) return null;
  return Object.entries(value)
    .map(([name, raw]) => {
      const paths = strings(isObject(raw) ? raw.paths : undefined);
      return paths.length === 0 ? name : `${name} (${paths.join(", ")})`;
    })
    .join(", ");
}

/**
 * What a core's list says of a merged key, by name: the row's entries, the
 * entries of the core's own files (what it reads that the row does not name;
 * all it reads when the row does not apply there), and for the routes, the
 * row's routes the core does not serve (no upstream in its files).
 */
export function mergedParts(entry: { key: string; value?: unknown; effective: unknown; source: string }): { row: string[]; files: string[]; notServed: string[] } {
  const row = namesOf(entry.value);
  const applied = entry.source === "platform-db";
  const files = namesOf(entry.effective).filter((n) => !applied || !row.includes(n));
  const effective = isObject(entry.effective) ? entry.effective : {};
  const upstream = (n: string) => {
    const route = effective[n];
    return isObject(route) && typeof route.upstream === "string" && route.upstream !== "";
  };
  const notServed = entry.key === "adapterRoutes" && applied ? row.filter((n) => !upstream(n)) : [];
  return { row, files, notServed };
}
