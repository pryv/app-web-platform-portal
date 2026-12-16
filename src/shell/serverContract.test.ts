import { describe, expect, it } from "vitest";
import { methodStepUps, parseServerSources, patternMatches, withoutComments } from "../../scripts/server-contract.mjs";
import type { MockRoute } from "../contract/mock";
import { MODULES } from "../modules";
import { MODULE_MOCKS } from "./api/mock";
import {
  NEVER_LOCKED_CAPABILITIES,
  ROLE_PERMISSIONS,
  SERVER_CAPABILITIES,
  SERVER_PERMISSIONS,
  SERVER_ROLES,
  METHOD_STEP_UP,
  SERVER_ROUTES,
  STEP_UP_PERMISSIONS,
} from "./serverNames";

/**
 * A capability of the server's list, or one a platform declares itself
 * (`portal.customCapabilities`: `x-` then 1 to 40 of a-z 0-9 -), which the
 * core offers in the portal context after the built-in ones.
 */
const CUSTOM_CAPABILITY = /^x-[a-z0-9-]{1,40}$/;
const knownCapability = (c: string) => SERVER_CAPABILITIES.includes(c) || CUSTOM_CAPABILITY.test(c);

/** The server calls the shell itself makes (README "Server contract"). */
const SHELL_CALLS: ReadonlyArray<[string, string]> = [
  ["GET", "/system/setup/status"],
  ["GET", "/system/portal/settings"],
  ["POST", "/system/setup/session"],
  ["POST", "/system/setup/first-admin"],
  ["POST", "/system/admin/session"],
  ["GET", "/system/admin/session"],
  ["DELETE", "/system/admin/session"],
  ["POST", "/system/admin/session/renew"],
  ["POST", "/system/admin/session/step-up"],
  ["GET", "/system/admin/cores"],
  ["GET", "/system/admin/portal/context"],
  ["POST", "/system/admin/roles/claim"],
];

const TABLE = `
const MAIN_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  { method: 'GET', path: '/system/admin/users', methodId: 'system.listUsers', rule: { auth: 'admin', permission: 'users:read' } },
  // The session's own route: it's { auth: 'admin' } too, see [the gate].
  { method: 'GET', path: '/system/admin/session', methodId: 'system.adminSession.get', rule: { auth: 'admin', permission: null, accepts: SESSION_ONLY } },
  { method: 'POST', path: '/system/setup/finish', methodId: 'system.setup.setReady', rule: { auth: 'admin', permission: 'setup:write', accepts: ['key', /* the admin key's */ 'setup'] } },
  { method: 'GET', path: '/system/setup/status', methodId: 'system.setup.getStatus', rule: { auth: 'public' } }
] as SystemRouteEntry[]);
export const SYSTEM_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  ...MAIN_ROUTES,
  ...ROLE_ROUTES
]);`;
const ROLES_AREA = `export const ROLE_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  { method: 'PUT', path: '/system/admin/roles/:userId', methodId: 'system.roles.set', rule: { auth: 'admin', permission: 'roles:grant', breakGlass: true } }
] as SystemRouteEntry[]);`;
const COMMON = "export const SESSION_ONLY = ['session'/* a session's only */] as const;";
const PERMISSIONS = `export const PERMISSIONS = Object.freeze([
  'users:read',
  // The account's own name ('x') and [brackets] in a comment are not names.
  'roles:grant', /* nor 'this' */
  'setup:write'// owner's, no space before the comment
] as const);
export const STEP_UP_PERMISSIONS: ReadonlySet<AdminPermission> = new Set<AdminPermission>([
  'roles:grant'
]);
export const PLATFORM_ONLY_WRITES: ReadonlySet<AdminPermission> = new Set<AdminPermission>(['roles:grant', 'setup:write']);
export const OWNER_ONLY_PERMISSIONS: ReadonlySet<AdminPermission> = new Set<AdminPermission>(['roles:grant']);
export const REGION_SCOPED_PERMISSIONS: ReadonlySet<AdminPermission> = new Set<AdminPermission>([]);`;
const CAPABILITIES = `const CAPABILITIES: readonly CapabilityDef[] = Object.freeze([
  { name: 'users' },
  { name: 'dns', offered: (c) => c.get('dns:active') === true }
]);`;
const ROLES = `export const ROLES = Object.freeze(['owner', 'support'] as const);
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly AdminPermission[]>> = Object.freeze({
  owner: PERMISSIONS,
  support: Object.freeze([
    // Support's 'read' names, see https://example.org/x
    'users:read'
  ] as const)
});`;
const LOCKDOWN = "export const NEVER_LOCKED_CAPABILITIES: ReadonlySet<string> = new Set(['setup', 'roles']);";

/**
 * Methods of the snapshot's `methodStepUp` (a method whose own code may
 * refuse with `{ stepUp: true }`) that do NOT ask on every call, with why:
 * their mock route is not flagged `stepUp`. Every other method of that list
 * asks on every call, and its mock route must say `stepUp: true`.
 */
const STEP_UP_ON_SOME_CALLS: Readonly<Record<string, string>> = {
  "system.platformConfig.set": "per key (sensitive or step-up keys): the configuration mock checks `stepUpFresh`",
  "system.platformConfig.delete": "per key, as set",
  "system.platformConfig.validate": "never: the dry run of set (it shares its code), on its route",
  "system.coreConfig.set": "per key (sensitive, step-up or platform-scope keys of a core's rows): the configuration mock checks `stepUpFresh`",
  "system.coreConfig.delete": "per key, as set",
  "system.coreConfig.validate": "never: the dry run of set (it shares its code), on its route",
  "system.adminSession.verifyStepUp": "the step-up itself: a shell call, answered by the shell's mock",
  "system.adminSession.updateExpiry": "the session renewal: a shell call, answered by the shell's mock",
};
/** Methods the core serves on another method's route (the table names the other one). */
const ON_ROUTE_OF: Readonly<Record<string, string>> = {
  "system.platformConfig.validate": "system.platformConfig.set",
  "system.coreConfig.validate": "system.coreConfig.set",
};
/** Served methods that ask for a recent second factor on every call (from the snapshot). */
const ALWAYS_STEP_UP: readonly string[] = METHOD_STEP_UP.filter((id) => STEP_UP_ON_SOME_CALLS[id] == null);

/**
 * Permissions of planned mock routes that a core release after the snapshot
 * adds, kept out of the snapshot until that release is on the core's default
 * branch. None at the moment.
 */
const PLANNED_PERMISSIONS: readonly string[] = [];

describe("[SRV] the server's administration contract", () => {
  it("[SRV1] the snapshot parser reads the route table, the names and the role bundles", () => {
    const c = parseServerSources({
      table: TABLE,
      areas: { "x/systemRoutes/roles.ts": ROLES_AREA, "x/systemRoutes/common.ts": COMMON },
      permissions: PERMISSIONS,
      capabilities: CAPABILITIES,
      roles: ROLES,
      lockdown: LOCKDOWN,
    });
    expect(c.routes.map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /system/admin/users users:read",
      "GET /system/admin/session null",
      "POST /system/setup/finish setup:write",
      "GET /system/setup/status null",
      "PUT /system/admin/roles/:userId roles:grant",
    ]);
    expect(c.routes[1].accepts).toEqual(["session"]);
    expect(c.routes[2].accepts).toEqual(["key", "setup"]);
    expect(c.routes[3].auth).toBe("public");
    expect(c.routes[4].breakGlass).toBe(true);
    expect(c.permissions).toEqual(["users:read", "roles:grant", "setup:write"]);
    expect(c.stepUpPermissions).toEqual(["roles:grant"]);
    expect(c.capabilities).toEqual([
      { name: "users", conditional: false },
      { name: "dns", conditional: true },
    ]);
    expect(c.roleBundles).toEqual({ owner: ["users:read", "roles:grant", "setup:write"], support: ["users:read"] });
    expect(c.neverLockedCapabilities).toEqual(["setup", "roles"]);
    expect(c.methodStepUp).toEqual([]);
    // Comments are dropped (line breaks kept); a `//` or `/*` inside a string or a regular expression is text.
    expect(withoutComments("['a', // it's\n  'b' /* 'c'\n */]")).toBe("['a', \n  'b' \n]");
    expect(withoutComments("['a',// x\n'b']")).toBe("['a',\n'b']");
    expect(withoutComments("const u = 'https://x.org'; const g = \"a/*b\"; const s = `*/`;")).toBe("const u = 'https://x.org'; const g = \"a/*b\"; const s = `*/`;");
    expect(withoutComments("const r = /'([^']*)'/g; // it's\nconst q = 'q';")).toBe("const r = /'([^']*)'/g; \nconst q = 'q';");
    expect(withoutComments("return /a\\/\\/b/.test(x); // done")).toBe("return /a\\/\\/b/.test(x); ");
    expect(withoutComments("const half = a / 2; // it's")).toBe("const half = a / 2; ");
    // A layout the parser does not know is an error, not an empty contract.
    expect(() => parseServerSources({ table: "", areas: {}, permissions: "", capabilities: "", roles: "", lockdown: "" })).toThrow();
  });

  it("[SRV1c] a name without its kind's shape, or a permission not listed, stops the snapshot", () => {
    const base = { table: TABLE, areas: { "x/systemRoutes/roles.ts": ROLES_AREA, "x/systemRoutes/common.ts": COMMON }, permissions: PERMISSIONS, capabilities: CAPABILITIES, roles: ROLES, lockdown: LOCKDOWN };
    expect(() => parseServerSources(base)).not.toThrow();
    // A string that is not a permission name (as a mis-read comment would give).
    expect(() => parseServerSources({ ...base, permissions: PERMISSIONS.replace("'setup:write'", "'setup:write', 's method (x.ts).\\n  '") })).toThrow(/not a permission name/);
    // A route naming a permission the list lacks.
    expect(() => parseServerSources({ ...base, areas: { ...base.areas, "x/systemRoutes/roles.ts": ROLES_AREA.replace("'roles:grant'", "'roles:give'") } })).toThrow(/not in PERMISSIONS: roles:give/);
    // A role bundle naming a permission the list lacks.
    expect(() => parseServerSources({ ...base, roles: ROLES.replace("'users:read'", "'users:reed'") })).toThrow(/ROLE_PERMISSIONS\.support: not in PERMISSIONS/);
    // A method file refusing with { stepUp: true } where no method of it is found.
    const odd = "export default function (api) {\n    api.register('system.x.set', go);\n}\nfunction go () { return errors.forbidden(M, { stepUp: true }); }\n";
    expect(() => parseServerSources({ ...base, methods: { "m/odd.ts": odd.replace("function go", "  // moved\nconst go = () => null;\nfunction other") } })).toThrow(/no method of it was found/);
    // A { stepUp: true } in a comment is not a refusal.
    expect(parseServerSources({ ...base, methods: { "m/c.ts": "// errors.forbidden(M, { stepUp: true })\nexport default 1;\n" } }).methodStepUp).toEqual([]);
  });

  it("[SRV1d] an area file may export several lists, and a list may be made of others", () => {
    const base = { table: TABLE, areas: { "x/systemRoutes/common.ts": COMMON }, permissions: PERMISSIONS, capabilities: CAPABILITIES, roles: ROLES, lockdown: LOCKDOWN };
    const area = `export const ROLE_GET_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  { method: 'GET', path: '/system/admin/roles', methodId: 'system.roles.list', rule: { auth: 'admin', permission: 'users:read' } }
] as SystemRouteEntry[]);
export const ROLE_SET_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  { method: 'PUT', path: '/system/admin/roles/:userId', methodId: 'system.roles.set', rule: { auth: 'admin', permission: 'roles:grant' } }
] as SystemRouteEntry[]);
/** Every route of the area. */
export const ROLE_ROUTES: readonly SystemRouteEntry[] = Object.freeze([
  ...ROLE_GET_ROUTES,
  ...ROLE_SET_ROUTES
]);`;
    const c = parseServerSources({ ...base, areas: { ...base.areas, "x/systemRoutes/roles.ts": area } });
    expect(c.routes.slice(4).map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /system/admin/roles users:read",
      "PUT /system/admin/roles/:userId roles:grant",
    ]);
    // A part that is not found stops the snapshot.
    expect(() => parseServerSources({ ...base, areas: { ...base.areas, "x/systemRoutes/roles.ts": area.replace("...ROLE_SET_ROUTES", "...ROLE_PUT_ROUTES") } })).toThrow(/ROLE_PUT_ROUTES not found/);
  });

  it("[SRV1b] the method parser finds the methods that refuse with { stepUp: true }, inline or through a helper of their file", () => {
    const ops = `export default async function (systemAPI) {
  function stepUpMissing (subject) {
    return true;
  }
  systemAPI.register('system.a.set',
    wrap(async (context) => {
      const bad = check();
      if (stepUpMissing(context.adminSubject)) return errors.forbidden(M, { stepUp: true });
    }));
  systemAPI.register('system.a.get',
    wrap(async () => { result.stepUp = false; }));
}`;
    const erase = `const STEP = 'x';
export default async function (systemAPI) {
  const checkRequest = wrap(async (context) => {
    if (missing(context)) return errors.forbidden(STEP, { stepUp: true });
  });
  const other = wrap(async () => null);
  systemAPI.register('system.b.erase',
    auditAs('subject'),
    checkRequest,
    other);
  systemAPI.register('system.b.list', other);
}`;
    // A view that says a key needs a second factor is not a refusal (a secret's entry in a list).
    const views = `export default function (systemAPI) {
  function entryView (key) {
    return { key, stepUp: true, secret: true };
  }
  systemAPI.register('system.c.list',
    wrap(async (_context, params, result) => { result.entries = [entryView('k')]; }));
}`;
    expect(methodStepUps({ "m/ops.ts": ops, "m/erase.ts": erase, "m/views.ts": views })).toEqual(["system.a.set", "system.b.erase"]);
  });

  it("[SRV2] the snapshot is consistent: route permissions, step-up and role bundles are known names", () => {
    expect(SERVER_ROUTES.length).toBeGreaterThan(50);
    const unknown = SERVER_ROUTES.filter((r) => r.permission != null && !SERVER_PERMISSIONS.includes(r.permission));
    expect(unknown).toEqual([]);
    expect(STEP_UP_PERMISSIONS.every((p) => SERVER_PERMISSIONS.includes(p))).toBe(true);
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([...SERVER_ROLES].sort());
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      expect(perms.filter((p) => !SERVER_PERMISSIONS.includes(p)), role).toEqual([]);
    }
    expect(NEVER_LOCKED_CAPABILITIES.every((c) => SERVER_CAPABILITIES.includes(c))).toBe(true);
  });

  it("[SRV3] every call the shell makes is a route of the server", () => {
    const missing = SHELL_CALLS.filter(([m, p]) => !SERVER_ROUTES.some((r) => r.method === m && r.path === p));
    expect(missing).toEqual([]);
  });

  it("[SRV4] every mock admin route is a server route with the same permission (planned ones excepted)", () => {
    const problems: string[] = [];
    for (const [id, mock] of MODULE_MOCKS) {
      for (const route of (mock.admin ?? []) as MockRoute[]) {
        const server = SERVER_ROUTES.find((r) => patternMatches(route.path, route.method, r.path, r.method));
        if (route.planned === true) {
          if (server != null) problems.push(`${id}: ${route.method} ${route.path} is served now: drop "planned"`);
          if (route.permission != null && !SERVER_PERMISSIONS.includes(route.permission) && !PLANNED_PERMISSIONS.includes(route.permission)) {
            problems.push(`${id}: ${route.method} ${route.path}: unknown permission ${route.permission}`);
          }
          continue;
        }
        if (server == null) problems.push(`${id}: ${route.method} ${route.path} is not a route of the server`);
        else if (server.auth !== "admin") problems.push(`${id}: ${route.method} ${route.path} is not an admin route (${server.auth})`);
        else if ((route.permission ?? null) !== server.permission) {
          problems.push(`${id}: ${route.method} ${route.path} needs ${server.permission}, the mock says ${route.permission}`);
        }
        if (route.stepUp === true && server?.permission != null && STEP_UP_PERMISSIONS.includes(server.permission)) {
          problems.push(`${id}: ${route.method} ${route.path}: stepUp is implied by ${server.permission}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("[SRV10] a planned permission is not in the snapshot yet (once it is, drop it from the planned list)", () => {
    expect(PLANNED_PERMISSIONS.filter((p) => SERVER_PERMISSIONS.includes(p))).toEqual([]);
    // Each is used by a planned mock route.
    const used = MODULE_MOCKS.flatMap(([, mock]) => ((mock.admin ?? []) as MockRoute[]).filter((r) => r.planned === true).map((r) => r.permission));
    expect(PLANNED_PERMISSIONS.filter((p) => !used.includes(p))).toEqual([]);
  });

  it("[SRV9] a served mock route asks for the step-up exactly when the core's method does", () => {
    // Each method of the snapshot's list is a route of the snapshot (a rename shows here), and each exception is in the list.
    expect(METHOD_STEP_UP.filter((id) => !SERVER_ROUTES.some((r) => r.methodId === (ON_ROUTE_OF[id] ?? id)))).toEqual([]);
    expect(Object.keys(STEP_UP_ON_SOME_CALLS).filter((id) => !METHOD_STEP_UP.includes(id))).toEqual([]);
    expect(ALWAYS_STEP_UP.length).toBeGreaterThan(0);
    const problems: string[] = [];
    const flagged = new Set<string>();
    for (const [id, mock] of MODULE_MOCKS) {
      for (const route of (mock.admin ?? []) as MockRoute[]) {
        if (route.planned === true) continue;
        const server = SERVER_ROUTES.find((r) => patternMatches(route.path, route.method, r.path, r.method));
        if (server == null) continue;
        const methodId = server.methodId ?? "";
        const byMethod = ALWAYS_STEP_UP.includes(methodId);
        if (byMethod) flagged.add(methodId);
        if ((route.stepUp === true) !== byMethod) {
          problems.push(`${id}: ${route.method} ${route.path} (${server.methodId}): the mock says stepUp ${route.stepUp === true}, the core's method ${byMethod}`);
        }
      }
    }
    expect(problems).toEqual([]);
    // Each such method has its mock, so its step-up is simulated somewhere.
    expect(ALWAYS_STEP_UP.filter((m) => !flagged.has(m))).toEqual([]);
  });

  it("[SRV5] every mock setup route is a server route that accepts the setup session", () => {
    const problems: string[] = [];
    for (const [id, mock] of MODULE_MOCKS) {
      for (const route of (mock.setup ?? []) as MockRoute[]) {
        const server = SERVER_ROUTES.find((r) => patternMatches(route.path, route.method, r.path, r.method));
        if (route.planned === true) continue;
        if (server == null || !(server.accepts ?? []).includes("setup")) problems.push(`${id}: ${route.method} ${route.path}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("[SRV6] every module of the build requires names the server knows", () => {
    const unknown = MODULES.flatMap((m) => [
      ...(m.requires.permissions ?? []).filter((p) => !SERVER_PERMISSIONS.includes(p)).map((p) => `${m.id}: permission ${p}`),
      ...(m.requires.capabilities ?? []).filter((c) => !knownCapability(c)).map((c) => `${m.id}: capability ${c}`),
    ]);
    expect(unknown).toEqual([]);
  });

  it("[SRV8] a platform's own capability names (portal.customCapabilities, x-<name>) count as known", () => {
    expect(knownCapability("users")).toBe(true);
    expect(knownCapability("x-reports")).toBe(true);
    expect(knownCapability("x-")).toBe(false);
    expect(knownCapability("x-Reports")).toBe(false);
    expect(knownCapability(`x-${"a".repeat(41)}`)).toBe(false);
    expect(knownCapability("reports")).toBe(false);
  });

  it("[SRV7] every module has a mock file, and every mock file belongs to a module", () => {
    const ids = MODULES.map((m) => m.id).sort();
    const mocks = MODULE_MOCKS.map(([id]) => id).sort();
    // The example calls routes the shell's mock answers.
    expect(ids.filter((id) => !mocks.includes(id) && !["x-example"].includes(id))).toEqual([]);
    expect(mocks.filter((id) => !ids.includes(id))).toEqual([]);
  });
});
