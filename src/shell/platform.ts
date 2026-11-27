/**
 * Where the platform's API is, derived from where the portal is served. Never
 * taken from the URL's query: a crafted link must not send a password to a
 * platform the operator did not choose.
 *
 * - dnsLess (site served at `<publicUrl>/<site>/`): the API root is the
 *   parent of the base path, on the same origin.
 * - DNS topology (site served at `https://<site>.<domain>/`): the API root is
 *   `https://reg.<domain>/`.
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

/** The API endpoint of an account, from the service info `api` template. */
export function apiEndpointFor(apiTemplate: string, username: string): string {
  return withSlash(apiTemplate.replace("{username}", encodeURIComponent(username)));
}

/**
 * The base URL of an account's home core for `/system/*` calls: the origin of
 * its API endpoint when the template puts the username in the host (DNS
 * topology), else the platform's API root.
 */
export function homeCoreRoot(apiTemplate: string, apiEndpoint: string, apiRoot: string): string {
  const host = apiTemplate.replace(/^https?:\/\//, "").split("/")[0];
  return host.includes("{username}") ? new URL(apiEndpoint).origin + "/" : apiRoot;
}

export function withSlash(url: string): string {
  return url.endsWith("/") ? url : url + "/";
}
