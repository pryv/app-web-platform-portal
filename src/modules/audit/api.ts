/** One record of the platform trail (`auditEvents` of `GET /system/admin/audit`). Times in seconds. */
export interface TrailEvent {
  id: string;
  time: number;
  streamIds?: string[];
  content?: {
    /** The method id of the act. */
    action?: string;
    source?: { name?: string; ip?: string };
    /** A refused act: the error id. */
    id?: string;
    record?: {
      /** `via: cli`: an act of a tool run from a core's shell, with the OS user that ran it (`osUser`). */
      subject?: { kind?: string; via?: string; osUser?: string; userId?: string; role?: string; scope?: string; sessionId?: string };
      target?: unknown;
      diff?: unknown;
      /** A write from a core's shell that lowered or removed the erasure records' retention. */
      shortening?: true;
      result?: unknown;
      methodId?: string;
    };
  };
}

export interface TrailPage {
  auditEvents: TrailEvent[];
  limit: number;
  skip: number;
  hasMore: boolean;
  /** The scan stopped before the page was full: continue with `toTime` = `scannedToTime`, `skip` 0. */
  scanLimitReached?: true;
  scannedToTime?: number;
}

export interface TrailFilters {
  fromTime: number | null;
  toTime: number | null;
  methodId: string;
  subject: string;
  target: string;
  targetUsername: string;
  limit: number;
}

/** `skip` at most on the server: a deeper read narrows `toTime`. */
export const MAX_SKIP = 10000;

export function methodOf(e: TrailEvent): string {
  return e.content?.action ?? e.streamIds?.find((s) => s.startsWith("action-"))?.slice("action-".length) ?? "-";
}

export function subjectOf(e: TrailEvent): string {
  const s = e.content?.record?.subject;
  if (s == null) return "-";
  const who = s.userId ?? s.via ?? s.kind ?? "-";
  if (s.role != null) return `${who} (${s.role} @ ${s.scope ?? "-"})`;
  return s.osUser != null ? `${who} (${s.osUser})` : who;
}

function short(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return /^[0-9a-f]{32,}$/.test(text) ? `${text.slice(0, 12)}...` : text;
}

export function targetOf(e: TrailEvent): string {
  const t = e.content?.record?.target;
  if (t == null) return "-";
  if (typeof t !== "object") return short(t);
  return Object.entries(t as Record<string, unknown>)
    .map(([k, v]) => `${k}: ${short(v)}`)
    .join(", ");
}

export function whenSeconds(s: number): string {
  return new Date(s * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

/** A `datetime-local` value as seconds since the epoch, or null. */
export function secondsOf(local: string): number | null {
  if (local === "") return null;
  const ms = new Date(local).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
