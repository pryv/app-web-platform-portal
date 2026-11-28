import { defineModule } from "../../contract";
import en from "./locales/en.json";
import CertsPage from "./CertsPage";

/**
 * Admin space: Certificates of the platform's names and their renewal.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const certs = defineModule({
  id: "certs",
  space: "admin",
  nav: [
    { label: "certs:nav", path: "certs", order: 80 },
  ],
  routes: [
    { path: "certs", element: <CertsPage /> },
  ],
  requires: { capabilities: ["certs"], permissions: ["certs:read"] },
  locales: { en },
});
export default certs;
