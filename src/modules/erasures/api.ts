/** One record of the erasure ledger (`GET /system/admin/erasures`). The account is named by keyed hashes only. Times in ms. */
export interface ErasureEntry {
  userIdHash: string;
  usernameHash: string;
  keyId: string;
  startedAt: number;
  deletedAt: number;
  trigger: string;
  coreId: string | null;
  stepsCompleted: string[];
  auditMode: "erase" | "keep";
  attempts: number;
  serverVersion: string | null;
  restoredAt?: number;
}

export interface ErasurePage {
  erasures: ErasureEntry[];
  /** Cursor of the next page (`after`), or null. */
  next: string | null;
}

/** `POST /system/admin/erasures/lookup` answer. */
export interface ErasureLookup {
  erased: boolean;
  erasures: ErasureEntry[];
  /** The key the lookup matched with. */
  keyId: string;
  /** Records of other keys, which this lookup cannot match: `erased: false` is then not a proof. */
  otherKeyRecords: number;
}

export const PAGE_SIZE = 50;

export function when(ms: number | null | undefined): string {
  return ms == null ? "-" : new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function short(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}...` : hash;
}

/** Two first pages hold the same records. */
export function samePage(a: ErasurePage, b: ErasurePage): boolean {
  return a.next === b.next && a.erasures.length === b.erasures.length && a.erasures.every((e, i) => e.userIdHash === b.erasures[i].userIdHash && e.deletedAt === b.erasures[i].deletedAt);
}
