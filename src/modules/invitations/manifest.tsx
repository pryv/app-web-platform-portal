import { defineModule } from "../../contract";
import en from "./locales/en.json";
import InvitationsPage from "./InvitationsPage";

/**
 * Admin space: invitation tokens of the platform: list (by id, with their
 * consumed state), create (1 to 100, the tokens shown once), delete by id.
 */
const invitations = defineModule({
  id: "invitations",
  space: "admin",
  nav: [
    { label: "invitations:nav", path: "invitations", order: 30, group: "navGroup.people" },
  ],
  routes: [
    { path: "invitations", element: <InvitationsPage /> },
  ],
  requires: { capabilities: ["invitations"], permissions: ["invitations:read"] },
  locales: { en },
});
export default invitations;
