import {
  PLATFORM_ONLY_WRITES,
  ROLE_PERMISSIONS,
  SERVER_CAPABILITIES,
  SERVER_PERMISSIONS,
  SERVER_ROLES,
  STEP_UP_PERMISSIONS,
} from "../shell/serverNames";

/**
 * The server's names, for modules: roles (in the server's order) and what
 * each gives, permissions, capabilities, the acts that need a recent second
 * factor and the writes only a `platform` grant gives. From the snapshot of
 * the server's sources the build carries; the server adds names, never
 * renames one.
 */
export const serverNames = Object.freeze({
  roles: SERVER_ROLES,
  rolePermissions: ROLE_PERMISSIONS,
  permissions: SERVER_PERMISSIONS,
  capabilities: SERVER_CAPABILITIES,
  stepUpPermissions: STEP_UP_PERMISSIONS,
  platformOnlyWrites: PLATFORM_ONLY_WRITES,
});
