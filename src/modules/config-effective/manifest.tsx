import { defineModule } from "../../contract";
import ConfigEffectivePage from "./ConfigEffectivePage";
import en from "./locales/en.json";

/**
 * Admin space: each core's effective configuration (secrets redacted by the
 * core): digests compared between cores, then a core's keys with a filter
 * and a JSON download.
 */
const configEffective = defineModule({
  id: "config-effective",
  space: "admin",
  nav: [
    { label: "config-effective:nav", path: "config-effective", order: 60, group: "navGroup.platform" },
  ],
  routes: [
    { path: "config-effective", element: <ConfigEffectivePage /> },
  ],
  requires: { capabilities: ["configEffective"], permissions: ["configEffective:read"] },
  fanOut: true,
  locales: { en },
});
export default configEffective;
