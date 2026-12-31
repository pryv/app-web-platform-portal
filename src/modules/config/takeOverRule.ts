import type { ConfigEntry } from "./api";
import { FILES_ONLY_KEYS } from "./keys";
import { MERGED_ROW_KEYS } from "./sites";

/**
 * Whether "Take over from the files" copies a key into the platform store:
 * a local, non-empty value with no store value yet, that a write through
 * this core may set (not locked by the operator, not pinned to the files,
 * not a key of the files only). A secret is never copied out of a core's
 * files through the API (set it again, or seed it from that core's shell),
 * and a key merged with the files' entries is left out (a copy of this core's
 * own sites or routes would name entries of its files, which the core does
 * not apply). The section's button adds the administrator's own permissions;
 * the after-setup checklist counts the same keys.
 */
export function takeOverCandidate(e: ConfigEntry, lockedKeys: readonly string[] = []): boolean {
  return (
    e.secret !== true &&
    e.value === undefined &&
    e.source === "local" &&
    e.effective != null &&
    e.effective !== "" &&
    e.locked !== true &&
    !lockedKeys.includes(e.key) &&
    e.pinnedLocal !== true &&
    !FILES_ONLY_KEYS.includes(e.key) &&
    !MERGED_ROW_KEYS.includes(e.key)
  );
}
