import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ConfigEffectivePage from "./ConfigEffectivePage";

/**
 * Admin space: Each core's effective configuration (secrets masked): tree, download as JSON, compare cores by digest.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const configEffective = defineModule({
  id: "config-effective",
  space: "admin",
  nav: [
    { label: "config-effective:nav", path: "config-effective", order: 50 },
  ],
  routes: [
    { path: "config-effective", element: <ConfigEffectivePage /> },
  ],
  requires: { capabilities: ["configEffective"], permissions: ["configEffective:read"] },
  fanOut: true,
  locales: { en },
});
export default configEffective;
