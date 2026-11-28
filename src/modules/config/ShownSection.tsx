import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Table, usePortal, type Column } from "../../contract";
import { registrationMode, showValue, type EffectiveEntry as KeyEntry } from "./keys";

/**
 * A section decided by each core's configuration files, not by the platform
 * store: shown from this core's effective configuration
 * (`GET /system/admin/config/effective`, `configEffective:read`).
 */

type Row = { key: string; entry: KeyEntry };

const ACCOUNT_POLICY = [/^auth\.password/, /^auth\.sessionMaxAge$/, /^services\.mfa\.(active|mode)$/, /^admin\.session\.requireMfa$/];
const REGISTRATION = [/^hostings\./, /^setup\.registrationWhilePending$/];

export default function ShownSection(props: { section: "registration" | "account-policy" }) {
  const { t } = useTranslation("config");
  const { api, core, context } = usePortal();
  const coreId = core?.id;
  const allowed = (context?.permissions ?? []).includes("configEffective:read");
  const [result, setResult] = useState<{ core: string | undefined; keys?: Record<string, KeyEntry>; error?: string } | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    api
      .admin<{ keys?: Record<string, KeyEntry> }>("admin/config/effective")
      .then((body) => live && setResult({ core: coreId, keys: body?.keys ?? {} }))
      .catch((err: unknown) => {
        if (!live) return;
        const notHere = err instanceof ApiError && err.notHere;
        setResult({ core: coreId, error: notHere ? t("shown.notHere") : err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [api, coreId, allowed, t]);
  const current = result?.core === coreId ? result : null;

  const patterns = props.section === "account-policy" ? ACCOUNT_POLICY : REGISTRATION;
  const keys = current?.keys ?? {};
  const rows: Row[] = Object.keys(keys)
    .filter((k) => patterns.some((p) => p.test(k)))
    .sort()
    .map((key) => ({ key, entry: keys[key] }));
  const mode = registrationMode(keys.invitationTokens);
  const permissions = context?.permissions ?? [];
  const manageTokens = (context?.capabilities ?? []).includes("invitations") && permissions.includes("invitations:read");

  const columns: Column<Row>[] = [
    { key: "key", header: t("col.key"), render: (r) => <code>{r.key}</code> },
    { key: "value", header: t("col.value"), render: (r) => (r.entry.redacted === true ? t("shown.redacted") : showValue(r.entry.value)) },
    { key: "source", header: t("col.source"), render: (r) => r.entry.source ?? "" },
  ];

  return (
    <div className="mb-6" data-section={props.section}>
      <h2 className="mb-1 text-lg font-medium">{t(`section.${props.section}`)}</h2>
      <p className="mb-2 text-sm text-muted">{t(`sectionHint.${props.section}`)}</p>
      {!allowed && <p className="text-muted">{t("shown.noPermission")}</p>}
      {allowed && current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <p className="text-muted">{t("shown.error", { message: current.error })}</p>}
      {current?.keys != null && (
        <>
          {props.section === "registration" && (
            <>
              <p className="mb-1" data-testid="registration-mode">
                {t(`shown.registration.${mode}`)}
              </p>
              <p className="mb-2 text-sm text-muted">{t("shown.registrationFiles")}</p>
              {manageTokens && (
                <p className="mb-2">
                  <Link to="/invitations" className="text-primary underline">
                    {t("shown.manageInvitations")}
                  </Link>
                </p>
              )}
            </>
          )}
          <Table columns={columns} rows={rows} rowKey={(r) => r.key} empty={t("shown.empty")} />
          {props.section === "account-policy" && (
            <p className="mt-2 text-sm text-muted">
              {t("shown.policyFiles")}{" "}
              <Link to="/cli-only" className="text-primary underline">
                {t("shown.openCliOnly")}
              </Link>
            </p>
          )}
        </>
      )}
    </div>
  );
}
