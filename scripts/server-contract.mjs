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
/**
 * A refusal asking for a recent second factor (`errors.forbidden(..., { stepUp: true })`): the data object holds
 * that field alone. A view or a key definition that says a key needs a second factor (`{ key, stepUp: true, ... }`)
 * is not a refusal.
 */
const STEP_UP = /\{\s*stepUp:\s*true\s*\}/;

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
 * The text without its comments (`// ...` to the end of the line, `/* ... *\/`),
 * read as the language does: a `//` or `/*` inside a quoted or template string
 * is text, not a comment. Line breaks are kept (a block comment keeps its
 * line breaks), so line-based patterns still see the same lines. A comment
 * inside a list (an apostrophe, a bracket) would otherwise be read as names.
 */
/** Whether a `/` after `before` starts a regular expression literal (an expression starts there), not a division. */
function startsExpression(before) {
  const prev = before.slice(-200).trimEnd();
  return prev === "" || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(?:return|typeof|case|in|of|void|delete|throw|new|else|do|yield|await)$/.test(prev);
}

export function withoutComments(text) {
  let out = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote != null) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) out += text[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, "");
      i = stop - 1;
    } else if (ch === "/" && startsExpression(out)) {
      // A regular expression literal (where an expression starts): copied as is, quotes in it are not strings.
      let j = i + 1;
      let inClass = false;
      for (; j < text.length && text[j] !== "\n"; j++) {
        if (text[j] === "\\") j++;
        else if (text[j] === "[") inClass = true;
        else if (text[j] === "]") inClass = false;
        else if (text[j] === "/" && !inClass) break;
      }
      out += text.slice(i, j + 1);
      i = j;
    } else out += ch;
  }
  return out;
}

function quoted(text) {
  return [...text.matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

/** The quoted names of `export const <name> ... ([ ... ])` (an array or a Set); `source` without comments. */
export function namedList(source, name) {
  const re = new RegExp(`export const ${name}\\b[^=]*=\\s*(?:Object\\.freeze\\(\\[|new Set(?:<[^>]*>)?\\(\\[)([\\s\\S]*?)\\]`);
  const m = re.exec(source);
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
  const m = /export const ROLE_PERMISSIONS[^=]*=\s*Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(source);
  if (m == null) throw new Error("ROLE_PERMISSIONS not found");
  const out = {};
  for (const x of m[1].matchAll(/(?:'([\w-]+)'|([\w]+)):\s*(PERMISSIONS|Object\.freeze\(\[([\s\S]*?)\]\s*as const\))/g)) {
    const role = x[1] ?? x[2];
    out[role] = x[3] === "PERMISSIONS" ? [...permissions] : quoted(x[4]);
  }
  for (const r of roles) if (out[r] == null) throw new Error(`role ${r} has no bundle`);
  return { roles, bundles: out };
}

/** The shape of each kind of name: a name that does not match is a parse error, never a snapshot entry. */
export const NAME_SHAPES = Object.freeze({
  permission: /^[a-z][A-Za-z0-9]*:[a-z][A-Za-z0-9]*$/,
  capability: /^[a-z][A-Za-z0-9-]*$/,
  role: /^[a-z][a-z0-9-]*$/,
  methodId: /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/,
  path: /^\/[A-Za-z0-9/:._-]+$/,
  accept: /^[a-z]+$/,
});

function checkShape(kind, names, where) {
  const bad = names.filter((n) => typeof n !== "string" || !NAME_SHAPES[kind].test(n));
  if (bad.length > 0) throw new Error(`${where}: not a ${kind} name: ${bad.map((n) => JSON.stringify(n)).join(", ")}`);
}

function checkKnown(names, known, where) {
  const unknown = names.filter((n) => !known.includes(n));
  if (unknown.length > 0) throw new Error(`${where}: not in PERMISSIONS: ${unknown.join(", ")}`);
}

/** Every name of the contract has its kind's shape, and every permission used is a listed one. */
function checkContract(c) {
  checkShape("permission", c.permissions, "PERMISSIONS");
  for (const k of ["stepUpPermissions", "platformOnlyWrites", "ownerOnlyPermissions", "regionScopedPermissions"]) checkKnown(c[k], c.permissions, k);
  checkShape("capability", c.capabilities.map((x) => x.name), "CAPABILITIES");
  checkShape("capability", c.neverLockedCapabilities, "NEVER_LOCKED_CAPABILITIES");
  checkShape("role", c.roles, "ROLES");
  for (const [role, perms] of Object.entries(c.roleBundles)) checkKnown(perms, c.permissions, `ROLE_PERMISSIONS.${role}`);
  checkShape("path", c.routes.map((r) => r.path), "route table");
  checkShape("methodId", c.routes.filter((r) => r.methodId != null).map((r) => r.methodId), "route table");
  checkKnown(c.routes.filter((r) => r.permission != null).map((r) => r.permission), c.permissions, "route table");
  checkShape("accept", c.routes.flatMap((r) => r.accepts ?? []), "route table");
  checkShape("methodId", c.methodStepUp, "methods");
}

/**
 * The contract from the source texts: `{ table, areas: { path: text },
 * permissions, capabilities, roles, lockdown, methods? }`, each read without
 * its comments. Area lists are matched to their export name, in the order the
 * table joins them. Throws when a name does not have its kind's shape, when a
 * permission used is not listed, and when a method file refuses with
 * `{ stepUp: true }` but no method id of it was found (a layout the parser
 * does not follow).
 */
export function parseServerSources(raw) {
  const strip = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([p, text]) => [p, withoutComments(text)]));
  const sources = {
    table: withoutComments(raw.table),
    areas: strip(raw.areas),
    permissions: withoutComments(raw.permissions),
    capabilities: withoutComments(raw.capabilities),
    roles: withoutComments(raw.roles),
    lockdown: withoutComments(raw.lockdown),
    methods: strip(raw.methods),
  };
  const common = Object.entries(sources.areas).find(([p]) => p.endsWith("/common.ts"))?.[1] ?? "";
  const accepts = acceptLists(common);
  const byList = { MAIN_ROUTES: routeEntries(/const MAIN_ROUTES[\s\S]*?\]\s*as SystemRouteEntry\[\]\)/.exec(sources.table)?.[0] ?? "", accepts) };
  // An area file may export several lists; a list may be made of others (`...OTHER_ROUTES`).
  const spreads = {};
  for (const text of Object.values(sources.areas)) {
    const marks = [...text.matchAll(/export const ([A-Z_]+_ROUTES)\b/g)];
    marks.forEach((m, i) => {
      const body = text.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : text.length);
      const entries = routeEntries(body, accepts);
      const parts = [...body.matchAll(/\.\.\.([A-Z_]+_ROUTES)\b/g)].map((x) => x[1]);
      if (entries.length > 0 && parts.length > 0) throw new Error(`route list ${m[1]}: both entries and other lists`);
      if (parts.length > 0) spreads[m[1]] = parts;
      else byList[m[1]] = entries;
    });
  }
  const resolve = (name, seen = []) => {
    if (seen.includes(name)) throw new Error(`route list ${name}: made of itself`);
    if (spreads[name] != null) return spreads[name].flatMap((n) => resolve(n, [...seen, name]));
    if (byList[name] == null) throw new Error(`route list ${name} not found`);
    return byList[name];
  };
  const routes = [];
  for (const name of joinedLists(sources.table)) routes.push(...resolve(name));
  for (const [path, text] of Object.entries(sources.methods)) {
    if (STEP_UP.test(text) && methodStepUps({ [path]: text }).length === 0) {
      throw new Error(`${path}: refuses with { stepUp: true } but no method of it was found asking for it`);
    }
  }
  const permissions = namedList(sources.permissions, "PERMISSIONS");
  const { roles, bundles } = roleBundles(sources.roles, permissions);
  const contract = {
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
    methodStepUp: methodStepUps(sources.methods),
  };
  checkContract(contract);
  return contract;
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
