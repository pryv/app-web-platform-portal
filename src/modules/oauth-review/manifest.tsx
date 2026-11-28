import { defineModule } from "../../contract";
import en from "./locales/en.json";
import OauthReviewPage from "./OauthReviewPage";

/**
 * Admin space: OAuth clients, the review queue and publishers. Details: `oauth-review/client?id=<clientId>`; a developer's submission with its draft diff: `oauth-review/submission?id=<clientId>`.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const oauthReview = defineModule({
  id: "oauth-review",
  space: "admin",
  nav: [
    { label: "oauth-review:nav.apps", path: "oauth-review", order: 130 },
    { label: "oauth-review:nav.publishers", path: "oauth-review/publishers", order: 131 },
  ],
  routes: [
    { path: "oauth-review", element: <OauthReviewPage /> },
    { path: "oauth-review/client", element: <OauthReviewPage /> },
    { path: "oauth-review/publishers", element: <OauthReviewPage /> },
    { path: "oauth-review/submission", element: <OauthReviewPage /> },
  ],
  requires: { capabilities: ["oauthClients"], permissions: ["oauthClients:read"] },
  afterSetup: [
    { label: "oauth-review:afterSetup.apps.label", hint: "oauth-review:afterSetup.apps.hint", path: "oauth-review", order: 50 },
  ],
  locales: { en },
});
export default oauthReview;
