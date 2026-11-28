import { defineModule } from "../../contract";
import en from "./locales/en.json";
import CliOnlyPage from "./CliOnlyPage";

/**
 * Admin space: What stays on the command line (backup, migrate, reconcile, SSO links, adding a core), with the command to run.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const cliOnly = defineModule({
  id: "cli-only",
  space: "admin",
  nav: [
    { label: "cli-only:nav", path: "cli-only", order: 200 },
  ],
  routes: [
    { path: "cli-only", element: <CliOnlyPage /> },
  ],
  requires: {},
  locales: { en },
});
export default cliOnly;
