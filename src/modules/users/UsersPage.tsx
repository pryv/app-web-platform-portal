import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ApiError,
  Button,
  FanOut,
  FormField,
  Notice,
  Table,
  TextArea,
  TextInput,
  useConfirm,
  useFanOut,
  usePortal,
  type CoreRef,
} from "../../contract";
import { PAGE_SIZE, accountPage, homeCoreUrlOf, isRedirect, isUnknownExtId, type UserList, type UserRow } from "./api";

/**
 * Accounts, one section per core (each core lists its own accounts:
 * `GET /system/admin/users` with `limit`, `skip` and a username prefix), a
 * link to each account's page, and the release of an external id.
 */
export default function UsersPage() {
  const { t } = useTranslation("users");
  const { api } = usePortal();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const { results } = useFanOut((core) => {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
    if (search !== "") query.set("search", search);
    return api.adminOn<UserList>(core, `admin/users?${query.toString()}`);
  }, [search, skip]);
  const more = results.some((r) => r.status === "ok" && r.data.total > skip + PAGE_SIZE);

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro")}</p>
      <form
        role="search"
        className="mb-4 flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setSearch(draft.trim().toLowerCase());
          setSkip(0);
        }}
      >
        <div className="grow">
          <FormField label={t("search.label")} hint={t("search.hint")}>
            <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" maxLength={100} />
          </FormField>
        </div>
        <Button type="submit" className="mb-3">
          {t("search.submit")}
        </Button>
      </form>
      <FanOut results={results}>
        {(data, core) => (
          <>
            <Table<UserRow>
              rows={data.users}
              rowKey={(u) => u.id}
              empty={t("list.empty")}
              columns={[
                {
                  key: "username",
                  header: t("col.username"),
                  render: (u) => (
                    <Link className="text-primary underline" to={accountPage(core.id, u.username)}>
                      {u.username}
                    </Link>
                  ),
                },
                { key: "email", header: t("col.email") },
                { key: "language", header: t("col.language") },
              ]}
            />
            <p className="mt-2 text-sm text-muted">
              {data.users.length === 0
                ? t("list.count", { total: data.total })
                : t("list.range", { from: skip + 1, to: skip + data.users.length, total: data.total })}
            </p>
          </>
        )}
      </FanOut>
      <div className="mb-6 flex gap-2">
        <Button variant="secondary" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>
          {t("list.previous")}
        </Button>
        <Button variant="secondary" disabled={!more} onClick={() => setSkip(skip + PAGE_SIZE)}>
          {t("list.next")}
        </Button>
      </div>
      <ExtIdRelease />
    </section>
  );
}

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
    const order: CoreRef[] = [...(core != null ? [core] : []), ...cores.filter((c) => c.id !== core?.id && c.available)];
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
