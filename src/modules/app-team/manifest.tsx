import { defineModule } from "../../contract";
import AppTeamPage from "./AppTeamPage";
import en from "./locales/en.json";

/**
 * Developer space: the team of an app on a group account: its stream, the
 * members whose membership reaches it, ending a membership, how to add one.
 * Page: `apps/team#id=<clientId>` (the id in the URL fragment; without one,
 * the page lists the apps). Uses the developer API client and parts of
 * `my-apps`.
 */
const appTeam = defineModule({
  id: "app-team",
  space: "developer",
  nav: [{ label: "app-team:nav", path: "apps/team", order: 20, hint: "app-team:navHint" }],
  routes: [{ path: "apps/team", element: <AppTeamPage /> }],
  requires: {},
  locales: { en },
});
export default appTeam;
