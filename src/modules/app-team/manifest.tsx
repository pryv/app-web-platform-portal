import { defineModule } from "../../contract";
import en from "./locales/en.json";
import AppTeamPage from "./AppTeamPage";

/**
 * Developer space: The team of an app on a group account: members, testers. Page: `apps/team#id=<clientId>` (the id in the URL fragment).
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const appTeam = defineModule({
  id: "app-team",
  space: "developer",
  nav: [
    { label: "app-team:nav", path: "apps/team", order: 20 },
  ],
  routes: [
    { path: "apps/team", element: <AppTeamPage /> },
  ],
  requires: {},
  locales: { en },
});
export default appTeam;
