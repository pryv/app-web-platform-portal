// Helpers to publish one relative-base build as static pages (see README,
// "Serving"). Pure functions, unit-tested from src/shell/pages.test.ts.

/** The file a route is published as: `<route>/index.html` (the root page is `index.html`). */
export function pageFile(route) {
  return route === "" ? "index.html" : `${route}/index.html`;
}

/**
 * The prefix that takes a page back to the build's root. A page at
 * `developer/x-example/index.html` is answered at `.../developer/x-example/`
 * (static hosts redirect the slash-less form to it), so it needs `../../`.
 */
export function rootPrefix(route) {
  return route === "" ? "./" : "../".repeat(route.split("/").length);
}

/** Rewrite the build's relative `src="./..."` and `href="./..."` URLs for a page's depth. */
export function rewriteForRoute(html, route) {
  const prefix = rootPrefix(route);
  return html.replace(/\b(src|href)="\.\/(?!\/)/g, `$1="${prefix}`);
}

/**
 * Problems that would break the page under the documented CSP
 * (`script-src 'self'; style-src 'self'`, no `unsafe-inline`) or make it
 * load something from another host.
 */
export function cspProblems(html) {
  const problems = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc=/i.test(m[1])) problems.push("inline <script>");
  }
  if (/<style\b/i.test(html)) problems.push("inline <style>");
  if (/\sstyle\s*=/i.test(html)) problems.push("style attribute");
  if (/\son[a-z]+\s*=/i.test(html)) problems.push("inline event handler");
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/gi)) {
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(m[1]) || /^javascript:/i.test(m[1])) problems.push(`external URL ${m[1]}`);
    else if (m[1].startsWith("/")) problems.push(`absolute path ${m[1]} (breaks the relative-base build)`);
  }
  return problems;
}

/** The static 404 page: no asset, no script, no link (its depth is unknown). */
export const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Page not found</title>
  </head>
  <body>
    <h1>Page not found</h1>
    <p>This address is not a page of the portal. Open the portal from its home address.</p>
  </body>
</html>
`;
