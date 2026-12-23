import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, Notice, Table, usePortal, useSelection, type Column, type CoreRef } from "../../contract";
import { HOME_CORE_UNASKED, HOME_CORE_UNREACHED, onHomeCore } from "./homeCore";
import { NS, useLoad } from "./hooks";
import { clientName, errorText, fieldChange, formatTime, homeUnaskedText, visible, visibleJson } from "./logic";
import { ActDialog, ErrorNotice, FieldName, Fields, LevelBadge, Loading, type ActRequest } from "./parts";
import { addressable, clientPage, clientRoute, submissionRoute } from "./paths";
import type { ClientAnswer, SubmissionAnswer } from "./types";

/**
 * A developer's submission (`oauth-review/submission#id=<clientId>`): the
 * draft the developer submitted, read again on the owner's home core against
 * the live client, with the reviewed fields it changes (live, then submitted).
 *
 * The read and the approval are served by the owner's home core only (another
 * core answers 421 `not-home-core`): the page asks the cores this
 * administrator reaches, the current one first, and sends the acts to the one
 * that answered. The approval names the submitted digest (`pending.digest`)
 * and is offered only while the draft still gives it, is the version
 * submitted, and lists only audiences the platform still offers. A rejection
 * needs the same digest and a reason; it is valid on any core, and when the
 * content was applied at submit it stays live (the answer says `applied`).
 */
export default function SubmissionPage() {
  const { t } = useTranslation(NS);
  const id = useSelection().get("id") ?? "";
  return (
    <section>
      <p className="mb-2">
        {id !== "" && addressable(id) ? (
          <Link to={clientPage(id)} className="text-primary underline">
            {t("submission.back")}
          </Link>
        ) : null}
      </p>
      <h1 className="mb-2 text-2xl font-medium">{t("submission.title")}</h1>
      {id === "" ? (
        <Notice tone="warning">{t("client.noId")}</Notice>
      ) : !addressable(id) ? (
        <Notice tone="warning">{t("client.notAddressable")}</Notice>
      ) : (
        <SubmissionView key={id} id={id} />
      )}
    </section>
  );
}

type Outcome = { tone: "success" | "warning" | "danger"; text: ReactNode };

/** Why the approval is not offered (an i18n key), or null. */
function approveBlock(s: SubmissionAnswer["submission"]): string | null {
  if (s.changedSinceSubmit) return "submission.why.changed";
  if (!s.matches) return "submission.why.digest";
  if (s.audiencesOutsideBound.length > 0) return "submission.why.audiences";
  return null;
}

function SubmissionView(props: { id: string }) {
  const { t } = useTranslation(NS);
  const { api, core, cores, context, readOnly } = usePortal();
  const loaded = useLoad(() => onHomeCore(props.id, core, cores, (c) => api.adminOn<SubmissionAnswer>(c, submissionRoute(props.id))), [props.id]);
  const [pending, setPending] = useState<{ from: unknown; request: ActRequest } | null>(null);
  const request = pending != null && pending.from === loaded.data ? pending.request : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const mayReview = context?.permissions.includes("oauthClients:review") === true;

  if (loaded.loading) return <Loading />;
  const shownOutcome = outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>;
  if (loaded.error != null) {
    return (
      <>
        {shownOutcome}
        <ReadRefusal id={props.id} error={loaded.error} mayReview={mayReview && !readOnly} onOutcome={(o) => { setOutcome(o); loaded.reload(); }} />
      </>
    );
  }
  const { core: home, value: answer } = loaded.data as { core: CoreRef; value: SubmissionAnswer };
  const s = answer.submission;
  const row = answer.client;
  const name = clientName(row.name ?? row.clientName, row.clientId);
  const block = approveBlock(s);

  async function act(kind: "approve" | "reject", reason: string | null) {
    const body: Record<string, unknown> = { digest: s.pending.digest };
    if (reason != null) body.reason = reason;
    try {
      const done = await api.adminOn<ClientAnswer & { applied?: boolean }>(home, submissionRoute(props.id, kind), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (kind === "reject" && done.applied === true) {
        setOutcome({
          tone: "warning",
          text: (
            <>
              {t("submission.done.rejectApplied")}{" "}
              <Link to={clientPage(props.id)} className="text-primary underline">
                {t("submission.openClient")}
              </Link>
            </>
          ),
        });
      } else setOutcome({ tone: "success", text: t(`submission.done.${kind}`) });
    } catch (err) {
      setOutcome({ tone: "danger", text: actErrorText(t, err) });
    }
    loaded.reload();
  }

  const ask = (kind: "approve" | "reject") => {
    setOutcome(null);
    setPending({
      from: loaded.data,
      request:
        kind === "approve"
          ? {
              title: t("submission.approve.title", { name }),
              message: (
                <>
                  <p>{t(s.applied ? "submission.approve.messageApplied" : "submission.approve.message")}</p>
                  <p className="mt-2 text-sm">
                    {t("submission.digest")} <code className="break-all">{s.pending.digest}</code>
                  </p>
                  <p className="mt-2 text-sm text-muted">{t("acts.ownerSees")}</p>
                </>
              ),
              confirmLabel: t("submission.approve.confirm"),
              reason: "optional",
              run: (reason) => act("approve", reason),
            }
          : {
              title: t("submission.reject.title", { name }),
              message: (
                <>
                  <p>{t(s.applied ? "submission.reject.messageApplied" : "submission.reject.message")}</p>
                  <p className="mt-2 text-sm text-muted">{t("acts.ownerSees")}</p>
                  <p className="mt-2">{t("submission.reject.undo")}</p>
                </>
              ),
              confirmLabel: t("submission.reject.confirm"),
              tone: "danger",
              reason: "required",
              run: (reason) => act("reject", reason),
            },
    });
  };

  return (
    <>
      <p className="mb-3">
        <strong>{name}</strong> <code className="ml-2 break-all text-muted">{row.clientId}</code>
      </p>
      {shownOutcome}
      {home.id !== core?.id && <Notice>{t("submission.servedBy", { core: home.id })}</Notice>}
      <Fields
        rows={[
          [t("col.level"), <LevelBadge key="level" level={answer.validation?.level} />],
          [t("col.status"), t(`status.${row.status ?? "active"}`, { defaultValue: row.status })],
          [t("submission.submittedAt"), formatTime(s.pending.submittedAt)],
          [t("submission.by"), <code key="by">{s.pending.by}</code>],
          [t("submission.digest"), <code key="digest" className="break-all">{s.pending.digest}</code>],
          [t("submission.applied"), t(s.applied ? "submission.appliedYes" : "submission.appliedNo")],
        ]}
      />
      {s.changedSinceSubmit && <Notice tone="warning">{t("submission.why.changed")}</Notice>}
      {!s.changedSinceSubmit && !s.matches && <Notice tone="warning">{t("submission.why.digest")}</Notice>}
      {s.audiencesOutsideBound.length > 0 && <Notice tone="warning">{t("submission.audiences", { audiences: s.audiencesOutsideBound.join(", ") })}</Notice>}

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("submission.diff.title")}</h2>
      <Diff answer={answer} />

      {!mayReview ? (
        <p className="mb-3 mt-4 text-sm text-muted">{t("acts.noPermission")}</p>
      ) : (
        <div className="mb-4 mt-4">
          <h2 className="mb-2 text-lg font-medium">{t("acts.title")}</h2>
          {readOnly && <p className="mb-2 text-sm text-muted">{t("acts.readOnly")}</p>}
          <ul className="space-y-2">
            <li className="flex flex-wrap items-center gap-3">
              <Button disabled={readOnly || block != null} onClick={() => ask("approve")}>
                {t("submission.approve.button")}
              </Button>
              <span className="text-sm text-muted">{block != null ? t(block) : t("submission.approve.hint")}</span>
            </li>
            <li className="flex flex-wrap items-center gap-3">
              <Button variant="danger-outline" disabled={readOnly} onClick={() => ask("reject")}>
                {t("submission.reject.button")}
              </Button>
              <span className="text-sm text-muted">{t("submission.reject.hint")}</span>
            </li>
          </ul>
        </div>
      )}
      <details className="mb-3">
        <summary className="cursor-pointer">{t("submission.candidate")}</summary>
        <pre className="mt-2 whitespace-pre-wrap text-sm">{visibleJson(s.candidate)}</pre>
      </details>
      <ActDialog request={request} onClose={() => setPending(null)} />
    </>
  );
}

function shown(v: unknown): ReactNode {
  if (v == null) return <span className="text-muted">-</span>;
  if (typeof v === "string") return <span className="[overflow-wrap:anywhere]">{visible(v)}</span>;
  return <pre className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{visibleJson(v)}</pre>;
}

type Mark = "removed" | "added";

/**
 * A value the submission removes (live side, red, `-`) or adds (submitted
 * side, green, `+`). The sign and a word for screen readers say it without
 * the colour.
 */
function Marked(props: { mark: Mark; children: ReactNode }) {
  const { t } = useTranslation(NS);
  const removed = props.mark === "removed";
  return (
    <div data-change={props.mark} className={`flex gap-1 ${removed ? "text-danger" : "text-success"}`}>
      <span aria-hidden="true" className="shrink-0 font-mono">
        {removed ? "-" : "+"}
      </span>
      <span className="sr-only">{t(removed ? "submission.diff.removed" : "submission.diff.added")}</span>
      <div className="min-w-0">{props.children}</div>
    </div>
  );
}

/** One side of a changed field: a list entry by entry (what changes marked), any other value marked as a whole. */
function Side(props: { value: unknown; change: ReturnType<typeof fieldChange>; side: "live" | "submitted" }) {
  const mark: Mark = props.side === "live" ? "removed" : "added";
  const c = props.change;
  if (c.kind === "list") {
    const items = props.side === "live" ? c.live : c.submitted;
    const changed = props.side === "live" ? c.removed : c.added;
    if (items.length === 0) return <span className="text-muted">-</span>;
    return (
      <ul>
        {items.map((x, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {changed.includes(x) ? <Marked mark={mark}>{visible(x)}</Marked> : <span className="pl-3">{visible(x)}</span>}
          </li>
        ))}
      </ul>
    );
  }
  if (props.value == null) return <span className="text-muted">-</span>;
  return <Marked mark={mark}>{shown(props.value)}</Marked>;
}

/** The reviewed fields the submission changes: the live value, then the submitted one, what is removed and added marked. */
function Diff(props: { answer: SubmissionAnswer }) {
  const { t } = useTranslation(NS);
  const s = props.answer.submission;
  const rows = s.fields.map((field) => {
    const d = s.diff[field] ?? { from: null, to: null };
    return { field, ...d, change: fieldChange(d.from, d.to) };
  });
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "field", header: t("submission.diff.field"), render: (r) => <FieldName field={r.field} /> },
    { key: "from", header: t("submission.diff.live"), render: (r) => <Side value={r.from} change={r.change} side="live" /> },
    { key: "to", header: t("submission.diff.submitted"), render: (r) => <Side value={r.to} change={r.change} side="submitted" /> },
  ];
  return (
    <>
      <p className="mb-2 text-sm text-muted">{t("submission.diff.legend")}</p>
      <Table columns={columns} rows={rows} rowKey={(r) => r.field} empty={t(s.applied ? "submission.diff.emptyApplied" : "submission.diff.empty")} />
    </>
  );
}

type T = ReturnType<typeof useTranslation>["t"];

function actErrorText(t: T, err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.id) {
      case "stale-resource":
        return t("submission.errors.stale");
      case "submission-changed":
        return t("submission.errors.changed");
      case "submission-gone":
        return t("submission.errors.gone");
      case "no-submission":
        return t("submission.errors.none");
      case "invalid-submission":
        return t("submission.errors.invalid", { message: err.message });
      case "not-home-core":
        return t("submission.errors.notHome");
    }
    if (err.notHere) return t("acts.outOfReach");
  }
  return errorText(t, err, { write: true });
}

/**
 * The submission could not be read: no submission waits, the client is out
 * of reach, no core reached holds the owner's account, or the draft is gone
 * or refused by the rules (then it can still be rejected, with the digest
 * the client row holds).
 */
function ReadRefusal(props: { id: string; error: unknown; mayReview: boolean; onOutcome: (o: Outcome) => void }) {
  const { t } = useTranslation(NS);
  const err = props.error;
  if (err instanceof ApiError) {
    if (err.id === HOME_CORE_UNREACHED) return <Notice tone="warning">{t("submission.read.homeUnreached")}</Notice>;
    if (err.id === HOME_CORE_UNASKED) return <Notice tone="warning">{homeUnaskedText(t, err, { subject: "submission" })}</Notice>;
    if (err.notHere) return <Notice tone="warning">{t("submission.read.none")}</Notice>;
    if (err.id === "submission-gone" || err.id === "invalid-submission") {
      return (
        <>
          <Notice tone="warning">{t(err.id === "submission-gone" ? "submission.read.gone" : "submission.read.invalid", { message: err.message })}</Notice>
          {props.mayReview && <RejectFromRow id={props.id} onOutcome={props.onOutcome} />}
        </>
      );
    }
  }
  return <ErrorNotice error={err} />;
}

/** Reject a submission that cannot be read, with the digest the client row holds (any core). */
function RejectFromRow(props: { id: string; onOutcome: (o: Outcome) => void }) {
  const { t } = useTranslation(NS);
  const { api, core, cores } = usePortal();
  const row = useLoad(() => api.admin<ClientAnswer>(clientRoute(props.id)), [props.id]);
  const [open, setOpen] = useState(false);
  const digest = row.data?.client.pending?.digest;
  if (row.loading || digest == null) return null;
  const request: ActRequest = {
    title: t("submission.reject.title", { name: clientName(row.data?.client.name, props.id) }),
    message: (
      <>
        <p>{t("submission.reject.messageUnread")}</p>
        <p className="mt-2">{t("submission.reject.undo")}</p>
      </>
    ),
    confirmLabel: t("submission.reject.confirm"),
    tone: "danger",
    reason: "required",
    run: async (reason) => {
      try {
        // Decided on the owner's home core (another core answers 421 for an administrator session).
        await onHomeCore(props.id, core, cores, (c) =>
          api.adminOn(c, submissionRoute(props.id, "reject"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ digest, reason }),
          }),
        );
        props.onOutcome({ tone: "success", text: t("submission.done.reject") });
      } catch (err) {
        props.onOutcome({ tone: "danger", text: actErrorText(t, err) });
      }
    },
  };
  return (
    <>
      <Button variant="danger-outline" onClick={() => setOpen(true)}>
        {t("submission.reject.button")}
      </Button>
      <ActDialog request={open ? request : null} onClose={() => setOpen(false)} />
    </>
  );
}
