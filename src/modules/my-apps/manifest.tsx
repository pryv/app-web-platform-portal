import { defineModule } from "../../contract";
import en from "./locales/en.json";
import MyAppsPage from "./MyAppsPage";

/**
 * Developer space: The developer's apps (registry clients): list, create, edit a draft, submit, withdraw, rotate the secret. Details: `apps/app#id=<clientId>` (the id in the URL fragment). Only when `usePortal().developer?.registration` is `delegated`.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const myApps = defineModule({
  id: "my-apps",
  space: "developer",
  nav: [
    { label: "my-apps:nav", path: "apps", order: 10 },
  ],
  routes: [
    { path: "apps", element: <MyAppsPage /> },
    { path: "apps/app", element: <MyAppsPage /> },
  ],
  requires: {},
  locales: { en },
});
export default myApps;
