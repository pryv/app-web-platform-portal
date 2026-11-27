import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// One build for every address: asset URLs are relative ("./assets/..."), the
// per-route pages get the right "../" prefix (scripts/materialize-routes.mjs)
// and the app finds its base path at run time (src/shell/basePath.ts).
// See README, "Serving".
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    assetsDir: "assets",
    // No polyfill: it would be code outside the bundle's own files.
    modulePreload: { polyfill: false },
    // Never inline an asset as a data: URL: the core's CSP (scripts/csp.mjs)
    // has no `data:` source. Images and fonts stay files of the build.
    assetsInlineLimit: 0,
  },
});
