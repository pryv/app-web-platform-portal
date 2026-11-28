import { defineModule } from "../../contract";
import en from "./locales/en.json";
import RolesPage from "./RolesPage";

/**
 * Admin space: Administrator grants: list, grant a role at a scope, invite an administrator (claim code), revoke.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const roles = defineModule({
  id: "roles",
  space: "admin",
  nav: [
    { label: "roles:nav", path: "roles", order: 10 },
  ],
  routes: [
    { path: "roles", element: <RolesPage /> },
  ],
  requires: { capabilities: ["roles"], permissions: ["roles:read"] },
  locales: { en },
});
export default roles;
