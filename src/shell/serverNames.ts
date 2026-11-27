/**
 * The permission and capability names the server knows, copied from
 * open-pryv.io `components/business/src/admin/permissions.ts` (`PERMISSIONS`)
 * and `components/business/src/admin/capabilities.ts` (`CAPABILITIES`). The
 * server adds names and never renames one: add the new ones here when a
 * module needs them. A test refuses a module of this build that requires a
 * name absent from these lists (it would be gated on every core).
 */

export const SERVER_PERMISSIONS: readonly string[] = Object.freeze([
  "setup:read",
  "setup:write",
  "roles:read",
  "roles:grant",
  "claimCodes:mint",
  "users:read",
  "users:write",
  "users:delete",
  "users:resetMfa",
  "invitations:read",
  "invitations:write",
  "cores:read",
  "cores:write",
  "config:read",
  "config:write",
  "configEffective:read",
  "certs:read",
  "certs:write",
  "dns:read",
  "dns:write",
  "mail:read",
  "mail:write",
  "observability:read",
  "observability:write",
  "migrations:read",
  "integrity:read",
  "audit:read",
  "erasures:read",
  "extId:read",
  "extId:write",
  "extId:release",
  "autoDeletion:clear",
  "delegation:write",
  "oauthClients:read",
  "oauthClients:write",
  "oauthClients:review",
  "publishers:read",
  "publishers:review",
  "bootstrap:issue",
]);

/** Every capability a core may offer; some only with a configuration (`certs`, `dns`, `mail`, `audit`, `delegation`). */
export const SERVER_CAPABILITIES: readonly string[] = Object.freeze([
  "setup",
  "roles",
  "claimCodes",
  "users",
  "invitations",
  "cores",
  "config",
  "configEffective",
  "certs",
  "dns",
  "mail",
  "observability",
  "migrations",
  "integrity",
  "audit",
  "erasures",
  "extId",
  "autoDeletion",
  "delegation",
  "oauthClients",
  "publishers",
  "bootstrap",
]);
