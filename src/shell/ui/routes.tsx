import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import {
  ApiError,
  Button,
  FormField,
  ModuleContext,
  Notice,
  TextInput,
  type ModuleRoute as PortalModuleRoute,
  type PortalModule,
  type PortalModuleContext,
  type SpaceId,
} from "../../contract";
import { evaluateGate } from "../gates";
import { useShell } from "../shellContext";
import { useNav, useSpaceEnabled } from "./hooks";
import { Card, ErrorBoundary, Loading, NotAvailable, PageFrame, RecoveryHelp } from "./parts";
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

/**
 * What a setup step needs: the space switched on, setup pending, and a
 * signed-in account only when the page says so (`signIn` on the route). No
 * admin session exists before the first administrator.
 */
function SetupStepGuard(props: { module: PortalModule; route: PortalModuleRoute; children: ReactNode }) {
  const { t } = useTranslation();
  const shell = useShell();
  const enabled = useSpaceEnabled("admin");
  if (shell.boot.status !== "ready") return <Loading />;
  if (!enabled) return <NotAvailable reason="space-disabled" />;
  const status = shell.session.status;
  if (props.route.signIn === true && (status === "signed-out" || status === "mfa")) {
    // The steps stay in view above the sign-in: the operator is still in the setup.
    const steps = [...(props.module.nav ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return (
      <>
        <h1 className="mb-1 text-2xl font-medium">{t("setup.title")}</h1>
        <nav aria-label={t("setup.steps")} className="mb-4">
          <ol className="flex flex-wrap gap-4">
            {steps.map((s, i) => (
              <li key={s.path}>
                <Link
                  to={`/${s.path}`}
                  aria-current={s.path === props.route.path ? "step" : undefined}
                  className={s.path === props.route.path ? "font-medium" : "text-primary underline"}
                >
                  {i + 1}. {t(s.label)}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <SignIn space="admin" setup />
      </>
    );
  }
  return <>{props.children}</>;
}

/** One module route: the space guard, the module's gates, then the module with its context. */
export function ModuleRoute(props: { module: PortalModule; route: PortalModuleRoute }) {
  const { module, route } = props;
  if (module.space === "admin" && module.requires.setup === "pending") {
    return (
      <SetupStepGuard module={module} route={route}>
        <GatedModule module={module}>{route.element}</GatedModule>
      </SetupStepGuard>
    );
  }
  return (
    <SpaceGuard space={module.space}>
      <GatedModule module={module}>{route.element}</GatedModule>
    </SpaceGuard>
  );
}

function GatedModule(props: { module: PortalModule; children: ReactNode }) {
  const { t } = useTranslation();
  const shell = useShell();
  const { module } = props;
  const nav = useNav(module.space);
  if (shell.boot.status !== "ready") return <Loading />;
  if (!shell.modules.includes(module)) return <NotAvailable reason="disabled" />;
  const gate = evaluateGate(module, {
    spaceEnabled: true,
    setup: shell.boot.setup,
    context: shell.context,
    debug: shell.debug,
  });
  if (!gate.available) {
    // What the roles miss here, and somewhere the administrator can go instead.
    const held = shell.context?.permissions ?? [];
    const missing = (module.requires.permissions ?? []).filter((p) => !held.includes(p));
    const firstPage = nav.find((item) => item.moduleId !== module.id) ?? null;
    return <NotAvailable reason={gate.reason ?? "disabled"} missing={missing} core={shell.core?.id ?? null} firstPage={firstPage} />;
  }
  const account = shell.session.status === "account" || shell.session.status === "admin" ? shell.session.account : null;
  const setupStep = module.requires.setup === "pending";
  const developer = module.space === "developer";
  // A publisher being opened: the page waits, so nothing is shown or sent for the account being left.
  if (developer && shell.publisherPending) return <Loading />;
  const publisher = developer ? shell.publisher : null;
  const value: PortalModuleContext = {
    space: module.space,
    username: account?.username ?? null,
    core: module.space === "admin" && !setupStep ? shell.core : null,
    cores: module.space === "admin" && !setupStep ? shell.cores : [],
    context: module.space === "admin" && !setupStep ? shell.context : null,
    readOnly: gate.readOnly,
    setup: setupStep ? shell.setup : null,
    developer: shell.boot.settings.developer ?? null,
    publisher,
    accountAppUrl: shell.accountAppUrl,
    servedUnder: shell.servedUnder,
    // Only developer pages may reach an account acted for; the admin space and setup always call the signed-in account.
    api: developer ? shell.developerApi : shell.moduleApi,
  };
  // Another publisher remounts the page: a secret shown once, a loaded draft or a form never crosses accounts.
  const pageKey = developer ? `${account?.username ?? ""}|${publisher?.acting != null ? publisher.username : ""}` : module.space;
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
      <ErrorBoundary key={pageKey}>{props.children}</ErrorBoundary>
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
              <Link to={`/${item.to}`} className="block h-full rounded border border-divider bg-card p-4 hover:border-primary">
                <span className="font-medium text-primary">{t(item.label)}</span>
                {item.hint != null && <span className="mt-1 block text-sm text-muted">{t(item.hint)}</span>}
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
  // Set once the boot succeeded (its calls went there).
  const builtIn = `${shell.systemRoot ?? shell.apiRoot}system/setup/`;
  const steps = shell.modules
    .filter((m) => m.wizardStep != null)
    .sort((a, b) => (a.wizardStep?.order ?? 0) - (b.wizardStep?.order ?? 0));
  const pending = shell.boot.status === "ready" && shell.boot.setup === "pending";
  const firstStep = steps.find((m) => m.nav?.[0] != null)?.nav?.[0] ?? null;
  return (
    <PageFrame title={t("setup.title")}>
      {!pending && (
        <p className="mb-2">
          {t("setup.done")}{" "}
          <Link to="/after-setup" className="text-primary underline">
            {t("afterSetup.title")}
          </Link>
        </p>
      )}
      {pending && !shell.setup.open && steps.length > 0 && <SetupCodeForm firstStep={firstStep?.path ?? null} />}
      {pending && shell.setup.open && <p className="mb-2">{t("setup.sessionOpen")}</p>}
      {steps.length === 0 && <p className="mb-2 text-muted">{t("setup.noSteps")}</p>}
      <ol className="mb-3 list-decimal pl-6">
        {steps.map((m) =>
          m.nav?.[0] ? (
            <li key={m.id}>
              <Link to={`/${m.nav[0].path}`} className="text-primary underline">
                {t(m.nav[0].label)}
              </Link>
            </li>
          ) : null,
        )}
      </ol>
      {/* The alternative, not a second required step: hidden once this portal's setup session is open. */}
      {!(pending && shell.setup.open) && (
        <p className="text-sm text-muted">
          {t("setup.builtIn")}{" "}
          <a href={builtIn} className="text-primary underline">
            {builtIn}
          </a>
        </p>
      )}
    </PageFrame>
  );
}

/** The setup code from the boot log, redeemed for a setup session the steps use; then the first step opens. */
function SetupCodeForm(props: { firstStep: string | null }) {
  const { t } = useTranslation();
  const shell = useShell();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; unknown: boolean } | null>(null);
  return (
    <form
      className="mb-3"
      onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await shell.setup.start(code);
          if (props.firstStep != null) navigate(`/${props.firstStep}`);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : 0;
          const text = status === 404 ? t("setup.codeUnknown") : status === 429 ? t("setup.codeTooMany") : err instanceof Error ? err.message : String(err);
          setError({ text, unknown: status === 404 });
        } finally {
          setBusy(false);
        }
      }}
    >
      {error != null && (
        <Notice tone="danger">
          <p>{error.text}</p>
          {/* Only the core's shell prints a new code: the command, and the recovery guide outside the portal. */}
          {error.unknown && <RecoveryHelp command="node bin/admin.js setup-code --new" intro={t("setup.codeNew")} />}
        </Notice>
      )}
      <FormField label={t("setup.code")} hint={t("setup.codeHint")}>
        <TextInput value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
      </FormField>
      <Button type="submit" disabled={busy || code.trim() === ""}>
        {t("setup.codeSubmit")}
      </Button>
    </form>
  );
}
