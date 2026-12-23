import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Notice, Table, TextArea, TextInput, Time, formatTime, useConfirm, usePortal, type Column } from "../../contract";
import { useLeaveHold } from "../my-apps/leaveHold";
import {
  CONSUMER_DELETED,
  createInvitations,
  deleteInvitation,
  formProblem,
  listInvitations,
  MAX_COUNT,
  MAX_DESCRIPTION,
  shortId,
  type Creation,
  type InvitationRow,
} from "./api";

/**
 * Invitation tokens: with tokens stored, registration asks for one (each token
 * registers one account). The list shows each token by its id (the core never
 * answers a stored token); a creation answers the new tokens once, kept in
 * this page's state only until the administrator closes them or leaves.
 */

type T = (key: string, options?: Record<string, unknown>) => string;

function refusal(err: unknown, t: T, core: string): string {
  if (err instanceof ApiError) {
    // No answer at all (a network failure): not a refusal.
    if (err.status === 0 && err.id === "unreachable") return t("error.unreachable", { core });
    if (err.id === "invitations-last-token") return t("error.lastToken");
    if (err.id === "step-up-cancelled") return t("error.stepUpCancelled");
    if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return t("error.locked");
    if (err.status === 404) return t("error.notHere");
    if (err.status === 400) return t("error.invalid", { message: err.message });
    return t("error.other", { message: err.message });
  }
  return t("error.failed", { message: err instanceof Error ? err.message : String(err) });
}

const time = (ms: number | null) => formatTime(ms);

/** The state of a row: used (when, by whom when the core says), or not used. */
function stateText(r: InvitationRow, t: T): string {
  if (!r.consumed) return t("state.unused");
  const by = r.consumedBy == null ? null : r.consumedBy === CONSUMER_DELETED ? t("state.deletedAccount") : r.consumedBy;
  if (r.consumedAt != null) return by != null ? t("state.used", { when: time(r.consumedAt), by }) : t("state.usedOn", { when: time(r.consumedAt) });
  return by != null ? t("state.usedBy", { by }) : t("state.usedOnly");
}

export default function InvitationsPage() {
  const { t } = useTranslation("invitations");
  const { api, core, context, readOnly } = usePortal();
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("invitations:write");
  const [round, setRound] = useState(0);
  const key = `${core?.id}:${round}`;
  const [result, setResult] = useState<{ key: string; rows?: InvitationRow[]; error?: string } | null>(null);
  const [created, setCreated] = useState<Creation | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    listInvitations(api)
      .then((rows) => live && setResult({ key, rows }))
      .catch((err: unknown) => live && setResult({ key, error: refusal(err, t, core?.id ?? "") }));
    return () => {
      live = false;
    };
  }, [api, key, t, core?.id]);
  const current = result?.key === key ? result : null;

  // New tokens not put away: the browser asks before the tab is closed or reloaded, and a portal link asks first.
  const panel = useRef<HTMLDivElement>(null);
  useLeaveHold(created != null, () => confirm({ title: t("created.leaveTitle"), message: t("created.leaveBody"), confirmLabel: t("created.leave"), tone: "danger" }), panel);

  async function remove(row: InvitationRow, id: string) {
    const ok = await confirm({
      title: t("confirm.deleteTitle", { id: shortId(id) }),
      message: (
        <>
          <p className="mb-2">{row.consumed ? t("confirm.deleteUsedBody") : t("confirm.deleteBody")}</p>
          <p>{t("confirm.cannotUndo")}</p>
        </>
      ),
      confirmLabel: t("confirm.delete"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await deleteInvitation(api, id);
      setMessage({ tone: "success", text: t("done.deleted", { id: shortId(id) }) });
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusal(err, t, core?.id ?? "") });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<InvitationRow>[] = [
    { key: "id", header: t("col.id"), render: (r) => (r.id == null ? <span className="text-muted">{t("col.noId")}</span> : <code title={r.id}>{shortId(r.id)}</code>) },
    { key: "description", header: t("col.description"), render: (r) => r.description || "-" },
    { key: "createdAt", header: t("col.createdAt"), render: (r) => <Time ms={r.createdAt} /> },
    { key: "state", header: t("col.state"), render: (r) => stateText(r, t) },
    ...(mayWrite
      ? [
          {
            key: "actions",
            header: t("col.actions"),
            render: (r: InvitationRow) => {
              const id = r.id;
              if (id == null) return <span className="text-sm text-muted">{t("state.unlisted")}</span>;
              return (
                <Button variant="danger-outline" disabled={busy} onClick={() => remove(r, id)} aria-label={t("action.deleteId", { id: shortId(id) })}>
                  {t("action.delete")}
                </Button>
              );
            },
          },
        ]
      : []),
  ];

  const rows = current?.rows ?? [];
  const unused = rows.filter((r) => !r.consumed).length;
  const unlisted = rows.some((r) => r.id == null);

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 max-w-prose text-muted">{t("intro")}</p>
      <p className="mb-3 max-w-prose text-sm text-muted">{t("platformWide", { core: core?.id ?? "" })}</p>
      {readOnly && <Notice tone="warning">{t("readOnly")}</Notice>}
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      {created != null && (
        <div ref={panel}>
          <NewTokens creation={created} onClose={() => setCreated(null)} />
        </div>
      )}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && (
        <Notice tone="danger">
          <p>{current.error}</p>
          <p className="mt-1 text-sm">{t("listFailed")}</p>
          <Button variant="secondary" className="mt-2" onClick={() => setRound((r) => r + 1)}>
            {t("action.retry")}
          </Button>
        </Notice>
      )}
      {current?.rows != null && (
        <div className="mb-4">
          <h2 className="mb-2 text-lg font-medium">{t("stored", { count: rows.length, unused })}</h2>
          <Table columns={columns} rows={rows} rowKey={(r) => r.key} empty={t("none")} />
          {unlisted && <p className="mt-2 text-sm text-muted">{t("unlistedHint")}</p>}
        </div>
      )}
      {mayWrite && (
        <CreateForm
          // A list that could not be read leaves the form disabled: tokens are created knowing what is stored.
          disabled={busy || created != null || current?.error != null}
          onCreated={(creation) => {
            setMessage(null);
            setCreated(creation);
            setRound((r) => r + 1);
          }}
          onError={(err) => setMessage({ tone: "danger", text: refusal(err, t, core?.id ?? "") })}
          confirm={confirm}
        />
      )}
    </section>
  );
}

function CreateForm(props: {
  disabled: boolean;
  onCreated: (creation: Creation) => void;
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
      const creation = await createInvitations(api, n, description);
      setDescription("");
      setCount("1");
      props.onCreated(creation);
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
function NewTokens(props: { creation: Creation; onClose: () => void }) {
  const { t } = useTranslation("invitations");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const { tokens, asked, answered } = props.creation;
  const text = tokens.map((x) => x.token).join("\n");
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return (
    <div role="region" aria-label={t("created.title", { count: tokens.length })} className="mb-4 rounded border border-danger bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("created.title", { count: tokens.length })}</h2>
      {tokens.length !== asked && <Notice tone="danger">{t("created.short", { count: asked, answered, read: tokens.length })}</Notice>}
      <Notice tone="warning">{t("created.once")}</Notice>
      <FormField label={t("created.tokens")}>
        <TextArea readOnly rows={Math.min(10, Math.max(2, tokens.length))} value={text} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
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
