import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Modal, Notice, Select, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";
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
  type RecordType,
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
      {/* The form opens over the list, like the other editors. */}
      <Modal
        wide
        open={mayWrite && form != null}
        title={form == null ? "" : form.isNew ? t("form.newTitle") : t("form.editTitle", { name: form.values.subdomain })}
        onClose={() => setForm(null)}
      >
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
      </Modal>
      {/* After the form, so its confirmation shows over it. */}
      {dialog}
    </section>
  );
}

/** How each record type's values are typed: the hint, the field's height, and the problems that are its own. */
const TYPE_FIELD: Record<RecordType, { hint: string; rows: number; problems: string[]; placeholder: string }> = {
  a: { hint: "form.listHint", rows: 2, problems: ["form.aInvalid"], placeholder: "192.0.2.10" },
  aaaa: { hint: "form.listHint", rows: 2, problems: ["form.aaaaInvalid"], placeholder: "2001:db8::10" },
  cname: { hint: "form.cnameHint", rows: 1, problems: ["form.cnameInvalid", "form.cnameOne"], placeholder: "host.example.com" },
  txt: { hint: "form.txtHint", rows: 2, problems: [], placeholder: "v=spf1 -all" },
};

/**
 * One name, its records as rows of a type (a list of the types the core
 * serves) and its values; another type is added with "Add a type" (each type
 * once per name).
 */
function RecordForm(props: { initial: FormValues; isNew: boolean; busy: boolean; onSubmit: (r: DnsRecord) => void; onClose: () => void }) {
  const { t } = useTranslation("dns");
  const [subdomain, setSubdomain] = useState(props.initial.subdomain);
  const [entries, setEntries] = useState<Array<{ type: RecordType; text: string }>>(() => {
    const present = RECORD_TYPES.filter((type) => props.initial[type].trim() !== "").map((type) => ({ type, text: props.initial[type] }));
    return present.length > 0 ? present : [{ type: "a", text: "" }];
  });
  const [problem, setProblem] = useState<string | null>(null);
  const title = props.isNew ? t("form.newTitle") : t("form.editTitle", { name: props.initial.subdomain });
  const unused = RECORD_TYPES.filter((type) => !entries.some((e) => e.type === type));
  const update = (i: number, patch: Partial<{ type: RecordType; text: string }>) => setEntries(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  function submit(ev: FormEvent) {
    ev.preventDefault();
    const values: FormValues = { ...emptyForm(), subdomain };
    for (const e of entries) values[e.type] = e.text;
    const { record, problem: p } = recordOf(values);
    setProblem(p);
    if (record != null) props.onSubmit(record);
  }

  return (
    <form aria-label={title} onSubmit={submit}>
      <FormField label={t("form.name")} hint={t("form.nameHint")} error={problem === "form.nameInvalid" || problem === "form.nameAcme" ? t(problem) : null}>
        <TextInput value={subdomain} readOnly={!props.isNew} onChange={(e) => setSubdomain(e.target.value)} autoComplete="off" spellCheck={false} />
      </FormField>
      {entries.map((entry, i) => {
        const field = TYPE_FIELD[entry.type];
        return (
          <fieldset key={i} className="mb-3 rounded border border-divider p-3">
            <legend className="sr-only">{t("form.entry", { n: i + 1 })}</legend>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-40">
                <FormField label={t("form.type")}>
                  <Select value={entry.type} onChange={(e) => update(i, { type: e.target.value as RecordType })}>
                    {RECORD_TYPES.filter((type) => type === entry.type || unused.includes(type)).map((type) => (
                      <option key={type} value={type}>
                        {t(`type.${type}`)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              {entries.length > 1 && (
                <Button variant="secondary" className="mb-3" onClick={() => setEntries(entries.filter((_, j) => j !== i))} aria-label={t("form.removeType", { type: t(`type.${entry.type}`) })}>
                  {t("form.remove")}
                </Button>
              )}
            </div>
            <FormField label={t("form.values", { type: t(`type.${entry.type}`) })} hint={t(field.hint)} error={problem != null && field.problems.includes(problem) ? t(problem) : null}>
              <TextArea
                rows={field.rows}
                value={entry.text}
                placeholder={field.placeholder}
                onChange={(e) => update(i, { text: e.target.value })}
                className="font-mono"
                spellCheck={false}
              />
            </FormField>
          </fieldset>
        );
      })}
      {unused.length > 0 && (
        <Button variant="secondary" className="mb-3" onClick={() => setEntries([...entries, { type: unused[0], text: "" }])}>
          {t("form.addType")}
        </Button>
      )}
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
