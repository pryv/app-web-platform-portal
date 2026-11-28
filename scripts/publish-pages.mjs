// Lay one build out on a checkout of the Pages branch (scripts/pages-layout.mjs).
// Usage: node scripts/publish-pages.mjs <dist> <pages checkout> <version>
// Then stage everything and run check-pages-immutable.mjs before committing.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { layOutPages } from "./pages-layout.mjs";
import { isVersion, supportedContracts } from "./publish.mjs";

const [distArg, pagesArg, version] = process.argv.slice(2);
if (distArg == null || pagesArg == null || !isVersion(version)) {
  console.error("usage: node scripts/publish-pages.mjs <dist> <pages checkout> <x.y.z>");
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pages = resolve(pagesArg);
const contracts = supportedContracts(readFileSync(join(root, "src", "shell", "api", "types.ts"), "utf8"));
try {
  const done = layOutPages({ dist: resolve(distArg), pages, version, contracts });
  console.log(`published ${done.version}/ and ${done.aliases.map((a) => `${a}/`).join(", ")} in ${pages}`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
