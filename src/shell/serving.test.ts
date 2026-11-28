// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { layOutPages } from "../../scripts/pages-layout.mjs";
import { NOT_FOUND_HTML } from "../../scripts/pages.mjs";
import { GITHUB_DEFAULT_404, pagesServer, resolvePages } from "../../scripts/pages-stub.mjs";

const REPO = "app-web-platform-portal";
const dirs: string[] = [];

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "portal-pages-"));
  dirs.push(d);
  return d;
}

/** A tiny build with the layout of `npm run build`. */
function fakeBuild(): string {
  const dist = tmp();
  writeFileSync(join(dist, "index.html"), '<!doctype html><script type="module" src="./assets/a.js"></script>');
  writeFileSync(join(dist, "404.html"), NOT_FOUND_HTML);
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "assets", "a.js"), "export {};");
  mkdirSync(join(dist, "overview"));
  writeFileSync(join(dist, "overview", "index.html"), '<!doctype html><script type="module" src="../assets/a.js"></script>');
  return dist;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("[SERVE] the Pages tree a core proxies", () => {
  it("[SERVE1] the asset-free 404.html is at the root of the site, and the same bytes as the build's", () => {
    const pages = tmp();
    layOutPages({ dist: fakeBuild(), pages, version: "0.1.0", contracts: [1] });
    const root = readFileSync(join(pages, "404.html"), "utf8");
    expect(root).toBe(NOT_FOUND_HTML);
    expect(readFileSync(join(pages, "0.1.0", "404.html"), "utf8")).toBe(root);
    expect(root).not.toMatch(/<script|<link|<img|http-equiv|url\(/i);
  });

  it("[SERVE2] an unknown path under a version directory answers 404 with that page, never another repository's", async () => {
    const pages = tmp();
    layOutPages({ dist: fakeBuild(), pages, version: "0.1.0", contracts: [1] });
    const server = pagesServer(pages, REPO);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${REPO}`;
      for (const path of ["/0.1.0/nope", "/0.1.0/overview/nope/deeper", "/0.1.0/assets/missing.js", "/9.9.9/", "/c1/nope?x=1"]) {
        const res = await fetch(base + path, { redirect: "manual" });
        expect(res.status, path).toBe(404);
        expect(await res.text(), path).toBe(NOT_FOUND_HTML);
      }
      // Pages forms the core's proxy rewrites: a folder without its slash, then the page.
      const bare = await fetch(`${base}/0.1.0/overview`, { redirect: "manual" });
      expect(bare.status).toBe(301);
      expect(bare.headers.get("location")).toBe(`/${REPO}/0.1.0/overview/`);
      const page = await fetch(`${base}/0.1.0/overview/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("../assets/a.js");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("[SERVE3] without the root 404.html the miss shows a page that is not the portal's (what the root copy prevents)", () => {
    const pages = tmp();
    mkdirSync(join(pages, "0.1.0"));
    expect(resolvePages(pages, REPO, `/${REPO}/0.1.0/nope`).body.toString()).toBe(GITHUB_DEFAULT_404);
  });

  it("[SERVE4] a later version keeps the root 404.html and refuses to rewrite a published version", () => {
    const pages = tmp();
    layOutPages({ dist: fakeBuild(), pages, version: "0.1.0", contracts: [1] });
    const before = readFileSync(join(pages, "404.html"));
    layOutPages({ dist: fakeBuild(), pages, version: "0.2.0", contracts: [1] });
    expect(readFileSync(join(pages, "404.html")).equals(before)).toBe(true);
    expect(() => layOutPages({ dist: fakeBuild(), pages, version: "0.2.0", contracts: [1] })).toThrow(/already published/);
    const odd = fakeBuild();
    writeFileSync(join(odd, "404.html"), "<script>x</script>");
    expect(() => layOutPages({ dist: odd, pages, version: "0.3.0", contracts: [1] })).toThrow(/not the static 404 page/);
  });
});
