export interface ServerRoute {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  methodId: string | null;
  auth: string;
  permission: string | null;
  breakGlass: boolean;
  accepts: string[] | null;
}
export interface ServerContract {
  routes: ServerRoute[];
  permissions: string[];
  stepUpPermissions: string[];
  platformOnlyWrites: string[];
  ownerOnlyPermissions: string[];
  regionScopedPermissions: string[];
  capabilities: Array<{ name: string; conditional: boolean }>;
  neverLockedCapabilities: string[];
  roles: string[];
  roleBundles: Record<string, string[]>;
  /** Method ids whose own code can refuse a call with `{ stepUp: true }`. */
  methodStepUp: string[];
}
export const SERVER_FILES: Readonly<Record<"table" | "routesDir" | "permissions" | "capabilities" | "roles" | "lockdown" | "methodsDir", string>>;
export function methodStepUps(files: Record<string, string>): string[];
export function withoutComments(text: string): string;
export const NAME_SHAPES: Readonly<Record<"permission" | "capability" | "role" | "methodId" | "path" | "accept", RegExp>>;
export function namedList(source: string, name: string): string[];
export function acceptLists(source: string): Record<string, string[]>;
export function routeEntries(source: string, accepts: Record<string, string[]>): ServerRoute[];
export function capabilityList(source: string): Array<{ name: string; conditional: boolean }>;
export function roleBundles(source: string, permissions: string[]): { roles: string[]; bundles: Record<string, string[]> };
export function parseServerSources(sources: {
  table: string;
  areas: Record<string, string>;
  permissions: string;
  capabilities: string;
  roles: string;
  lockdown: string;
  /** The method files, `{ path: text }` (absent: no method-level step-up read). */
  methods?: Record<string, string>;
}): ServerContract;
export function patternMatches(pattern: string, method: string, serverPattern: string, serverMethod: string): boolean;
