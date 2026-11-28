import { defineModule } from "../../contract";
import en from "./locales/en.json";
import DnsPage from "./DnsPage";

/**
 * Admin space: runtime DNS records of the platform's zone: list, add or
 * replace, delete (writes with a recent second factor).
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
