import { defineModule } from "../../contract";
import en from "./locales/en.json";
import DnsPage from "./DnsPage";

/**
 * Admin space: DNS records of the platform's zone: list, create, delete.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const dns = defineModule({
  id: "dns",
  space: "admin",
  nav: [
    { label: "dns:nav", path: "dns", order: 90 },
  ],
  routes: [
    { path: "dns", element: <DnsPage /> },
  ],
  requires: { capabilities: ["dns"], permissions: ["dns:read"] },
  locales: { en },
});
export default dns;
