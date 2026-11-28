import { defineModule } from "../../contract";
import en from "./locales/en.json";
import UsersPage from "./UsersPage";

/**
 * Admin space: Accounts per core: list, information, second-factor reset, deletion, external id release, auto-deletion clear. Details page: `users/account?core=<id>&username=<name>`.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const users = defineModule({
  id: "users",
  space: "admin",
  nav: [
    { label: "users:nav", path: "users", order: 20 },
  ],
  routes: [
    { path: "users", element: <UsersPage /> },
    { path: "users/account", element: <UsersPage /> },
  ],
  requires: { capabilities: ["users"], permissions: ["users:read"] },
  fanOut: true,
  locales: { en },
});
export default users;
