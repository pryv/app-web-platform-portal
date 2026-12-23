import { defineModule } from "../../contract";
import AuditPage from "./AuditPage";
import en from "./locales/en.json";

/**
 * Admin space: the platform trail of administration acts, one section per
 * core, with filters (time, act, by, on, account name) and pages.
 */
const audit = defineModule({
  id: "audit",
  space: "admin",
  nav: [
    { label: "audit:nav", path: "audit", order: 150, group: "navGroup.reference" },
  ],
  routes: [
    { path: "audit", element: <AuditPage /> },
  ],
  requires: { capabilities: ["audit"], permissions: ["audit:read"] },
  fanOut: true,
  locales: { en },
});
export default audit;
