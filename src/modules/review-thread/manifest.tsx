import { defineModule } from "../../contract";
import en from "./locales/en.json";
import ReviewThreadPage from "./ReviewThreadPage";

/**
 * Developer space: The review thread of an app's submission: messages with the reviewers, decisions. Page: `apps/review#id=<clientId>` (the id in the URL fragment).
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const reviewThread = defineModule({
  id: "review-thread",
  space: "developer",
  nav: [
    { label: "review-thread:nav", path: "apps/review", order: 40 },
  ],
  routes: [
    { path: "apps/review", element: <ReviewThreadPage /> },
  ],
  requires: {},
  locales: { en },
});
export default reviewThread;
