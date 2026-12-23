import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, FormField, Notice, Select, Table, TextInput, formatTime, useConfirm, useFanOut, usePortal, type Column } from "../../contract";
import {
  changeOf,
  clearHeaders,
  FIELDS,
  formOf,
  getAuditStatus,
  getEventTypesStatus,
  getObservability,
  headersShown,
  LOG_LEVELS,
  parseView,
  refusalOf,
  setHeadersAnswer,
  setObservability,
  type AuditStatus,
  type Change,
  type EventTypesStatus,
  type Field,
  type FormValues,
  type ObservabilityView,
} from "./api";
import HeadersDialog from "./HeadersDialog";

/**
 * Telemetry settings of the platform (stored in the platform store, loaded by
 * each core at its next start) and this core's event-types and audit status.
 * The OTLP headers (the telemetry backend's credential) are shown by count and
 * fingerprint only: the owner sets them whole in a dialog (never prefilled,
 * sent once), bound to the stored endpoint, or removes them. A core of an
 * earlier release takes them from its shell only (`bin/observability.js`).
 */

type T = (key: string, options?: Record<string, unknown>) => string;

function refusalText(err: unknown, t: T, core = ""): string {
  const r = refusalOf(err);
  switch (r.kind) {
    case "unreachable":
      return t("error.unreachable", { core });
    case "failed":
      return t("error.failed", { message: r.message });
    case "headers-bound":
      return t("error.headersBound");
    case "headers-local":
      return t("error.headersLocal");
    case "endpoint-unset":
      return t("error.endpointUnset");
    case "key-root-unset":
      return t("error.keyRootUnset");
    case "key-root-change":
      return t("error.keyRootChange", { message: r.message });
    case "owner-only":
      return t("error.ownerOnly");
    case "step-up":
      // The core still asks for the second factor after it was given (a call sent once is not repeated): it expired.
      return t("error.stepUpExpired");
    case "step-up-cancelled":
      return t("error.stepUpCancelled");
    case "locked":
      return t("error.locked");
    case "not-here":
      return t("error.notHere");
    case "invalid":
      return t("error.invalid", { message: r.message });
    default:
      return t("error.other", { message: r.message });
  }
}

const timeMs = (ms: number | null) => formatTime(ms);

function shown(t: T, field: Field, v: ObservabilityView): string {
  switch (field) {
    case "enabled":
      return t(v.enabled ? "value.on" : "value.off");
    case "endpoint":
      return v.endpoint ?? t("value.unset");
    case "flushIntervalSeconds":
      return v.flushIntervalSeconds == null ? t("value.defaultInterval") : t("value.seconds", { n: v.flushIntervalSeconds });
    default:
      return v[field] === "" ? t("value.unset") : String(v[field]);
  }
}

function shownChange(t: T, field: Field, value: unknown): string {
  if (value === null) return t("value.removed");
  if (field === "enabled") return t(value === true ? "value.on" : "value.off");
  if (field === "flushIntervalSeconds") return t("value.seconds", { n: value });
  return String(value);
}

export default function ObservabilityPage() {
  const { t } = useTranslation("observability");
  const { api, core, cores, context, readOnly } = usePortal();
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("observability:write");
  // The headers are the backend's credential: the owner's (config:security) besides observability:write.
  const owner = (context?.permissions ?? []).includes("config:security");
  // The headers row is one row of the platform store, read by every core: a core of an earlier release cannot open the
  // form this core writes. Headers are set once every other listed core answers the `headers` object of this release.
  const others = cores.filter((c) => c.id !== core?.id && c.joined !== false).map((c) => c.id);
  const { results: releases } = useFanOut((c) => api.adminOn(c, "admin/observability").then(parseView), [], others);
  const [headersOpen, setHeadersOpen] = useState(false);
  const [round, setRound] = useState(0);
  const key = `${core?.id}:${round}`;
  const [result, setResult] = useState<{ key: string; view?: ObservabilityView; error?: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  /** A change the core refused because stored headers would follow a new endpoint, with the answer it was made from. */
  const [bound, setBound] = useState<{ key: string; change: Change } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    getObservability(api)
      .then((view) => live && setResult({ key, view }))
      .catch((err: unknown) => live && setResult({ key, error: refusalText(err, t, core?.id) }));
    return () => {
      live = false;
    };
  }, [api, key, t, core?.id]);
  const current = result?.key === key ? result : null;
  const view = current?.view ?? null;
  const said = (err: unknown) => refusalText(err, t, core?.id);
  // A refused change belongs to the answer it was made from and to the form as it was.
  const pendingBound = bound != null && bound.key === key ? bound.change : null;

  /** Each field of a change, before and after. */
  function changeLines(change: Change, before: ObservabilityView) {
    return (
      <ul className="mb-2 list-disc pl-5">
        {FIELDS.filter((f) => f in change).map((f) => (
          <li key={f}>{t("confirm.line", { field: t(`field.${f}`), before: shown(t, f, before), after: shownChange(t, f, change[f]) })}</li>
        ))}
      </ul>
    );
  }

  /** Sends a confirmed change; true when the core took it. */
  async function send(change: Change): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    setBound(null);
    try {
      const after = await setObservability(api, change);
      // A stored value this core's files override is stored for the platform, not used here.
      const hidden = FIELDS.filter((f) => f in change && change[f] !== null && after.origins[f] === "local");
      setMessage({
        tone: "success",
        text: (
          <>
            {t("done.saved")}
            {hidden.length > 0 && <> {t("done.hiddenHere", { fields: hidden.map((f) => t(`field.${f}`)).join(", "), count: hidden.length })}</>}
          </>
        ),
      });
      setRound((r) => r + 1);
      return true;
    } catch (err) {
      if (refusalOf(err).kind === "headers-bound") setBound({ key, change });
      setMessage({ tone: "danger", text: said(err) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(change: Change): Promise<boolean> {
    if (view == null) return false;
    // Stored headers hold the current backend's credential: a new endpoint takes them away in the same act, said up front.
    const takesHeaders = typeof change.endpoint === "string" && view.headers?.set === true;
    const ok = await confirm({
      title: t(takesHeaders ? "confirm.saveClearTitle" : "confirm.saveTitle"),
      message: (
        <>
          {changeLines(change, view)}
          {"endpoint" in change && <p className="mb-2">{t("confirm.endpoint")}</p>}
          {takesHeaders && (
            <p className="mb-2 font-medium" data-testid="clears-headers">
              {t("confirm.alsoClears", { count: view.headers?.count ?? 0 })}
            </p>
          )}
          <p>{t("confirm.restart")}</p>
          {takesHeaders && <p className="mt-2">{t("confirm.cannotUndo")}</p>}
        </>
      ),
      confirmLabel: t(takesHeaders ? "confirm.clear" : "confirm.save"),
      tone: takesHeaders ? "danger" : "primary",
    });
    if (!ok) return false;
    return send(takesHeaders ? { ...change, clearHeaders: true } : change);
  }

  async function clearAndSend() {
    if (pendingBound == null || view == null) return;
    const ok = await confirm({
      title: t("confirm.clearTitle"),
      message: (
        <>
          <p className="mb-2">{t("confirm.clearBody")}</p>
          {changeLines(pendingBound, view)}
          <p>{t("confirm.restart")}</p>
          <p className="mt-2">{t("confirm.cannotUndo")}</p>
        </>
      ),
      confirmLabel: t("confirm.clear"),
      tone: "danger",
    });
    if (!ok) return;
    await send({ ...pendingBound, clearHeaders: true });
  }

  async function removeStored(field: Field) {
    if (view == null) return;
    const ok = await confirm({
      title: t("confirm.removeTitle", { field: t(`field.${field}`) }),
      message: (
        <>
          <p className="mb-2">{t("confirm.removeBody")}</p>
          <p>{t("confirm.removeUndo")}</p>
        </>
      ),
      confirmLabel: t("confirm.remove"),
      tone: "danger",
    });
    if (!ok) return;
    await send({ [field]: null });
  }

  /**
   * Store the headers typed in the dialog: the second factor first (the values go out once), then the write. Null when
   * done (the dialog closes and drops them), else why the core refused (the dialog keeps them).
   */
  async function saveHeaders(headers: Record<string, string>, force = false): Promise<string | null> {
    setMessage(null);
    try {
      await api.stepUp?.();
      const { view: after, warnings } = await setHeadersAnswer(api, headers, force);
      setHeadersOpen(false);
      setMessage({
        tone: "success",
        text: (
          <span data-testid="headers-done">
            {t("headers.done", { count: after.headers?.count ?? Object.keys(headers).length, fingerprint: after.headers?.fingerprint ?? "-" })}
            {warnings.map((w, i) => (
              <span key={i} className="block text-sm" data-testid="headers-warning">
                {t("headers.warning", { warning: w })}
              </span>
            ))}
          </span>
        ),
      });
      setRound((r) => r + 1);
      return null;
    } catch (err) {
      const r = refusalOf(err);
      // A change of the key root is declared: the owner may write them anyway, knowingly (sent again with `force`).
      if (r.kind === "key-root-change" && !force && owner) {
        const anyway = await confirm({
          title: t("keyRootChange.title"),
          message: (
            <div className="text-sm" data-testid="key-root-change">
              <p className="mb-2">{t("keyRootChange.body")}</p>
              <p className="mb-2 text-muted">{t("keyRootChange.core", { message: r.message })}</p>
              <p>{t("keyRootChange.undo")}</p>
            </div>
          ),
          confirmLabel: t("keyRootChange.confirm"),
          tone: "danger",
        });
        if (anyway) return saveHeaders(headers, true);
      }
      return r.kind === "headers-local" ? t("error.headersLocalWrite") : said(err);
    }
  }

  async function removeHeaders() {
    const ok = await confirm({
      title: t("headers.removeTitle"),
      message: (
        <>
          <p className="mb-2">{t("headers.removeBody")}</p>
          <p>{t("headers.removeUndo")}</p>
        </>
      ),
      confirmLabel: t("headers.remove"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await clearHeaders(api);
      setMessage({ tone: "success", text: t("headers.removed") });
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: said(err) });
    } finally {
      setBusy(false);
    }
  }

  /** The headers row: their state, by count and fingerprint only. */
  function headersValue(v: ObservabilityView): ReactNode {
    const state = headersShown(v);
    const h = v.headers;
    return (
      <span data-testid="headers-state" className={state === "otherEndpoint" || state === "unopened" ? "text-danger" : undefined}>
        {t(`headers.state.${state}`, { count: h?.count ?? 0, fingerprint: h?.fingerprint ?? "-" })}
      </span>
    );
  }

  /** The headers' actions: the owner on a core that takes them through its API. */
  function headersActions(v: ObservabilityView): ReactNode {
    if (v.headers == null) return <span className="text-sm text-muted">{t("headers.shellOnly")}</span>;
    if (!owner) return <span className="text-sm text-muted">{t("headers.ownerOnly")}</span>;
    if (v.headers.origin === "local") return <span className="text-sm text-muted">{t("headers.localOnly")}</span>;
    // Setting them waits for every core to run this release; removing them creates no row an earlier core cannot open.
    const checking = releases.some((r) => r.status === "loading");
    const earlier = releases.filter((r) => r.status === "ok" && r.data.headers == null).map((r) => r.core.id);
    const unchecked = releases.filter((r) => r.status === "not-here" || r.status === "error").map((r) => r.core.id);
    const why = checking
      ? t("headers.checking")
      : earlier.length > 0
        ? t("headers.earlierCores", { cores: earlier.join(", ") })
        : unchecked.length > 0
          ? t("headers.uncheckedCores", { cores: unchecked.join(", ") })
          : null;
    return (
      <span className="flex flex-wrap gap-2">
        {why != null ? (
          <span className="text-sm text-muted" data-testid="headers-release">
            {why}
          </span>
        ) : (
          <Button variant="secondary" disabled={busy} onClick={() => setHeadersOpen(true)}>
            {t(v.headers.set ? "headers.replace" : "headers.set")}
          </Button>
        )}
        {v.headers.set && (
          <Button variant="danger-outline" disabled={busy} aria-label={t("headers.removeId")} onClick={() => void removeHeaders()}>
            {t("headers.remove")}
          </Button>
        )}
      </span>
    );
  }

  type Row = { field: Field | "headers" };
  const columns: Column<Row>[] = view == null
    ? []
    : [
        { key: "field", header: t("col.field"), render: (r) => t(`field.${r.field}`) },
        {
          key: "value",
          header: t("col.value"),
          render: (r) => (r.field === "headers" ? headersValue(view) : shown(t, r.field, view)),
        },
        { key: "origin", header: t("col.origin"), render: (r) => t(`origin.${view.origins[r.field]}`) },
        ...(mayWrite
          ? [
              {
                key: "actions",
                header: t("col.actions"),
                render: (r: Row) =>
                  r.field === "headers" ? (
                    headersActions(view)
                  ) : view.origins[r.field] === "db" ? (
                    <Button variant="danger-outline" disabled={busy} onClick={() => removeStored(r.field as Field)} aria-label={t("action.removeId", { field: t(`field.${r.field}`) })}>
                      {t("action.remove")}
                    </Button>
                  ) : null,
              },
            ]
          : []),
      ];

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 max-w-prose text-muted">{t("intro", { core: core?.id ?? "" })}</p>
      <Notice tone="warning">{t("restart")}</Notice>
      {readOnly && <Notice tone="warning">{t("readOnly")}</Notice>}
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {pendingBound != null && mayWrite && (
        <div className="mb-3">
          <Button variant="danger-outline" disabled={busy} onClick={clearAndSend}>
            {t("action.clearAndSave")}
          </Button>
        </div>
      )}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && (
        <Notice tone="danger">
          <p>{current.error}</p>
          <Button variant="secondary" className="mt-2" onClick={() => setRound((r) => r + 1)}>
            {t("action.retry")}
          </Button>
        </Notice>
      )}
      {view != null && (
        <div className="mb-4">
          <h2 className="mb-2 text-lg font-medium">{t("settings")}</h2>
          <Table columns={columns} rows={[...FIELDS.map((field) => ({ field })), { field: "headers" as const }]} rowKey={(r) => r.field} />
          <p className="mt-2 max-w-prose text-sm text-muted">{t("headersHint")}</p>
          <p className="max-w-prose text-sm text-muted">{t("originHint")}</p>
        </div>
      )}
      {view != null && mayWrite && <EditForm key={key} view={view} busy={busy} onSubmit={submit} onEdit={() => setBound(null)} />}
      {headersOpen && view != null && <HeadersDialog endpoint={view.endpoint} replacing={view.headers?.set === true} onSubmit={(h) => saveHeaders(h)} onClose={() => setHeadersOpen(false)} />}
      {/* After the headers dialog, so a confirmation asked from it shows over it. */}
      {dialog}
      <Status />
    </section>
  );
}

function EditForm(props: { view: ObservabilityView; busy: boolean; onSubmit: (change: Change) => Promise<boolean>; onEdit: () => void }) {
  const { t } = useTranslation("observability");
  const [form, setForm] = useState<FormValues>(() => formOf(props.view));
  const [problem, setProblem] = useState<{ field: Field; key: string } | null>(null);
  const [nothing, setNothing] = useState(false);
  const set = (patch: Partial<FormValues>) => {
    setForm({ ...form, ...patch });
    props.onEdit();
  };
  const errorOf = (field: Field) => (problem?.field === field ? t(problem.key) : null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const { change, problem: p } = changeOf(props.view, form);
    setProblem(p);
    setNothing(p == null && Object.keys(change).length === 0);
    if (p != null || Object.keys(change).length === 0) return;
    await props.onSubmit(change);
  }

  return (
    <form aria-label={t("form.title")} onSubmit={submit} className="mb-4 rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("form.title")}</h2>
      <Checkbox className="mb-3" label={<span className="font-medium">{t("form.enabled")}</span>} checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
      <FormField label={t("field.endpoint")} hint={t("form.endpointHint")} error={errorOf("endpoint")}>
        <TextInput value={form.endpoint} onChange={(e) => set({ endpoint: e.target.value })} autoComplete="off" spellCheck={false} />
      </FormField>
      <FormField label={t("field.flushIntervalSeconds")} hint={t("form.intervalHint")} error={errorOf("flushIntervalSeconds")}>
        <TextInput inputMode="numeric" value={form.flushIntervalSeconds} onChange={(e) => set({ flushIntervalSeconds: e.target.value })} />
      </FormField>
      <FormField label={t("field.appName")} hint={t("form.appNameHint")} error={errorOf("appName")}>
        <TextInput value={form.appName} onChange={(e) => set({ appName: e.target.value })} autoComplete="off" />
      </FormField>
      <FormField label={t("field.logLevel")} error={errorOf("logLevel")}>
        <Select value={form.logLevel} onChange={(e) => set({ logLevel: e.target.value })}>
          {!(LOG_LEVELS as readonly string[]).includes(form.logLevel) && <option value={form.logLevel}>{form.logLevel || "-"}</option>}
          {LOG_LEVELS.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </Select>
      </FormField>
      {nothing && <p role="status" className="mb-2 text-sm">{t("form.nothing")}</p>}
      <Button type="submit" disabled={props.busy}>
        {t("form.save")}
      </Button>
    </form>
  );
}

/** This core's event-types and audit status (read-only). */
function Status() {
  const { t } = useTranslation("observability");
  const { api, core } = usePortal();
  const key = core?.id ?? "";
  const [eventTypes, setEventTypes] = useState<{ key: string; value?: EventTypesStatus | null; error?: string } | null>(null);
  const [audit, setAudit] = useState<{ key: string; value?: AuditStatus | null; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    getEventTypesStatus(api)
      .then((value) => live && setEventTypes({ key, value }))
      .catch((err: unknown) => live && setEventTypes({ key, error: refusalText(err, t, key) }));
    getAuditStatus(api)
      .then((value) => live && setAudit({ key, value }))
      .catch((err: unknown) => live && setAudit({ key, error: refusalText(err, t, key) }));
    return () => {
      live = false;
    };
  }, [api, key, t]);
  const et = eventTypes?.key === key ? eventTypes : null;
  const au = audit?.key === key ? audit : null;
  return (
    <div role="region" aria-label={t("status.title", { core: key })} className="rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("status.title", { core: key })}</h2>
      <h3 className="font-medium">{t("status.eventTypes")}</h3>
      {et == null && <p role="status">{t("loading")}</p>}
      {et?.error != null && <Notice tone="danger">{et.error}</Notice>}
      {et?.value === null && <p className="text-muted">{t("status.unreadable")}</p>}
      {et?.value != null && (
        <div className="mb-3">
          {et.value.degraded && <Notice tone="warning">{t("status.degraded")}</Notice>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
            <dt className="text-muted">{t("status.version")}</dt>
            <dd>{et.value.version ?? "-"}</dd>
            <dt className="text-muted">{t("status.embedded")}</dt>
            <dd>{et.value.embeddedVersion ?? "-"}</dd>
            <dt className="text-muted">{t("status.source")}</dt>
            <dd className="break-all">{et.value.source ?? "-"}</dd>
            <dt className="text-muted">{t("status.lastSuccess")}</dt>
            <dd>{timeMs(et.value.lastSuccessAt)}</dd>
            <dt className="text-muted">{t("status.lastError")}</dt>
            <dd className="break-all">{et.value.lastError ?? "-"}</dd>
          </dl>
        </div>
      )}
      <h3 className="font-medium">{t("status.audit")}</h3>
      {au == null && <p role="status">{t("loading")}</p>}
      {au?.error != null && <Notice tone="danger">{au.error}</Notice>}
      {au?.value === null && <p className="text-muted">{t("status.unreadable")}</p>}
      {au?.value != null && (
        <div>
          {au.value.lostTotal > 0 && <Notice tone="warning">{t("status.lost", { count: au.value.lostTotal, when: timeMs(au.value.lastLossAt == null ? null : au.value.lastLossAt * 1000) })}</Notice>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
            <dt className="text-muted">{t("status.auditActive")}</dt>
            <dd>{t(au.value.active ? "value.on" : "value.off")}</dd>
            <dt className="text-muted">{t("status.lostLabel")}</dt>
            <dd>{t(au.value.scope === "process" ? "status.lostProcess" : "status.lostCore", { count: au.value.lostTotal, since: timeMs(au.value.since == null ? null : au.value.since * 1000) })}</dd>
          </dl>
        </div>
      )}
    </div>
  );
}
