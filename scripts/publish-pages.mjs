// Lay one build out on a checkout of the Pages branch (README, "Publishing"):
//   <version>/        the build, a new directory (refused if it exists)
//   c<contract>/      alias: the latest build of each supported contract, replaced
//   404.html          the static, asset-free 404 page, written once
//   .nojekyll
// Usage: node scripts/publish-pages.mjs <dist> <pages checkout> <version>
// Then stage everything and run check-pages-immutable.mjs before committing.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_FOUND_HTML } from "./pages.mjs";
import { isVersion, supportedContracts } from "./publish.mjs";

const [distArg, pagesArg, version] = process.argv.slice(2);
if (distArg == null || pagesArg == null || !isVersion(version)) {
  console.error("usage: node scripts/publish-pages.mjs <dist> <pages checkout> <x.y.z>");
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(distArg);
const pages = resolve(pagesArg);
if (!existsSync(join(dist, "index.html")) || !existsSync(join(dist, "404.html"))) {
  console.error(`${dist} is not a portal build (index.html, 404.html): run npm run build first.`);
  process.exit(1);
}
const target = join(pages, version);
if (existsSync(target)) {
  console.error(`${version}/ is already published: a version directory never changes. Bump the version.`);
  process.exit(1);
}
cpSync(dist, target, { recursive: true });

const contracts = supportedContracts(readFileSync(join(root, "src", "shell", "api", "types.ts"), "utf8"));
for (const contract of contracts) {
  const alias = join(pages, `c${contract}`);
  rmSync(alias, { recursive: true, force: true });
  cpSync(dist, alias, { recursive: true });
}
if (!existsSync(join(pages, "404.html"))) writeFileSync(join(pages, "404.html"), NOT_FOUND_HTML);
if (!existsSync(join(pages, ".nojekyll"))) writeFileSync(join(pages, ".nojekyll"), "");
console.log(`published ${version}/ and ${contracts.map((c) => `c${c}/`).join(", ")} in ${pages}`);
