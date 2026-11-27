import type { ReactNode } from "react";

/**
 * The module contract. A module is one folder exporting a `PortalModule`; the
 * shell does routing, navigation, sessions, permission and capability gating,
 * error display, i18n and theming. A module only depends on this folder.
 */

/** The two spaces of the portal. Admin routes live at the site root, developer routes under `developer/`. */
export type SpaceId = "admin" | "developer";

export type SetupState = "pending" | "ready";

/** What the operator locked on a core, per capability. */
export type LockdownState = "readonly" | "hidden";

export interface ModuleNavEntry {
  /** An i18n key (`<module id>:<key>` for the module's own catalog) or literal text. */
  label: string;
  /** One of the module's own route paths. */
  path: string;
  /** Lower first; entries without an order keep the declaration order, after the ordered ones. */
  order?: number;
  /** Optional heading the entry is listed under. An i18n key or literal text. */
  group?: string;
}

export interface ModuleRoute {
  /**
   * Path relative to the space root: lower-case segments (`[a-z0-9-]`)
   * separated by `/`, for example `users` or `users/details`. No path
   * parameters: pass identifiers in the query string (`users/details?id=...`),
   * so every route can be published as a static page (README, "Serving").
   */
  path: string;
  element: ReactNode;
}

export interface ModuleRequirements {
  /** Capability names from the core's portal context; all must be present. The names are the server's (README "Server contract"). */
  capabilities?: string[];
  /** Permission names (`users:read`); all must be granted on the current core. The names are the server's. */
  permissions?: string[];
  /** The setup state the module works in (wizard steps declare `pending`). Unset: `ready`. */
  setup?: SetupState;
}

export interface PortalModule {
  /** Unique, `[a-z][a-z0-9-]*`. Implementers' own modules use the `x-` prefix. */
  id: string;
  space: SpaceId;
  nav?: ModuleNavEntry[];
  routes: ModuleRoute[];
  requires: ModuleRequirements;
  /** A module may contribute a step to the setup wizard (admin space, `requires.setup: "pending"`). */
  wizardStep?: { order: number; optional: boolean };
  /** The module acts on several cores: `usePortal().cores` lists the ones it may act on. */
  fanOut?: boolean;
  /** The module's own i18n catalogs, by language, loaded under the namespace `<id>`. */
  locales?: Record<string, Record<string, unknown>>;
}

/** Identity helper, so a manifest is type-checked where it is written. */
export function defineModule(module: PortalModule): PortalModule {
  return module;
}

/** A core of the platform, as `GET /system/admin/cores` lists it. */
export interface CoreRef {
  id: string;
  /** Base URL of the core, with a trailing slash. */
  url: string;
  hosting: string | null;
  available: boolean;
}

/**
 * What one core offers and what the caller may do on it, read from
 * `GET /system/admin/portal/context` on that core (the shell maps the answer;
 * see README "Server contract").
 */
export interface PortalContext {
  coreId: string;
  /** The hosting of the core, as the core list gives it. */
  hosting: string | null;
  setup: SetupState;
  /** Capability names the core offers (`users`, `config`, ...). */
  capabilities: string[];
  /**
   * What the operator locked on this core, per capability. Current cores do
   * not send it: empty unless the answer holds a `lockdown` object.
   */
  lockdown: Record<string, LockdownState>;
  /** Permission names the caller holds on this core (`users:read`, ...). */
  permissions: string[];
}

/** What a module gets from the shell. A module never stores a credential: it calls through these. */
export interface ModuleApi {
  /** Admin call on the current core: `path` is relative to `<core>/system/`, for example `admin/cores`. */
  admin<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  /** Admin call on a given core (fan-out modules): one of `cores`, called at its listed URL, else refused. */
  adminOn<T = unknown>(core: CoreRef, path: string, init?: RequestInit): Promise<T>;
  /** Call on the signed-in account's API: `path` is relative to its API endpoint, for example `access-info`. */
  account<T = unknown>(path: string, init?: RequestInit): Promise<T>;
}

export interface PortalModuleContext {
  space: SpaceId;
  /** The signed-in account's username, or null. */
  username: string | null;
  /** Admin space: the core admin calls go to. */
  core: CoreRef | null;
  /** Admin space: the cores the admin may act on (fan-out modules). */
  cores: CoreRef[];
  /** Admin space: the current core's portal context. */
  context: PortalContext | null;
  /** True when the operator locked a capability the module requires to `readonly`: disable forms. */
  readOnly: boolean;
  api: ModuleApi;
}
