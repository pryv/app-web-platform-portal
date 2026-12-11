import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ApiError,
  Button,
  FanOut,
  FormField,
  Notice,
  Select,
  Table,
  TextArea,
  TextInput,
  useConfirm,
  useFanOut,
  usePortal,
  type CoreRef,
} from "../../contract";
import { PAGE_SIZE, accountPage, coreAt, homeCoreUrlOf, isRedirect, isUnknownExtId, type UserList, type UserRow } from "./api";

/**
 * Accounts, one section per selected core (each core lists its own accounts:
 * `GET /system/admin/users` with `limit`, `skip` and a username prefix), a
 * page size, every account of a single selected core at once, the columns
 * chosen among the fields the answers carry, a link to each account's page,
 * and the release of an external id.
 */
export default function UsersPage() {
  const { t } = useTranslation("users");
  const { api, cores } = usePortal();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  // Core ids left out of the search (none: every core).
  const [excluded, setExcluded] = useState<string[]>([]);
  // Every account of the one selected core, in as many pages as it takes.
  const [listAll, setListAll] = useState(false);
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const selected = cores.filter((c) => !excluded.includes(c.id)).map((c) => c.id);
  const single = selected.length === 1;
  const all = listAll && single;
  const { results } = useFanOut(
    (core) => {
      if (all) return listAllOf(core, search);
      const query = new URLSearchParams({ limit: String(pageSize), skip: String(skip) });
      if (search !== "") query.set("search", search);
      return api.adminOn<UserList>(core, `admin/users?${query.toString()}`);
    },
    [search, skip, pageSize, all],
    selected,
  );
  const more = !all && results.some((r) => r.status === "ok" && r.data.total > skip + pageSize);
  // Every field the answers carry, the known ones first.
  const available = [...new Set([...KNOWN_COLUMNS, ...results.flatMap((r) => (r.status === "ok" ? r.data.users.flatMap((u) => Object.keys(u)) : []))])];

  async function listAllOf(core: CoreRef, prefix: string): Promise<UserList> {
    const users: UserRow[] = [];
    let total = 0;
    do {
      const query = new URLSearchParams({ limit: String(MAX_PAGE_SIZE), skip: String(users.length) });
      if (prefix !== "") query.set("search", prefix);
      const page = await api.adminOn<UserList>(core, `admin/users?${query.toString()}`);
      total = page.total;
      users.push(...page.users);
      if (page.users.length === 0) break;
    } while (users.length < total);
    return { users, total };
  }

  function toggleCore(id: string, on: boolean) {
    setExcluded((prev) => (on ? prev.filter((x) => x !== id) : [...prev, id]));
    setSkip(0);
    setListAll(false);
  }

  const header = (key: string): string => t(`col.${key}`, { defaultValue: key });

  function cell(u: UserRow, key: string, coreId: string): ReactNode {
    if (key === "username") {
      return (
        <Link className="text-primary underline" to={accountPage(coreId, u.username)}>
          {u.username}
        </Link>
      );
    }
    const value = (u as unknown as Record<string, unknown>)[key];
    if (key === "core" && typeof value === "string") return coreAt(cores, value)?.id ?? value;
    if (value == null) return "";
    if (typeof value !== "object") return String(value);
    // A field with parts (`storageUsed`: `dbDocuments`, `attachedFiles`): `part: value`, one after the other.
    if (!Array.isArray(value)) return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(", ");
    return JSON.stringify(value);
  }

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro")}</p>
      <form
        role="search"
        className="mb-4 rounded border border-divider bg-card p-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setSearch(draft.trim().toLowerCase());
          setSkip(0);
          setListAll(false);
        }}
      >
        <div className="flex flex-wrap items-end gap-2">
          <div className="grow">
            <FormField label={t("search.label")} hint={t("search.hint")}>
              <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" maxLength={100} />
            </FormField>
          </div>
          <div className="w-36">
            <FormField label={t("search.pageSize")}>
              <Select
                value={String(pageSize)}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setSkip(0);
                  setListAll(false);
                }}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <Button type="submit" className="mb-3">
            {t("search.submit")}
          </Button>
          {single && (
            <Button type="button" variant="secondary" className="mb-3" disabled={all} onClick={() => setListAll(true)}>
              {t("search.listAll")}
            </Button>
          )}
        </div>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
          <legend className="mb-1 text-sm font-medium">{t("search.cores")}</legend>
          {cores.map((c) => (
            <label key={c.id} className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={!excluded.includes(c.id)} onChange={(e) => toggleCore(c.id, e.target.checked)} />
              {c.id}
            </label>
          ))}
        </fieldset>
      </form>
      <details className="mb-4">
        <summary className="cursor-pointer text-sm font-medium">{t("columns.title")}</summary>
        <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <legend className="sr-only">{t("columns.title")}</legend>
          {available.map((key) => (
            <label key={key} className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                checked={key === "username" || columns.includes(key)}
                disabled={key === "username"}
                onChange={(e) => setColumns((prev) => (e.target.checked ? [...prev, key] : prev.filter((k) => k !== key)))}
              />
              {header(key)}
            </label>
          ))}
        </fieldset>
      </details>
      {selected.length === 0 && <Notice tone="warning">{t("search.noCore")}</Notice>}
      <FanOut results={results}>
        {(data, core) => (
          <>
            <Table<UserRow>
              rows={data.users}
              rowKey={(u) => u.id}
              empty={t("list.empty")}
              columns={available
                .filter((key) => key === "username" || columns.includes(key))
                .map((key) => ({ key, header: header(key), render: (u: UserRow) => cell(u, key, core.id) }))}
            />
            <p className="mt-2 text-sm text-muted">
              {all
                ? t("list.all", { total: data.total })
                : data.users.length === 0
                  ? t("list.count", { total: data.total })
                  : t("list.range", { from: skip + 1, to: skip + data.users.length, total: data.total })}
            </p>
          </>
        )}
      </FanOut>
      {!all && selected.length > 0 && (
        <div className="mb-6 flex gap-2">
          <Button variant="secondary" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - pageSize))}>
            {t("list.previous")}
          </Button>
          <Button variant="secondary" disabled={!more} onClick={() => setSkip(skip + pageSize)}>
            {t("list.next")}
          </Button>
        </div>
      )}
      <ExtIdRelease />
    </section>
  );
}

/** The fields the core's list is known to carry, in this order; any other field it sends is offered after them. */
const KNOWN_COLUMNS = ["username", "email", "language", "id", "core"];
const DEFAULT_COLUMNS = ["username", "email", "language"];
const PAGE_SIZES = [25, 50, 100, 250, 500, 1000];
/** The largest `limit` a core accepts. */
const MAX_PAGE_SIZE = 1000;

/**
 * Release an external id the wrong account claimed (`POST
 * /system/admin/ext-id/release`). The id is named by its blinded value; a
 * core that does not hold it answers a 400 naming the core that does (an
 * older release: a redirect, not readable from the browser), so the release
 * is sent to the current core first, then to the next listed cores until one
 * answers.
 */
function ExtIdRelease() {
  const { t } = useTranslation("users");
  const { api, core, cores, context } = usePortal();
  const [namespace, setNamespace] = useState("");
  const [blindedValue, setBlindedValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dialog, confirm] = useConfirm();
  if (context == null || !context.capabilities.includes("extId") || !context.permissions.includes("extId:release")) return null;
  const locked = context.lockdown.extId === "readonly";

  async function release(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const ok = await confirm({
      title: t("extId.confirmTitle"),
      message: t("extId.confirmMessage", { namespace: namespace.trim() }),
      confirmLabel: t("extId.submit"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    const order: CoreRef[] = [...(core != null ? [core] : []), ...cores.filter((c) => c.id !== core?.id && c.joined !== false)];
    const body = JSON.stringify({ namespace: namespace.trim(), blindedValue: blindedValue.trim(), reason: reason.trim() });
    // Cores whose admin gate refused this administrator (a grant made on that core is needed there).
    const gated: string[] = [];
    try {
      for (const target of order) {
        try {
          const answer = await api.adminOn<{ released: boolean; notified: "mail" | "audit-only" }>(target, "admin/ext-id/release", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
            redirect: "manual",
          });
          setNotice({ tone: "success", text: t(answer.notified === "mail" ? "extId.doneMail" : "extId.doneAudit", { core: target.id }) });
          return;
        } catch (err) {
          // Another core holds it: a redirect (older release) or a 400 naming that core; the next cores are asked.
          if (isRedirect(err) || homeCoreUrlOf(err) != null) continue;
          // The lookup is platform-wide: one core saying "unknown" is the answer.
          if (isUnknownExtId(err)) {
            setNotice({ tone: "danger", text: t("extId.notHeld", { core: target.id }) });
            return;
          }
          // Any other 404 is the admin gate of that core: try the next one.
          if (err instanceof ApiError && err.notHere) {
            gated.push(target.id);
            continue;
          }
          setNotice({ tone: "danger", text: err instanceof Error ? err.message : String(err) });
          return;
        }
      }
      setNotice({ tone: "danger", text: gated.length > 0 ? t("extId.needsLocalGrant", { cores: gated.join(", ") }) : t("extId.unreachable") });
    } finally {
      setBusy(false);
    }
  }

  const ready = namespace.trim() !== "" && blindedValue.trim() !== "" && reason.trim() !== "";
  return (
    <form onSubmit={release} className="rounded border border-divider bg-card p-4" aria-labelledby="users-ext-id">
      {dialog}
      <h2 id="users-ext-id" className="mb-2 text-lg font-medium">
        {t("extId.title")}
      </h2>
      <p className="mb-3 text-muted">{t("extId.intro")}</p>
      {locked && <Notice tone="warning">{t("readOnly")}</Notice>}
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <FormField label={t("extId.namespace")}>
        <TextInput value={namespace} onChange={(e) => setNamespace(e.target.value)} autoComplete="off" disabled={locked} />
      </FormField>
      <FormField label={t("extId.blindedValue")} hint={t("extId.blindedHint")}>
        <TextInput value={blindedValue} onChange={(e) => setBlindedValue(e.target.value)} autoComplete="off" disabled={locked} />
      </FormField>
      <FormField label={t("extId.reason")} hint={t("extId.reasonHint")}>
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} disabled={locked} />
      </FormField>
      <Button type="submit" variant="danger" disabled={busy || locked || !ready}>
        {t("extId.submit")}
      </Button>
    </form>
  );
}
