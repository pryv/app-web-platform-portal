import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { evaluateGate } from "../gates";
import { fullPath } from "../registry";
import { useShell } from "../shellContext";
import { Card } from "./parts";
import { SpaceGuard } from "./routes";

/**
 * The "after setup" checklist: once the platform is ready, what a new owner
 * reviews next (identity, registration, mail, account policy, apps...). Each
 * entry comes from a module (`afterSetup` in its manifest) and opens that
 * module's page with the administrator's own session; entries of modules not
 * available on the current core are left out.
 */
export default function AfterSetupPage() {
  return (
    <SpaceGuard space="admin">
      <AfterSetup />
    </SpaceGuard>
  );
}

function AfterSetup() {
  const { t } = useTranslation();
  const shell = useShell();
  if (shell.boot.status !== "ready") return null;
  const { setup } = shell.boot;
  const entries = shell.modules
    .filter((m) => m.space === "admin" && (m.afterSetup?.length ?? 0) > 0)
    .filter((m) => evaluateGate(m, { spaceEnabled: true, setup, context: shell.context, debug: shell.debug }).visible)
    .flatMap((m) => (m.afterSetup ?? []).map((a) => ({ ...a, moduleId: m.id, to: fullPath(m, a.path) })))
    .sort((a, b) => a.order - b.order);
  return (
    <Card title={t("afterSetup.title")}>
      <p className="mb-3 text-muted">{t("afterSetup.intro")}</p>
      {entries.length === 0 ? (
        <p className="text-muted">{t("afterSetup.empty")}</p>
      ) : (
        <ol className="list-decimal space-y-2 pl-6">
          {entries.map((e) => (
            <li key={`${e.moduleId}:${e.path}`}>
              <Link to={`/${e.to}`} className="text-primary underline">
                {t(e.label)}
              </Link>
              {e.hint != null && <span className="block text-sm text-muted">{t(e.hint)}</span>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
