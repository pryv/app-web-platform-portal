import type { ModuleNavEntry, PortalModule, SpaceId } from "../contract";
import type { CorePortalSettings } from "./api/types";

/** Where a space's routes start, relative to the portal's base path. */
export const SPACE_ROOTS: Record<SpaceId, string> = { admin: "", developer: "developer" };

/**
 * Paths the shell itself owns (relative to the base path): the admin home,
 * the setup frame, the developer home, "enter an administrator code",
 * "my roles" and the "after setup" checklist.
 */
export const SHELL_PATHS = ["", "setup", "developer", "claim", "my-roles", "after-setup"] as const;

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const PATH_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;

/** A module route's path relative to the portal's base path. */
export function fullPath(module: Pick<PortalModule, "space">, path: string): string {
  const root = SPACE_ROOTS[module.space];
  return root === "" ? path : `${root}/${path}`;
}

/**
 * Problems in a module list: duplicate ids, malformed ids or paths, route
 * collisions (between modules or with the shell), nav entries pointing nowhere,
 * and requirements a space cannot honour. Empty when the list is sound.
 */
export function validateModules(modules: readonly PortalModule[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const paths = new Map<string, string>(SHELL_PATHS.map((p) => [p, "the shell"]));
  for (const m of modules) {
    if (!ID_PATTERN.test(m.id)) problems.push(`module id "${m.id}" must match ${ID_PATTERN}`);
    if (ids.has(m.id)) problems.push(`module id "${m.id}" is declared twice`);
    ids.add(m.id);
    if (!(m.space in SPACE_ROOTS)) problems.push(`${m.id}: unknown space "${m.space}"`);
    if (m.routes.length === 0) problems.push(`${m.id}: declares no route`);
    const own = new Set<string>();
    for (const r of m.routes) {
      if (!PATH_PATTERN.test(r.path)) {
        problems.push(`${m.id}: route "${r.path}" must be lower-case segments without parameters`);
        continue;
      }
      own.add(r.path);
      const full = fullPath(m, r.path);
      const holder = paths.get(full);
      if (holder != null) problems.push(`${m.id}: route "${full}" collides with ${holder}`);
      else paths.set(full, `module "${m.id}"`);
    }
    for (const n of m.nav ?? []) {
      if (!own.has(n.path)) problems.push(`${m.id}: nav entry "${n.label}" points to "${n.path}", not one of its routes`);
    }
    if (m.space === "developer") {
      // The developer space runs on a plain account session: there is no
      // portal context to check these against (yet).
      if (m.requires.permissions?.length) problems.push(`${m.id}: developer modules cannot require permissions`);
      if (m.requires.capabilities?.length) problems.push(`${m.id}: developer modules cannot require capabilities`);
      if (m.wizardStep) problems.push(`${m.id}: only admin modules contribute setup steps`);
    }
    if (m.wizardStep && m.requires.setup !== "pending") {
      problems.push(`${m.id}: a setup step must declare requires.setup "pending"`);
    }
    if (m.space === "admin" && m.requires.setup === "pending" && (m.requires.permissions?.length || m.requires.capabilities?.length)) {
      // No administrator exists yet: the setup session holds every permission, and there is no portal context.
      problems.push(`${m.id}: a setup step cannot require permissions or capabilities`);
    }
    if (m.requires.setup !== "pending" && m.routes.some((r) => r.signIn != null)) {
      problems.push(`${m.id}: signIn on a route is for setup steps only (every other page needs a signed-in account)`);
    }
    for (const a of m.afterSetup ?? []) {
      if (m.space !== "admin" || m.requires.setup === "pending") problems.push(`${m.id}: only admin modules of a ready platform add after-setup entries`);
      else if (!own.has(a.path.split("?")[0])) problems.push(`${m.id}: after-setup entry "${a.label}" points to "${a.path}", not one of its routes`);
    }
  }
  return problems;
}

/** Throws with every problem listed, so a broken `modules.ts` fails at boot and in the tests. */
export function assertValidModules(modules: readonly PortalModule[]): void {
  const problems = validateModules(modules);
  if (problems.length > 0) throw new Error(`Invalid module list:\n- ${problems.join("\n- ")}`);
}

/**
 * The modules this platform runs, in order: disabled ones removed, the ids
 * listed in `order` first (in that order), the others in build order.
 */
export function applyCoreSettings(
  modules: readonly PortalModule[],
  settings: Pick<CorePortalSettings, "modules">,
): PortalModule[] {
  const disabled = new Set(settings.modules.disabled);
  const kept = modules.filter((m) => !disabled.has(m.id));
  const rank = new Map(settings.modules.order.map((id, i) => [id, i]));
  return kept
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const ra = rank.get(a.m.id) ?? Infinity;
      const rb = rank.get(b.m.id) ?? Infinity;
      return ra === rb ? a.i - b.i : ra - rb;
    })
    .map(({ m }) => m);
}

export interface NavItem extends ModuleNavEntry {
  moduleId: string;
  /** Relative to the base path. */
  to: string;
}

/** Nav entries of a space: ordered ones first (by `order`), then the others in module order. */
export function navItems(modules: readonly PortalModule[], space: SpaceId): NavItem[] {
  const items = modules
    .filter((m) => m.space === space)
    .flatMap((m) => (m.nav ?? []).map((n) => ({ ...n, moduleId: m.id, to: fullPath(m, n.path) })));
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const oa = a.item.order ?? Infinity;
      const ob = b.item.order ?? Infinity;
      return oa === ob ? a.i - b.i : oa - ob;
    })
    .map(({ item }) => item);
}

/** Every static page the build must publish: the shell's and every route of every module. */
export function publishedPaths(modules: readonly PortalModule[]): string[] {
  return [...SHELL_PATHS.filter((p) => p !== ""), ...modules.flatMap((m) => m.routes.map((r) => fullPath(m, r.path)))];
}
