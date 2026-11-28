import { defineModule } from "../../contract";
import en from "./locales/en.json";
import SetupPage from "./SetupPage";

/**
 * Admin space: The setup wizard while setup is pending: checks, first administrator (signed-in account), finish. Uses `usePortal().setup` and `api.setup()` / `api.setupFirstAdmin()`. The shell mock answers `setup/checks`, `setup/first-admin` and `setup/finish` itself.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const setup = defineModule({
  id: "setup",
  space: "admin",
  nav: [
    { label: "setup:nav.checks", path: "setup/checks", order: 1 },
    { label: "setup:nav.firstAdministrator", path: "setup/first-admin", order: 2 },
    { label: "setup:nav.finish", path: "setup/finish", order: 3 },
  ],
  routes: [
    { path: "setup/checks", element: <SetupPage /> },
    { path: "setup/first-admin", element: <SetupPage />, signIn: true },
    { path: "setup/finish", element: <SetupPage /> },
  ],
  requires: { setup: "pending" },
  wizardStep: { order: 1, optional: false },
  locales: { en },
});
export default setup;
