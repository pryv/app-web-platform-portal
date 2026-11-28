import { defineModule } from "../../contract";
import ClientPage from "./ClientPage";
import ClientsPage from "./ClientsPage";
import en from "./locales/en.json";
import OauthReviewPage from "./OauthReviewPage";
import PublishersPage from "./PublishersPage";

/**
 * Admin space: OAuth clients, the review queue and app publishers.
 *
 * - `oauth-review`: the review queue (clients waiting for a reviewer,
 *   publishers whose request is pending); `?view=all`: every client, filtered
 *   by level, status, origin and region, in pages.
 * - `oauth-review/client#id=<clientId>`: one client, its current level, review
 *   digest and trail; approve (with the digest shown), withdraw the review,
 *   suspend, resume.
 * - `oauth-review/publishers`: the publishers; `#id=<account id>`: one
 *   publisher, its apps, its trail and a decision.
 * - `oauth-review/submission#id=<clientId>`: a developer's submission with its
 *   draft diff (comes with the developer space; placeholder).
 *
 * Ids ride in the URL fragment (`selectionPath`), never in the query string;
 * filters and page numbers stay in the query string.
 *
 * Every act is confirmed in a built-in dialog and judged again by the core
 * (permission, region of the caller's grants, digest, lockdown).
 */
const oauthReview = defineModule({
  id: "oauth-review",
  space: "admin",
  nav: [
    { label: "oauth-review:nav.apps", path: "oauth-review", order: 130 },
    { label: "oauth-review:nav.publishers", path: "oauth-review/publishers", order: 131 },
  ],
  routes: [
    { path: "oauth-review", element: <ClientsPage /> },
    { path: "oauth-review/client", element: <ClientPage /> },
    { path: "oauth-review/publishers", element: <PublishersPage /> },
    { path: "oauth-review/submission", element: <OauthReviewPage /> },
  ],
  requires: { capabilities: ["oauthClients"], permissions: ["oauthClients:read"] },
  afterSetup: [
    { label: "oauth-review:afterSetup.apps.label", hint: "oauth-review:afterSetup.apps.hint", path: "oauth-review", order: 50 },
  ],
  locales: { en },
});
export default oauthReview;
