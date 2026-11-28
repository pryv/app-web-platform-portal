import { defineModule } from "../../contract";
import en from "./locales/en.json";
import { ChecksStep, FinishStep, FirstAdminStep } from "./SetupPage";

/**
 * Admin space: the setup steps while setup is pending, on the setup session
 * the shell opened from the setup code: Checks (advisory), First
 * administrator (the signed-in account becomes `owner` at scope `platform`),
 * Finish (then the "after setup" checklist, on the administrator's session).
 * No other route takes the setup session.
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
    { path: "setup/checks", element: <ChecksStep /> },
    { path: "setup/first-admin", element: <FirstAdminStep />, signIn: true },
    { path: "setup/finish", element: <FinishStep /> },
  ],
  requires: { setup: "pending" },
  wizardStep: { order: 1, optional: false },
  locales: { en },
});
export default setup;
