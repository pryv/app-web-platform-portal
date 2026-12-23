import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, Checkbox, FanOut, FormField, Notice, Select, Table, TextInput, useFanOut, usePortal, type CoreRef } from "../../contract";
import { PAGE_SIZE, accountPage, coreAt, storageParts, type UserList, type UserRow } from "./api";

/**
 * Accounts, one section per selected core (each core lists its own accounts:
 * `GET /system/admin/users` with `limit`, `skip` and a username prefix), a
 * page size, every account of a single selected core at once, the columns
 * chosen among the fields the answers carry, and a link to each account's
 * page. Each core pages on its own.
 */
export default function UsersPage() {
  const { t } = useTranslation("users");
  const { api, cores } = usePortal();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  // The first account shown, per core id (absent: the first page).
  const [skips, setSkips] = useState<Record<string, number>>({});
  const skipOf = (id: string) => skips[id] ?? 0;
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  // Core ids left out of the search (none: every core).
  const [excluded, setExcluded] = useState<string[]>([]);
  // Every account of the one selected core, in as many pages as it takes.
  const [listAll, setListAll] = useState(false);
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const selected = cores.filter((c) => !excluded.includes(c.id)).map((c) => c.id);
  const single = selected.length === 1;
  const all = listAll && single;
  const { results, reload } = useFanOut(
    (core) => {
      if (all) return listAllOf(core, search);
      const query = new URLSearchParams({ limit: String(pageSize), skip: String(skipOf(core.id)) });
      if (search !== "") query.set("search", search);
      return api.adminOn<UserList>(core, `admin/users?${query.toString()}`);
    },
    [search, skips, pageSize, all],
    selected,
  );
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
    setSkips({});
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
    // A field with parts (`storageUsed`: `dbDocuments`, `attachedFiles`): `part: value`, one after the other, labelled.
    if (!Array.isArray(value)) return storageParts(value).map((p) => `${p.part == null ? p.name : t(`storage.${p.part}`)}: ${p.text}`).join(", ");
    return JSON.stringify(value);
  }

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 max-w-prose text-muted">{t("intro")}</p>
      <form
        role="search"
        className="mb-4 rounded border border-divider bg-card p-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setSearch(draft.trim().toLowerCase());
          setSkips({});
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
                  setSkips({});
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
            <Checkbox key={c.id} className="text-sm" label={c.id} checked={!excluded.includes(c.id)} onChange={(e) => toggleCore(c.id, e.target.checked)} />
          ))}
        </fieldset>
      </form>
      <details className="mb-4">
        <summary className="cursor-pointer text-sm font-medium">{t("columns.title")}</summary>
        <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <legend className="sr-only">{t("columns.title")}</legend>
          {available.map((key) => (
            <Checkbox
              key={key}
              className="text-sm"
              label={header(key)}
              checked={key === "username" || columns.includes(key)}
              disabled={key === "username"}
              onChange={(e) => setColumns((prev) => (e.target.checked ? [...prev, key] : prev.filter((k) => k !== key)))}
            />
          ))}
        </fieldset>
      </details>
      {selected.length === 0 && <Notice tone="warning">{t("search.noCore")}</Notice>}
      <FanOut results={results} onRetry={reload}>
        {(data, core) => {
          const skip = skipOf(core.id);
          // An empty answer is said once, in one line.
          if (data.users.length === 0 && skip === 0) {
            return <p className="text-muted">{search !== "" ? t("list.noneMatch", { prefix: search }) : t("list.none")}</p>;
          }
          const paged = !all && (skip > 0 || data.total > skip + pageSize);
          const go = (to: number) => setSkips((prev) => ({ ...prev, [core.id]: Math.max(0, to) }));
          return (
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
              {paged && (
                <div className="mt-2 flex gap-2">
                  <Button variant="secondary" disabled={skip === 0} onClick={() => go(skip - pageSize)} aria-label={t("list.previousOf", { core: core.id })}>
                    {t("list.previous")}
                  </Button>
                  <Button variant="secondary" disabled={data.total <= skip + pageSize} onClick={() => go(skip + pageSize)} aria-label={t("list.nextOf", { core: core.id })}>
                    {t("list.next")}
                  </Button>
                </div>
              )}
            </>
          );
        }}
      </FanOut>
    </section>
  );
}

/** The fields the core's list is known to carry, in this order; any other field it sends is offered after them. */
const KNOWN_COLUMNS = ["username", "email", "language", "id", "core"];
const DEFAULT_COLUMNS = ["username", "email", "language"];
const PAGE_SIZES = [25, 50, 100, 250, 500, 1000];
/** The largest `limit` a core accepts. */
const MAX_PAGE_SIZE = 1000;
