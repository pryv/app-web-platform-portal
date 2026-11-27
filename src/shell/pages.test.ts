import { describe, expect, it } from "vitest";
import { allowances, corePortalCsp, sourcesFor } from "../../scripts/csp.mjs";
import { cspProblems, cssProblems, jsProblems, NOT_FOUND_HTML, pageFile, rewriteForRoute, rootPrefix } from "../../scripts/pages.mjs";

const BUILT = `<!doctype html><html><head>
<link rel="icon" type="image/svg+xml" href="./favicon.svg" />
<script type="module" crossorigin src="./assets/index-a1.js"></script>
<link rel="stylesheet" crossorigin href="./assets/index-b2.css">
</head><body><div id="root"></div></body></html>`;

describe("[PAGE] static pages of the relative-base build", () => {
  it("[PAGE1] each route is a folder page with the prefix of its depth", () => {
    expect(pageFile("")).toBe("index.html");
    expect(pageFile("overview")).toBe("overview/index.html");
    expect(rootPrefix("")).toBe("./");
    expect(rootPrefix("overview")).toBe("../");
    expect(rootPrefix("developer/x-example")).toBe("../../");
  });

  it("[PAGE2] every relative URL is rewritten, nothing else", () => {
    const out = rewriteForRoute(BUILT, "developer/x-example");
    expect(out).toContain('href="../../favicon.svg"');
    expect(out).toContain('src="../../assets/index-a1.js"');
    expect(out).toContain('href="../../assets/index-b2.css"');
    expect(out).not.toContain('"./');
    expect(rewriteForRoute(BUILT, "")).toBe(BUILT);
  });

  it("[PAGE3] the CSP check accepts the build and refuses what the policy blocks", () => {
    expect(cspProblems(BUILT)).toEqual([]);
    expect(cspProblems(NOT_FOUND_HTML)).toEqual([]);
    expect(cspProblems("<script>alert(1)</script>")).toEqual(["inline <script>"]);
    expect(cspProblems('<div style="color:red" onclick="x()"></div><style>p{}</style>')).toHaveLength(3);
    expect(cspProblems('<script src="https://cdn.example.org/x.js"></script>')).toEqual(["external URL https://cdn.example.org/x.js"]);
    expect(cspProblems('<link href="/assets/x.css">')[0]).toMatch(/absolute path/);
    expect(cspProblems('<img src="data:image/png;base64,AAAA">')[0]).toMatch(/data: URL/);
  });

  it("[PAGE4] the checks follow the core's exact CSP string", () => {
    expect(corePortalCsp("example.com")).toBe(
      "default-src 'self'; connect-src 'self' https://*.example.com; object-src 'none'; base-uri 'self'; form-action 'self'",
    );
    expect(allowances(corePortalCsp())).toEqual({ inlineScript: false, inlineStyle: false, dataImages: false, dataFonts: false });
    expect(sourcesFor(corePortalCsp(), "img-src")).toEqual(["'self'"]);
    // A wider policy widens the checks accordingly.
    const wide = allowances("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'");
    expect(cspProblems('<img src="data:image/png;base64,AAAA"><p style="x"></p>', wide)).toEqual([]);
  });

  it("[PAGE5] built CSS and JS: no data: URL, nothing from another host", () => {
    expect(cssProblems(".a{color:red}.b{background:url(../assets/x.png)}")).toEqual([]);
    expect(cssProblems('.a{background-image:url("data:image/svg+xml,%3csvg")}')[0]).toMatch(/data: URL in CSS/);
    expect(cssProblems("@font-face{src:url(https://fonts.example.org/x.woff2)}")[0]).toMatch(/external URL/);
    expect(cssProblems('@import url("https://cdn.example.org/x.css");')).toContain("imports a stylesheet from another host");
    expect(jsProblems('const a={data:null};const l=["data:","blob:"];')).toEqual([]);
    expect(jsProblems('const logo="data:image/png;base64,AAAA";')[0]).toMatch(/assetsInlineLimit/);
    expect(jsProblems('fetch("https://fonts.googleapis.com/css")')).toEqual(["loads a third-party font"]);
  });
});
