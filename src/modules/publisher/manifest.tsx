import { defineModule } from "../../contract";
import en from "./locales/en.json";
import PublisherPage from "./PublisherPage";

/**
 * Developer space: the account as a publisher: its validation, the
 * developer terms it accepted, the policy and limits in force, a request for
 * a validation (and the acceptance of new terms), the reviewers' decisions.
 * Uses the developer API client and parts of `my-apps`.
 */
const publisher = defineModule({
  id: "publisher",
  space: "developer",
  nav: [{ label: "publisher:nav", path: "publisher", order: 30, hint: "publisher:navHint" }],
  routes: [{ path: "publisher", element: <PublisherPage /> }],
  requires: {},
  locales: { en },
});
export default publisher;
