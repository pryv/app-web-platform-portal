import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Notice, Select, Table, TextInput, useConfirm, usePortal, type Column } from "../../contract";

/**
 * Namespaces of external ids (`GET / PUT / DELETE /system/admin/ext-id-ns`):
 * a namespace is created with a server-made salt that never changes nor is
 * answered; its label and default mode can be changed; deleting one that
 * accounts still use needs a second, typed confirmation (`?force=true`).
 */

interface Namespace {
  namespace: string;
  /** Unix seconds. */
  createdAt: number;
  label: string;
  defaultMode: "hint" | "forced";
}

const NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
const MODES = ["hint", "forced"] as const;

export default function ExtIdNsPage() {
  const { t } = useTranslation("ext-id-ns");
  const { api, core, context, readOnly } = usePortal();
  const coreId = core?.id;
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("extId:write");
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ key: string; rows?: Namespace[]; error?: string } | null>(null);
  const [form, setForm] = useState<{ namespace: string; label: string; defaultMode: "hint" | "forced"; isNew: boolean } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const key = `${coreId}:${round}`;

  useEffect(() => {
    let live = true;
    api
      .admin<{ namespaces?: Namespace[] }>("admin/ext-id-ns")
      .then((body) => live && setResult({ key, rows: Array.isArray(body?.namespaces) ? body.namespaces : [] }))
      .catch((err: unknown) => live && setResult({ key, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [api, key]);
  const current = result?.key === key ? result : null;

  const failed = (err: unknown) =>
    setMessage({
      tone: "danger",
      text: err instanceof ApiError && err.status === 404 ? t("error.notHere") : t("error.other", { message: err instanceof Error ? err.message : String(err) }),
    });

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (form == null) return;
    if (!NAME.test(form.namespace)) {
      setMessage({ tone: "danger", text: t("error.name") });
      return;
    }
    const ok = await confirm({
      title: t(form.isNew ? "confirm.createTitle" : "confirm.updateTitle", { namespace: form.namespace }),
      message: t(form.isNew ? "confirm.createBody" : "confirm.updateBody", { mode: form.defaultMode }),
      confirmLabel: t(form.isNew ? "confirm.create" : "confirm.update"),
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await api.admin(`admin/ext-id-ns/${encodeURIComponent(form.namespace)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: form.label.trim() === "" ? undefined : form.label.trim(), defaultMode: form.defaultMode }),
      });
      setMessage({ tone: "success", text: t(form.isNew ? "done.created" : "done.updated", { namespace: form.namespace }) });
      setForm(null);
      setRound((r) => r + 1);
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove(ns: Namespace) {
    const path = `admin/ext-id-ns/${encodeURIComponent(ns.namespace)}`;
    const ok = await confirm({ title: t("confirm.deleteTitle", { namespace: ns.namespace }), message: t("confirm.deleteBody"), confirmLabel: t("confirm.delete"), tone: "danger" });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      try {
        await api.admin(path, { method: "DELETE" });
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        // Accounts still hold ids of this namespace: say what forcing does, typed.
        const force = await confirm({
          title: t("confirm.forceTitle", { namespace: ns.namespace }),
          message: t("confirm.forceBody"),
          confirmLabel: t("confirm.force"),
          tone: "danger",
          typeToConfirm: ns.namespace,
        });
        if (!force) return;
        await api.admin(`${path}?force=true`, { method: "DELETE" });
      }
      setMessage({ tone: "success", text: t("done.deleted", { namespace: ns.namespace }) });
      setRound((r) => r + 1);
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Namespace>[] = [
    { key: "namespace", header: t("col.namespace"), render: (n) => <code>{n.namespace}</code> },
    { key: "label", header: t("col.label") },
    { key: "defaultMode", header: t("col.mode"), render: (n) => t(`mode.${n.defaultMode}`, { defaultValue: n.defaultMode }) },
    { key: "createdAt", header: t("col.created"), render: (n) => new Date(n.createdAt * 1000).toLocaleDateString() },
    {
      key: "actions",
      header: t("col.actions"),
      render: (n) =>
        mayWrite ? (
          <span className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              aria-label={t("action.editNs", { namespace: n.namespace })}
              onClick={() => setForm({ namespace: n.namespace, label: n.label, defaultMode: n.defaultMode, isNew: false })}
            >
              {t("action.edit")}
            </Button>
            <Button variant="secondary" disabled={busy} aria-label={t("action.deleteNs", { namespace: n.namespace })} onClick={() => remove(n)}>
              {t("action.delete")}
            </Button>
          </span>
        ) : (
          <span className="text-sm text-muted">{t("readOnly")}</span>
        ),
    },
  ];

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-3 text-muted">{t("intro")}</p>
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{t("error.load", { message: current.error })}</Notice>}
      {current?.rows != null && (
        <>
          <Table columns={columns} rows={current.rows} rowKey={(n) => n.namespace} empty={t("none")} />
          {mayWrite && form == null && (
            <Button className="mt-2" onClick={() => setForm({ namespace: "", label: "", defaultMode: "hint", isNew: true })}>
              {t("action.new")}
            </Button>
          )}
        </>
      )}
      {form != null && (
        <form aria-label={t(form.isNew ? "formNew" : "formEdit", { namespace: form.namespace })} onSubmit={save} className="mt-4 rounded border border-divider bg-card p-4">
          <h2 className="mb-2 text-lg font-medium">{t(form.isNew ? "formNew" : "formEdit", { namespace: form.namespace })}</h2>
          {form.isNew && (
            <FormField label={t("field.namespace")} hint={t("field.namespaceHint")}>
              <TextInput value={form.namespace} onChange={(e) => setForm({ ...form, namespace: e.target.value })} autoComplete="off" />
            </FormField>
          )}
          <FormField label={t("field.label")} hint={t("field.labelHint")}>
            <TextInput value={form.label} maxLength={80} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </FormField>
          <FormField label={t("field.mode")} hint={t("field.modeHint")}>
            <Select value={form.defaultMode} onChange={(e) => setForm({ ...form, defaultMode: e.target.value as "hint" | "forced" })}>
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`mode.${m}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {t("action.save")}
            </Button>
            <Button variant="secondary" onClick={() => setForm(null)}>
              {t("action.cancel")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
