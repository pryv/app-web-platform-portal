import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Notice, Table, usePortal } from "../../contract";
import { anyPublished, secretDrift, type DriftRow } from "./drift";

interface CoreRow {
  id: string;
  url: string;
  hosting: string | null;
  available: boolean;
  userCount?: number;
  /** The core's release, when it publishes it. */
  release?: string | null;
  /** First 8 hex of a keyed hash of each platform-wide secret (owner's `config:security` only). */
  secretFingerprints?: unknown;
}

/**
 * The platform's cores, as the current core lists them (`GET /system/admin/cores`),
 * with their release, and whether they hold the same platform-wide secrets
 * (shown to the owner: the core sends the fingerprints to `config:security` only).
 */
export default function Overview() {
  const { t } = useTranslation("overview");
  const { api, core, context } = usePortal();
  // Tagged with the core it was read from, so a core switch shows "loading" again.
  const [result, setResult] = useState<{ core: string | undefined; rows?: CoreRow[]; error?: string } | null>(null);
  const coreId = core?.id;

  useEffect(() => {
    let live = true;
    api
      .admin<{ cores: CoreRow[] }>("admin/cores")
      .then((body) => live && setResult({ core: coreId, rows: body.cores }))
      .catch((err: unknown) => live && setResult({ core: coreId, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [api, coreId]);
  const current = result?.core === coreId ? result : null;
  const rows = current?.rows ?? null;
  const error = current?.error ?? null;
  const owner = (context?.permissions ?? []).includes("config:security");

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro", { core: core?.id ?? "" })}</p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {rows == null && error == null && <p role="status">{t("loading")}</p>}
      {rows && (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-divider">
              <th className="py-1 pr-3">{t("col.id")}</th>
              <th className="py-1 pr-3">{t("col.hosting")}</th>
              <th className="py-1 pr-3">{t("col.status")}</th>
              <th className="py-1 pr-3">{t("col.release")}</th>
              <th className="py-1 pr-3">{t("col.users")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-divider">
                <td className="py-1 pr-3">{r.id}</td>
                <td className="py-1 pr-3">{r.hosting ?? "-"}</td>
                <td className="py-1 pr-3">{t(r.available ? "available" : "unavailable")}</td>
                <td className="py-1 pr-3">{typeof r.release === "string" ? r.release : "-"}</td>
                <td className="py-1 pr-3">{r.userCount ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows && (
        <section aria-label={t("secrets.title")} className="mt-6">
          <h2 className="mb-1 text-lg font-medium">{t("secrets.title")}</h2>
          <p className="mb-2 text-sm text-muted">{t("secrets.intro")}</p>
          {!owner ? (
            <p className="text-muted">{t("secrets.ownerOnly")}</p>
          ) : !anyPublished(rows) ? (
            <p className="text-muted">{t("secrets.noneSent")}</p>
          ) : (
            <SecretDrift rows={secretDrift(rows)} />
          )}
        </section>
      )}
    </section>
  );
}

function SecretDrift(props: { rows: DriftRow[] }) {
  const { t } = useTranslation("overview");
  const differs = props.rows.filter((r) => r.state === "differs");
  return (
    <>
      {differs.length > 0 ? (
        <Notice tone="danger">{t("secrets.differs", { keys: differs.map((r) => r.key).join(", ") })}</Notice>
      ) : (
        <Notice tone="success">{t("secrets.allSame")}</Notice>
      )}
      <Table<DriftRow>
        rows={props.rows}
        rowKey={(r) => r.key}
        columns={[
          { key: "key", header: t("secrets.col.key"), className: "whitespace-nowrap", render: (r) => <code>{r.key}</code> },
          {
            key: "state",
            header: t("secrets.col.state"),
            className: "whitespace-nowrap",
            render: (r) => <span className={r.state === "differs" ? "text-danger" : undefined}>{t(`secrets.state.${r.state}`)}</span>,
          },
          {
            key: "detail",
            header: t("secrets.col.detail"),
            className: "w-full",
            render: (r) => (
              <ul className="text-sm">
                {r.groups.map((g) => (
                  <li key={g.fingerprint}>
                    {r.state === "differs" ? (
                      t("secrets.group", { fingerprint: g.fingerprint, cores: g.cores.join(", ") })
                    ) : (
                      <code>{g.fingerprint}</code>
                    )}
                  </li>
                ))}
                {r.unpublished.length > 0 && r.state !== "unpublished" && <li className="text-muted">{t("secrets.notPublished", { cores: r.unpublished.join(", ") })}</li>}
              </ul>
            ),
          },
        ]}
      />
    </>
  );
}
