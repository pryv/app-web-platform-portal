import { describe, expect, it } from "vitest";
import type { PortalModule } from "../contract";
import { MODULES } from "../modules";
import routes from "../routes.json";
import { applyCoreSettings, navItems, publishedPaths, validateModules } from "./registry";
import { SERVER_CAPABILITIES, SERVER_PERMISSIONS } from "./serverNames";

function mod(partial: Partial<PortalModule> & Pick<PortalModule, "id">): PortalModule {
  return { space: "admin", routes: [{ path: partial.id, element: null }], requires: {}, ...partial };
}

describe("[REG] module registry", () => {
  it("[REG1] the shipped module list is sound", () => {
    expect(validateModules(MODULES)).toEqual([]);
  });

  it("[REG2] src/routes.json lists exactly the published pages (drift test)", () => {
    expect([...routes.pages].sort()).toEqual(publishedPaths(MODULES).sort());
  });

  it("[REG2b] every permission and capability a shipped module requires is one the server knows", () => {
    const unknown = MODULES.flatMap((m) => [
      ...(m.requires.permissions ?? []).filter((p) => !SERVER_PERMISSIONS.includes(p)).map((p) => `${m.id}: permission ${p}`),
      ...(m.requires.capabilities ?? []).filter((c) => !SERVER_CAPABILITIES.includes(c)).map((c) => `${m.id}: capability ${c}`),
    ]);
    expect(unknown).toEqual([]);
  });

  it("[REG3] refuses a module id declared twice", () => {
    const problems = validateModules([mod({ id: "users" }), mod({ id: "users", routes: [{ path: "people", element: null }] })]);
    expect(problems).toContain('module id "users" is declared twice');
  });

  it("[REG4] refuses colliding routes, between modules and with the shell", () => {
    const problems = validateModules([
      mod({ id: "a", routes: [{ path: "same", element: null }] }),
      mod({ id: "b", routes: [{ path: "same", element: null }] }),
      mod({ id: "c", routes: [{ path: "setup", element: null }] }),
      mod({ id: "d", routes: [{ path: "developer", element: null }] }),
    ]);
    expect(problems).toEqual([
      'b: route "same" collides with module "a"',
      'c: route "setup" collides with the shell',
      'd: route "developer" collides with the shell',
    ]);
  });

  it("[REG5] a developer route lives under developer/ and may share a name with an admin route", () => {
    const problems = validateModules([mod({ id: "apps" }), mod({ id: "dev-apps", space: "developer", routes: [{ path: "apps", element: null }] })]);
    expect(problems).toEqual([]);
    expect(publishedPaths([mod({ id: "dev-apps", space: "developer", routes: [{ path: "apps", element: null }] })])).toContain(
      "developer/apps",
    );
  });

  it("[REG6] refuses path parameters, upper case, slashes at the ends and bad ids", () => {
    const problems = validateModules([
      mod({ id: "Bad", routes: [{ path: "bad", element: null }] }),
      mod({ id: "p1", routes: [{ path: "users/:id", element: null }] }),
      mod({ id: "p2", routes: [{ path: "/users", element: null }] }),
      mod({ id: "p3", routes: [{ path: "Users", element: null }] }),
    ]);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/module id "Bad"/);
  });

  it("[REG7] refuses a nav entry that points to no route of its module", () => {
    expect(validateModules([mod({ id: "a", nav: [{ label: "A", path: "b" }] })])).toEqual([
      'a: nav entry "A" points to "b", not one of its routes',
    ]);
  });

  it("[REG8] developer modules cannot require permissions or capabilities, nor be setup steps", () => {
    const problems = validateModules([
      mod({
        id: "d",
        space: "developer",
        requires: { permissions: ["users:read"], capabilities: ["x"], setup: "pending" },
        wizardStep: { order: 1, optional: true },
      }),
    ]);
    expect(problems).toHaveLength(3);
  });

  it("[REG9] a setup step must declare requires.setup pending", () => {
    expect(validateModules([mod({ id: "s", wizardStep: { order: 1, optional: false } })])).toEqual([
      's: a setup step must declare requires.setup "pending"',
    ]);
  });

  it("[REG10] core settings switch modules off and put the listed ones first", () => {
    const list = [mod({ id: "a" }), mod({ id: "b" }), mod({ id: "c" }), mod({ id: "d" })];
    const out = applyCoreSettings(list, { modules: { disabled: ["b"], order: ["d", "unknown", "c"] } });
    expect(out.map((m) => m.id)).toEqual(["d", "c", "a"]);
  });

  it("[REG11] nav entries: ordered ones first, then declaration order, per space", () => {
    const list = [
      mod({ id: "a", nav: [{ label: "A", path: "a" }] }),
      mod({ id: "b", nav: [{ label: "B", path: "b", order: 2 }] }),
      mod({ id: "c", nav: [{ label: "C", path: "c", order: 1 }] }),
      mod({ id: "d", space: "developer", nav: [{ label: "D", path: "d" }], routes: [{ path: "d", element: null }] }),
    ];
    expect(navItems(list, "admin").map((n) => n.to)).toEqual(["c", "b", "a"]);
    expect(navItems(list, "developer").map((n) => n.to)).toEqual(["developer/d"]);
  });
});
