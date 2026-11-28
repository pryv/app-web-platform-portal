import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ErasuresPage from "./ErasuresPage";

/**
 * Admin space: Erasure records of deleted accounts, per core: list and lookup.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const erasures = defineModule({
  id: "erasures",
  space: "admin",
  nav: [
    { label: "erasures:nav", path: "erasures", order: 40 },
  ],
  routes: [
    { path: "erasures", element: <ErasuresPage /> },
  ],
  requires: { capabilities: ["erasures"], permissions: ["erasures:read"] },
  fanOut: true,
  locales: { en },
});
export default erasures;
