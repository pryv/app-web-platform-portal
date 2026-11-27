import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../../i18n";

export function Card(props: { title?: string; children: ReactNode; tone?: "default" | "warning" | "danger" }) {
  const tone =
    props.tone === "warning"
      ? "border-divider bg-warning"
      : props.tone === "danger"
        ? "border-danger bg-card"
        : "border-divider bg-card";
  return (
    <section className={`rounded border p-4 ${tone}`}>
      {props.title && <h2 className="mb-2 text-lg font-medium">{props.title}</h2>}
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

/** "Not available": a gated or switched-off page. */
export function NotAvailable(props: { reason: string }) {
  const { t } = useTranslation();
  return (
    <Card title={t("gate.notAvailableTitle")}>
      <p data-gate-reason={props.reason}>{t(`gate.${props.reason}`)}</p>
    </Card>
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
