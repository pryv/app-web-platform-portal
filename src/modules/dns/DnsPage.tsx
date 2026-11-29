import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Notice, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";
import {
  deleteRecord,
  emptyForm,
  formOf,
  isAcmeName,
  listRecords,
  RECORD_TYPES,
  recordOf,
  refusalOf,
  setRecord,
  valuesOf,
  type DnsRecord,
  type FormValues,
} from "./api";

/**
 * Runtime DNS records of the platform's zone: list, add or replace, delete.
 * Held in the platform store, served by the DNS server of every core (the
 * writing core at once, the others at their next refresh). A write needs a
 * recent second factor. The core keeps two kinds of name out of reach of an
 * administrator session: the ACME challenge records (the platform's
 * certificate renewal writes them; listed here without an act) and new
 * records under a name the platform answers itself.
 */

type T = (key: string, options?: Record<string, unknown>) => string;

function refusalText(err: unknown, t: T, subdomain = ""): string {
  const r = refusalOf(err, subdomain);
  switch (r.kind) {
    case "held":
      return t("error.held", { name: subdomain });
    case "reserved":
      return t(r.acme ? "error.reservedAcme" : "error.reservedPlatform", { name: subdomain });
    case "step-up-cancelled":
      return t("error.stepUpCancelled");
    case "locked":
      return t("error.locked");
    case "not-here":
      return t("error.notHere");
    case "invalid":
      return t("error.invalid", { message: r.message });
    default:
      return t("error.other", { message: r.message });
  }
}

/** The values of a record, one line per type. */
function RecordValues(props: { record: DnsRecord }) {
  const { t } = useTranslation("dns");
  return (
    <ul>
      {RECORD_TYPES.filter((type) => props.record.records[type] != null).map((type) => (
        <li key={type} className="break-all">
          <span className="text-muted">{t(`type.${type}`)}</span> {valuesOf(props.record.records[type]).join(", ")}
        </li>
      ))}
    </ul>
  );
}

export default function DnsPage() {
  const { t } = useTranslation("dns");
  const { api, core, context, readOnly } = usePortal();
  const mayWrite = !readOnly && (context?.permissions ?? []).includes("dns:write");
  const [round, setRound] = useState(0);
  const key = `${core?.id}:${round}`;
  const [result, setResult] = useState<{ key: string; rows?: DnsRecord[]; error?: string } | null>(null);
  const [form, setForm] = useState<{ values: FormValues; isNew: boolean } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    listRecords(api)
      .then((rows) => live && setResult({ key, rows }))
      .catch((err: unknown) => live && setResult({ key, error: refusalText(err, t) }));
    return () => {
      live = false;
    };
  }, [api, key, t]);
  const current = result?.key === key ? result : null;
  const rows = current?.rows ?? [];

  async function save(record: DnsRecord, isNew: boolean) {
    const replaces = rows.some((r) => r.subdomain === record.subdomain);
    const ok = await confirm({
      title: t(replaces ? "confirm.replaceTitle" : "confirm.addTitle", { name: record.subdomain }),
      message: (
        <>
          <RecordValues record={record} />
          <p className="mt-2">{t("confirm.body")}</p>
          {replaces && isNew && <p className="mt-2">{t("confirm.replacesExisting")}</p>}
        </>
      ),
      confirmLabel: t(replaces ? "confirm.replace" : "confirm.add"),
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await setRecord(api, record);
      setMessage({ tone: "success", text: t("done.saved", { name: record.subdomain }) });
      setForm(null);
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusalText(err, t, record.subdomain) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(record: DnsRecord) {
    const ok = await confirm({
      title: t("confirm.deleteTitle", { name: record.subdomain }),
      message: (
        <>
          <RecordValues record={record} />
          <p className="mt-2">{t("confirm.deleteBody")}</p>
        </>
      ),
      confirmLabel: t("confirm.delete"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await deleteRecord(api, record.subdomain);
      setMessage({ tone: "success", text: t("done.deleted", { name: record.subdomain }) });
      if (form?.values.subdomain === record.subdomain) setForm(null);
      setRound((r) => r + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: refusalText(err, t, record.subdomain) });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<DnsRecord>[] = [
    { key: "subdomain", header: t("col.name"), render: (r) => <code>{r.subdomain}</code> },
    { key: "records", header: t("col.records"), render: (r) => <RecordValues record={r} /> },
    ...(mayWrite
      ? [
          {
            key: "actions",
            header: t("col.actions"),
            render: (r: DnsRecord) =>
              isAcmeName(r.subdomain) ? (
                <span className="text-sm text-muted">{t("acmeRow")}</span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => setForm({ values: formOf(r), isNew: false })} aria-label={t("action.editId", { name: r.subdomain })}>
                    {t("action.edit")}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => remove(r)} aria-label={t("action.deleteId", { name: r.subdomain })}>
                    {t("action.delete")}
                  </Button>
                </span>
              ),
          },
        ]
      : []),
  ];

  return (
    <section>
      {dialog}
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-1 text-muted">{t("intro", { core: core?.id ?? "" })}</p>
      <p className="mb-1 text-sm text-muted">{t("propagation")}</p>
      <p className="mb-3 text-sm text-muted">{t("reserved")}</p>
      {readOnly && <Notice tone="warning">{t("readOnly")}</Notice>}
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      {current?.rows != null && (
        <div className="mb-4">
          <h2 className="mb-2 text-lg font-medium">{t("stored")}</h2>
          <Table columns={columns} rows={rows} rowKey={(r) => r.subdomain} empty={t("none")} />
          {mayWrite && form == null && (
            <Button className="mt-2" onClick={() => setForm({ values: emptyForm(), isNew: true })}>
              {t("action.new")}
            </Button>
          )}
        </div>
      )}
      {mayWrite && form != null && (
        <RecordForm
          key={`${form.isNew}:${form.values.subdomain}`}
          initial={form.values}
          isNew={form.isNew}
          busy={busy}
          onSubmit={(record) => save(record, form.isNew)}
          onClose={() => setForm(null)}
        />
      )}
    </section>
  );
}

function RecordForm(props: { initial: FormValues; isNew: boolean; busy: boolean; onSubmit: (r: DnsRecord) => void; onClose: () => void }) {
  const { t } = useTranslation("dns");
  const [values, setValues] = useState<FormValues>(props.initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<FormValues>) => setValues({ ...values, ...patch });
  const title = props.isNew ? t("form.newTitle") : t("form.editTitle", { name: props.initial.subdomain });

  function submit(ev: FormEvent) {
    ev.preventDefault();
    const { record, problem: p } = recordOf(values);
    setProblem(p);
    if (record != null) props.onSubmit(record);
  }

  return (
    <form aria-label={title} onSubmit={submit} className="mb-4 rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{title}</h2>
      <FormField label={t("form.name")} hint={t("form.nameHint")} error={problem === "form.nameInvalid" || problem === "form.nameAcme" ? t(problem) : null}>
        <TextInput value={values.subdomain} readOnly={!props.isNew} onChange={(e) => set({ subdomain: e.target.value })} autoComplete="off" spellCheck={false} />
      </FormField>
      <FormField label={t("type.a")} hint={t("form.listHint")} error={problem === "form.aInvalid" ? t(problem) : null}>
        <TextArea rows={2} value={values.a} onChange={(e) => set({ a: e.target.value })} className="font-mono" spellCheck={false} />
      </FormField>
      <FormField label={t("type.aaaa")} hint={t("form.listHint")} error={problem === "form.aaaaInvalid" ? t(problem) : null}>
        <TextArea rows={2} value={values.aaaa} onChange={(e) => set({ aaaa: e.target.value })} className="font-mono" spellCheck={false} />
      </FormField>
      <FormField label={t("type.cname")} hint={t("form.cnameHint")} error={problem === "form.cnameInvalid" || problem === "form.cnameOne" ? t(problem) : null}>
        <TextArea rows={1} value={values.cname} onChange={(e) => set({ cname: e.target.value })} className="font-mono" spellCheck={false} />
      </FormField>
      <FormField label={t("type.txt")} hint={t("form.txtHint")}>
        <TextArea rows={2} value={values.txt} onChange={(e) => set({ txt: e.target.value })} className="font-mono" spellCheck={false} />
      </FormField>
      {problem === "form.empty" && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {t(problem)}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={props.busy}>
          {t("form.save")}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          {t("form.close")}
        </Button>
      </div>
    </form>
  );
}
