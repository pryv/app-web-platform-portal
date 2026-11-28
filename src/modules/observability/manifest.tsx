import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ObservabilityPage from "./ObservabilityPage";

/**
 * Admin space: Telemetry settings (enabled, endpoint, interval, app name, log level; never the OTLP headers) and the event-types and audit status.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const observability = defineModule({
  id: "observability",
  space: "admin",
  nav: [
    { label: "observability:nav", path: "observability", order: 120 },
  ],
  routes: [
    { path: "observability", element: <ObservabilityPage /> },
  ],
  requires: { capabilities: ["observability"], permissions: ["observability:read"] },
  locales: { en },
});
export default observability;
