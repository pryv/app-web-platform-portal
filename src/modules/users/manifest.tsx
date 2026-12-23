import { defineModule } from "../../contract";
import AccountPage from "./AccountPage";
import en from "./locales/en.json";
import UsersPage from "./UsersPage";

/**
 * Admin space: accounts per core (list with a username prefix and pages),
 * external id release, and one account's page
 * (`users/account#core=<id>&username=<name>`, the selection in the URL
 * fragment, never in the query string): information, second-factor
 * reset, auto-deletion reset, removal of its platform registration.
 */
const users = defineModule({
  id: "users",
  space: "admin",
  nav: [
    { label: "users:nav", path: "users", order: 20, group: "navGroup.people" },
  ],
  routes: [
    { path: "users", element: <UsersPage /> },
    { path: "users/account", element: <AccountPage /> },
  ],
  requires: { capabilities: ["users"], permissions: ["users:read"] },
  fanOut: true,
  locales: { en },
});
export default users;
