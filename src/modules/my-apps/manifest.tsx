import { defineModule } from "../../contract";
import AppPage from "./AppPage";
import AppsPage from "./AppsPage";
import en from "./locales/en.json";

/**
 * Developer space: the developer's apps (registry clients of the signed-in
 * account): list, create, edit a draft, submit, withdraw, credentials (a
 * secret shown once), testers, trail. Details: `apps/app#id=<clientId>` (the
 * id in the URL fragment). Only when `usePortal().developer?.registration` is
 * `delegated`.
 *
 * This folder also holds what the other developer modules (`app-team`,
 * `publisher`, `review-thread`) share: the developer API client
 * (`devApi.ts`), the page parts and their texts (`parts.tsx`, this module's
 * catalog), and the mock of the account routes (`mock.ts`). A build that keeps
 * any of them keeps this module.
 */
const myApps = defineModule({
  id: "my-apps",
  space: "developer",
  nav: [{ label: "my-apps:nav", path: "apps", order: 10, hint: "my-apps:navHint" }],
  routes: [
    { path: "apps", element: <AppsPage /> },
    { path: "apps/app", element: <AppPage /> },
  ],
  requires: {},
  locales: { en },
});
export default myApps;
