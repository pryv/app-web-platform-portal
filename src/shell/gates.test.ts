import { describe, expect, it } from "vitest";
import type { PortalContext, PortalModule } from "../contract";
import { evaluateGate, type GateInput } from "./gates";

const users: PortalModule = {
  id: "users",
  space: "admin",
  routes: [{ path: "users", element: null }],
  requires: { capabilities: ["users"], permissions: ["users:read"] },
};

function ctx(partial: Partial<PortalContext> = {}): PortalContext {
  return {
    coreId: "core-a",
    hosting: null,
    setup: "ready",
    capabilities: ["users"],
    lockdown: {},
    lockdownKeys: [],
    permissions: ["users:read"],
    denied: [],
    localPolicy: null,
    ...partial,
  };
}

function input(partial: Partial<GateInput> = {}): GateInput {
  return { spaceEnabled: true, setup: "ready", context: ctx(), debug: false, ...partial };
}

describe("[GATE] module gates", () => {
  it("[GATE1] open when capability and permission are there", () => {
    expect(evaluateGate(users, input())).toMatchObject({ visible: true, available: true, readOnly: false, reason: null });
  });

  it("[GATE2] closed, and absent from navigation, for each missing requirement", () => {
    expect(evaluateGate(users, input({ spaceEnabled: false })).reason).toBe("space-disabled");
    expect(evaluateGate(users, input({ setup: "pending" })).reason).toBe("setup");
    expect(evaluateGate(users, input({ context: null })).reason).toBe("signed-out");
    expect(evaluateGate(users, input({ context: ctx({ capabilities: [] }) })).reason).toBe("capability");
    expect(evaluateGate(users, input({ context: ctx({ permissions: ["users:write"] }) })).reason).toBe("permission");
    expect(evaluateGate(users, input({ context: ctx({ lockdown: { users: "hidden" } }) })).reason).toBe("hidden");
    for (const r of [
      evaluateGate(users, input({ context: ctx({ capabilities: [] }) })),
      evaluateGate(users, input({ context: ctx({ permissions: [] }) })),
    ]) {
      expect(r.visible).toBe(false);
      expect(r.available).toBe(false);
    }
  });

  it("[GATE3] lockdown readonly keeps the module, read-only", () => {
    expect(evaluateGate(users, input({ context: ctx({ lockdown: { users: "readonly" } }) }))).toMatchObject({
      available: true,
      readOnly: true,
    });
  });

  it("[GATE4] debug mode lets gated modules through, marked as bypassed", () => {
    const r = evaluateGate(users, input({ debug: true, context: ctx({ permissions: [] }) }));
    expect(r).toMatchObject({ visible: true, available: true, bypassed: true, reason: "permission" });
    // but not a switched-off space or a wrong setup state
    expect(evaluateGate(users, input({ debug: true, spaceEnabled: false })).available).toBe(false);
    expect(evaluateGate(users, input({ debug: true, setup: "pending" })).available).toBe(false);
  });

  it("[GATE5] a setup step is only available while setup is pending", () => {
    const step: PortalModule = { ...users, requires: { setup: "pending" } };
    expect(evaluateGate(step, input({ setup: "pending" })).available).toBe(true);
    expect(evaluateGate(step, input({ setup: "ready" })).reason).toBe("setup");
  });

  it("[GATE6] developer modules need no admin context", () => {
    const dev: PortalModule = { id: "apps", space: "developer", routes: [{ path: "apps", element: null }], requires: {} };
    expect(evaluateGate(dev, input({ context: null })).available).toBe(true);
  });

  it("[GATE7] a setup step needs no portal context (there is no administrator yet)", () => {
    const step: PortalModule = { ...users, requires: { setup: "pending" } };
    expect(evaluateGate(step, input({ setup: "pending", context: null })).available).toBe(true);
  });

  it("[GATE8] a hidden capability says hidden although the core leaves it out of capabilities", () => {
    expect(evaluateGate(users, input({ context: ctx({ capabilities: [], lockdown: { users: "hidden" } }) })).reason).toBe("hidden");
  });

  it("[GATE9] a permission this core's local policy refuses says so", () => {
    const denied = ctx({ permissions: [], denied: [{ permission: "users:read", reason: "local-policy" }] });
    expect(evaluateGate(users, input({ context: denied })).reason).toBe("local-policy");
    const scoped = ctx({ permissions: [], denied: [{ permission: "users:read", reason: "scope" }] });
    expect(evaluateGate(users, input({ context: scoped })).reason).toBe("permission");
  });
});
