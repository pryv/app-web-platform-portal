import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, FormField, Notice, TextArea, useConfirm, usePortal } from "../../contract";
import { appName, byLabel, DELEGATE_TAG, listApps, listDelegates, type App, type ValidationLevel } from "./devApi";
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

/**
 * In a confirmation, while the signed-in account acts for another account:
 * whose account the act changes, and in whose name it is recorded.
 */
export function ActingNote() {
  const { t } = useTranslation(NS);
  const { publisher } = usePortal();
  if (publisher?.acting == null) return null;
  return (
    <p className="mt-2 font-medium" data-testid="acting-confirm">
      {t("acting.confirm", { account: publisher.username, delegate: publisher.acting.delegateUsername })}
    </p>
  );
}

/** An application the core does not know here: it may be another publisher's, when the signed-in account acts for others. */
export function OtherPublisherHint(props: { error: unknown }) {
  const { t } = useTranslation(NS);
  const { publisher } = usePortal();
  if (!(props.error instanceof ApiError) || props.error.status !== 404 || publisher?.canSwitch !== true) return null;
  return (
    <p className="mb-2 text-sm text-muted" data-testid="other-publisher-hint">
      {t("acting.otherPublisher", { account: publisher.username })}
    </p>
  );
}

/** Who submitted the waiting request, as the core recorded it (`pending.by`). */
export function SubmittedBy(props: { by: string }) {
  const { t } = useTranslation(NS);
  const { api, publisher } = usePortal();
  // The delegates are read only to name another delegate (the reader's own relationship needs no call).
  const own = publisher?.acting != null && props.by === `${DELEGATE_TAG}${publisher.acting.relId}`;
  const needs = props.by.startsWith(DELEGATE_TAG) && !own;
  const delegates = useLoad(() => (needs ? listDelegates(api) : Promise.resolve([])), [needs]);
  const label = byLabel(props.by, publisher, delegates.data ?? []);
  if (label == null) return null;
  return (
    <p className="mb-2 text-sm" data-testid="submitted-by">
      {t(`pending.submittedBy.${label.kind}`, { username: label.kind === "delegate" ? label.username : "" })}
    </p>
  );
}

/** Said when a stream held more events of a type than the page read (`EventWindow.full`). */
export function WindowFull(props: { full: boolean }) {
  const { t } = useTranslation(NS);
  return props.full ? (
    <p className="mb-2 text-sm text-muted" data-testid="window-full">
      {t("events.full")}
    </p>
  ) : null;
}

/** A registration value in full: a text as text, anything else as JSON (never as markup). */
export function ShownValue(props: { value: unknown }) {
  const v = props.value;
  if (v == null) return <span className="text-muted">-</span>;
  if (typeof v === "string") return <span className="break-all">{v}</span>;
  return <pre className="whitespace-pre-wrap break-all text-sm">{JSON.stringify(v, null, 2)}</pre>;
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
 * A link click that leaves the page: a plain click on a same-origin link
 * opened in this tab (the portal's own links and navigation), or null.
 */
function leavingLink(ev: MouseEvent): HTMLAnchorElement | null {
  if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return null;
  const target = ev.target instanceof Element ? ev.target : null;
  const a = target?.closest("a[href]");
  if (!(a instanceof HTMLAnchorElement)) return null;
  if ((a.target !== "" && a.target !== "_self") || a.hasAttribute("download")) return null;
  try {
    return new URL(a.href, window.location.href).origin === window.location.origin ? a : null;
  } catch {
    return null;
  }
}

/**
 * A client secret, answered once by the core: shown in this panel only,
 * held in the parent's component state (never storage, a URL or a log
 * line), gone when closed or when the page is left. While it is shown, the
 * browser asks before the tab is closed or reloaded, and a click on a link of
 * the portal (the page's own, the navigation) asks first in the portal's
 * dialog. The browser's back and forward buttons cannot be held: the panel
 * says to close it first.
 */
export function SecretPanel(props: { clientId: string; secret: string; onClose: () => void }) {
  const { t } = useTranslation(NS);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [dialog, confirm] = useConfirm();
  const panel = useRef<HTMLDivElement>(null);
  const allowed = useRef(false);
  useEffect(() => {
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  // Registered and removed in the commit, so a confirmed click repeated
  // below, or any click once the panel is gone, passes.
  useLayoutEffect(() => {
    const hold = (ev: MouseEvent) => {
      if (allowed.current) return;
      const a = leavingLink(ev);
      if (a == null || panel.current?.contains(a)) return;
      ev.preventDefault();
      ev.stopPropagation();
      void confirm({ title: t("secret.leaveTitle"), message: <p>{t("secret.leaveBody")}</p>, confirmLabel: t("secret.leave"), tone: "danger" }).then((ok) => {
        if (!ok) return;
        allowed.current = true;
        try {
          a.click();
        } finally {
          allowed.current = false;
        }
      });
    };
    document.addEventListener("click", hold, true);
    return () => document.removeEventListener("click", hold, true);
  }, [confirm, t]);
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return (
    <div ref={panel} role="region" aria-label={t("secret.title")} className="mb-4 rounded border border-danger bg-card p-4">
      {dialog}
      <h2 className="mb-2 text-lg font-medium">{t("secret.title")}</h2>
      <Notice tone="warning">{t("secret.once")}</Notice>
      <p className="mb-2 text-sm">
        {props.clientId !== "" ? (
          <>
            {t("secret.clientId")} <code className="break-all">{props.clientId}</code>
          </>
        ) : (
          t("secret.clientIdUnknown")
        )}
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
