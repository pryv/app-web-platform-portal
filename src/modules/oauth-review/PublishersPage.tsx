import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, Button, FormField, Notice, Select, Table, TextInput, usePortal, useSelection, type Column } from "../../contract";
import { onHomeCore, publisherKey } from "./homeCore";
import { NS, useLoad, usePublishersReadable } from "./hooks";
import { clientName, errorText, formatTime, ID_CELL, pageNumber } from "./logic";
import { allClientsOf, publishersPageOf } from "./load";
import { ActDialog, ErrorNotice, Fields, LevelBadge, Loading, Pager, type ActRequest } from "./parts";
import { addressable, clientPage, clientRoute, clientsPage, publisherPage, publisherRoute, publishersPage } from "./paths";
import { PUBLISHER_STATUSES, type ClientAnswer, type ClientListItem, type Publisher, type PublisherLogEntry } from "./types";

const PUBLISHER_ID_RE = /^[A-Za-z0-9.~-]{1,64}$/;
const DISPLAY_NAME_MAX = 128;

/** Whether this administrator may decide about publishers on this core (permission held, capability not locked). */
function usePublisherReview(): { may: boolean; readOnly: boolean } {
  const { context } = usePortal();
  return {
    may: context?.permissions.includes("publishers:review") === true,
    readOnly: context?.lockdown.publishers === "readonly",
  };
}

/** App publishers: the list (`oauth-review/publishers`), or one account (`#id=<account id>`, in the URL fragment) with its decisions. */
export default function PublishersPage() {
  const { t } = useTranslation(NS);
  const { context } = usePortal();
  const readable = usePublishersReadable();
  const id = useSelection().get("id");
  let body;
  if (!readable) {
    const hidden = context?.lockdown.publishers === "hidden" || context?.capabilities.includes("publishers") !== true;
    body = <Notice tone="warning">{t(hidden ? "publishers.notOffered" : "publishers.noPermission")}</Notice>;
  } else body = id != null ? <PublisherView userId={id} /> : <PublisherList />;
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("publishers.title")}</h1>
      <p className="mb-4 text-muted">{t("publishers.intro")}</p>
      {body}
    </section>
  );
}

function PublisherList() {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const status = params.get("status") ?? "";
  const page = pageNumber(params.get("page"));
  const list = useLoad(() => publishersPageOf(api, status, page), [status, page]);
  const [open, setOpen] = useState("");
  const columns: Column<Publisher>[] = [
    {
      key: "userId",
      header: t("col.account"),
      render: (p) =>
        addressable(p.userId) ? (
          <Link to={publisherPage(p.userId)} className="text-primary underline">
            <code className={ID_CELL}>{p.userId}</code>
          </Link>
        ) : (
          <code className={ID_CELL}>{p.userId}</code>
        ),
    },
    { key: "status", header: t("col.status"), render: (p) => t(`publisherStatus.${p.status}`, { defaultValue: p.status }) },
    { key: "displayName", header: t("col.displayName"), render: (p) => p.displayName ?? "-" },
    { key: "regions", header: t("col.regions"), render: (p) => (p.regions?.length ? p.regions.join(", ") : t("regions.every")) },
    { key: "updatedAt", header: t("col.updatedAt"), render: (p) => formatTime(p.updatedAt) },
  ];
  const openValid = PUBLISHER_ID_RE.test(open.trim()) && addressable(open.trim());
  return (
    <>
      <div className="mb-3 grid gap-x-4 sm:grid-cols-2">
        <FormField label={t("filters.status")}>
          <Select value={status} onChange={(e) => navigate(publishersPage({ status: e.target.value }))}>
            <option value="">{t("filters.any")}</option>
            {PUBLISHER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`publisherStatus.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (openValid) navigate(publisherPage(open.trim()));
          }}
        >
          <FormField label={t("publishers.open")} hint={t("publishers.openHint")}>
            <TextInput value={open} onChange={(e) => setOpen(e.target.value)} autoComplete="off" />
          </FormField>
          <Button type="submit" variant="secondary" disabled={!openValid}>
            {t("publishers.openSubmit")}
          </Button>
        </form>
      </div>
      {list.error != null && <ErrorNotice error={list.error} />}
      {list.loading && <Loading />}
      {list.data != null && (
        <>
          <Table columns={columns} rows={list.data.rows} rowKey={(p) => p.userId} empty={t("publishers.empty")} />
          <Pager page={page} hasNext={list.data.hasNext} to={(p) => publishersPage({ status, page: p })} />
        </>
      )}
    </>
  );
}

type Outcome = { tone: "success" | "warning" | "danger"; text: string };

function PublisherView(props: { userId: string }) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const review = usePublisherReview();
  const valid = PUBLISHER_ID_RE.test(props.userId) && addressable(props.userId);
  const loaded = useLoad(
    () => (valid ? api.admin<{ publisher: Publisher }>(publisherRoute(props.userId)) : Promise.reject(new ApiError(400, null, t("publishers.badId")))),
    [props.userId],
  );
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const back = (
    <p className="mb-2">
      <Link to={publishersPage()} className="text-primary underline">
        {t("publishers.back")}
      </Link>
    </p>
  );
  if (loaded.loading) return <Loading />;
  const absent = loaded.error instanceof ApiError && loaded.error.notHere;
  if (loaded.error != null && !absent) {
    return (
      <>
        {back}
        <ErrorNotice error={loaded.error} />
      </>
    );
  }
  const publisher = absent ? null : (loaded.data as { publisher: Publisher }).publisher;
  return (
    <>
      {back}
      <h2 className="mb-2 text-xl font-medium">
        <code>{props.userId}</code>
      </h2>
      {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {publisher == null ? (
        <Notice tone="warning">{t("publishers.absent")}</Notice>
      ) : (
        <Fields
          rows={[
            [t("col.status"), t(`publisherStatus.${publisher.status}`, { defaultValue: publisher.status })],
            [t("col.displayName"), publisher.displayName ?? "-"],
            [t("col.regions"), publisher.regions?.length ? publisher.regions.join(", ") : t("regions.every")],
            [t("col.updatedAt"), formatTime(publisher.updatedAt)],
          ]}
        />
      )}
      {review.may ? (
        <Decision
          key={`${publisher?.status ?? "absent"}|${publisher?.updatedAt ?? 0}`}
          userId={props.userId}
          publisher={publisher}
          readOnly={review.readOnly}
          onDone={(o) => {
            setOutcome(o);
            loaded.reload();
          }}
        />
      ) : (
        <p className="mb-3 text-sm text-muted">{t("publishers.noReview")}</p>
      )}
      <PublisherApps userId={props.userId} />
      {publisher != null && <PublisherTrail log={publisher.statusLog ?? []} />}
    </>
  );
}

/** Regions typed as a list: `eu, us`. Empty: none (every region). */
function parseRegions(text: string): string[] {
  return text
    .split(",")
    .map((r) => r.trim())
    .filter((r) => r !== "");
}

/**
 * A decision about a publisher: its status, the name its validated apps show
 * on the consent screen, the regions whose reviewers decide about it. Fields
 * left as they are are not sent (the core keeps them); a cleared field is
 * removed.
 */
function Decision(props: { userId: string; publisher: Publisher | null; readOnly: boolean; onDone: (o: Outcome) => void }) {
  const { t } = useTranslation(NS);
  const { api, core, cores } = usePortal();
  const current = props.publisher;
  const [status, setStatus] = useState<string>(current?.status ?? "validated");
  const [displayName, setDisplayName] = useState(current?.displayName ?? "");
  const [regions, setRegions] = useState((current?.regions ?? []).join(", "));
  const [request, setRequest] = useState<ActRequest | null>(null);

  const nameChanged = displayName.trim() !== (current?.displayName ?? "");
  const regionList = parseRegions(regions);
  const regionsChanged = regionList.join(",") !== (current?.regions ?? []).join(",");
  const nameProblem = displayName.trim().length > DISPLAY_NAME_MAX ? t("decision.nameTooLong", { max: DISPLAY_NAME_MAX }) : null;
  const unchanged = current != null && status === current.status && !nameChanged && !regionsChanged;

  const submit = () => {
    const body: Record<string, unknown> = { status };
    if (nameChanged) body.displayName = displayName.trim() === "" ? null : displayName.trim();
    if (regionsChanged) body.regions = regionList.length === 0 ? null : regionList;
    setRequest({
      title: t("decision.confirmTitle", { account: props.userId }),
      message: (
        <>
          <p>
            {t("decision.confirmStatus", {
              from: current == null ? t("publisherStatus.absent") : t(`publisherStatus.${current.status}`),
              to: t(`publisherStatus.${status}`),
            })}
          </p>
          {nameChanged && <p>{t("decision.confirmName", { name: displayName.trim() === "" ? t("decision.removed") : displayName.trim() })}</p>}
          {regionsChanged && <p>{t("decision.confirmRegions", { regions: regionList.length === 0 ? t("regions.every") : regionList.join(", ") })}</p>}
          <p className="mt-2 text-sm text-muted">{t("decision.effect")}</p>
          <p className="mt-2 text-sm text-muted">{t("decision.publisherSees")}</p>
          {status === "suspended" && <p className="mt-2">{t("decision.undoSuspend")}</p>}
        </>
      ),
      confirmLabel: t("decision.confirm"),
      tone: status === "suspended" ? "danger" : "primary",
      reason: "required",
      run: async (reason) => {
        try {
          // Decided on the publisher account's home core (another core answers 421, having written nothing).
          const { core: decidedOn } = await onHomeCore(publisherKey(props.userId), core, cores, (c) =>
            api.adminOn(c, publisherRoute(props.userId), {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...body, reason }),
            }),
          );
          props.onDone({ tone: "success", text: t("decision.done") + (decidedOn.id !== core?.id ? ` ${t("acts.decidedOn", { core: decidedOn.id })}` : "") });
        } catch (err) {
          props.onDone({ tone: "danger", text: err instanceof ApiError && err.notHere ? t("decision.outOfReach") : errorText(t, err, { write: true }) });
        }
      },
    });
  };

  return (
    <form
      className="mb-4 mt-4 rounded border border-divider p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 className="mb-2 font-medium">{t(current == null ? "decision.firstTitle" : "decision.title")}</h3>
      {current == null && <p className="mb-2 text-sm text-muted">{t("decision.firstHint")}</p>}
      {props.readOnly && <p className="mb-2 text-sm text-muted">{t("acts.readOnly")}</p>}
      <fieldset>
        <FormField label={t("col.status")}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} disabled={props.readOnly}>
            {PUBLISHER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`publisherStatus.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("col.displayName")} hint={t("decision.nameHint")} error={nameProblem}>
          <TextInput value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={DISPLAY_NAME_MAX} autoComplete="off" disabled={props.readOnly} />
        </FormField>
        <FormField label={t("col.regions")} hint={t("decision.regionsHint")}>
          <TextInput value={regions} onChange={(e) => setRegions(e.target.value)} autoComplete="off" disabled={props.readOnly} />
        </FormField>
        <Button type="submit" disabled={props.readOnly || unchanged || nameProblem != null}>
          {t("decision.submit")}
        </Button>
      </fieldset>
      <ActDialog request={request} onClose={() => setRequest(null)} />
    </form>
  );
}

/**
 * The clients this account owns (the core's `owner` filter; read whole and
 * filtered here on an older core), each with a suspend act for a reviewer:
 * suspending only stops a client, any core does it.
 */
function PublisherApps(props: { userId: string }) {
  const { t } = useTranslation(NS);
  const { api, core, context, readOnly } = usePortal();
  const apps = useLoad(() => allClientsOf(api, { owner: props.userId }, core?.id ?? ""), [props.userId]);
  const mayReview = context?.permissions.includes("oauthClients:review") === true && !readOnly;
  const [pending, setPending] = useState<{ from: unknown; request: ActRequest } | null>(null);
  const request = pending != null && pending.from === apps.data ? pending.request : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const suspend = (c: ClientListItem) => {
    const name = clientName(c.name, c.clientId);
    setOutcome(null);
    setPending({
      from: apps.data,
      request: {
        title: t("acts.suspend.title", { name }),
        message: (
          <>
            <p>{t("acts.suspend.message")}</p>
            <p className="mt-2 text-sm text-muted">{t("acts.ownerSees")}</p>
            <p className="mt-2">{t("acts.suspend.undo")}</p>
          </>
        ),
        confirmLabel: t("acts.suspend.confirm"),
        tone: "danger",
        reason: "required",
        run: async (reason) => {
          try {
            const done = await api.admin<ClientAnswer>(clientRoute(c.clientId, "suspend"), {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ reason }),
            });
            setOutcome(done.changed === false ? { tone: "warning", text: t("acts.unchanged") } : { tone: "success", text: t("publishers.suspended", { name }) });
          } catch (err) {
            setOutcome({ tone: "danger", text: err instanceof ApiError && err.notHere ? t("acts.outOfReach") : errorText(t, err, { write: true }) });
          }
          apps.reload();
        },
      },
    });
  };

  return (
    <>
      <h3 className="mb-2 mt-4 font-medium">{t("publishers.apps")}</h3>
      {outcome != null && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {apps.error != null && <ErrorNotice error={apps.error} />}
      {apps.loading && <Loading />}
      {apps.data != null && (
        <>
          {apps.data.truncated && <Notice tone="warning">{t("filters.truncated")}</Notice>}
          <Table
            columns={[
              {
                key: "name",
                header: t("col.name"),
                render: (c) =>
                  addressable(c.clientId) ? (
                    <Link to={clientPage(c.clientId)} className="text-primary underline">
                      {clientName(c.name, c.clientId)}
                    </Link>
                  ) : (
                    clientName(c.name, c.clientId)
                  ),
              },
              { key: "level", header: t("col.level"), render: (c) => <LevelBadge level={c.validation?.level} /> },
              { key: "status", header: t("col.status"), render: (c) => t(`status.${c.status}`, { defaultValue: c.status }) },
              { key: "review", header: t("col.review"), render: (c) => (c.inQueue ? <strong>{t("review.waiting")}</strong> : "-") },
              ...(mayReview
                ? [
                    {
                      key: "acts",
                      header: t("acts.title"),
                      render: (c: ClientListItem) =>
                        c.status === "suspended" || !addressable(c.clientId) ? (
                          "-"
                        ) : (
                          <Button variant="danger-outline" onClick={() => suspend(c)} aria-label={t("publishers.suspendFor", { name: clientName(c.name, c.clientId) })}>
                            {t("publishers.suspend")}
                          </Button>
                        ),
                    },
                  ]
                : []),
            ]}
            rows={apps.data.rows}
            rowKey={(c) => c.clientId}
            empty={t("publishers.appsEmpty")}
          />
          <p className="mt-2 flex flex-wrap gap-4 text-sm">
            <Link to={clientsPage({ view: "all", owner: props.userId })} className="text-primary underline">
              {t("publishers.appsOfOwner")}
            </Link>
            <Link to={clientsPage({ view: "all", origin: "developer" })} className="text-primary underline">
              {t("publishers.allDeveloperApps")}
            </Link>
          </p>
        </>
      )}
      <ActDialog request={request} onClose={() => setPending(null)} />
    </>
  );
}

function PublisherTrail(props: { log: PublisherLogEntry[] }) {
  const { t } = useTranslation(NS);
  const rows = [...props.log].reverse().map((e, i) => ({ ...e, key: String(i) }));
  return (
    <>
      <h3 className="mb-2 mt-4 font-medium">{t("trail.title")}</h3>
      <Table
        columns={[
          { key: "at", header: t("trail.at"), render: (e) => formatTime(e.at) },
          { key: "by", header: t("trail.by"), render: (e) => <code>{e.by}</code> },
          {
            key: "change",
            header: t("trail.change"),
            render: (e) => t("trail.changeTo", { from: t(`publisherStatus.${e.from}`, { defaultValue: e.from }), to: t(`publisherStatus.${e.to}`, { defaultValue: e.to }) }),
          },
          { key: "reason", header: t("trail.note"), render: (e) => e.reason },
        ]}
        rows={rows}
        rowKey={(e) => e.key}
        empty={t("trail.empty")}
      />
    </>
  );
}
