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
}
export const SERVER_FILES: Readonly<Record<"table" | "routesDir" | "permissions" | "capabilities" | "roles" | "lockdown", string>>;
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
}): ServerContract;
export function patternMatches(pattern: string, method: string, serverPattern: string, serverMethod: string): boolean;
