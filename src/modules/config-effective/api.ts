/** `configMeta` of `GET /system/admin/config/effective`. */
export interface ConfigMeta {
  format: string;
  coreId: string;
  apiVersion: string;
  snapshotAt: string;
  digestAlgorithm: "sha256";
  /** `platform`: the keys that must be equal on every core; `full`: every key. */
  digests: { full: string; platform: string };
  secretFingerprints: boolean;
  sourceFiles: Record<string, string>;
  unknownTopLevelKeys: string[];
}

/** One key of the effective configuration: its value, or what is known of a redacted one. */
export type KeyEntry = {
  source: string;
  scope: "platform" | "core";
} & (
  | { redacted?: undefined; value: unknown; sanitized?: true; fingerprint?: string }
  | { redacted: true; class: string; set: boolean; type: string; placeholder?: true; size?: number; fingerprint?: string }
);

export interface EffectiveConfig {
  configMeta: ConfigMeta;
  keys: Record<string, KeyEntry>;
}

export function valueText(entry: KeyEntry, t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (entry.redacted === true) {
    const what = t(entry.set ? "redactedSet" : "redactedUnset", { class: entry.class, type: entry.type });
    return entry.fingerprint != null ? `${what} ${t("fingerprint", { fingerprint: entry.fingerprint })}` : what;
  }
  return typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value);
}

/** What configuration keys do, by dotted key (`config-docs.json`, from the core's `config/default-config.yml` comments). */
export type KeyDocs = Record<string, string>;

/**
 * The description of `key`, or of its nearest parent key that has one
 * (`logs.file.rotation.days` reads `logs.file.rotation`'s); null without any.
 */
export function docFor(docs: KeyDocs, key: string): { key: string; text: string } | null {
  for (let at = key; at !== ""; at = at.includes(".") ? at.slice(0, at.lastIndexOf(".")) : "") {
    const text = docs[at];
    if (text != null) return { key: at, text };
  }
  return null;
}

export function short(digest: string): string {
  return digest.slice(0, 12);
}
