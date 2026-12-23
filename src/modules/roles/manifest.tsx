import { defineModule } from "../../contract";
import en from "./locales/en.json";
import RolesPage from "./RolesPage";

/**
 * Admin space: administrator grants of the platform: list, revoke, grant a
 * role at a scope to an existing account, invite an administrator with a
 * one-time administrator code. Role rows are platform-wide: read on the
 * current core.
 */
const roles = defineModule({
  id: "roles",
  space: "admin",
  nav: [
    { label: "roles:nav", path: "roles", order: 10, group: "navGroup.people" },
  ],
  routes: [
    { path: "roles", element: <RolesPage /> },
  ],
  requires: { capabilities: ["roles"], permissions: ["roles:read"] },
  locales: { en },
});
export default roles;
