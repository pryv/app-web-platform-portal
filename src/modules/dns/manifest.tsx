import { defineModule } from "../../contract";
import en from "./locales/en.json";
import DnsPage from "./DnsPage";

/**
 * Admin space: the platform's DNS zone: the bare domain, the runtime records
 * (list, add or replace, delete), the static entries of each core's files,
 * and where the records are applied (writes with a recent second factor; the
 * bare domain and moving a static entry with `dns:zone` too).
 */
const dns = defineModule({
  id: "dns",
  space: "admin",
  nav: [
    { label: "dns:nav", path: "dns", order: 90, group: "navGroup.platform" },
  ],
  routes: [
    { path: "dns", element: <DnsPage /> },
  ],
  requires: { capabilities: ["dns"], permissions: ["dns:read"] },
  locales: { en },
});
export default dns;
