import type { PortalContext, PortalModule, SetupState } from "../contract";

export type GateReason =
  | "space-disabled"
  | "setup"
  | "signed-out"
  | "capability"
  | "permission"
  | "local-policy"
  | "hidden";

export interface GateResult {
  /** Listed in the navigation. */
  visible: boolean;
  /** Its routes render (otherwise the shell shows "not available"). */
  available: boolean;
  /** Forms must be disabled: a required capability is locked `readonly` on this core. */
  readOnly: boolean;
  /** Why it is not available, or, in debug mode, which gate was bypassed. */
  reason: GateReason | null;
  /** True when debug mode let a gated module through. */
  bypassed: boolean;
}

export interface GateInput {
  spaceEnabled: boolean;
  setup: SetupState;
  /** Admin space: the current core's portal context, null while signed out. */
  context: PortalContext | null;
  /** Debug mode for module developers: capability, permission and lockdown gates are bypassed. */
  debug: boolean;
}

const OPEN: GateResult = { visible: true, available: true, readOnly: false, reason: null, bypassed: false };

function closed(reason: GateReason, visible = false): GateResult {
  return { visible, available: false, readOnly: false, reason, bypassed: false };
}

/**
 * Whether a module is shown and usable. UX only: the server enforces every
 * permission and lockdown on its routes whatever the portal shows.
 */
export function evaluateGate(module: PortalModule, input: GateInput): GateResult {
  if (!input.spaceEnabled) return closed("space-disabled");
  if ((module.requires.setup ?? "ready") !== input.setup) return closed("setup");
  if (module.space === "developer") return OPEN;
  // Setup steps run with the setup session, before any administrator exists:
  // there is no portal context to gate them on (the registry refuses
  // requirements on them).
  if (module.requires.setup === "pending") return OPEN;
  const ctx = input.context;
  if (ctx == null) return closed("signed-out");

  const required = module.requires.capabilities ?? [];
  const missing = (module.requires.permissions ?? []).filter((p) => !ctx.permissions.includes(p));
  let gated: GateReason | null = null;
  // A capability locked `hidden` is also left out of `capabilities`: say why.
  if (required.some((c) => ctx.lockdown[c] === "hidden")) gated = "hidden";
  else if (required.some((c) => !ctx.capabilities.includes(c))) gated = "capability";
  else if (missing.some((p) => ctx.denied.some((d) => d.permission === p && d.reason === "local-policy"))) gated = "local-policy";
  else if (missing.length > 0) gated = "permission";
  const readOnly = required.some((c) => ctx.lockdown[c] === "readonly");

  if (gated == null) return { ...OPEN, readOnly };
  if (input.debug) return { visible: true, available: true, readOnly, reason: gated, bypassed: true };
  return closed(gated);
}
