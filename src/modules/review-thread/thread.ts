import { EVENT_TYPES, isGenuineNotice, type DevEvent } from "../my-apps/devApi";

export type ThreadEntry = { kind: "decision"; event: DevEvent } | { kind: "message"; event: DevEvent };

/**
 * The thread of an app's stream: the decisions the core wrote (genuine
 * only) and the team's messages, oldest first; and how many events of the
 * decision type were left out (written or edited by an access, not the core).
 */
export function threadOf(events: DevEvent[]): { entries: ThreadEntry[]; ignored: number } {
  const entries: ThreadEntry[] = [];
  let ignored = 0;
  for (const e of events) {
    if (e.type === EVENT_TYPES.decision) {
      if (isGenuineNotice(e)) entries.push({ kind: "decision", event: e });
      else ignored++;
    } else if (e.type === EVENT_TYPES.message) entries.push({ kind: "message", event: e });
  }
  entries.sort((a, b) => a.event.time - b.event.time);
  return { entries, ignored };
}
