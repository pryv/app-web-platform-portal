import { defineModule } from "../../contract";
import en from "./locales/en.json";
import PublisherPage from "./PublisherPage";

/**
 * Developer space: The developer's publisher record: request validation, accept the developer terms.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const publisher = defineModule({
  id: "publisher",
  space: "developer",
  nav: [
    { label: "publisher:nav", path: "publisher", order: 30 },
  ],
  routes: [
    { path: "publisher", element: <PublisherPage /> },
  ],
  requires: {},
  locales: { en },
});
export default publisher;
