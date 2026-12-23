import { describe, expect, it } from "vitest";
import { baseFromAssetUrl, detectBasePath, pinIconLinks, routerBasename } from "./basePath";
import { apiEndpointFor, homeCoreRoot, isPlatformUrl, resolvePlatform, servedUnder } from "./platform";

describe("[BASE] base path at run time", () => {
  it("[BASE5] the icon link keeps the address it had at load when the router changes the page address", () => {
    window.history.replaceState(null, "", "/admin/");
    const link = document.createElement("link");
    link.rel = "icon";
    link.setAttribute("href", "./favicon.svg");
    document.head.append(link);
    try {
      pinIconLinks();
      window.history.pushState(null, "", "/admin/setup/first-admin");
      expect(link.href).toBe(`${window.location.origin}/admin/favicon.svg`);
    } finally {
      link.remove();
      window.history.replaceState(null, "", "/");
    }
  });

  it("[BASE1] the folder above assets/, whatever the address", () => {
    expect(baseFromAssetUrl("https://admin.example.com/assets/index-a1.js")).toBe("/");
    expect(baseFromAssetUrl("https://core.example.com/admin/assets/index-a1.js")).toBe("/admin/");
    expect(baseFromAssetUrl("http://10.0.0.5:3000/portal/assets/index-a1.js")).toBe("/portal/");
    expect(baseFromAssetUrl("https://pryv.github.io/app-web-platform-portal/0.1.0/assets/x.js")).toBe(
      "/app-web-platform-portal/0.1.0/",
    );
  });

  it("[BASE2] the chunk's own assets/ wins over an earlier one in the path", () => {
    expect(baseFromAssetUrl("https://h.example.com/assets/site/assets/x.js")).toBe("/assets/site/");
  });

  it("[BASE3] dev server sources (no assets/): the dev base", () => {
    expect(baseFromAssetUrl("http://localhost:5173/src/shell/basePath.ts")).toBeNull();
    expect(detectBasePath("http://localhost:5173/src/shell/basePath.ts", "/")).toBe("/");
    expect(detectBasePath("http://localhost:5173/src/shell/basePath.ts", "./")).toBe("/");
  });

  it("[BASE3b] repeated slashes collapse, so the API root stays the site's parent", () => {
    expect(baseFromAssetUrl("https://core.example.com/admin//assets/index-a1.js")).toBe("/admin/");
    expect(baseFromAssetUrl("https://core.example.com//admin/assets/index-a1.js")).toBe("/admin/");
  });

  it("[BASE4] router basename has no trailing slash", () => {
    expect(routerBasename("/")).toBe("/");
    expect(routerBasename("/admin/")).toBe("/admin");
  });
});

describe("[PLAT] platform location", () => {
  const loc = (url: string) => {
    const u = new URL(url);
    return { origin: u.origin, hostname: u.hostname, protocol: u.protocol };
  };

  it("[PLAT1] dnsLess: the API root is the parent of the site, same origin", () => {
    expect(resolvePlatform(loc("https://core.example.com/admin/users"), "/admin/")).toEqual({
      apiRoot: "https://core.example.com/",
      topology: "dnsLess",
    });
    expect(resolvePlatform(loc("http://10.0.0.5:3000/admin/"), "/admin/").apiRoot).toBe("http://10.0.0.5:3000/");
    expect(resolvePlatform(loc("https://h.example.com/pryv/admin/"), "/pryv/admin/").apiRoot).toBe("https://h.example.com/pryv/");
  });

  it("[PLAT2] DNS topology: reg.<domain> of the site's host", () => {
    expect(resolvePlatform(loc("https://admin.pryv.example.com/"), "/")).toEqual({
      apiRoot: "https://reg.pryv.example.com/",
      topology: "dns",
    });
  });

  it("[PLAT3] settings.json apiRoot wins (custom builds, portals outside the platform)", () => {
    expect(resolvePlatform(loc("https://portal.other.org/"), "/", "https://reg.pryv.example.com")).toEqual({
      apiRoot: "https://reg.pryv.example.com/",
      topology: "configured",
    });
  });

  it("[PLAT4] account endpoints and home core", () => {
    expect(apiEndpointFor("https://{username}.pryv.example.com/", "alice")).toBe("https://alice.pryv.example.com/");
    expect(apiEndpointFor("https://core.example.com/{username}", "alice")).toBe("https://core.example.com/alice/");
    expect(homeCoreRoot("https://{username}.pryv.example.com/", "https://alice.pryv.example.com/", "https://reg.pryv.example.com/")).toBe(
      "https://alice.pryv.example.com/",
    );
    expect(homeCoreRoot("https://core.example.com/{username}/", "https://core.example.com/alice/", "https://core.example.com/")).toBe(
      "https://core.example.com/",
    );
  });

  it("[PLAT5] platform hosts: the API root's origin, or https under its parent domain", () => {
    const root = "https://reg.pryv.example.com/";
    expect(isPlatformUrl("https://core-b.pryv.example.com/", root)).toBe(true);
    expect(isPlatformUrl("https://pryv.example.com/", root)).toBe(true);
    expect(isPlatformUrl("https://reg.pryv.example.com:8443/", root)).toBe(true);
    expect(isPlatformUrl("https://core.evil.example.org/", root)).toBe(false);
    expect(isPlatformUrl("https://pryv.example.com.evil.org/", root)).toBe(false);
    expect(isPlatformUrl("https://xpryv.example.com/", root)).toBe(false);
    expect(isPlatformUrl("http://core-b.pryv.example.com/", root)).toBe(false);
    expect(isPlatformUrl("https://user:pw@core-b.pryv.example.com/", root)).toBe(false);
    expect(isPlatformUrl("not a url", root)).toBe(false);
    // dnsLess and loopback development: the API root's own origin.
    expect(isPlatformUrl("http://10.0.0.5:3000/x/", "http://10.0.0.5:3000/")).toBe(true);
    expect(isPlatformUrl("https://10.0.0.6/", "https://10.0.0.5/")).toBe(false);
    // A two-label API root host is its own parent.
    expect(isPlatformUrl("https://core-a.pryv.me/", "https://pryv.me/")).toBe(true);
    expect(isPlatformUrl("https://other.me/", "https://pryv.me/")).toBe(false);
  });

  it("[PLAT6] served under a path of the API root's origin: the site name; an origin of its own: none", () => {
    // Without DNS: `<publicUrl>/admin/`, the API root its parent on the same origin.
    expect(servedUnder("https://core.example.com/", "https://core.example.com", "/admin/")).toBe("admin");
    expect(servedUnder("https://core.example.com/pryv/", "https://core.example.com", "/pryv/admin/")).toBe("admin");
    // DNS topology (`admin.<domain>` at its root, API on `reg.`) and a portal outside the platform.
    expect(servedUnder("https://reg.pryv.example.com/", "https://admin.pryv.example.com", "/")).toBeNull();
    expect(servedUnder("https://core.example.com/", "https://portal.example.org", "/admin/")).toBeNull();
    // The API root's origin at its root: nothing to share a path with.
    expect(servedUnder("https://core.example.com/", "https://core.example.com", "/")).toBeNull();
    expect(servedUnder("not a url", "https://core.example.com", "/admin/")).toBeNull();
  });
});
