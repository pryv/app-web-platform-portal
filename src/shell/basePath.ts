/**
 * The path the portal is served under, found at run time so one build works
 * at `/` (DNS topology), under `/<site>/` (dnsLess) and under any folder of a
 * static host.
 *
 * The build's asset URLs are relative and every chunk lives in `assets/`, so
 * the base is the folder above the running chunk's own URL
 * (`https://host/admin/assets/index-abc.js` -> `/admin/`). Under the dev
 * server, sources are not in `assets/`: Vite's base (`/`) is used instead.
 */
export function baseFromAssetUrl(assetUrl: string, assetsDir = "assets"): string | null {
  let path: string;
  try {
    // Repeated slashes (`/admin//assets/`) collapse: the API root is derived
    // from the base, and `/admin//` would have no parent.
    path = new URL(assetUrl).pathname.replace(/\/{2,}/g, "/");
  } catch {
    return null;
  }
  const marker = `/${assetsDir}/`;
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  return path.slice(0, at + 1);
}

/** The base path, with leading and trailing slashes. */
export function detectBasePath(
  moduleUrl: string = import.meta.url,
  devBase: string = import.meta.env.DEV ? import.meta.env.BASE_URL : "/",
): string {
  return baseFromAssetUrl(moduleUrl) ?? (devBase.startsWith("/") ? devBase : "/");
}

/**
 * The page's icon links (`./favicon.svg`, `../favicon.svg` on a route page)
 * resolve against the address of the page as loaded. The router then changes
 * the address without a load, and a browser that fetches the icon again
 * resolves the relative link against the new one (`/admin/setup/favicon.svg`,
 * a 404): each link is pinned to the URL it had at load.
 */
export function pinIconLinks(doc: Document = document): void {
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"][href]')) {
    if (link.href !== "") link.setAttribute("href", link.href);
  }
}

/** React Router's `basename`: the base path without its trailing slash (`/` stays `/`). */
export function routerBasename(basePath: string): string {
  return basePath === "/" ? "/" : basePath.replace(/\/$/, "");
}
