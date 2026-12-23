import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice, formatTime, usePortal, type CoreRef } from "../../contract";
import { fingerprintText, parseHistory, type ConfigEntry, type HistoryChange, type HistoryEntry, type HistoryValue } from "./api";
import { coreHistoryPath } from "./coreConfig";
import { keyValueText } from "./keys";

/** What the panel reads of a key: its name, and whether its value is shown. */
type HistoryKey = Pick<ConfigEntry, "key" | "sensitive">;

/**
 * The last changes of the platform configuration (`GET
 * /system/admin/platform-config/history`, newest first), or of one core's own
 * rows (`onCore`: `GET /system/admin/core-config/<coreId>/history` on that
 * core), each with what it replaced and, when the core says the change can be
 * undone, "Revert": the value before is written back through the normal write
 * (same checks, same confirmation). Read again after every write of the page
 * (`round`).
 */
export default function HistoryPanel<E extends HistoryKey>(props: {
  round: number;
  entries: E[];
  /** Why a key cannot be written through this core, or null. */
  blocked: (entry: E) => string | null;
  busy: boolean;
  onRevert: (change: HistoryChange, rev: number) => void;
  /** The core whose own rows' history is listed (read at its address); absent: the platform configuration's. */
  onCore?: CoreRef;
  /** The list's name (default: History of changes). */
  label?: string;
  /** What a 404 of the history read says (default: the platform history's sentence). */
  notHere?: string;
}) {
  const { t } = useTranslation("config");
  const { api, core } = usePortal();
  const { round, onCore } = props;
  const coreId = onCore?.id ?? core?.id;
  const [result, setResult] = useState<{ round: number; core: string | undefined; history?: HistoryEntry[]; error?: string; notHere?: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    (onCore != null ? api.adminOn(onCore, coreHistoryPath(onCore.id)) : api.admin("admin/platform-config/history"))
      .then((body) => live && setResult({ round, core: coreId, history: parseHistory(body) }))
      .catch((err: unknown) => {
        if (!live) return;
        const notHere = (err as { status?: unknown })?.status === 404;
        setResult({ round, core: coreId, notHere, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [api, coreId, onCore, round]);
  const current = result?.core === coreId && result?.round === round ? result : null;

  if (current == null) return <p role="status">{t("loading")}</p>;
  if (current.notHere === true) return <Notice>{props.notHere ?? t("history.notHere")}</Notice>;
  if (current.error != null) return <Notice tone="danger">{t("history.error", { message: current.error })}</Notice>;
  const history = current.history ?? [];
  if (history.length === 0) return <p className="text-muted">{t("history.empty")}</p>;

  const byKey = new Map(props.entries.map((e) => [e.key, e]));
  const shown = (v: HistoryValue, entry: E | undefined): string => {
    if (v == null) return t("history.files");
    if (!("value" in v)) return v.fingerprint != null ? t("history.hiddenFingerprint", { fingerprint: fingerprintText(v.fingerprint) }) : t(entry == null ? "history.hiddenUnknown" : "state.hidden");
    return entry?.sensitive === true ? t("state.hidden") : keyValueText(entry?.key ?? "", v.value, (k, o) => t(k, o ?? {}));
  };

  return (
    <ol aria-label={props.label ?? t("history.title")}>
      {history.map((h) => (
        <li key={h.rev} className="mb-3 border-b border-divider pb-2">
          <p className="font-medium">
            {t("history.revision", { rev: h.rev, at: formatTime(h.at, { fallback: "" }) })}
            {h.updatedBy != null && (
              <span className="ml-2 text-sm font-normal text-muted">
                {t(`history.by.${h.updatedBy.kind}`, { defaultValue: h.updatedBy.kind, userId: h.updatedBy.userId ?? "", coreId: h.updatedBy.coreId })}
              </span>
            )}
          </p>
          <ul>
            {h.changes.map((c) => {
              const entry = byKey.get(c.key);
              const why = entry == null ? t("history.unknownKey") : props.blocked(entry);
              return (
                <li key={c.key} className="mt-1" data-change={`${h.rev}:${c.key}`}>
                  <code>{c.key}</code>
                  <span className="block text-sm break-all">
                    {t("history.change", { before: shown(c.before, entry), after: shown(c.after, entry) })}
                  </span>
                  {!c.revertible ? (
                    <span className="block text-sm text-muted">{t("history.notRevertible", { reason: c.notRevertible ?? "" })}</span>
                  ) : why != null ? (
                    <span className="block text-sm text-muted">{why}</span>
                  ) : (
                    <Button
                      variant="secondary"
                      className="mt-1"
                      disabled={props.busy}
                      aria-label={t("history.revertKey", { key: c.key, rev: h.rev })}
                      onClick={() => props.onRevert(c, h.rev)}
                    >
                      {t("history.revert")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}
