import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, Notice, Table } from "../../contract";
import type { AdminSessionInfo, RoleGrantView } from "../api/types";
import { useShell } from "../shellContext";
import { PageFrame } from "./parts";
import { SpaceGuard } from "./routes";

/**
 * "My roles": the administrator's grants (role, scope, how and when given,
 * expiry), what they give on the current core and what they do not (and
 * why), this core's local policy, and the second-factor state of the session.
 */
export default function MyRolesPage() {
  return (
    <SpaceGuard space="admin">
      <MyRoles />
    </SpaceGuard>
  );
}

function when(ms: number | null, never: string): string {
  return ms == null ? never : new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function MyRoles() {
  const { t } = useTranslation();
  const shell = useShell();
  const coreId = shell.core?.id;
  const [state, setState] = useState<{ core: string | undefined; info?: AdminSessionInfo; error?: string } | null>(null);
  const [round, setRound] = useState(0);
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const { loadSessionInfo } = shell;

  useEffect(() => {
    let live = true;
    loadSessionInfo()
      .then((info) => live && setState({ core: coreId, info }))
      .catch((err: unknown) => live && setState({ core: coreId, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [loadSessionInfo, coreId, round]);
  const current = state?.core === coreId ? state : null;
  const info = current?.info ?? null;

  return (
    <PageFrame title={t("myRoles.title")}>
      <p className="mb-3 text-muted">{t("myRoles.intro", { core: coreId ?? "" })}</p>
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      {current == null && <p role="status">{t("common.loading")}</p>}
      {info != null && (
        <>
          <h3 className="mb-2 font-medium">{t("myRoles.grants")}</h3>
          <Table<RoleGrantView>
            rowKey={(g) => `${g.role}@${g.scope}`}
            rows={info.grants}
            empty={t("myRoles.noGrant")}
            columns={[
              { key: "role", header: t("myRoles.col.role") },
              {
                key: "scope",
                header: t("myRoles.col.scope"),
                render: (g) => (g.scopeState === "orphan" ? `${g.scope} (${t("myRoles.orphan")})` : g.scope),
              },
              { key: "via", header: t("myRoles.col.via"), render: (g) => g.via ?? "-" },
              { key: "expiresAt", header: t("myRoles.col.expires"), render: (g) => when(g.expiresAt, t("myRoles.never")) },
            ]}
          />
          <h3 className="mt-4 mb-2 font-medium">{t("myRoles.here")}</h3>
          <p data-testid="my-permissions" className="mb-2 break-words">
            {info.permissions.length === 0 ? t("myRoles.nothingHere") : [...info.permissions].sort().join(", ")}
          </p>
          {info.denied.length > 0 && (
            <>
              <h3 className="mt-4 mb-2 font-medium">{t("myRoles.denied")}</h3>
              <ul className="mb-2 list-disc pl-6">
                {info.denied.map((d) => (
                  <li key={d.permission}>{t(`myRoles.reason.${d.reason}`, { permission: d.permission })}</li>
                ))}
              </ul>
            </>
          )}
          {info.localPolicy != null && (
            <Notice tone="warning">
              {t(info.localPolicy.acceptReplicatedGrants ? "myRoles.policyRequireLocal" : "myRoles.policyLocalOnly", {
                permissions: info.localPolicy.requireLocalScope.join(", ") || "-",
                roles: info.localPolicy.localRoles.join(", ") || "-",
              })}
            </Notice>
          )}
          <h3 className="mt-4 mb-2 font-medium">{t("myRoles.session")}</h3>
          <p className="mb-2">
            {t("myRoles.sessionExpires", { at: when(info.expiresAt, "-") })}{" "}
            {t(info.stepUpFresh ? "myRoles.stepUpFresh" : "myRoles.stepUpStale")}
          </p>
          {stepUpError != null && <Notice tone="danger">{stepUpError}</Notice>}
          <div className="flex flex-wrap gap-2">
            {!info.stepUpFresh && (
              <Button
                variant="secondary"
                onClick={() => {
                  setStepUpError(null);
                  shell
                    .requestStepUp()
                    .then(() => setRound((r) => r + 1))
                    .catch((err: unknown) =>
                      setStepUpError(err instanceof ApiError && err.accountHasDelegate ? t("stepUp.hasDelegate") : err instanceof Error ? err.message : String(err)),
                    );
                }}
              >
                {t("myRoles.stepUpNow")}
              </Button>
            )}
            <Link to="/claim" className="rounded border border-divider px-3 py-1.5">
              {t("myRoles.enterCode")}
            </Link>
          </div>
        </>
      )}
    </PageFrame>
  );
}
