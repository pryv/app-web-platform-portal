import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FormField, Notice, Select, Table, TextInput, usePortal, type Column } from "../../contract";
import { clientName, pageNumber, type LocalFilters } from "./logic";
import { clientsPageOf, publishersPageOf, type ServerFilters } from "./load";
import { NS, useLoad, usePublishersReadable } from "./hooks";
import { ErrorNotice, LevelBadge, Loading, Pager, Tabs } from "./parts";
import { addressable, clientPage, clientsPage, publisherPage, publishersPage, submissionPage } from "./paths";
import { CLIENT_ORIGINS, CLIENT_STATUSES, LEVELS, type ClientListItem, type Publisher } from "./types";

/**
 * The module's home: the review queue (what waits for a decision today) or
 * every client, with filters and pages; the platform's registration policy
 * on top.
 */
export default function ClientsPage() {
  const { t } = useTranslation(NS);
  const [params] = useSearchParams();
  const view = params.get("view") === "all" ? "all" : "queue";
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <Policy />
      <Tabs
        items={[
          { to: clientsPage(), label: t("tabs.queue"), current: view === "queue" },
          { to: clientsPage({ view: "all" }), label: t("tabs.all"), current: view === "all" },
        ]}
      />
      {view === "queue" ? <Queue /> : <AllClients />}
    </section>
  );
}

/** The platform's app-registration policy, as the core publishes it. */
function Policy() {
  const { t } = useTranslation(NS);
  const { developer } = usePortal();
  const mode = developer?.registration ?? "curated";
  return (
    <p className="mb-4 text-muted" data-testid="oauth-review-policy">
      {mode === "delegated"
        ? t("policy.delegated", { who: developer?.whoMayRegister != null ? t(`policy.who.${developer.whoMayRegister}`, { defaultValue: developer.whoMayRegister }) : "-" })
        : t("policy.curated")}
    </p>
  );
}

function useClientColumns(): Column<ClientListItem>[] {
  const { t } = useTranslation(NS);
  return [
    {
      key: "name",
      header: t("col.name"),
      render: (c) =>
        addressable(c.clientId) ? (
          <Link to={clientPage(c.clientId)} className="text-primary underline">
            {clientName(c.name, c.clientId)}
          </Link>
        ) : (
          <span title={t("client.notAddressable")}>{clientName(c.name, c.clientId)}</span>
        ),
    },
    { key: "clientId", header: t("col.clientId"), render: (c) => <code className="break-all">{c.clientId}</code> },
    { key: "origin", header: t("col.origin"), render: (c) => t(`origin.${c.origin}`, { defaultValue: c.origin }) },
    { key: "owner", header: t("col.owner"), render: (c) => (c.owner?.userId != null ? <code>{c.owner.userId}</code> : "-") },
    { key: "level", header: t("col.level"), render: (c) => <LevelBadge level={c.validation?.level} /> },
    { key: "status", header: t("col.status"), render: (c) => t(`status.${c.status}`, { defaultValue: c.status }) },
    { key: "regions", header: t("col.regions"), render: (c) => (c.regions?.length ? c.regions.join(", ") : t("regions.none")) },
    {
      key: "review",
      header: t("col.review"),
      render: (c) =>
        c.pending != null && addressable(c.clientId) ? (
          <Link to={submissionPage(c.clientId)} className="font-medium text-primary underline">
            {t("review.submission")}
          </Link>
        ) : c.inQueue ? (
          <strong>{t("review.waiting")}</strong>
        ) : c.reviewStands ? (
          t("review.stands")
        ) : (
          "-"
        ),
    },
  ];
}

/** What needs a decision today: clients waiting for a reviewer, publishers whose request is pending. */
function Queue() {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const [params] = useSearchParams();
  const page = pageNumber(params.get("page"));
  const columns = useClientColumns();
  const clients = useLoad(() => clientsPageOf(api, { queue: true }, { level: "", region: "" }, page), [page]);
  const publishersReadable = usePublishersReadable();
  return (
    <>
      <h2 className="mb-2 text-lg font-medium">{t("queue.clients")}</h2>
      <p className="mb-2 text-sm text-muted">{t("queue.clientsHint")}</p>
      {clients.error != null && <ErrorNotice error={clients.error} />}
      {clients.loading && <Loading />}
      {clients.data != null && (
        <>
          <Table columns={columns} rows={clients.data.rows} rowKey={(c) => c.clientId} empty={t("queue.clientsEmpty")} />
          <Pager page={page} hasNext={clients.data.hasNext} to={(p) => clientsPage({ page: p })} />
        </>
      )}
      {publishersReadable && <PendingPublishers />}
    </>
  );
}

function PendingPublishers() {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const pending = useLoad(() => publishersPageOf(api, "pending", 1), []);
  const columns: Column<Publisher>[] = [
    {
      key: "userId",
      header: t("col.account"),
      render: (p) => (
        <Link to={publisherPage(p.userId)} className="text-primary underline">
          <code>{p.userId}</code>
        </Link>
      ),
    },
    { key: "displayName", header: t("col.displayName"), render: (p) => p.displayName ?? "-" },
    { key: "regions", header: t("col.regions"), render: (p) => (p.regions?.length ? p.regions.join(", ") : t("regions.every")) },
  ];
  return (
    <>
      <h2 className="mb-2 mt-6 text-lg font-medium">{t("queue.publishers")}</h2>
      {pending.error != null && <ErrorNotice error={pending.error} />}
      {pending.loading && <Loading />}
      {pending.data != null && (
        <>
          <Table columns={columns} rows={pending.data.rows} rowKey={(p) => p.userId} empty={t("queue.publishersEmpty")} />
          {pending.data.hasNext && (
            <p className="mt-2">
              <Link to={publishersPage({ status: "pending" })}className="text-primary underline">
                {t("queue.morePublishers")}
              </Link>
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Every client the administrator's grants reach, filtered and paged. */
function AllClients() {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const page = pageNumber(params.get("page"));
  const server: ServerFilters = { origin: params.get("origin") ?? "", status: params.get("status") ?? "" };
  const local: LocalFilters = { level: params.get("level") ?? "", region: params.get("region") ?? "" };
  const columns = useClientColumns();
  const list = useLoad(() => clientsPageOf(api, server, local, page), [server, local, page]);
  const set = (key: string, value: string) => {
    const next = { view: "all", origin: server.origin, status: server.status, level: local.level, region: local.region, [key]: value };
    navigate(clientsPage(next));
  };
  return (
    <>
      <form className="mb-3 grid gap-x-4 sm:grid-cols-4" onSubmit={(e) => e.preventDefault()} aria-label={t("filters.label")}>
        <FormField label={t("filters.level")}>
          <Select value={local.level} onChange={(e) => set("level", e.target.value)}>
            <option value="">{t("filters.any")}</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`level.${l}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("filters.status")}>
          <Select value={server.status} onChange={(e) => set("status", e.target.value)}>
            <option value="">{t("filters.any")}</option>
            {CLIENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("filters.origin")}>
          <Select value={server.origin} onChange={(e) => set("origin", e.target.value)}>
            <option value="">{t("filters.any")}</option>
            {CLIENT_ORIGINS.map((o) => (
              <option key={o} value={o}>
                {t(`origin.${o}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("filters.region")} hint={t("filters.regionHint")}>
          <TextInput
            defaultValue={local.region}
            key={local.region}
            onBlur={(e) => e.target.value !== local.region && set("region", e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") set("region", (e.target as HTMLInputElement).value.trim());
            }}
          />
        </FormField>
      </form>
      {list.error != null && <ErrorNotice error={list.error} />}
      {list.loading && <Loading />}
      {list.data != null && (
        <>
          {list.data.truncated && <Notice tone="warning">{t("filters.truncated")}</Notice>}
          <Table columns={columns} rows={list.data.rows} rowKey={(c) => c.clientId} empty={t("list.empty")} />
          <Pager page={page} hasNext={list.data.hasNext} to={(p) => clientsPage({ view: "all", origin: server.origin, status: server.status, ...local, page: p })} />
        </>
      )}
    </>
  );
}
