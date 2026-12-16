import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice, usePortal } from "../../contract";
import { fingerprintText, parseHistory, type ConfigEntry, type HistoryChange, type HistoryEntry, type HistoryValue } from "./api";
import { keyValueText } from "./keys";

/**
 * The last changes of the platform configuration (`GET
 * /system/admin/platform-config/history`, newest first), each with what it
 * replaced and, when the core says the change can be undone, "Revert": the
 * value before is written back through the normal write (same checks, same
 * confirmation). Read again after every write of the page (`round`).
 */
export default function HistoryPanel(props: {
  round: number;
  entries: ConfigEntry[];
  /** Why a key cannot be written through this core, or null. */
  blocked: (entry: ConfigEntry) => string | null;
  busy: boolean;
  onRevert: (change: HistoryChange, rev: number) => void;
}) {
  const { t } = useTranslation("config");
  const { api, core } = usePortal();
  const coreId = core?.id;
  const [result, setResult] = useState<{ round: number; core: string | undefined; history?: HistoryEntry[]; error?: string; notHere?: boolean } | null>(null);
  const { round } = props;

  useEffect(() => {
    let live = true;
    api
      .admin("admin/platform-config/history")
      .then((body) => live && setResult({ round, core: coreId, history: parseHistory(body) }))
      .catch((err: unknown) => {
        if (!live) return;
        const notHere = (err as { status?: unknown })?.status === 404;
        setResult({ round, core: coreId, notHere, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [api, coreId, round]);
  const current = result?.core === coreId && result?.round === round ? result : null;

  if (current == null) return <p role="status">{t("loading")}</p>;
  if (current.notHere === true) return <Notice>{t("history.notHere")}</Notice>;
  if (current.error != null) return <Notice tone="danger">{t("history.error", { message: current.error })}</Notice>;
  const history = current.history ?? [];
  if (history.length === 0) return <p className="text-muted">{t("history.empty")}</p>;

  const byKey = new Map(props.entries.map((e) => [e.key, e]));
  const shown = (v: HistoryValue, entry: ConfigEntry | undefined): string => {
    if (v == null) return t("history.files");
    if (!("value" in v)) return v.fingerprint != null ? t("history.hiddenFingerprint", { fingerprint: fingerprintText(v.fingerprint) }) : t(entry == null ? "history.hiddenUnknown" : "state.hidden");
    return entry?.sensitive === true ? t("state.hidden") : keyValueText(entry?.key ?? "", v.value, (k, o) => t(k, o ?? {}));
  };

  return (
    <ol aria-label={t("history.title")}>
      {history.map((h) => (
        <li key={h.rev} className="mb-3 border-b border-divider pb-2">
          <p className="font-medium">
            {t("history.revision", { rev: h.rev, at: h.at > 0 ? new Date(h.at).toLocaleString() : "" })}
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
