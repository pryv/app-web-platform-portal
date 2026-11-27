import { describe, expect, it } from "vitest";
import { cspProblems, NOT_FOUND_HTML, pageFile, rewriteForRoute, rootPrefix } from "../../scripts/pages.mjs";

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
  });
});
