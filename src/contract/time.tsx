/**
 * One way to show a point in time across the portal: UTC, minutes,
 * `YYYY-MM-DD HH:mm UTC`, the same on every page and for every operator
 * whatever their browser's locale and time zone. The `<Time>` element adds
 * the viewer's local time as a tooltip.
 */

/** Milliseconds since the epoch, or null when the value is missing or not a time. */
function asMs(ms: unknown): number | null {
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** `2026-11-28 10:00 UTC` (with `seconds`, `2026-11-28 10:00:05 UTC`); `fallback` ("-") when there is no time. */
export function formatTime(ms: unknown, options: { seconds?: boolean; fallback?: string } = {}): string {
  const at = asMs(ms);
  if (at == null) return options.fallback ?? "-";
  return new Date(at).toISOString().replace("T", " ").slice(0, options.seconds === true ? 19 : 16) + " UTC";
}

/** Same, from seconds since the epoch (the core's event and record times). */
export function formatTimeS(s: unknown, options: { seconds?: boolean; fallback?: string } = {}): string {
  return formatTime(typeof s === "number" ? s * 1000 : s, options);
}

/** A `<time>` element: UTC text, the machine value in `dateTime`, the viewer's local time in `title`. */
export function Time(props: { ms: unknown; seconds?: boolean; fallback?: string }) {
  const at = asMs(props.ms);
  if (at == null) return <>{props.fallback ?? "-"}</>;
  const d = new Date(at);
  return (
    <time dateTime={d.toISOString()} title={d.toLocaleString()}>
      {formatTime(at, { seconds: props.seconds })}
    </time>
  );
}
