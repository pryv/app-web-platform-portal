import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import i18n from "../../i18n";
import { useShell } from "../shellContext";

/** A boxed message (sign-in, a gate, an error). `page`: it is the whole page, so its title is the page's h1. */
export function Card(props: { title?: string; children: ReactNode; tone?: "default" | "warning" | "danger"; page?: boolean }) {
  const tone =
    props.tone === "warning"
      ? "border-divider bg-warning"
      : props.tone === "danger"
        ? "border-danger bg-card"
        : "border-divider bg-card";
  const Heading = props.page === true ? "h1" : "h2";
  return (
    <section className={`rounded border p-4 ${tone}`}>
      {props.title && <Heading className="mb-2 text-lg font-medium">{props.title}</Heading>}
      {props.children}
    </section>
  );
}

/** A shell page laid out like a module page: an h1, then the content (no box). */
export function PageFrame(props: { title: string; children: ReactNode }) {
  return (
    <section>
      <h1 className="mb-2 text-2xl font-medium">{props.title}</h1>
      {props.children}
    </section>
  );
}

export function Loading() {
  const { t } = useTranslation();
  return (
    <p role="status" className="text-muted">
      {t("common.loading")}
    </p>
  );
}

/**
 * "Not available": a gated or switched-off page. For a page the roles do not
 * open, it names the permissions missing on this core and links to "My roles"
 * and to the space's first page the roles do open.
 */
export function NotAvailable(props: { reason: string; missing?: readonly string[]; core?: string | null; firstPage?: { to: string; label: string } | null }) {
  const { t } = useTranslation();
  const roles = props.reason === "permission" || props.reason === "local-policy";
  return (
    <Card title={t("gate.notAvailableTitle")} page>
      <p data-gate-reason={props.reason}>{t(`gate.${props.reason}`)}</p>
      {roles && props.missing != null && props.missing.length > 0 && (
        <p className="mt-2" data-testid="gate-missing">
          {t("gate.missing", { count: props.missing.length, permissions: props.missing.join(", "), core: props.core ?? "" })}
        </p>
      )}
      {roles && (
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <Link to="/my-roles" className="text-primary underline">
            {t("myRoles.title")}
          </Link>
          {props.firstPage != null && (
            <Link to={`/${props.firstPage.to}`} className="text-primary underline">
              {t("gate.openFirst", { page: t(props.firstPage.label) })}
            </Link>
          )}
        </p>
      )}
    </Card>
  );
}

/**
 * Under a state only the shell of a core settles (a refused setup code or
 * administrator code, an account without a role): the one command that
 * settles it, and the recovery guide (`help.recoveryUrl` of the settings),
 * opened outside the portal.
 */
export function RecoveryHelp(props: { command?: string; intro?: string }) {
  const { t } = useTranslation();
  const guide = useShell().local.recoveryUrl;
  if (props.command == null && guide == null) return null;
  return (
    // Ink, not the tone of a danger notice around it: only the refusal itself is in red.
    <div className="mt-3 text-sm text-ink" data-testid="recovery-help">
      {props.command != null && (
        <>
          <p className="text-muted">{props.intro ?? t("recovery.onShell")}</p>
          <pre className="mt-1 overflow-x-auto rounded border border-divider bg-body px-2 py-1 whitespace-pre-wrap break-all">
            <code>{props.command}</code>
          </pre>
        </>
      )}
      {guide != null && (
        <p className="mt-2">
          {t("recovery.guide")}{" "}
          <a href={guide} target="_blank" rel="noopener noreferrer" className="text-primary underline">
            {t("recovery.link")}
          </a>{" "}
          <span className="text-muted">{t("recovery.newTab")}</span>
        </p>
      )}
    </div>
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return <Card title={t("notFound.title")}>{null}</Card>;
}

/** Keeps a failing module from taking the shell down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("portal module failed", error, info.componentStack);
  }

  render() {
    if (this.state.error == null) return this.props.children;
    return (
      <Card title={i18n.t("error.title")} tone="danger">
        <p className="mb-3 text-muted">{this.state.error.message}</p>
        <button type="button" className="rounded border border-divider px-3 py-1" onClick={() => this.setState({ error: null })}>
          {i18n.t("error.retry")}
        </button>
      </Card>
    );
  }
}
