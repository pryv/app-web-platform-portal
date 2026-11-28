import { defineModule } from "../../contract";
import en from "./locales/en.json";
import InvitationsPage from "./InvitationsPage";

/**
 * Admin space: Invitation tokens: list, create (`{ count }`, 1 to 100, answered once), delete.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const invitations = defineModule({
  id: "invitations",
  space: "admin",
  nav: [
    { label: "invitations:nav", path: "invitations", order: 110 },
  ],
  routes: [
    { path: "invitations", element: <InvitationsPage /> },
  ],
  requires: { capabilities: ["invitations"], permissions: ["invitations:read"] },
  locales: { en },
});
export default invitations;
