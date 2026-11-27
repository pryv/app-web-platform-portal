import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePortal } from "../../contract";

interface CoreRow {
  id: string;
  url: string;
  hosting: string | null;
  available: boolean;
  userCount?: number;
}

/** The platform's cores, as the current core lists them (`GET /system/admin/cores`). */
export default function Overview() {
  const { t } = useTranslation("overview");
  const { api, core } = usePortal();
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
              <th className="py-1 pr-3">{t("col.users")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-divider">
                <td className="py-1 pr-3">{r.id}</td>
                <td className="py-1 pr-3">{r.hosting ?? "-"}</td>
                <td className="py-1 pr-3">{t(r.available ? "available" : "unavailable")}</td>
                <td className="py-1 pr-3">{r.userCount ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
