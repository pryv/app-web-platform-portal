import { defineModule } from "../../contract";
import ErasuresPage from "./ErasuresPage";
import en from "./locales/en.json";

/**
 * Admin space: the erasure ledger of deleted accounts, one section per core,
 * with pages, and the lookup of one account by id or name.
 */
const erasures = defineModule({
  id: "erasures",
  space: "admin",
  nav: [
    { label: "erasures:nav", path: "erasures", order: 40, group: "navGroup.people" },
  ],
  routes: [
    { path: "erasures", element: <ErasuresPage /> },
  ],
  requires: { capabilities: ["erasures"], permissions: ["erasures:read"] },
  fanOut: true,
  locales: { en },
});
export default erasures;
