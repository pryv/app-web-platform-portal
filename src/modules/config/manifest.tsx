import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ConfigPage from "./ConfigPage";
import { CONFIG_AFTER_SETUP } from "./afterSetup";

/**
 * Admin space: the platform configuration held in the platform store, edited
 * key by key from the core's list route (source, lock, pin, step-up, when a
 * change applies, cores still on an older revision), with the registration
 * policy and what stays in this core's files shown read-only. Sections:
 * `config?section=<id>` (`keys.ts` `ALL_SECTIONS`), or a group of them:
 * `account-policy` (the sign-in policy sections and what stays in the files).
 */
const config = defineModule({
  id: "config",
  space: "admin",
  nav: [
    { label: "config:nav", path: "config", order: 50, group: "navGroup.platform" },
  ],
  routes: [
    { path: "config", element: <ConfigPage /> },
  ],
  requires: { capabilities: ["config"], permissions: ["config:read"] },
  // What an install leaves to the portal (sign-in pages, the files' lines to take over, mail, this core...), with
  // its state read from the core (`afterSetup.ts`), then the reviews of every platform.
  afterSetup: CONFIG_AFTER_SETUP,
  locales: { en },
});
export default config;
