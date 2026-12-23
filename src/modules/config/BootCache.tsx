import { useTranslation } from "react-i18next";
import { formatTime } from "../../contract";
import type { BootCache } from "./coreConfig";

/**
 * A key read at boot from the core's boot cache, before the platform store
 * answers (`early` in the core's list): a badge, its meaning as a tooltip and
 * for screen readers.
 */
export function EarlyBadge() {
  const { t } = useTranslation("config");
  const tip = t("early.tip");
  return (
    <span className="inline-block rounded border border-divider px-1.5 text-sm" title={tip} data-testid="early-badge">
      {t("early.badge")}
      <span className="sr-only"> ({tip})</span>
    </span>
  );
}

/**
 * The boot cache of one core, as its list says: the file now (revision and
 * time, none yet, off, or why it is not usable) and what the process that
 * answered did with it at its start (started on it, entries left out).
 */
export function BootCacheState(props: { cache: BootCache }) {
  const { t } = useTranslation("config");
  const c = props.cache;
  const at = (ms: number | null) => formatTime(ms, { fallback: "" });
  const lines: Array<{ key: string; text: string; tone?: "danger" }> = [];
  if (!c.enabled) lines.push({ key: "file", text: t("bootCache.off") });
  else if (c.present) lines.push({ key: "file", text: c.rev != null ? t("bootCache.present", { rev: c.rev, at: at(c.writtenAt) }) : t("bootCache.presentNoRev") });
  else if (c.problem != null) lines.push({ key: "file", text: t("bootCache.problem", { problem: c.problem }), tone: "danger" });
  else lines.push({ key: "file", text: t("bootCache.none") });
  if (c.usedAtBoot) lines.push({ key: "boot", text: c.bootRev != null ? t("bootCache.usedAtBoot", { rev: c.bootRev }) : t("bootCache.usedAtBootNoRev") });
  if (c.dropped.length > 0) lines.push({ key: "dropped", text: t("bootCache.dropped", { keys: c.dropped.join(", ") }), tone: "danger" });
  const tip = t("bootCache.tip");
  return (
    <span className="mt-1 block text-sm font-normal" data-testid="boot-cache" title={tip}>
      {lines.map((l) => (
        <span key={l.key} className={`block ${l.tone === "danger" ? "text-danger" : "text-muted"}`}>
          {l.text}
        </span>
      ))}
      {/* The tooltip's meaning for a reader without a mouse. */}
      <span className="sr-only">{tip}</span>
    </span>
  );
}
