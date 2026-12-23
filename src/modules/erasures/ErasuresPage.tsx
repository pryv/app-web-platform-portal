import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, FanOut, FormField, Notice, Select, Table, TextInput, Time, useFanOut, usePortal, type CoreRef } from "../../contract";
import { PAGE_SIZE, samePage, short, type ErasureEntry, type ErasureLookup, type ErasurePage } from "./api";

/** The text of a failed call: a network failure is not a refusal. */
function failure(err: unknown, t: (k: string, o?: Record<string, unknown>) => string, core: string): string {
  if (err instanceof ApiError && err.status === 0 && err.id === "unreachable") return t("unreachable", { core });
  if (err instanceof ApiError && err.notHere) return t("notHere");
  return err instanceof Error ? err.message : String(err);
}

function ErasureTable(props: { rows: readonly ErasureEntry[] }) {
  const { t } = useTranslation("erasures");
  return (
    <Table<ErasureEntry>
      rows={props.rows}
      rowKey={(e) => `${e.userIdHash}:${e.deletedAt}`}
      empty={t("empty")}
      columns={[
        { key: "deletedAt", header: t("col.deletedAt"), render: (e) => <Time ms={e.deletedAt} /> },
        { key: "trigger", header: t("col.trigger") },
        { key: "coreId", header: t("col.core"), render: (e) => e.coreId ?? "-" },
        { key: "auditMode", header: t("col.auditMode"), render: (e) => t(`auditMode.${e.auditMode}`) },
        { key: "steps", header: t("col.steps"), render: (e) => String(e.stepsCompleted.length) },
        { key: "restoredAt", header: t("col.restored"), render: (e) => <Time ms={e.restoredAt} /> },
        { key: "userIdHash", header: t("col.account"), render: (e) => <span title={e.userIdHash}>{short(e.userIdHash)}</span> },
      ]}
    />
  );
}

/** A core's records: its first page, then the next ones on request. */
function CorePages(props: { core: CoreRef; first: ErasurePage; since: number | null }) {
  const { t } = useTranslation("erasures");
  const { api } = usePortal();
  const [rows, setRows] = useState<ErasureEntry[]>(props.first.erasures);
  const [next, setNext] = useState<string | null>(props.first.next);
  const [error, setError] = useState<string | null>(null);
  async function more() {
    if (next == null) return;
    setError(null);
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), after: next });
    if (props.since != null) query.set("since", String(props.since));
    try {
      const page = await api.adminOn<ErasurePage>(props.core, `admin/erasures?${query.toString()}`);
      setRows((r) => [...r, ...page.erasures]);
      setNext(page.next);
    } catch (err) {
      setError(failure(err, t, props.core.id));
    }
  }
  return (
    <>
      <ErasureTable rows={rows} />
      {error != null && <Notice tone="danger">{error}</Notice>}
      {next != null && (
        <Button variant="secondary" className="mt-2" onClick={() => void more()}>
          {t("more")}
        </Button>
      )}
    </>
  );
}

/**
 * The erasure ledger: the durable records of deleted accounts (keyed hashes,
 * never a name). The ledger is platform-wide: each core's section shows
 * what that core answers, a section identical to the current core's says so.
 * The lookup of one account by id or name is a POST, so the value stays out
 * of URLs and access logs; it is not recorded.
 */
export default function ErasuresPage() {
  const { t } = useTranslation("erasures");
  const { api, core } = usePortal();
  const [sinceDraft, setSinceDraft] = useState("");
  const [since, setSince] = useState<number | null>(null);
  const { results, reload } = useFanOut((c) => {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (since != null) query.set("since", String(since));
    return api.adminOn<ErasurePage>(c, `admin/erasures?${query.toString()}`);
  }, [since]);
  const reference = results.find((r) => r.core.id === core?.id);
  const referencePage = reference?.status === "ok" ? reference.data : null;

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 max-w-prose text-muted">{t("intro")}</p>
      <p className="mb-4 max-w-prose">
        {t("toErase")}{" "}
        <Link to="/users" className="text-primary underline">
          {t("toEraseLink")}
        </Link>
      </p>
      <Lookup />
      <form
        className="mb-4 flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const ms = sinceDraft === "" ? null : new Date(sinceDraft).getTime();
          setSince(ms != null && Number.isFinite(ms) ? ms : null);
        }}
      >
        <div>
          <FormField label={t("since")}>
            <TextInput type="date" value={sinceDraft} onChange={(e) => setSinceDraft(e.target.value)} />
          </FormField>
        </div>
        <Button type="submit" className="mb-3">
          {t("apply")}
        </Button>
      </form>
      <FanOut results={results} onRetry={reload}>
        {(data, c) =>
          c.id !== core?.id && referencePage != null && samePage(data, referencePage) ? (
            <p className="text-muted">{t("sameAs", { core: core?.id ?? "" })}</p>
          ) : (
            <CorePages core={c} first={data} since={since} key={`${since ?? ""}:${data.next ?? ""}:${data.erasures[0]?.userIdHash ?? ""}`} />
          )
        }
      </FanOut>
    </section>
  );
}

function Lookup() {
  const { t } = useTranslation("erasures");
  const { api, core } = usePortal();
  const [by, setBy] = useState<"username" | "userId">("username");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ErasureLookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        await api.admin<ErasureLookup>("admin/erasures/lookup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ [by]: value.trim() }),
        }),
      );
    } catch (err) {
      setError(failure(err, t, core?.id ?? ""));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mb-6 rounded border border-divider bg-card p-4" aria-labelledby="erasures-lookup">
      <h2 id="erasures-lookup" className="mb-2 text-lg font-medium">
        {t("lookup.title")}
      </h2>
      <p className="mb-3 max-w-prose text-muted">{t("lookup.intro")}</p>
      {error != null && <Notice tone="danger">{error}</Notice>}
      {result != null && (
        <>
          <Notice tone={result.erased ? "success" : result.otherKeyRecords > 0 ? "warning" : "info"}>
            {result.erased
              ? t("lookup.erased", { count: result.erasures.length })
              : result.otherKeyRecords > 0
                ? t("lookup.notProof", { count: result.otherKeyRecords })
                : t("lookup.notErased")}
          </Notice>
          {result.erasures.length > 0 && <ErasureTable rows={result.erasures} />}
        </>
      )}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <FormField label={t("lookup.by")}>
          <Select value={by} onChange={(e) => setBy(e.target.value as "username" | "userId")}>
            <option value="username">{t("lookup.username")}</option>
            <option value="userId">{t("lookup.userId")}</option>
          </Select>
        </FormField>
        <FormField label={t("lookup.value")}>
          <TextInput value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" maxLength={128} />
        </FormField>
      </div>
      <Button type="submit" disabled={busy || value.trim() === ""}>
        {t("lookup.submit")}
      </Button>
    </form>
  );
}
