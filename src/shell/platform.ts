/**
 * Where the platform's API is, derived from where the portal is served. Never
 * taken from the URL's query: a crafted link must not send a password to a
 * platform the operator did not choose.
 *
 * - dnsLess (site served at `<publicUrl>/<site>/`): the API root is the
 *   parent of the base path, on the same origin.
 * - DNS topology (site served at `https://<site>.<domain>/`): the API root is
 *   `https://reg.<domain>/`. A core does not answer `/system/*` there: those
 *   calls go to a core the portal finds at boot (`findSystemRoot`).
 * - A custom build or a portal hosted outside the platform sets
 *   `platform.apiRoot` in its `settings.json`.
 */

export interface PlatformLocation {
  /** API root with a trailing slash: `/system/*` and `/service/info` are below it. */
  apiRoot: string;
  topology: "dnsLess" | "dns" | "configured";
}

export function resolvePlatform(
  location: { origin: string; hostname: string; protocol: string },
  basePath: string,
  configuredApiRoot?: string | null,
): PlatformLocation {
  if (configuredApiRoot) {
    return { apiRoot: withSlash(configuredApiRoot), topology: "configured" };
  }
  if (basePath !== "/") {
    const parent = basePath.replace(/[^/]+\/$/, "");
    return { apiRoot: location.origin + parent, topology: "dnsLess" };
  }
  const labels = location.hostname.split(".");
  const domain = labels.length > 2 ? labels.slice(1).join(".") : location.hostname;
  return { apiRoot: `${location.protocol}//reg.${domain}/`, topology: "dns" };
}

/**
 * The site name the portal is served under on the origin of the API root
 * (`<publicUrl>/<site>/`): the last segment of its base path when the portal
 * and the API root share an origin and the portal is not at its root; null
 * when the portal has an origin of its own.
 */
export function servedUnder(apiRoot: string, ownOrigin: string, basePath: string): string | null {
  let rootOrigin: string;
  try {
    rootOrigin = new URL(apiRoot).origin;
  } catch {
    return null;
  }
  if (rootOrigin !== ownOrigin || basePath === "/") return null;
  const segments = basePath.split("/").filter((s) => s !== "");
  return segments.length > 0 ? decodeURIComponent(segments[segments.length - 1]) : null;
}

/** The API endpoint of an account, from the service info `api` template. */
export function apiEndpointFor(apiTemplate: string, username: string): string {
  return withSlash(apiTemplate.replace("{username}", encodeURIComponent(username)));
}

/**
 * The base URL of an account's home core for `/system/*` calls: the origin of
 * its API endpoint when the template puts the username in the host (DNS
 * topology), else `fallback` (the address the portal sends `/system/*` to).
 */
export function homeCoreRoot(apiTemplate: string, apiEndpoint: string, fallback: string): string {
  const host = apiTemplate.replace(/^https?:\/\//, "").split("/")[0];
  return host.includes("{username}") ? new URL(apiEndpoint).origin + "/" : fallback;
}

/**
 * Whether `url` is a host of the platform the API root belongs to: the API
 * root's own origin (dnsLess, loopback development), or an `https:` host
 * equal to the API root's host or under its parent domain (`reg.example.com`
 * -> `example.com` and `*.example.com`; a two-label host is its own parent; an
 * IP address only matches itself). The admin and personal tokens only go to
 * such hosts.
 */
export function isPlatformUrl(url: string, apiRoot: string): boolean {
  let target: URL;
  let root: URL;
  try {
    target = new URL(url);
    root = new URL(apiRoot);
  } catch {
    return false;
  }
  if (target.username !== "" || target.password !== "") return false;
  if (target.origin === root.origin) return true;
  if (target.protocol !== "https:") return false;
  const host = target.hostname.toLowerCase();
  const rootHost = root.hostname.toLowerCase();
  if (host === rootHost) return true;
  if (/^[\d.]+$/.test(rootHost) || rootHost.startsWith("[")) return false;
  const labels = rootHost.split(".");
  const parent = labels.length >= 3 ? labels.slice(1).join(".") : rootHost;
  return host === parent || host.endsWith("." + parent);
}

export function withSlash(url: string): string {
  return url.endsWith("/") ? url : url + "/";
}
