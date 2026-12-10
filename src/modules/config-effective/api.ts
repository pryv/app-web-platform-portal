import { SIGN_IN_FLOOR_KEYS } from "../config/keys";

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
  /** The lines of this core's configuration files and what can be done with each; absent on a core that does not report it, or whose report failed. */
  files?: Record<string, FileLine>;
}

/**
 * One key set in the core's operator layers (`files` of the effective
 * configuration): `removable` (the core reads the same value without the
 * line), `movable` (the platform store can hold it), `floor` (it stays in the
 * files), with the core's reason and the layers that set it.
 */
export interface FileLine {
  status: "floor" | "movable" | "removable";
  reason: string;
  layers: string[];
}

export const FILE_STATUSES = ["removable", "movable", "floor"] as const;

/**
 * The report's lines, by status (the order of `FILE_STATUSES`), each sorted
 * by key; malformed lines left out. A line of a sign-in policy key is this
 * core's minimum (a platform store value laxer than it does not apply on the
 * core): never one to remove, whatever an earlier release reports (`kept`
 * marks the lines moved to `floor` here).
 */
export function fileGroups(files: unknown): Record<FileLine["status"], Array<FileLine & { key: string; kept?: true }>> {
  const out: Record<FileLine["status"], Array<FileLine & { key: string; kept?: true }>> = { removable: [], movable: [], floor: [] };
  if (files == null || typeof files !== "object") return out;
  for (const [key, raw] of Object.entries(files as Record<string, unknown>)) {
    const line = raw as Partial<FileLine> | null;
    if (line == null || !FILE_STATUSES.includes(line.status as FileLine["status"])) continue;
    const kept = line.status === "removable" && SIGN_IN_FLOOR_KEYS.includes(key);
    const status = kept ? "floor" : (line.status as FileLine["status"]);
    out[status].push({
      key,
      status,
      reason: typeof line.reason === "string" ? line.reason : "",
      layers: Array.isArray(line.layers) ? line.layers.filter((l): l is string => typeof l === "string") : [],
      ...(kept ? { kept: true as const } : {}),
    });
  }
  for (const s of FILE_STATUSES) out[s].sort((a, b) => a.key.localeCompare(b.key));
  return out;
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

/** One line of the key tree: a group of keys (a dotted prefix) or a key. */
export interface TreeRow {
  /** The dotted path (`logs.file.rotation`). */
  path: string;
  /** Its last part (`rotation`). */
  name: string;
  depth: number;
  /** Keys below it (0 for a key without keys below). */
  count: number;
}

interface TreeNode {
  children: Map<string, TreeNode>;
  count: number;
}

/**
 * The visible lines of the tree of `keys` (dotted paths), groups and keys in
 * name order: the lines below a group only when `isOpen(group path)`.
 */
export function treeRows(keys: readonly string[], isOpen: (path: string) => boolean): TreeRow[] {
  const root: TreeNode = { children: new Map(), count: 0 };
  for (const key of keys) {
    let node = root;
    for (const part of key.split(".")) {
      let child = node.children.get(part);
      if (child == null) {
        child = { children: new Map(), count: 0 };
        node.children.set(part, child);
      }
      node = child;
    }
  }
  const countOf = (node: TreeNode): number => {
    node.count = [...node.children.values()].reduce((n, c) => n + (c.children.size === 0 ? 1 : countOf(c)), 0);
    return node.count;
  };
  countOf(root);
  const rows: TreeRow[] = [];
  const walk = (node: TreeNode, prefix: string, depth: number) => {
    for (const name of [...node.children.keys()].sort()) {
      const child = node.children.get(name) as TreeNode;
      const path = prefix === "" ? name : `${prefix}.${name}`;
      rows.push({ path, name, depth, count: child.count });
      if (child.children.size > 0 && isOpen(path)) walk(child, path, depth + 1);
    }
  };
  walk(root, "", 0);
  return rows;
}

/** Every group (dotted prefix) above the given keys. */
export function groupsOf(keys: readonly string[]): string[] {
  const groups = new Set<string>();
  for (const key of keys) {
    const parts = key.split(".");
    for (let i = 1; i < parts.length; i++) groups.add(parts.slice(0, i).join("."));
  }
  return [...groups];
}

export function short(digest: string): string {
  return digest.slice(0, 12);
}
