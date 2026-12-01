import snapshot from "./server-snapshot.json";

/**
 * The server's administration contract, from `server-snapshot.json`
 * (`node scripts/server-snapshot.mjs <open-pryv.io checkout>` writes it from
 * the core's route table, permission, capability and role sources). The
 * server adds names and never renames one. The tests refuse a module of this
 * build that requires a name absent from these lists (it would be gated on
 * every core), and a mock route whose permission differs from the server's.
 */

export interface ServerRoute {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** As the server declares it, for example `/system/admin/roles/:userId`. */
  path: string;
  methodId: string | null;
  auth: string;
  permission: string | null;
  breakGlass: boolean;
  accepts: string[] | null;
}

export const SERVER_SNAPSHOT_COMMIT: string = snapshot.source.commit;

export const SERVER_ROUTES: readonly ServerRoute[] = Object.freeze(snapshot.routes as ServerRoute[]);

export const SERVER_PERMISSIONS: readonly string[] = Object.freeze([...snapshot.permissions]);

/** Every capability a core may offer; some only with a configuration (`conditional`). */
export const SERVER_CAPABILITIES: readonly string[] = Object.freeze(snapshot.capabilities.map((c) => c.name));

/** Acts that need a recent second factor, whatever the role (403 with data `{ stepUp: true }` otherwise). */
export const STEP_UP_PERMISSIONS: readonly string[] = Object.freeze([...snapshot.stepUpPermissions]);

/** Methods whose own code may ask for a recent second factor (always, or on some calls: a sensitive configuration key). */
export const METHOD_STEP_UP: readonly string[] = Object.freeze([...snapshot.methodStepUp]);

/** Given by a grant at scope `platform` only. */
export const PLATFORM_ONLY_WRITES: readonly string[] = Object.freeze([...snapshot.platformOnlyWrites]);

/** Capabilities lockdown never locks (setup, role management, claim codes). */
export const NEVER_LOCKED_CAPABILITIES: readonly string[] = Object.freeze([...snapshot.neverLockedCapabilities]);

/** Role names, in the server's order. */
export const SERVER_ROLES: readonly string[] = Object.freeze([...snapshot.roles]);

/** The permissions each role gives (at scope `platform`). */
export const ROLE_PERMISSIONS: Readonly<Record<string, readonly string[]>> = Object.freeze(
  snapshot.roleBundles as Record<string, string[]>,
);
