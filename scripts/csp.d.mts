import type { CspAllowances } from "./pages.mjs";
export function corePortalCsp(dnsDomain?: string): string;
export function parseCsp(policy: string): Map<string, string[]>;
export function sourcesFor(policy: string | Map<string, string[]>, directive: string): string[];
export function allowances(policy: string): CspAllowances;
