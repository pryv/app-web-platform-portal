import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, Notice, Table, Time, formatTime, useConfirm, usePortal, type Column } from "../../contract";

/**
 * The certificates of the platform's names (`GET /system/admin/certs`:
 * hostname and validity only) and a forced renewal
 * (`POST /system/admin/certs/force-renew`), done by the core that renews
 * certificates.
 */

interface CertRow {
  hostname: string;
  issuedAt?: number;
  expiresAt?: number;
  daysUntilExpiry: number | null;
}

/** Fewer days left than this: shown as a warning (the setup checks use the same threshold). */
const SOON_DAYS = 7;

/** No answer from the core at all (a network failure, status 0): not a refusal. */
const unreachable = (err: unknown) => err instanceof ApiError && err.status === 0 && err.id === "unreachable";

export default function CertsPage() {
  const { t } = useTranslation("certs");
  const { api, core, context, readOnly } = usePortal();
  const coreId = core?.id;
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("certs:write");
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ key: string; rows?: CertRow[]; error?: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const key = `${coreId}:${round}`;

  useEffect(() => {
    let live = true;
    api
      .admin<{ certs?: CertRow[] }>("admin/certs")
      .then((body) => live && setResult({ key, rows: Array.isArray(body?.certs) ? body.certs : [] }))
      .catch(
        (err: unknown) =>
          live && setResult({ key, error: unreachable(err) ? t("error.unreachable", { core: coreId ?? "" }) : t("error.load", { message: err instanceof Error ? err.message : String(err) }) }),
      );
    return () => {
      live = false;
    };
  }, [api, key, t, coreId]);
  const current = result?.key === key ? result : null;

  async function renew(row: CertRow) {
    const ok = await confirm({
      title: t("confirm.title", { hostname: row.hostname }),
      message: t("confirm.body"),
      confirmLabel: t("confirm.renew"),
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = await api.admin<{ hostname?: string; expiresAt?: number }>("admin/certs/force-renew", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hostname: row.hostname }),
      });
      setMessage({ tone: "success", text: t("done", { hostname: body?.hostname ?? row.hostname, at: formatTime(body?.expiresAt) }) });
      setRound((r) => r + 1);
    } catch (err) {
      const text = unreachable(err)
        ? t("error.unreachable", { core: coreId ?? "" })
        : err instanceof ApiError && err.status === 404
          ? t("error.notHere")
          : t("error.refused", { message: err instanceof Error ? err.message : String(err) });
      setMessage({ tone: "danger", text });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<CertRow>[] = [
    { key: "hostname", header: t("col.hostname") },
    { key: "issuedAt", header: t("col.issued"), render: (r) => <Time ms={r.issuedAt} /> },
    { key: "expiresAt", header: t("col.expires"), render: (r) => <Time ms={r.expiresAt} /> },
    {
      key: "days",
      header: t("col.days"),
      render: (r) =>
        r.daysUntilExpiry == null ? (
          "-"
        ) : (
          <span className={r.daysUntilExpiry < SOON_DAYS ? "font-medium text-danger" : ""}>
            {r.daysUntilExpiry < SOON_DAYS ? t("soon", { days: r.daysUntilExpiry }) : r.daysUntilExpiry}
          </span>
        ),
    },
    {
      key: "actions",
      header: t("col.actions"),
      render: (r) =>
        mayWrite ? (
          <Button variant="secondary" disabled={busy} onClick={() => renew(r)} aria-label={t("action.renewHost", { hostname: r.hostname })}>
            {t("action.renew")}
          </Button>
        ) : (
          <span className="text-sm text-muted">{t("readOnly")}</span>
        ),
    },
  ];

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-3 max-w-prose text-muted">{t("intro", { core: coreId ?? "" })}</p>
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && (
        <Notice tone="danger">
          <p>{current.error}</p>
          <Button variant="secondary" className="mt-2" onClick={() => setRound((r) => r + 1)}>
            {t("action.retry")}
          </Button>
        </Notice>
      )}
      {current?.rows != null && <Table columns={columns} rows={current.rows} rowKey={(r) => r.hostname} empty={t("none")} />}
    </section>
  );
}
