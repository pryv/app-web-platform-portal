// A local stand-in for GitHub Pages serving one repository's project site
// (`https://<owner>.github.io/<repo>/`), for the serving tests: a file is
// served as is, a folder with a trailing slash serves its index.html, a
// folder without it answers 301 to the slash form, `<path>.html` is tried,
// and any other path under the site answers 404 with the site's root
// 404.html (GitHub's own page when there is none).
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join, normalize } from "node:path";

export const GITHUB_DEFAULT_404 = "<!doctype html><title>Site not found</title><p>GitHub Pages default page</p>";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

function typeOf(file) {
  const ext = /\.[a-z0-9]+$/i.exec(file)?.[0] ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

/** `{ status, headers, body }` for a GET of `urlPath` on the site of `repo` whose files are in `root`. */
export function resolvePages(root, repo, urlPath) {
  const prefix = `/${repo}`;
  const notFound = () => {
    const file = join(root, "404.html");
    return existsSync(file)
      ? { status: 404, headers: { "content-type": TYPES[".html"] }, body: readFileSync(file) }
      : { status: 404, headers: { "content-type": TYPES[".html"] }, body: Buffer.from(GITHUB_DEFAULT_404) };
  };
  const path = decodeURIComponent(urlPath.split("?")[0]);
  if (path !== prefix && !path.startsWith(`${prefix}/`)) return { status: 404, headers: {}, body: Buffer.from(GITHUB_DEFAULT_404) };
  const rel = normalize(path.slice(prefix.length) || "/");
  if (rel.startsWith("..")) return notFound();
  const target = join(root, rel);
  if (existsSync(target) && statSync(target).isDirectory()) {
    if (!path.endsWith("/")) return { status: 301, headers: { location: `${path}/` }, body: Buffer.alloc(0) };
    const index = join(target, "index.html");
    return existsSync(index) ? { status: 200, headers: { "content-type": TYPES[".html"] }, body: readFileSync(index) } : notFound();
  }
  if (existsSync(target)) return { status: 200, headers: { "content-type": typeOf(target) }, body: readFileSync(target) };
  if (existsSync(`${target}.html`)) return { status: 200, headers: { "content-type": TYPES[".html"] }, body: readFileSync(`${target}.html`) };
  return notFound();
}

/** An HTTP server answering with `resolvePages` (listen on port 0 for a free port). */
export function pagesServer(root, repo) {
  return createServer((req, res) => {
    const out = resolvePages(root, repo, req.url ?? "/");
    res.writeHead(out.status, out.headers);
    res.end(req.method === "HEAD" ? undefined : out.body);
  });
}
