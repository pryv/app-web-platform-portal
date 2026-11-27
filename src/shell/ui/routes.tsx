import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ModuleContext, type PortalModule, type PortalModuleContext, type SpaceId } from "../../contract";
import { evaluateGate } from "../gates";
import { useShell } from "../shellContext";
import { useNav, useSpaceEnabled } from "./hooks";
import { Card, ErrorBoundary, Loading, NotAvailable } from "./parts";
import SignIn, { AdminEntry } from "./SignIn";

/** Setup is pending: the only way forward is the setup. */
export function SetupNotice() {
  const { t } = useTranslation();
  return (
    <Card title={t("setup.title")} tone="warning">
      <p className="mb-2">{t("setup.pendingNotice")}</p>
      <Link to="/setup" className="text-primary underline">
        {t("setup.openSetup")}
      </Link>
    </Card>
  );
}

/**
 * What a space needs before its pages render: the space switched on, the
 * platform set up, a signed-in account, and for the admin space an admin
 * session and the current core's portal context.
 */
export function SpaceGuard(props: { space: SpaceId; allowPending?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const shell = useShell();
  const enabled = useSpaceEnabled(props.space);
  if (shell.boot.status !== "ready") return <Loading />;
  if (!enabled) return <NotAvailable reason="space-disabled" />;
  if (shell.boot.setup === "pending" && !props.allowPending) return <SetupNotice />;
  const status = shell.session.status;
  if (status === "signed-out" || status === "mfa") return <SignIn space={props.space} />;
  if (props.space === "admin") {
    if (status === "account") return <AdminEntry />;
    if (shell.contextError) {
      return (
        <Card tone="danger">
          <p role="alert">{t("core.contextError", { message: shell.contextError })}</p>
        </Card>
      );
    }
    if (shell.context == null) return <Loading />;
  }
  return <>{props.children}</>;
}

/** One module route: the space guard, the module's gates, then the module with its context. */
export function ModuleRoute(props: { module: PortalModule; element: ReactNode }) {
  const { module } = props;
  return (
    <SpaceGuard space={module.space} allowPending={module.requires.setup === "pending"}>
      <GatedModule module={module}>{props.element}</GatedModule>
    </SpaceGuard>
  );
}

function GatedModule(props: { module: PortalModule; children: ReactNode }) {
  const { t } = useTranslation();
  const shell = useShell();
  const { module } = props;
  if (shell.boot.status !== "ready") return <Loading />;
  if (!shell.modules.includes(module)) return <NotAvailable reason="disabled" />;
  const gate = evaluateGate(module, {
    spaceEnabled: true,
    setup: shell.boot.setup,
    context: shell.context,
    debug: shell.debug,
  });
  if (!gate.available) return <NotAvailable reason={gate.reason ?? "disabled"} />;
  const account = shell.session.status === "account" || shell.session.status === "admin" ? shell.session.account : null;
  const value: PortalModuleContext = {
    space: module.space,
    username: account?.username ?? null,
    core: module.space === "admin" ? shell.core : null,
    cores: module.space === "admin" ? shell.cores : [],
    context: module.space === "admin" ? shell.context : null,
    readOnly: gate.readOnly,
    api: shell.moduleApi,
  };
  return (
    <ModuleContext.Provider value={value}>
      {gate.bypassed && (
        <p role="note" className="mb-3 rounded bg-warning px-3 py-2">
          {t("gate.bypassed", { reason: gate.reason })}
        </p>
      )}
      {gate.readOnly && (
        <p role="note" className="mb-3 rounded bg-warning px-3 py-2">
          {t("gate.readOnly")}
        </p>
      )}
      <ErrorBoundary>{props.children}</ErrorBoundary>
    </ModuleContext.Provider>
  );
}

/** A space's home: its navigation as a list. */
export function SpaceHome(props: { space: SpaceId }) {
  const { t } = useTranslation();
  const items = useNav(props.space);
  return (
    <SpaceGuard space={props.space}>
      <h1 className="mb-4 text-2xl font-medium">{t(props.space === "admin" ? "home.adminTitle" : "home.developerTitle")}</h1>
      {items.length === 0 ? (
        <p className="text-muted">{t("home.empty")}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <li key={`${item.moduleId}:${item.path}`}>
              <Link to={`/${item.to}`} className="block rounded border border-divider bg-card p-4 hover:border-primary">
                {t(item.label)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SpaceGuard>
  );
}

/**
 * The setup frame: the wizard steps contributed by modules (`wizardStep`), and
 * the built-in setup page of the platform, which always works.
 */
export function SetupFrame() {
  const { t } = useTranslation();
  const shell = useShell();
  const builtIn = `${shell.apiRoot}system/setup/`;
  const steps = shell.modules
    .filter((m) => m.wizardStep != null)
    .sort((a, b) => (a.wizardStep?.order ?? 0) - (b.wizardStep?.order ?? 0));
  return (
    <Card title={t("setup.title")}>
      {steps.length === 0 && <p className="mb-2 text-muted">{t("setup.noSteps")}</p>}
      <ol className="mb-3 list-decimal pl-6">
        {steps.map((m) =>
          m.nav?.[0] ? (
            <li key={m.id}>
              <Link to={`/${m.nav[0].path}`}>{t(m.nav[0].label)}</Link>
            </li>
          ) : null,
        )}
      </ol>
      <p>
        {t("setup.builtIn")}{" "}
        <a href={builtIn} className="text-primary underline">
          {builtIn}
        </a>
      </p>
    </Card>
  );
}
