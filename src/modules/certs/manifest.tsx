import { defineModule } from "../../contract";
import en from "./locales/en.json";
import CertsPage from "./CertsPage";

/**
 * Admin space: certificates of the platform's names (validity only) and a
 * forced renewal.
 */
const certs = defineModule({
  id: "certs",
  space: "admin",
  nav: [
    { label: "certs:nav", path: "certs", order: 80, group: "navGroup.platform" },
  ],
  routes: [
    { path: "certs", element: <CertsPage /> },
  ],
  requires: { capabilities: ["certs"], permissions: ["certs:read"] },
  locales: { en },
});
export default certs;
