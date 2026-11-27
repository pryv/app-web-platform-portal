export const VERSION_DIR: RegExp;
export function isImmutablePath(path: string): boolean;
export function isVersion(version: unknown): boolean;
export function immutableViolations(before: Map<string, string>, after: Map<string, string>): string[];
export function parseGitListing(text: string): Map<string, string>;
export function supportedContracts(typesSource: string): number[];
