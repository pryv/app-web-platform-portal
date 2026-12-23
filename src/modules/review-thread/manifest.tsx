import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ReviewThreadPage from "./ReviewThreadPage";

/**
 * Developer space: the review thread of an app: the reviewers' decisions
 * (only those the core wrote) and the team's messages, with the app's review
 * state from the developer API. Page: `apps/review#id=<clientId>` (the id in
 * the URL fragment; without one, the page lists the apps). Uses the developer
 * API client and parts of `my-apps`.
 */
const reviewThread = defineModule({
  id: "review-thread",
  space: "developer",
  nav: [{ label: "review-thread:nav", path: "apps/review", order: 40, hint: "review-thread:navHint" }],
  routes: [{ path: "apps/review", element: <ReviewThreadPage /> }],
  requires: {},
  locales: { en },
});
export default reviewThread;
