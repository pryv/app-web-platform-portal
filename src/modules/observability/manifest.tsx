import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ObservabilityPage from "./ObservabilityPage";

/**
 * Admin space: telemetry settings of the platform (enabled, endpoint,
 * reporting interval, app name, log level; the OTLP headers as set or not set
 * only), applied at each core's restart, and this core's event-types and
 * audit status.
 */
const observability = defineModule({
  id: "observability",
  space: "admin",
  nav: [
    { label: "observability:nav", path: "observability", order: 110, group: "navGroup.platform" },
  ],
  routes: [
    { path: "observability", element: <ObservabilityPage /> },
  ],
  requires: { capabilities: ["observability"], permissions: ["observability:read"] },
  locales: { en },
});
export default observability;
