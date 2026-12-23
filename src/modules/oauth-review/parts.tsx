import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, FormField, Modal, Notice, TextArea } from "../../contract";
import { NS } from "./hooks";
import { errorText, linkableUrl, reasonProblem, REASON_MAX, visible } from "./logic";
import type { ValidationLevel } from "./types";

export function Loading() {
  const { t } = useTranslation(NS);
  return <p role="status">{t("loading")}</p>;
}

export function ErrorNotice(props: { error: unknown }) {
  const { t } = useTranslation(NS);
  return <Notice tone="danger">{errorText(t, props.error)}</Notice>;
}

const LEVEL_TONE: Record<ValidationLevel, string> = {
  nonValidated: "border-danger text-danger",
  publisherValidated: "border-divider",
  appValidated: "border-primary text-primary",
};

/** The level the consent screen shows for the client now. */
export function LevelBadge(props: { level: string | undefined }) {
  const { t } = useTranslation(NS);
  const level = props.level as ValidationLevel | undefined;
  if (level == null || LEVEL_TONE[level] == null) return <span className="text-muted">-</span>;
  return <span className={`inline-block rounded border px-1.5 text-sm ${LEVEL_TONE[level]}`}>{t(`level.${level}`)}</span>;
}

/**
 * A URL from a client row (a metadata document's address): its text with
 * hidden characters shown, a link only for an http(s) URL without user-info,
 * opened in a new tab that cannot reach the portal (`noopener`) nor learn its
 * address (`noreferrer`).
 */
export function RowUrl(props: { url: string }) {
  const { t } = useTranslation(NS);
  const href = linkableUrl(props.url);
  const text = <code className="break-all">{visible(props.url)}</code>;
  if (href == null) return text;
  // The host the link goes to, when the text does not show it (an international name: its punycode form).
  const host = new URL(href).host;
  return (
    <>
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline">
        {text}
      </a>
      {!props.url.toLowerCase().includes(host) && <span className="ml-2 text-sm text-muted">{t("urlHost", { host })}</span>}
    </>
  );
}

/** A small key / value list. A value wraps between words, and inside a long token (a digest, a URL) only when it must. */
export function Fields(props: { rows: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
      {props.rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="font-medium">{k}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A registration field: its name in words when the module knows it, the key under it in monospace. */
export function FieldName(props: { field: string }) {
  const { t } = useTranslation(NS);
  const key = <code className="text-sm text-muted">{visible(props.field)}</code>;
  const label = t(`fields.${props.field}`, { defaultValue: props.field });
  if (label === props.field) return key;
  return (
    <>
      <span className="block">{label}</span>
      {key}
    </>
  );
}

/** Previous / next links of a list. */
export function Pager(props: { page: number; hasNext: boolean; to: (page: number) => string }) {
  const { t } = useTranslation(NS);
  if (props.page <= 1 && !props.hasNext) return null;
  return (
    <nav aria-label={t("pager.label")} className="mt-3 flex items-center gap-3">
      {props.page > 1 ? (
        <Link to={props.to(props.page - 1)} className="text-primary underline">
          {t("pager.previous")}
        </Link>
      ) : (
        <span className="text-muted">{t("pager.previous")}</span>
      )}
      <span>{t("pager.page", { page: props.page })}</span>
      {props.hasNext ? (
        <Link to={props.to(props.page + 1)} className="text-primary underline">
          {t("pager.next")}
        </Link>
      ) : (
        <span className="text-muted">{t("pager.next")}</span>
      )}
    </nav>
  );
}

/** The module's own tabs: a list of links, the current one marked. */
export function Tabs(props: { items: Array<{ to: string; label: string; current: boolean }> }) {
  const { t } = useTranslation(NS);
  return (
    <nav aria-label={t("tabs.label")} className="mb-4 flex gap-4 border-b border-divider">
      {props.items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          aria-current={item.current ? "page" : undefined}
          className={`-mb-px pb-1 ${item.current ? "border-b-2 border-primary font-medium" : "text-muted"}`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export interface ActRequest {
  title: string;
  message?: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  /** `required`: the core refuses the act without one; `optional`: kept in the trail when given. */
  reason: "required" | "optional";
  run: (reason: string | null) => Promise<void>;
}

/**
 * The confirmation of a review act, as a built-in modal: what the act does,
 * the reviewer's reason (checked as the core checks it), then the act.
 */
export function ActDialog(props: { request: ActRequest | null; onClose: () => void }) {
  return props.request == null ? null : <ActBody request={props.request} onClose={props.onClose} />;
}

function ActBody(props: { request: ActRequest; onClose: () => void }) {
  const { t } = useTranslation(NS);
  const kit = useTranslation();
  const { request } = props;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = reason === "" && request.reason === "optional" ? null : reasonProblem(reason);
  return (
    <Modal
      open
      title={request.title}
      onClose={() => !busy && props.onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose} disabled={busy}>
            {kit.t("kit.cancel")}
          </Button>
          <Button
            variant={request.tone === "danger" ? "danger" : "primary"}
            disabled={busy || problem != null}
            onClick={async () => {
              setBusy(true);
              try {
                await request.run(reason === "" ? null : reason);
              } finally {
                setBusy(false);
                props.onClose();
              }
            }}
          >
            {request.confirmLabel}
          </Button>
        </>
      }
    >
      {request.message != null && <div className="mb-3">{request.message}</div>}
      <FormField
        label={t(request.reason === "required" ? "acts.reason" : "acts.reasonOptional")}
        hint={t("acts.reasonHint", { max: REASON_MAX })}
        error={reason !== "" && problem != null ? t(`acts.reasonProblem.${problem}`, { max: REASON_MAX }) : undefined}
      >
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={REASON_MAX} />
      </FormField>
    </Modal>
  );
}
