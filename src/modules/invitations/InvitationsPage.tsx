import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Notice, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";
import { createInvitations, deleteInvitation, formProblem, listInvitations, MAX_COUNT, MAX_DESCRIPTION, shortId, type InvitationRow, type NewInvitation } from "./api";

/**
 * Invitation tokens: with tokens stored, registration asks for one (each token
 * registers one account). The list shows each token by its id (the core never
 * answers a stored token); a creation answers the new tokens once, kept in
 * this page's state only until the administrator closes them or leaves.
 */

type T = (key: string, options?: Record<string, unknown>) => string;

function refusal(err: unknown, t: T): string {
  if (err instanceof ApiError) {
    if (err.id === "invitations-last-token") return t("error.lastToken");
    if (err.id === "step-up-cancelled") return t("error.stepUpCancelled");
    if (err.status === 403 && err.id === "admin-lockdown-capability") return t("error.locked");
    if (err.status === 404) return t("error.notHere");
    if (err.status === 400) return t("error.invalid", { message: err.message });
    return t("error.other", { message: err.message });
  }
  return t("error.other", { message: err instanceof Error ? err.message : String(err) });
}

const time = (ms: number | null) => (ms == null ? "-" : new Date(ms).toLocaleString());

export default function InvitationsPage() {
  const { t } = useTranslation("invitations");
  const { api, core, context, readOnly } = usePortal();
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("invitations:write");
  const [round, setRound] = useState(0);
  const key = `${core?.id}:${round}`;
  const [result, setResult] = useState<{ key: string; rows?: InvitationRow[]; error?: string } | null>(null);
  const [created, setCreated] = useState<NewInvitation[] | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    listInvitations(api)
      .then((rows) => live && setResult({ key, rows }))
      .catch((err: unknown) => live && setResult({ key, error: refusal(err, t) }));
    return () => {
      live = false;
    };
  }, [api, key, t]);
  const current = result?.key === key ? result : null;

  async function remove(row: InvitationRow) {
    const ok = await confirm({
      title: t("confirm.deleteTitle", { id: shortId(row.id) }),
      message: row.consumedAt != null ? t("confirm.deleteUsedBody") : t("confirm.deleteBody"),
      confirmLabel: t("confirm.delete"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await deleteInvitation(api, row.id);
      setMessage({ tone: "success", text: t("done.deleted", { id: shortId(row.id) }) });
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusal(err, t) });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<InvitationRow>[] = [
    { key: "id", header: t("col.id"), render: (r) => <code title={r.id}>{shortId(r.id)}</code> },
    { key: "description", header: t("col.description"), render: (r) => r.description || "-" },
    { key: "createdAt", header: t("col.createdAt"), render: (r) => time(r.createdAt) },
    {
      key: "state",
      header: t("col.state"),
      render: (r) => (r.consumedAt != null ? t("state.used", { when: time(r.consumedAt), by: r.consumedBy ?? "-" }) : t("state.unused")),
    },
    ...(mayWrite
      ? [
          {
            key: "actions",
            header: t("col.actions"),
            render: (r: InvitationRow) => (
              <Button variant="secondary" disabled={busy} onClick={() => remove(r)} aria-label={t("action.deleteId", { id: shortId(r.id) })}>
                {t("action.delete")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const rows = current?.rows ?? [];
  const unused = rows.filter((r) => r.consumedAt == null).length;

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 text-muted">{t("intro")}</p>
      <p className="mb-3 text-sm text-muted">{t("platformWide", { core: core?.id ?? "" })}</p>
      {readOnly && <Notice tone="warning">{t("readOnly")}</Notice>}
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      {created != null && <NewTokens tokens={created} onClose={() => setCreated(null)} />}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      {current?.rows != null && (
        <div className="mb-4">
          <h2 className="mb-2 text-lg font-medium">{t("stored", { count: rows.length, unused })}</h2>
          <Table columns={columns} rows={rows} rowKey={(r) => r.id} empty={t("none")} />
        </div>
      )}
      {mayWrite && (
        <CreateForm
          disabled={busy || created != null}
          onCreated={(tokens) => {
            setMessage(null);
            setCreated(tokens);
            setRound((r) => r + 1);
          }}
          onError={(err) => setMessage({ tone: "danger", text: refusal(err, t) })}
          confirm={confirm}
        />
      )}
    </section>
  );
}

function CreateForm(props: {
  disabled: boolean;
  onCreated: (tokens: NewInvitation[]) => void;
  onError: (err: unknown) => void;
  confirm: (o: { title: ReactNode; message?: ReactNode; confirmLabel?: string }) => Promise<boolean>;
}) {
  const { t } = useTranslation("invitations");
  const { api } = usePortal();
  const [count, setCount] = useState("1");
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const p = formProblem(count, description);
    setProblem(p);
    if (p != null) return;
    const n = Number(count);
    const ok = await props.confirm({
      title: t("confirm.createTitle", { count: n }),
      message: t("confirm.createBody", { count: n }),
      confirmLabel: t("confirm.create"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const tokens = await createInvitations(api, n, description);
      setDescription("");
      setCount("1");
      props.onCreated(tokens);
    } catch (err) {
      props.onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={t("form.title")} onSubmit={submit} className="rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("form.title")}</h2>
      <FormField label={t("form.count")} hint={t("form.countHint", { max: MAX_COUNT })} error={problem === "form.countInvalid" ? t(problem, { max: MAX_COUNT }) : null}>
        <TextInput inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
      </FormField>
      <FormField
        label={t("form.description")}
        hint={t("form.descriptionHint", { max: MAX_DESCRIPTION })}
        error={problem === "form.descriptionTooLong" ? t(problem, { max: MAX_DESCRIPTION }) : null}
      >
        <TextInput value={description} onChange={(e) => setDescription(e.target.value)} autoComplete="off" />
      </FormField>
      <Button type="submit" disabled={busy || props.disabled}>
        {t("form.create")}
      </Button>
    </form>
  );
}

/** The tokens of a creation: shown once, with a copy action; gone when closed or when the page is left. */
function NewTokens(props: { tokens: NewInvitation[]; onClose: () => void }) {
  const { t } = useTranslation("invitations");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const text = props.tokens.map((x) => x.token).join("\n");
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return (
    <div role="region" aria-label={t("created.title", { count: props.tokens.length })} className="mb-4 rounded border border-danger bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("created.title", { count: props.tokens.length })}</h2>
      <Notice tone="warning">{t("created.once")}</Notice>
      <FormField label={t("created.tokens")}>
        <TextArea readOnly rows={Math.min(10, Math.max(2, props.tokens.length))} value={text} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
      </FormField>
      {copy === "copied" && <p role="status" className="mb-2 text-sm">{t("created.copied")}</p>}
      {copy === "failed" && <p role="status" className="mb-2 text-sm">{t("created.copyFailed")}</p>}
      <div className="flex flex-wrap gap-2">
        {clipboard != null && (
          <Button
            onClick={() => {
              clipboard.writeText(text).then(
                () => setCopy("copied"),
                () => setCopy("failed"),
              );
            }}
          >
            {t("created.copy")}
          </Button>
        )}
        <Button variant="secondary" onClick={props.onClose}>
          {t("created.close")}
        </Button>
      </div>
    </div>
  );
}
