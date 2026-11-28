import type { DeveloperPolicy, SpaceId } from "../contract";
import { SUPPORTED_CONTRACTS, type CorePortalSettings } from "./api/types";

const SPACES: readonly SpaceId[] = ["admin", "developer"];

function strings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
}

/**
 * Narrow the core's `GET /system/portal/settings` body. A missing `spaces`
 * means both spaces; an unknown space name is dropped.
 */
export function parseCoreSettings(raw: unknown): CorePortalSettings {
  const json = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const modules = (typeof json.modules === "object" && json.modules !== null ? json.modules : {}) as Record<string, unknown>;
  const spaces = Array.isArray(json.spaces)
    ? strings(json.spaces).filter((s): s is SpaceId => SPACES.includes(s as SpaceId))
    : [...SPACES];
  return {
    contract: typeof json.contract === "number" ? json.contract : NaN,
    spaces,
    modules: { disabled: strings(modules.disabled), order: strings(modules.order) },
    developer: parseDeveloperPolicy(json.developer),
  };
}

/** `developer: { registration, whoMayRegister }`; null when absent or of another form (treated as `curated`). */
export function parseDeveloperPolicy(raw: unknown): DeveloperPolicy | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (d.registration !== "curated" && d.registration !== "delegated") return null;
  return { registration: d.registration, whoMayRegister: typeof d.whoMayRegister === "string" ? d.whoMayRegister : null };
}

export function isSupportedContract(contract: number): boolean {
  return SUPPORTED_CONTRACTS.includes(contract);
}
