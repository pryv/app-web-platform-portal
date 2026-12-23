import { defineModule } from "../../contract";
import en from "./locales/en.json";
import CliOnlyPage from "./CliOnlyPage";

/**
 * Admin space: what stays on the command line (adding a core, backups,
 * migrations, reconcile passes, SSO links, setup and administrators without
 * the API, configuration), with the exact commands. Calls no route.
 */
const cliOnly = defineModule({
  id: "cli-only",
  space: "admin",
  nav: [
    { label: "cli-only:nav", path: "cli-only", order: 200, group: "navGroup.reference" },
  ],
  routes: [
    { path: "cli-only", element: <CliOnlyPage /> },
  ],
  requires: {},
  locales: { en },
});
export default cliOnly;
