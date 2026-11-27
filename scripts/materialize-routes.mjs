// Publish every route as a static page of the relative-base build:
// dist/<route>/index.html, a copy of dist/index.html whose "./" URLs get the
// "../" prefix of its depth. Plus a static, asset-free 404.html.
// Route list: src/routes.json (a test keeps it in line with src/modules.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_FOUND_HTML, pageFile, rewriteForRoute } from "./pages.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const index = join(dist, "index.html");
if (!existsSync(index)) {
  console.error("dist/index.html not found: run the build first.");
  process.exit(1);
}
const html = readFileSync(index, "utf8");
const { pages } = JSON.parse(readFileSync(join(root, "src", "routes.json"), "utf8"));
for (const route of pages) {
  const target = join(dist, pageFile(route));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, rewriteForRoute(html, route));
}
writeFileSync(join(dist, "404.html"), NOT_FOUND_HTML);
console.log(`pages: index.html + ${pages.length} route pages + 404.html in dist/`);
