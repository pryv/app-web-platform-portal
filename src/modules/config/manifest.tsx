import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ConfigPage from "./ConfigPage";

/**
 * Admin space: the platform configuration held in the platform store, edited
 * key by key from the core's list route (source, lock, pin, step-up, when a
 * change applies, cores still on an older revision), with the registration
 * and account policy of this core's files shown read-only. Sections:
 * `config?section=<identity | signin | registration | account-policy | apps | portal | other>`.
 */
const config = defineModule({
  id: "config",
  space: "admin",
  nav: [
    { label: "config:nav", path: "config", order: 60 },
  ],
  routes: [
    { path: "config", element: <ConfigPage /> },
  ],
  requires: { capabilities: ["config"], permissions: ["config:read"] },
  afterSetup: [
    { label: "config:afterSetup.identity.label", hint: "config:afterSetup.identity.hint", path: "config?section=identity", order: 10 },
    { label: "config:afterSetup.registration.label", hint: "config:afterSetup.registration.hint", path: "config?section=registration", order: 20 },
    { label: "config:afterSetup.accountPolicy.label", hint: "config:afterSetup.accountPolicy.hint", path: "config?section=account-policy", order: 40 },
  ],
  locales: { en },
});
export default config;
