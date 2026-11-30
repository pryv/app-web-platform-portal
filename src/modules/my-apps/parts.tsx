import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, FormField, Notice, TextArea, usePortal } from "../../contract";
import { appName, listApps, type App, type ValidationLevel } from "./devApi";
import { devErrorText, NS, paths, useLoad } from "./logic";

/**
 * Page parts shared by the developer modules (`my-apps`, `app-team`,
 * `publisher`, `review-thread`). Their texts are in the `my-apps` catalog.
 */

export function DevError(props: { error: unknown }) {
  const { t } = useTranslation(NS);
  return <Notice tone="danger">{devErrorText(t, props.error)}</Notice>;
}

/**
 * The developer space works only when the platform lets accounts register
 * applications (`GET /system/portal/settings` says `developer.registration:
 * delegated`); otherwise every page says so and calls nothing.
 */
export function DeveloperGate(props: { children: ReactNode }) {
  const { t } = useTranslation(NS);
  const { developer } = usePortal();
  if (developer?.registration !== "delegated") {
    return (
      <section>
        <Notice tone="warning">
          <span data-testid="developer-unavailable">{t("unavailable.title")}</span>
        </Notice>
        <p className="text-muted">{t("unavailable.body")}</p>
      </section>
    );
  }
  return <>{props.children}</>;
}

export function Loading() {
  const { t } = useTranslation(NS);
  return <p role="status">{t("loading")}</p>;
}

const LEVEL_TONE: Record<ValidationLevel, string> = {
  nonValidated: "border-danger text-danger",
  publisherValidated: "border-divider",
  appValidated: "border-primary text-primary",
};

/** The level the consent screen shows. */
export function LevelBadge(props: { level: ValidationLevel }) {
  const { t } = useTranslation(NS);
  return <span className={`inline-block rounded border px-1.5 text-sm ${LEVEL_TONE[props.level]}`}>{t(`level.${props.level}`)}</span>;
}

/** The account's applications as links to one of their pages (a page opened without an app). */
export function AppPicker(props: { to: (clientId: string) => string; title: string }) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const apps = useLoad(() => listApps(api), []);
  return (
    <>
      <p className="mb-2">{props.title}</p>
      {apps.loading && <Loading />}
      {apps.error != null && <DevError error={apps.error} />}
      {apps.data != null &&
        (apps.data.length === 0 ? (
          <p className="text-muted">
            {t("picker.none")}{" "}
            <Link to={paths.apps()} className="text-primary underline">
              {t("picker.create")}
            </Link>
          </p>
        ) : (
          <ul className="list-disc pl-6">
            {apps.data.map((a: App) => (
              <li key={a.clientId}>
                <Link to={props.to(a.clientId)} className="text-primary underline">
                  {appName(a)}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}

/**
 * A client secret, answered once by the core: shown in this panel only,
 * held in the parent's component state (never storage, a URL or a log
 * line), gone when closed or when the page is left. While it is shown, the
 * browser asks before the tab is closed or reloaded.
 */
export function SecretPanel(props: { clientId: string; secret: string; onClose: () => void }) {
  const { t } = useTranslation(NS);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return (
    <div role="region" aria-label={t("secret.title")} className="mb-4 rounded border border-danger bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("secret.title")}</h2>
      <Notice tone="warning">{t("secret.once")}</Notice>
      <p className="mb-2 text-sm">
        {t("secret.clientId")} <code className="break-all">{props.clientId}</code>
      </p>
      <FormField label={t("secret.label")}>
        <TextArea readOnly rows={2} value={props.secret} className="font-mono" autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
      </FormField>
      {copy === "copied" && (
        <p role="status" className="mb-2 text-sm">
          {t("secret.copied")}
        </p>
      )}
      {copy === "failed" && (
        <p role="status" className="mb-2 text-sm">
          {t("secret.copyFailed")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {clipboard != null && (
          <Button
            onClick={() => {
              clipboard.writeText(props.secret).then(
                () => setCopy("copied"),
                () => setCopy("failed"),
              );
            }}
          >
            {t("secret.copy")}
          </Button>
        )}
        <Button variant="secondary" onClick={props.onClose}>
          {t("secret.close")}
        </Button>
      </div>
    </div>
  );
}
