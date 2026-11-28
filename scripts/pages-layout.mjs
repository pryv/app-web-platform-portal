// Lay one build out on a checkout of the Pages branch (README, "Publishing"):
//   <version>/        the build, a new directory (refused if it exists)
//   c<contract>/      alias: the latest build of each supported contract, replaced
//   404.html          the static, asset-free 404 page, at the root of the
//                     repository's Pages site: GitHub Pages answers every miss
//                     under the site with it, including under a version
//                     directory, so through a core's proxy an unknown path shows
//                     this page and nothing from another repository. Written
//                     once, never changed (check-pages-immutable.mjs).
//   .nojekyll
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOT_FOUND_HTML } from "./pages.mjs";
import { isVersion } from "./publish.mjs";

/** Throws with a message for the operator; writes nothing when it refuses. */
export function layOutPages({ dist, pages, version, contracts }) {
  if (!isVersion(version)) throw new Error(`not a version: ${version}`);
  if (!existsSync(join(dist, "index.html")) || !existsSync(join(dist, "404.html"))) {
    throw new Error(`${dist} is not a portal build (index.html, 404.html): run npm run build first.`);
  }
  if (readFileSync(join(dist, "404.html"), "utf8") !== NOT_FOUND_HTML) {
    throw new Error(`${dist}/404.html is not the static 404 page of scripts/pages.mjs: rebuild.`);
  }
  const target = join(pages, version);
  if (existsSync(target)) throw new Error(`${version}/ is already published: a version directory never changes. Bump the version.`);
  cpSync(dist, target, { recursive: true });
  for (const contract of contracts) {
    const alias = join(pages, `c${contract}`);
    rmSync(alias, { recursive: true, force: true });
    cpSync(dist, alias, { recursive: true });
  }
  if (!existsSync(join(pages, "404.html"))) writeFileSync(join(pages, "404.html"), NOT_FOUND_HTML);
  if (!existsSync(join(pages, ".nojekyll"))) writeFileSync(join(pages, ".nojekyll"), "");
  return { version, aliases: contracts.map((c) => `c${c}`) };
}
