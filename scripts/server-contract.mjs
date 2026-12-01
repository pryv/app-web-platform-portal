// Pure parsers of the server's administration sources (open-pryv.io), used by
// server-snapshot.mjs and unit-tested from src/shell/serverContract.test.ts.
// They read the TypeScript text with patterns that follow the files' own
// layout; a file whose layout changes makes them throw, never guess.

/** Where the contract lives in an open-pryv.io checkout. */
export const SERVER_FILES = Object.freeze({
  table: "components/api-server/src/routes/system-permissions.ts",
  routesDir: "components/api-server/src/routes/systemRoutes",
  permissions: "components/business/src/admin/permissions.ts",
  capabilities: "components/business/src/admin/capabilities.ts",
  roles: "components/business/src/admin/roles.ts",
  lockdown: "components/business/src/admin/lockdown.ts",
  /** The method files (top level): where a method asks for a recent second factor itself. */
  methodsDir: "components/api-server/src/methods",
});

/** A top-level definition or a registration of a method file: `function x`, `const x =`, `<api>.register('<id>'`. */
const MARKER = /^ {0,2}(?:export )?(?:async )?function (\w+)|^ {0,2}(?:export )?const (\w+)\s*[=:]|^ {0,2}\w+\.register\(\s*'([\w.]+)'/gm;
/** A refusal asking for a recent second factor (`errors.forbidden(..., { stepUp: true })`). */
const STEP_UP = /\bstepUp:\s*true\b/;

/**
 * The method ids whose own code can refuse a call with `{ stepUp: true }`:
 * a registration that holds such a refusal, or that names a helper of its
 * file (a top-level function or const) holding one. Read per file; a
 * registration's text runs to the next top-level definition or registration.
 * `files`: `{ path: text }`.
 */
export function methodStepUps(files) {
  const out = new Set();
  for (const text of Object.values(files)) {
    const marks = [...text.matchAll(MARKER)];
    const helpers = new Set();
    const registrations = [];
    marks.forEach((m, i) => {
      const body = text.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : text.length);
      if (m[3] != null) registrations.push({ id: m[3], body });
      else if (STEP_UP.test(body)) helpers.add(m[1] ?? m[2]);
    });
    for (const r of registrations) {
      if (STEP_UP.test(r.body) || [...helpers].some((h) => new RegExp(`\\b${h}\\b`).test(r.body.replace(/^[^,]*,/, "")))) out.add(r.id);
    }
  }
  return [...out].sort();
}

/**
 * The text without its comments: block comments, and line comments that
 * start a line or follow a separator (`// x` after `,`, `[`, `(` or a space;
 * never the `//` of a quoted URL). A comment inside a list (an apostrophe,
 * a bracket) would otherwise be read as names.
 */
export function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s,[(])\/\/[^\n]*/gm, "$1");
}

function quoted(text) {
  return [...withoutComments(text).matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

/** The quoted names of `export const <name> ... ([ ... ])` (an array or a Set). */
export function namedList(source, name) {
  const re = new RegExp(`export const ${name}\\b[^=]*=\\s*(?:Object\\.freeze\\(\\[|new Set(?:<[^>]*>)?\\(\\[)([\\s\\S]*?)\\]`);
  const m = re.exec(withoutComments(source));
  if (m == null) throw new Error(`${name} not found`);
  return quoted(m[1]);
}

/** `export const KEY_ONLY = ['key'] as const;` and the like (common.ts), by name. */
export function acceptLists(source) {
  const out = {};
  for (const m of source.matchAll(/export const ([A-Z_]+) = \[([^\]]*)\] as const/g)) out[m[1]] = quoted(m[2]);
  return out;
}

/** Route entries of a table file, in file order. */
export function routeEntries(source, accepts) {
  const out = [];
  const re = /\{\s*method:\s*'(GET|POST|PUT|DELETE)',\s*path:\s*'([^']+)',\s*methodId:\s*(null|'[^']*'),\s*rule:\s*\{([^}]*)\}\s*\}/g;
  for (const m of source.matchAll(re)) {
    const rule = m[4];
    const auth = /auth:\s*'(\w+)'/.exec(rule)?.[1];
    if (auth == null) throw new Error(`route ${m[1]} ${m[2]}: no auth`);
    const permission = /permission:\s*(null|'([^']+)')/.exec(rule);
    const acceptsRaw = /accepts:\s*(\[[^\]]*\]|[A-Z_]+)/.exec(rule)?.[1];
    let accepted = null;
    if (acceptsRaw != null) {
      accepted = acceptsRaw.startsWith("[") ? quoted(acceptsRaw) : accepts[acceptsRaw];
      if (accepted == null) throw new Error(`route ${m[1]} ${m[2]}: unknown accepts ${acceptsRaw}`);
    }
    out.push({
      method: m[1],
      path: m[2],
      methodId: m[3] === "null" ? null : m[3].slice(1, -1),
      auth,
      permission: permission == null || permission[1] === "null" ? null : permission[2],
      breakGlass: /breakGlass:\s*true/.test(rule),
      accepts: accepted,
    });
  }
  return out;
}

/** The order in which system-permissions.ts joins its lists: `...NAME_ROUTES` after MAIN_ROUTES. */
function joinedLists(table) {
  const m = /export const SYSTEM_ROUTES[^=]*=\s*Object\.freeze\(\[([\s\S]*?)\]\)/.exec(table);
  if (m == null) throw new Error("SYSTEM_ROUTES not found");
  return [...m[1].matchAll(/\.\.\.([A-Z_]+)/g)].map((x) => x[1]);
}

/** The capability names of capabilities.ts, and which ones depend on the configuration. */
export function capabilityList(source) {
  const m = /const CAPABILITIES[^=]*=\s*Object\.freeze\(\[([\s\S]*?)\]\);/.exec(source);
  if (m == null) throw new Error("CAPABILITIES not found");
  return [...m[1].matchAll(/\{\s*name:\s*'([^']+)'([^}]*)\}/g)].map((x) => ({ name: x[1], conditional: /offered:/.test(x[2]) }));
}

/** ROLES and ROLE_PERMISSIONS of roles.ts (`owner: PERMISSIONS` expands to every permission). */
export function roleBundles(source, permissions) {
  const roles = namedList(source, "ROLES");
  const m = /export const ROLE_PERMISSIONS[^=]*=\s*Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(withoutComments(source));
  if (m == null) throw new Error("ROLE_PERMISSIONS not found");
  const out = {};
  for (const x of m[1].matchAll(/(?:'([\w-]+)'|([\w]+)):\s*(PERMISSIONS|Object\.freeze\(\[([\s\S]*?)\]\s*as const\))/g)) {
    const role = x[1] ?? x[2];
    out[role] = x[3] === "PERMISSIONS" ? [...permissions] : quoted(x[4]);
  }
  for (const r of roles) if (out[r] == null) throw new Error(`role ${r} has no bundle`);
  return { roles, bundles: out };
}

/**
 * The contract from the source texts: `{ table, areas: { path: text },
 * permissions, capabilities, roles, lockdown }`. Area lists are matched to
 * their export name, in the order the table joins them.
 */
export function parseServerSources(sources) {
  const common = Object.entries(sources.areas).find(([p]) => p.endsWith("/common.ts"))?.[1] ?? "";
  const accepts = acceptLists(common);
  const byList = { MAIN_ROUTES: routeEntries(/const MAIN_ROUTES[\s\S]*?\]\s*as SystemRouteEntry\[\]\)/.exec(sources.table)?.[0] ?? "", accepts) };
  for (const text of Object.values(sources.areas)) {
    const name = /export const ([A-Z_]+_ROUTES)\b/.exec(text)?.[1];
    if (name != null) byList[name] = routeEntries(text, accepts);
  }
  const routes = [];
  for (const name of joinedLists(sources.table)) {
    if (byList[name] == null) throw new Error(`route list ${name} not found`);
    routes.push(...byList[name]);
  }
  const permissions = namedList(sources.permissions, "PERMISSIONS");
  const { roles, bundles } = roleBundles(sources.roles, permissions);
  return {
    routes,
    permissions,
    stepUpPermissions: namedList(sources.permissions, "STEP_UP_PERMISSIONS"),
    platformOnlyWrites: namedList(sources.permissions, "PLATFORM_ONLY_WRITES"),
    ownerOnlyPermissions: namedList(sources.permissions, "OWNER_ONLY_PERMISSIONS"),
    regionScopedPermissions: namedList(sources.permissions, "REGION_SCOPED_PERMISSIONS"),
    capabilities: capabilityList(sources.capabilities),
    neverLockedCapabilities: namedList(sources.lockdown, "NEVER_LOCKED_CAPABILITIES"),
    roles,
    roleBundles: bundles,
    methodStepUp: methodStepUps(sources.methods ?? {}),
  };
}

/**
 * Whether a route pattern of the server (`/system/admin/roles/:userId`)
 * serves a module path relative to `<core>/system/` (`admin/roles/u1`).
 */
export function patternMatches(pattern, method, serverPattern, serverMethod) {
  if (method !== serverMethod) return false;
  const a = pattern.split("/");
  const b = serverPattern.replace(/^\/system\//, "").split("/");
  if (a.length !== b.length) return false;
  return a.every((s, i) => (s.startsWith(":") && b[i].startsWith(":")) || s.toLowerCase() === b[i].toLowerCase());
}
