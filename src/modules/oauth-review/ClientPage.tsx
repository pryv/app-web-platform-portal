import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, Notice, Table, usePortal, useSelection, type Column } from "../../contract";
import { NS, useLoad, usePublishersReadable } from "./hooks";
import { onHomeCore } from "./homeCore";
import { actStates, clientName, errorText, formatTime, holdsChanges, unapprovedChanges, visible, visibleJson, type ActId } from "./logic";
import { ActDialog, ErrorNotice, FieldName, Fields, LevelBadge, Loading, RowUrl, type ActRequest } from "./parts";
import { addressable, clientRoute, clientsPage, publisherPage, submissionPage } from "./paths";
import type { ClientAnswer, ClientLogEntry, ClientRowView } from "./types";

/** Fields shown in the summary (the others are listed under "Registration"). */
const SUMMARY_FIELDS = new Set(["clientId", "metadataUrl", "kind", "origin", "owner", "name", "clientName", "status", "regions", "statusLog", "validation", "pending", "updatedAt"]);

/** One client: what it is, who vouches for it now, its review digest and trail, and the review acts. */
export default function ClientPage() {
  const { t } = useTranslation(NS);
  const id = useSelection().get("id") ?? "";
  return (
    <section>
      <p className="mb-2">
        <Link to={clientsPage()} className="text-primary underline">
          {t("client.back")}
        </Link>
      </p>
      {id === "" ? (
        <Notice tone="warning">{t("client.noId")}</Notice>
      ) : !addressable(id) ? (
        <Notice tone="warning">{t("client.notAddressable")}</Notice>
      ) : (
        <ClientView id={id} />
      )}
    </section>
  );
}

type Outcome = { tone: "success" | "warning" | "danger"; text: string };

function ClientView(props: { id: string }) {
  const { t } = useTranslation(NS);
  const { api, core, cores, context, readOnly } = usePortal();
  const loaded = useLoad(() => api.admin<ClientAnswer>(clientRoute(props.id)), [props.id]);
  // A pending act belongs to the answer it was asked from: a core switch or a
  // new read of the row drops it (its digest and closure are of that answer).
  const [pending, setPending] = useState<{ from: unknown; request: ActRequest } | null>(null);
  const request = pending != null && pending.from === loaded.data ? pending.request : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const publishersReadable = usePublishersReadable();
  const mayReview = context?.permissions.includes("oauthClients:review") === true;

  if (loaded.loading) return <Loading />;
  if (loaded.error != null) {
    return (
      <>
        {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
        {loaded.error instanceof ApiError && loaded.error.notHere ? <Notice tone="warning">{t("client.notFound")}</Notice> : <ErrorNotice error={loaded.error} />}
      </>
    );
  }
  const answer = loaded.data as ClientAnswer;
  const row = answer.client;
  const states = actStates(answer);
  // The digest of the row this page shows: what the reviewer approves.
  const seenDigest = answer.digest;

  async function act(id: ActId, reason: string | null) {
    const body: Record<string, unknown> = id === "approve" ? { digest: seenDigest } : {};
    if (reason != null) body.reason = reason;
    const path = clientRoute(props.id, id);
    const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    try {
      // Suspending only stops a client: any core does it. The other acts are decided on the owner's home core
      // (another core answers 421, having written nothing): the home-core search sends them there.
      const { core: decidedOn, value: done } =
        id === "suspend"
          ? { core, value: await api.admin<ClientAnswer>(path, init) }
          : await onHomeCore(props.id, core, cores, (c) => api.adminOn<ClientAnswer>(c, path, init));
      const elsewhere = decidedOn != null && decidedOn.id !== core?.id ? ` ${t("acts.decidedOn", { core: decidedOn.id })}` : "";
      setOutcome(done.changed === false ? { tone: "warning", text: t("acts.unchanged") + elsewhere } : { tone: "success", text: t(`acts.done.${id}`) + elsewhere });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setOutcome({ tone: "warning", text: t("acts.stale") });
      else if (err instanceof ApiError && err.notHere) setOutcome({ tone: "danger", text: t("acts.outOfReach") });
      else setOutcome({ tone: "danger", text: errorText(t, err, { write: true }) });
    }
    // Read the client again: after a refusal too (the row may have changed).
    loaded.reload();
  }

  const ask = (id: ActId) => {
    setOutcome(null);
    setPending({ from: loaded.data, request: actRequest(t, id, answer, (reason) => act(id, reason)) });
  };

  const held = unapprovedChanges(row);
  // A reviewed client queued only for its developer's submission: what waits is the submission, not the client.
  const onlySubmissionWaits = row.pending != null && answer.reviewStands && !holdsChanges(row);
  const ownerId = row.owner?.userId;
  return (
    <>
      <h1 className="mb-1 text-2xl font-medium">{clientName(row.name ?? row.clientName, row.clientId)}</h1>
      <p className="mb-4 text-muted">
        <code className="break-all">{visible(row.clientId)}</code>
      </p>
      {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {answer.inQueue && !onlySubmissionWaits && <Notice tone="warning">{t("client.inQueue")}</Notice>}
      {row.pending != null && (
        <Notice tone="warning">
          {t("client.submission", { when: formatTime(row.pending.submittedAt) })}{" "}
          <Link to={submissionPage(row.clientId)} className="text-primary underline">
            {t("client.openSubmission")}
          </Link>
        </Notice>
      )}
      <Fields
        rows={[
          [t("col.origin"), t(`origin.${row.origin ?? "operator"}`, { defaultValue: row.origin })],
          ...(typeof row.metadataUrl === "string" ? ([[t("client.metadataUrl"), <RowUrl key="metadataUrl" url={row.metadataUrl} />]] as Array<[string, ReactNode]>) : []),
          [t("col.kind"), row.kind ?? "-"],
          [
            t("col.owner"),
            ownerId == null ? "-" : publishersReadable ? (
              <Link to={publisherPage(ownerId)} className="text-primary underline">
                <code>{ownerId}</code>
              </Link>
            ) : (
              <code>{ownerId}</code>
            ),
          ],
          [t("col.status"), t(`status.${row.status ?? "active"}`, { defaultValue: row.status })],
          [t("col.regions"), row.regions?.length ? row.regions.join(", ") : t("regions.none")],
          [t("col.updatedAt"), formatTime(row.updatedAt)],
        ]}
      />
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("client.validation")}</h2>
      <Fields
        rows={[
          [t("col.level"), <LevelBadge key="level" level={answer.validation?.level} />],
          [
            t("client.publisher"),
            answer.validation?.publisher == null
              ? "-"
              : `${answer.validation.publisher.name ?? t("client.publisherUnnamed")} (${t(answer.validation.publisher.validated ? "client.publisherValidated" : "client.publisherNotValidated")})`,
          ],
          [t("client.validatedAt"), formatTime(answer.validation?.validatedAt)],
          [t("client.reviewStands"), t(answer.reviewStands ? "yes" : "no")],
          [t("client.digest"), answer.digest != null ? <code key="digest">{answer.digest}</code> : "-"],
        ]}
      />
      {held != null && (
        <Notice tone="warning">
          {t("client.heldChanges", { fields: held.length > 0 ? held.join(", ") : t("client.heldChangesUnknown") })}
        </Notice>
      )}
      <Acts states={states} mayReview={mayReview} readOnly={readOnly} onAct={ask} />
      <Registration row={row} />
      <Trail log={row.statusLog ?? []} />
      <ActDialog request={request} onClose={() => setPending(null)} />
    </>
  );
}

function actRequest(t: (key: string, opts?: Record<string, unknown>) => string, id: ActId, answer: ClientAnswer, run: (reason: string | null) => Promise<void>): ActRequest {
  const name = clientName(answer.client.name ?? answer.client.clientName, answer.client.clientId);
  const ownerTrail = answer.client.origin === "developer" && answer.client.owner != null ? <p className="mt-2 text-sm text-muted">{t("acts.ownerSees")}</p> : null;
  // The standard undo line, when there is one, ends the message.
  const message = (text: string, extra?: ReactNode, undo?: string) => (
    <>
      <p>{text}</p>
      {extra}
      {ownerTrail}
      {undo != null && <p className="mt-2">{undo}</p>}
    </>
  );
  switch (id) {
    case "approve": {
      const held = holdsChanges(answer.client);
      return {
        title: t("acts.approve.title", { name }),
        message: message(
          t(held ? "acts.approve.messageHeld" : "acts.approve.message"),
          <p className="mt-2 text-sm">
            {t("acts.approve.digest")} <code className="break-all">{answer.digest}</code>
          </p>,
        ),
        confirmLabel: t("acts.approve.confirm"),
        reason: "optional",
        run,
      };
    }
    case "unvalidate":
      return {
        title: t("acts.unvalidate.title", { name }),
        message: message(t("acts.unvalidate.message"), null, t("acts.unvalidate.undo")),
        confirmLabel: t("acts.unvalidate.confirm"),
        tone: "danger",
        reason: "required",
        run,
      };
    case "suspend":
      return {
        title: t("acts.suspend.title", { name }),
        message: message(t("acts.suspend.message"), null, t("acts.suspend.undo")),
        confirmLabel: t("acts.suspend.confirm"),
        tone: "danger",
        reason: "required",
        run,
      };
    case "resume":
      return { title: t("acts.resume.title", { name }), message: message(t("acts.resume.message")), confirmLabel: t("acts.resume.confirm"), reason: "optional", run };
  }
}

function Acts(props: { states: ReturnType<typeof actStates>; mayReview: boolean; readOnly: boolean; onAct: (id: ActId) => void }) {
  const { t } = useTranslation(NS);
  const ids: ActId[] = ["approve", "unvalidate", "suspend", "resume"];
  if (!props.mayReview) return <p className="mb-3 text-sm text-muted">{t("acts.noPermission")}</p>;
  return (
    <div className="mb-4">
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("acts.title")}</h2>
      {props.readOnly && <p className="mb-2 text-sm text-muted">{t("acts.readOnly")}</p>}
      <ul className="space-y-2">
        {ids.map((id) => {
          const state = props.states[id];
          return (
            <li key={id} className="flex flex-wrap items-center gap-3">
              <Button
                variant={id === "suspend" || id === "unvalidate" ? "danger-outline" : id === "approve" ? "primary" : "secondary"}
                disabled={props.readOnly || !state.available}
                onClick={() => props.onAct(id)}
              >
                {t(`acts.${id}.button`)}
              </Button>
              <span className="text-sm text-muted">{state.available ? t(`acts.${id}.hint`) : t(state.why)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The registration fields not in the summary, as the core answers them (secret hashes said `(set)`). */
function Registration(props: { row: ClientRowView }) {
  const { t } = useTranslation(NS);
  const rows = Object.entries(props.row).filter(([k]) => !SUMMARY_FIELDS.has(k));
  if (rows.length === 0) return null;
  return (
    <>
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("client.registration")}</h2>
      <p className="mb-2 text-sm text-muted">{t("client.registrationHint")}</p>
      <Fields
        rows={rows.map(([k, v]) => [
          <FieldName key={k} field={k} />,
          typeof v === "string" ? visible(v) : <pre className="whitespace-pre-wrap text-sm">{visibleJson(v)}</pre>,
        ])}
      />
    </>
  );
}

function Trail(props: { log: ClientLogEntry[] }) {
  const { t } = useTranslation(NS);
  const rows = [...props.log].reverse().map((e, i) => ({ ...e, key: String(i) }));
  const columns: Column<ClientLogEntry & { key: string }>[] = [
    { key: "at", header: t("trail.at"), render: (e) => formatTime(e.at) },
    { key: "by", header: t("trail.by"), render: (e) => <code>{e.by}</code> },
    { key: "act", header: t("trail.act"), render: (e) => t(`trail.acts.${e.reason}`, { defaultValue: e.reason }) },
    { key: "change", header: t("trail.change"), render: (e) => (e.from === e.to ? e.to : t("trail.changeTo", { from: e.from, to: e.to })) },
    {
      key: "note",
      header: t("trail.note"),
      render: (e) => [e.note, e.fields?.length ? t("trail.fields", { fields: e.fields.join(", ") }) : null].filter(Boolean).join(" ") || "-",
    },
  ];
  return (
    <>
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("trail.title")}</h2>
      <Table columns={columns} rows={rows} rowKey={(e) => e.key} empty={t("trail.empty")} />
    </>
  );
}
