import { defineModule } from "../../contract";
import en from "./locales/en.json";
import AuditPage from "./AuditPage";

/**
 * Admin space: The platform trail of administration acts, per core.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const audit = defineModule({
  id: "audit",
  space: "admin",
  nav: [
    { label: "audit:nav", path: "audit", order: 30 },
  ],
  routes: [
    { path: "audit", element: <AuditPage /> },
  ],
  requires: { capabilities: ["audit"], permissions: ["audit:read"] },
  fanOut: true,
  locales: { en },
});
export default audit;
