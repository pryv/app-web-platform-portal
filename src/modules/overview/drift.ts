/**
 * Secret drift between cores, from the fingerprints `GET /system/admin/cores`
 * lists per core (`secretFingerprints: { <key>: <8 hex> }`, answered to the
 * owner's permission `config:security` only). Equal fingerprints mean the same
 * secret; a core without a key's fingerprint does not publish it (a release
 * before fingerprints, a secret not set, or one too weak to publish).
 */

/** The platform-wide secrets each core holds in its files, in the order shown. */
export const SECRET_KEYS: readonly string[] = [
  "auth.adminAccessKey",
  "auth.filesReadTokenSecret",
  "platform.piiHmacKey",
  "letsEncrypt.atRestKey",
  "cluster.peerKey",
  "accountErasure.ledger.hmacKey",
  "storages.engines.rqlite.auth.password",
];

export interface CoreSecrets {
  id: string;
  secretFingerprints?: unknown;
}

export interface DriftRow {
  key: string;
  /** `same`: every core that publishes it has the same one; `differs`: at least two values; `unpublished`: no core publishes it. */
  state: "same" | "differs" | "unpublished";
  /** The cores by fingerprint, the largest group first. */
  groups: Array<{ fingerprint: string; cores: string[] }>;
  /** The cores that publish no fingerprint for it. */
  unpublished: string[];
}

const FINGERPRINT = /^[0-9a-f]{8}$/;

function fingerprintsOf(core: CoreSecrets): Record<string, string> {
  const raw = core.secretFingerprints;
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && FINGERPRINT.test(e[1])));
}

/** One row per known secret (then any other key a core publishes). */
export function secretDrift(cores: readonly CoreSecrets[]): DriftRow[] {
  const prints = cores.map((c) => ({ id: c.id, fp: fingerprintsOf(c) }));
  const extra = [...new Set(prints.flatMap((p) => Object.keys(p.fp)))].filter((k) => !SECRET_KEYS.includes(k)).sort();
  return [...SECRET_KEYS, ...extra].map((key) => {
    const byPrint = new Map<string, string[]>();
    const unpublished: string[] = [];
    for (const p of prints) {
      const v = p.fp[key];
      if (v == null) unpublished.push(p.id);
      else byPrint.set(v, [...(byPrint.get(v) ?? []), p.id]);
    }
    const groups = [...byPrint.entries()].map(([fingerprint, ids]) => ({ fingerprint, cores: ids })).sort((a, b) => b.cores.length - a.cores.length);
    return { key, state: groups.length === 0 ? "unpublished" : groups.length === 1 ? "same" : "differs", groups, unpublished };
  });
}

/** True when at least one core publishes a fingerprint. */
export function anyPublished(cores: readonly CoreSecrets[]): boolean {
  return cores.some((c) => Object.keys(fingerprintsOf(c)).length > 0);
}
