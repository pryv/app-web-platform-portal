import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Modal, Notice, Select, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";

/**
 * Mail templates held in the platform store (they replace the core's built-in
 * files for their type, language and part) and a test mail.
 * `GET /system/admin/mail/templates` lists the stored ones; a template reads
 * as its Pug text; a write is checked by the core against the allowed subset
 * of Pug (no code).
 *
 * A template that carries a one-time secret (the token of a password reset,
 * an email verification, a transfer's links) is written or removed by the
 * owner only: `config:security` and a recent second factor besides
 * `mail:write`. The core says which stored ones do (`sensitive`, with the
 * secret variables they name); the types the core gives a secret by default
 * are treated so too, except on a core that does not mark its templates (an
 * older release, which does not gate them).
 */

interface TemplateRow {
  type: string;
  lang: string;
  part: string;
  length: number;
  /** The type carries a one-time secret (absent: a core that does not say). */
  sensitive?: boolean;
  secretLocals?: string[];
  /** False: the core refused the stored row at load; the built-in template is sent instead. */
  inUse?: boolean;
  problems?: string[];
  warnings?: string[];
}

/** The mail types the core gives a one-time secret, under their shipped names. */
const SECRET_TYPES = ["reset-password", "verify-email", "welcome-email", "email-challenge", "account-transfer-named", "account-transfer-claim"];

/** The mail types of the core's built-in templates. */
const KNOWN_TYPES = [
  "welcome-email",
  "verify-email",
  "email-challenge",
  "reset-password",
  "mfa-change",
  "external-id-released",
  "account-deletion-scheduled",
  "account-deletion-reminder",
  "account-deletion-blocked",
  "account-transfer-started",
  "account-transfer-named",
  "account-transfer-claim",
  "account-transfer-completed",
  "account-transfer-cancelled",
  "account-transfer-lapsed",
  "oauth-review-decision",
];
const PARTS = ["subject", "html", "text"];
const SEGMENT = /^[a-z0-9-]+$/;

const pathOf = (t: { type: string; lang: string; part: string }) =>
  `admin/mail/templates/${encodeURIComponent(t.type)}/${encodeURIComponent(t.lang)}/${encodeURIComponent(t.part)}`;

function refusal(err: unknown, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (err instanceof ApiError) {
    const problems = (err.data as { problems?: unknown } | null)?.problems;
    if (Array.isArray(problems) && problems.length > 0) return t("error.problems", { problems: problems.map(String).join("; ") });
    if (err.stepUpRequired || err.id === "step-up-cancelled") return t("error.stepUp");
    if (err.status === 403 && (err.data as { permission?: unknown } | null)?.permission === "config:security") return t("error.ownerOnly");
    if (err.status === 503) return t("error.unavailable", { message: err.message });
    if (err.status === 404) return t("error.notHere");
    return t("error.other", { message: err.message });
  }
  return t("error.other", { message: err instanceof Error ? err.message : String(err) });
}

export default function MailPage() {
  const { t } = useTranslation("mail");
  const { api, core, context, readOnly } = usePortal();
  const coreId = core?.id;
  const permissions = context?.permissions ?? [];
  const mayWrite = !readOnly && permissions.includes("mail:write");
  const owner = permissions.includes("config:security");
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ key: string; rows?: TemplateRow[]; error?: string } | null>(null);
  const [form, setForm] = useState<{ type: string; lang: string; part: string; pug: string; isNew: boolean } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const key = `${coreId}:${round}`;

  useEffect(() => {
    let live = true;
    api
      .admin<{ templates?: TemplateRow[] }>("admin/mail/templates")
      .then((body) => live && setResult({ key, rows: Array.isArray(body?.templates) ? body.templates : [] }))
      .catch((err: unknown) => live && setResult({ key, error: refusal(err, t) }));
    return () => {
      live = false;
    };
  }, [api, key, t]);
  const current = result?.key === key ? result : null;
  const rows = current?.rows ?? null;
  // A core that marks its templates says `sensitive` on each stored one; with none stored, assume it does.
  const marks = rows == null || rows.length === 0 || rows.some((r) => typeof r.sensitive === "boolean");
  /** The type's templates carry a one-time secret: written by the owner only, with a recent second factor. */
  const secretType = (type: string) => marks && (SECRET_TYPES.includes(type) || (rows ?? []).some((r) => r.type === type && r.sensitive === true));
  const writable = (type: string) => mayWrite && (!secretType(type) || owner);

  // The messages sit above a long list: brought into view when one appears.
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message != null) messageRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [message]);

  async function open(row: TemplateRow) {
    setMessage(null);
    try {
      const text = await api.admin<unknown>(pathOf(row));
      if (typeof text !== "string") throw new Error(t("error.unreadable"));
      setForm({ type: row.type, lang: row.lang, part: row.part, pug: text, isNew: false });
    } catch (err) {
      setMessage({ tone: "danger", text: refusal(err, t) });
    }
  }

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (form == null || !writable(form.type)) return;
    const id = `${form.type}/${form.lang}/${form.part}`;
    if (![form.type, form.lang, form.part].every((s) => SEGMENT.test(s))) {
      setMessage({ tone: "danger", text: t("error.segments") });
      return;
    }
    const ok = await confirm({ title: t("confirm.saveTitle", { id }), message: t("confirm.saveBody"), confirmLabel: t("confirm.save") });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await api.admin(pathOf(form), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ pug: form.pug }) });
      setMessage({ tone: "success", text: t("done.saved", { id }) });
      setForm(null);
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusal(err, t) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: TemplateRow) {
    const id = `${row.type}/${row.lang}/${row.part}`;
    const ok = await confirm({ title: t("confirm.deleteTitle", { id }), message: t("confirm.deleteBody"), confirmLabel: t("confirm.delete"), tone: "danger" });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await api.admin(pathOf(row), { method: "DELETE" });
      setMessage({ tone: "success", text: t("done.deleted", { id }) });
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusal(err, t) });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<TemplateRow>[] = [
    { key: "type", header: t("col.type") },
    { key: "lang", header: t("col.lang") },
    { key: "part", header: t("col.part") },
    { key: "length", header: t("col.length") },
    {
      key: "state",
      header: t("col.state"),
      render: (r) => (
        <ul className="text-sm">
          {secretType(r.type) && (
            <li>{(r.secretLocals ?? []).length > 0 ? t("state.secretLocals", { locals: (r.secretLocals ?? []).join(", ") }) : t("state.secret")}</li>
          )}
          {r.inUse === false && <li className="text-danger">{t("state.notInUse", { problems: (r.problems ?? []).join("; ") })}</li>}
          {(r.warnings ?? []).length > 0 && <li>{t("state.warnings", { warnings: (r.warnings ?? []).join("; ") })}</li>}
        </ul>
      ),
    },
    {
      key: "actions",
      header: t("col.actions"),
      render: (r) => (
        <span className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => open(r)} aria-label={t("action.openId", { id: `${r.type}/${r.lang}/${r.part}` })}>
            {t(writable(r.type) ? "action.edit" : "action.view")}
          </Button>
          {writable(r.type) && (
            <Button variant="secondary" disabled={busy} onClick={() => remove(r)} aria-label={t("action.deleteId", { id: `${r.type}/${r.lang}/${r.part}` })}>
              {t("action.delete")}
            </Button>
          )}
          {mayWrite && !writable(r.type) && <span className="text-sm text-muted">{t("ownerOnly")}</span>}
        </span>
      ),
    },
  ];

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 text-muted">{t("intro", { core: coreId ?? "" })}</p>
      <p className="mb-3 text-sm text-muted">{t("propagation")}</p>
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      <div ref={messageRef}>{message != null && <Notice tone={message.tone}>{message.text}</Notice>}</div>
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      {current?.rows != null && (
        <div className="mb-4">
          <h2 className="mb-2 text-lg font-medium">{t("stored")}</h2>
          <Table columns={columns} rows={current.rows} rowKey={(r) => `${r.type}/${r.lang}/${r.part}`} empty={t("none")} />
          {mayWrite && form == null && (
            <Button className="mt-2" onClick={() => setForm({ type: KNOWN_TYPES.find(writable) ?? KNOWN_TYPES[0], lang: "en", part: "subject", pug: "", isNew: true })}>
              {t("action.new")}
            </Button>
          )}
        </div>
      )}
      {/* The editor opens over the list (a long list would put it out of sight below). */}
      <Modal
        wide
        open={form != null}
        title={form == null ? "" : t(form.isNew ? "formTitle" : "formEditTitle", { id: `${form.type}/${form.lang}/${form.part}` })}
        onClose={() => setForm(null)}
      >
      {form != null && (
        <form aria-label={t(form.isNew ? "formTitle" : "formEditTitle", { id: `${form.type}/${form.lang}/${form.part}` })} onSubmit={save}>
          {form.isNew && (
            <>
              <FormField label={t("field.type")}>
                <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {KNOWN_TYPES.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t("field.lang")} hint={t("field.langHint")}>
                <TextInput value={form.lang} onChange={(e) => setForm({ ...form, lang: e.target.value })} />
              </FormField>
              <FormField label={t("field.part")}>
                <Select value={form.part} onChange={(e) => setForm({ ...form, part: e.target.value })}>
                  {PARTS.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </Select>
              </FormField>
            </>
          )}
          <FormField label={t("field.pug")} hint={t("field.pugHint")}>
            <TextArea rows={10} value={form.pug} readOnly={!writable(form.type)} onChange={(e) => setForm({ ...form, pug: e.target.value })} className="font-mono" />
          </FormField>
          {secretType(form.type) && (
            <p className="mb-2 text-sm text-muted" data-testid="secret-note">
              {t(!mayWrite ? "secret.read" : owner ? "secret.owner" : "secret.notOwner")}
            </p>
          )}
          <div className="flex gap-2">
            {writable(form.type) && (
              <Button type="submit" disabled={busy}>
                {t("action.save")}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setForm(null)}>
              {t("action.close")}
            </Button>
          </div>
        </form>
      )}
      </Modal>
      {/* After the editor, so its confirmation shows over it. */}
      {dialog}
      {mayWrite && <SendTest onMessage={setMessage} />}
    </section>
  );
}

function SendTest(props: { onMessage: (m: { tone: "success" | "danger"; text: ReactNode }) => void }) {
  const { t } = useTranslation("mail");
  const { api } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [type, setType] = useState(KNOWN_TYPES[0]);
  const [lang, setLang] = useState("en");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      aria-label={t("test.title")}
      className="rounded border border-divider bg-card p-4"
      onSubmit={async (ev) => {
        ev.preventDefault();
        const ok = await confirm({ title: t("test.confirmTitle", { recipient }), message: t("test.confirmBody", { type, lang }), confirmLabel: t("test.send") });
        if (!ok) return;
        setBusy(true);
        try {
          const body = await api.admin<{ sent?: boolean }>("admin/mail/send-test", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ type, lang, recipient }),
          });
          props.onMessage(body?.sent === true ? { tone: "success", text: t("test.sent", { recipient }) } : { tone: "danger", text: t("test.notSent") });
        } catch (err) {
          props.onMessage({ tone: "danger", text: refusal(err, t) });
        } finally {
          setBusy(false);
        }
      }}
    >
      {dialog}
      <h2 className="mb-2 text-lg font-medium">{t("test.title")}</h2>
      <FormField label={t("field.type")}>
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          {KNOWN_TYPES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("field.lang")}>
        <TextInput value={lang} onChange={(e) => setLang(e.target.value)} />
      </FormField>
      <FormField label={t("test.recipient")}>
        <TextInput type="email" value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="off" />
      </FormField>
      <Button type="submit" disabled={busy || recipient.trim() === ""}>
        {t("test.send")}
      </Button>
    </form>
  );
}
