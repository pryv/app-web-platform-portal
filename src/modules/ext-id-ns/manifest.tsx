import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ExtIdNsPage from "./ExtIdNsPage";

/**
 * Admin space: namespaces of external ids: list, create, change label and
 * default mode, delete (forced with a typed confirmation while ids are linked).
 */
const extIdNs = defineModule({
  id: "ext-id-ns",
  space: "admin",
  nav: [
    { label: "ext-id-ns:nav", path: "ext-id-ns", order: 100, group: "navGroup.platform" },
  ],
  routes: [
    { path: "ext-id-ns", element: <ExtIdNsPage /> },
  ],
  requires: { capabilities: ["extId"], permissions: ["extId:read"] },
  locales: { en },
});
export default extIdNs;
