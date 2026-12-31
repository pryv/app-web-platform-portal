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
  /** Optional one-line description, shown under the entry on the space's home page. An i18n key or literal text. */
  hint?: string;
}

export interface ModuleRoute {
  /**
   * Path relative to the space root: lower-case segments (`[a-z0-9-]`)
   * separated by `/`, for example `users` or `users/details`. No path
   * parameters, so every route can be published as a static page (README,
   * "Serving"): what the page is about goes in the URL fragment
   * (`selectionPath("/users/details", { id })`, read with `useSelection()`),
   * never in the query string, which reaches the servers and their logs.
   */
  path: string;
  element: ReactNode;
  /**
   * Setup steps only (`requires.setup: "pending"`): this page needs a
   * signed-in account (the first administrator); the shell shows the sign-in
   * first. Other setup pages run with the setup session alone. Every other
   * page always needs a signed-in account.
   */
  signIn?: boolean;
}

export interface ModuleRequirements {
  /** Capability names from the core's portal context; all must be present. The names are the server's (README "Server contract"). */
  capabilities?: string[];
  /** Permission names (`users:read`); all must be granted on the current core. The names are the server's. */
  permissions?: string[];
  /** The setup state the module works in (wizard steps declare `pending`). Unset: `ready`. */
  setup?: SetupState;
}

/**
 * An entry a module adds to the "after setup" checklist (`after-setup`, a
 * shell page shown once the platform is ready): what a new owner should
 * review next, opening the module's own page. Listed only when the module is
 * available to the administrator on the current core.
 */
export interface AfterSetupEntry {
  /** An i18n key (`<module id>:<key>`) or literal text. */
  label: string;
  /** Optional one-line explanation. An i18n key or literal text. */
  hint?: string;
  /** One of the module's own route paths (a query string may follow). */
  path: string;
  /** Lower first. */
  order: number;
  /**
   * Optional: whether the entry is done, read on the current core when the
   * checklist is shown (only for an entry available to the administrator).
   * Null, or a rejection, shows the entry without a status: a core of an
   * earlier release that does not tell, or roles that cannot read it.
   */
  status?: (read: AfterSetupReader) => Promise<AfterSetupStatus | null>;
}

/**
 * What a checklist entry's `status` may read: GET calls on the current core
 * with the administrator's session (`path` relative to `<core>/system/`, as
 * `api.admin`). One showing of the checklist reads each path once, whatever
 * the number of entries that ask for it.
 */
export interface AfterSetupReader {
  get<T = unknown>(path: string): Promise<T>;
  /** The current core (null before the shell knows it). */
  core: CoreRef | null;
}

/**
 * The state of a checklist entry: `done`; `todo` (something does not work
 * until it is set); `review` (works, worth a look); `optional` (defaults apply).
 */
export type AfterSetupState = "done" | "todo" | "review" | "optional";

export interface AfterSetupStatus {
  state: AfterSetupState;
  /** A line under the entry: an i18n key (`<module id>:<key>`) with its values, or a text as the core gives it (`detailText`). */
  detail?: string;
  detailParams?: Record<string, unknown>;
  detailText?: string;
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
  /** Entries of the "after setup" checklist (admin space). */
  afterSetup?: AfterSetupEntry[];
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
  /** The core takes new accounts (false: closed by an administrator or by its files, or not joined yet). Not whether it answers. */
  available: boolean;
  /**
   * The core joined the platform: false for a pre-registered core that never
   * started (nothing answers there). Multi-core reads and checks skip only
   * such a core: a core closed to new accounts still runs and serves.
   * Absent: joined (a core list of an earlier release that does not tell).
   */
  joined?: boolean;
  /**
   * The release the core runs, as the core list gives it (`2.0.0-rc.112`).
   * Null: the list names none (a pre-registered core that never started).
   * Absent: a core list of an earlier release that does not tell, or the
   * administrator's own core when the roles cannot list the cores. Compare
   * with `compareRelease`; `whyNotHere` tells an earlier release from roles
   * that do not reach the core.
   */
  release?: string | null;
}

/** A permission of the caller's roles that this core does not give, and why. */
export interface DeniedPermission {
  permission: string;
  /** `scope`: the grant does not reach this core or this permission; `local-policy`: this core's policy refuses it. */
  reason: "scope" | "local-policy";
}

/** This core's local policy on administrator grants, when it is not the default (`admin.localPolicy`). */
export interface LocalPolicyView {
  /** False: grants of the platform store give nothing here, only this core's local grants do. */
  acceptReplicatedGrants: boolean;
  /** Permissions that only a local grant gives on this core. */
  requireLocalScope: string[];
  /** The roles this core grants locally to the caller. */
  localRoles: string[];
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
  /** Capability names the core offers (`users`, `config`, ...); the ones locked `hidden` are left out. */
  capabilities: string[];
  /** What the operator locked on this core, per capability (`admin.lockdown.capabilities`); editable ones are absent. */
  lockdown: Record<string, LockdownState>;
  /** Platform configuration keys that cannot be changed through this core (`admin.lockdown.platformConfig.readonly`). */
  lockdownKeys: string[];
  /**
   * Permissions whose own acts this core refuses whatever the roles (`admin.lockdown.permissions.refused`,
   * for example `dns:zone`); absent or empty when it refuses none (a core before 2.0.0-rc.98 never sends it).
   */
  refusedPermissions?: string[];
  /** Permission names the caller holds on this core (`users:read`, ...). */
  permissions: string[];
  /** Permissions of the caller's roles not held on this core, with the reason. */
  denied: DeniedPermission[];
  /** This core's local policy, or null when it is the default (every replicated grant counts). */
  localPolicy: LocalPolicyView | null;
}

/** Options of one admin call. */
export interface AdminCallOptions {
  /**
   * The request is sent once, never repeated after a step-up (a body that
   * must go out once, such as a secret): a refusal for a recent second factor
   * is thrown as it is. Call `stepUp()` first instead.
   */
  once?: boolean;
}

/** What a module gets from the shell. A module never stores a credential: it calls through these. */
export interface ModuleApi {
  /**
   * Admin call on the current core: `path` is relative to `<core>/system/`,
   * for example `admin/cores`. When the core asks for a recent second factor
   * (403 with data `{ stepUp: true }`), the shell asks the administrator to
   * confirm with their password (and code), then repeats the call once
   * (unless `options.once`).
   */
  admin<T = unknown>(path: string, init?: RequestInit, options?: AdminCallOptions): Promise<T>;
  /** Admin call on a given core (fan-out modules): one of `cores`, called at its listed URL, else refused. Same step-up handling. */
  adminOn<T = unknown>(core: CoreRef, path: string, init?: RequestInit, options?: AdminCallOptions): Promise<T>;
  /**
   * Admin space: get a recent second factor before an act, without a call
   * that the core would refuse first (silent when the sign-in behind the
   * session is recent enough, else the shell's prompt). Rejects with id
   * `step-up-cancelled` when the administrator cancels. Absent outside the
   * admin space.
   */
  stepUp?(): Promise<void>;
  /**
   * Admin space: a long operation the administrator started and is watching
   * (a rolling restart of several cores) counts as activity for the idle lock
   * while it runs. Call it when the run starts and call the function it
   * returns when the run ends, whatever the outcome. Not for a page that only
   * waits (a countdown): the idle lock still applies there. A hold counts for
   * at most 15 minutes from its start, never while the step-up prompt waits,
   * and ends at sign-out. Absent outside the admin space.
   */
  holdSession?(): () => void;
  /**
   * Call on an account's API: `path` is relative to its API endpoint, for
   * example `access-info`. In the admin space and the setup steps it is the
   * signed-in account. In the developer space it is the publisher account
   * picked in the header (`usePortal().publisher`): the signed-in account
   * itself, or an account it acts for as a delegate. While acting, the shell
   * sends the developer paths only (`oauth-apps`, `oauth-publisher`, `events`,
   * `streams`, `accesses`, `access-info`, `delegations/delegates`) and refuses
   * any other before a request (`ApiError` status 0, id `acting-path-refused`).
   * A call from a page that was left when the publisher changed is refused
   * (id `publisher-changed`).
   */
  account<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  /**
   * Setup steps: call on the platform's API root with the setup session
   * (`<root>/system/<path>`, `Authorization: SetupSession <token>`), for
   * example `setup/checks` or `setup/finish`. Refused (`no-setup-session`)
   * until `setup.open(code)` succeeded.
   */
  setup<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  /**
   * Setup step "first administrator": `POST <root>/system/setup/first-admin`
   * with the setup session and the signed-in account (its username and
   * personal token, which the module never sees). Answers the server's body.
   */
  setupFirstAdmin<T = unknown>(): Promise<T>;
}

/** The setup session the shell holds for the setup steps (setup pending only). */
export interface SetupSessionState {
  /** A setup session is open (redeemed from the setup code). */
  open: boolean;
  /** Its expiry (Unix ms), or null. */
  expiresAt: number | null;
  /** Redeem the setup code (`POST <root>/system/setup/session { code }`). Throws the server's refusal. */
  start(code: string): Promise<void>;
  /** Forget the setup session (it ends server side at `setup/finish` or at its expiry). */
  end(): void;
  /** Read the setup state again (after `setup/finish`, the portal switches to the ready platform). */
  refresh(): Promise<void>;
}

/** What the platform says about app registration by developers (`GET /system/portal/settings` `developer`). */
export interface DeveloperPolicy {
  /** `curated`: the operator registers every app; `delegated`: accounts may register apps. */
  registration: "curated" | "delegated";
  /** Who may register when delegated (`anyAccount`, `validatedPublishers`), as the core sends it. */
  whoMayRegister: string | null;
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
  /** Setup steps: the setup session. Null in every other module. */
  setup: SetupSessionState | null;
  /** The platform's app-registration policy, or null when the core does not publish one (treat as `curated`). */
  developer: DeveloperPolicy | null;
  /** Developer space: the account `api.account()` calls go to. Absent or null elsewhere. */
  publisher?: PublisherContext | null;
  /**
   * The platform's account app (service info `account`, an https URL with a
   * trailing slash), where an account sets up its second factor; null or
   * absent when the platform names none. Pages of it: `accountAppPage()`.
   */
  accountAppUrl?: string | null;
  /**
   * The site name the portal is served under on a core's own origin
   * (`<publicUrl>/<site>/`, a platform without DNS, or an API root of the
   * portal's own origin): the portal then shares that origin with the other
   * sites the core hosts there. Null or absent: the portal has an origin of
   * its own (or the shell cannot tell).
   */
  servedUnder?: string | null;
  api: ModuleApi;
}

/** The publisher account of the developer space. */
export interface PublisherContext {
  /** The account the developer calls go to. */
  username: string;
  /** Null: the signed-in account itself. Else the signed-in account acts for `username` as its delegate. */
  acting: {
    /** The signed-in account (the delegate). */
    delegateUsername: string;
    /** The delegation relationship: the core records the delegate's acts as `delegate:<relId>`. */
    relId: string;
  } | null;
  /** The signed-in account may act for other publisher accounts (the header offers a choice). */
  canSwitch: boolean;
}
