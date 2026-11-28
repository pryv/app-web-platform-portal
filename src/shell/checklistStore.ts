/**
 * Progress of the "after setup" checklist: which entries the administrator
 * opened or skipped. A convenience kept in this browser only (`localStorage`,
 * one record per platform API root): no credential, no server state, and the
 * checklist works without it (private windows, storage refused). This is the
 * only place the portal writes to `localStorage`.
 */

export type ChecklistMark = "opened" | "skipped";

const PREFIX = "pryv-portal:after-setup:";

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readChecklist(apiRoot: string): Record<string, ChecklistMark> {
  try {
    const raw = storage()?.getItem(PREFIX + apiRoot);
    if (raw == null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter((e): e is [string, ChecklistMark] => e[1] === "opened" || e[1] === "skipped"),
    );
  } catch {
    return {};
  }
}

export function writeChecklist(apiRoot: string, marks: Record<string, ChecklistMark>): void {
  try {
    const s = storage();
    if (s == null) return;
    if (Object.keys(marks).length === 0) s.removeItem(PREFIX + apiRoot);
    else s.setItem(PREFIX + apiRoot, JSON.stringify(marks));
  } catch {
    // Storage refused or full: the checklist keeps working for this visit.
  }
}
