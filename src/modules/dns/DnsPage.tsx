import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Modal, Notice, Select, Table, TextArea, TextInput, useConfirm, useFanOut, usePortal, type Column, type CoreRef } from "../../contract";
import {
  ACK_CAA_BLOCKS_CERTIFICATES,
  ACK_NS_DELEGATES_AWAY,
  APEX,
  deleteRecord,
  emptyForm,
  formOf,
  getZone,
  isAcmeName,
  readRecords,
  RECORD_TYPES,
  recordOf,
  refreshZone,
  refusalOf,
  setRecord,
  type ApexRow,
  type CaaRow,
  type DnsRecord,
  type FormValues,
  type MxRow,
  type RecordType,
  type WriteAnswer,
  type ZoneView,
} from "./api";
import { ApexCard, type ApexChange } from "./ApexCard";
import { CaaRowsEditor, MxRowsEditor } from "./editors";
import { AnsweredByPlatform, AppliedOn, DomainMismatch, FromFiles, RecordValues } from "./ZoneSections";

/**
 * The platform's DNS zone: the bare domain, the runtime records (list, add or
 * replace, delete), the static entries of each core's configuration files and
 * the names the platform answers itself. Records are held in the platform
 * store and served by the DNS server of every core: after a write the page
 * asks every core to reload them and shows where they are applied. A write
 * needs a recent second factor; the bare domain and moving a static entry to
 * the platform need `dns:zone` too. The core keeps two kinds of name out of
 * reach of an administrator session: the ACME challenge records (the
 * platform's certificate renewal writes them; listed here without an act) and
 * new records under a name the platform answers itself.
 */

type T = (key: string, options?: Record<string, unknown>) => string;

function refusalText(err: unknown, t: T, subdomain = "", core = ""): string {
  // No answer at all (a network failure): not a refusal.
  if (err instanceof ApiError && err.status === 0 && err.id === "unreachable") return t("error.unreachable", { core });
  const r = refusalOf(err, subdomain);
  switch (r.kind) {
    case "held":
      return t("error.held", { name: subdomain });
    case "reserved":
      return t(r.acme ? "error.reservedAcme" : "error.reservedPlatform", { name: subdomain });
    case "cores-not-ready":
      return t("error.coresNotReady", { cores: r.cores.join(", ") });
    case "needs-zone":
      return t("error.needsZone");
    case "zone-locked":
      return t("error.zoneLocked");
    case "step-up-cancelled":
      return t("error.stepUpCancelled");
    case "locked":
      return t("error.locked");
    case "not-here":
      return t("error.notHere");
    case "invalid":
      return t("error.invalid", { message: r.message });
    default:
      return t("error.other", { message: "message" in r ? r.message : "" });
  }
}

export default function DnsPage() {
  const { t } = useTranslation("dns");
  const { api, core, cores, context, readOnly } = usePortal();
  const permissions = context?.permissions ?? [];
  const mayWrite = !readOnly && permissions.includes("dns:write");
  // This core's lockdown may refuse the acts of dns:zone whatever the roles (`admin.lockdown.permissions.refused`).
  const zoneLocked = (context?.refusedPermissions ?? []).includes("dns:zone");
  const mayZone = mayWrite && permissions.includes("dns:zone") && !zoneLocked;
  const [round, setRound] = useState(0);
  const key = `${core?.id}:${round}`;
  const [result, setResult] = useState<{ key: string; rows?: DnsRecord[]; apex?: ApexRow | null; error?: string } | null>(null);
  const [form, setForm] = useState<{ values: FormValues; isNew: boolean } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const { results: zones, reload: reloadZones } = useFanOut((c) => getZone(api, c), [round]);

  useEffect(() => {
    let live = true;
    readRecords(api)
      .then(({ rows, apex }) => live && setResult({ key, rows, apex }))
      .catch((err: unknown) => live && setResult({ key, error: refusalText(err, t, "", core?.id) }));
    return () => {
      live = false;
    };
  }, [api, key, t, core?.id]);
  const current = result?.key === key ? result : null;
  const rows = current?.rows ?? [];
  const here = zones.find((r) => r.core.id === core?.id);
  const answered = here?.status === "ok" ? here.data : null;
  // The last answer stays shown while the zone is read again (an open editor of the bare domain stays open).
  const [last, setLast] = useState<{ coreId: string; zone: ZoneView } | null>(null);
  if (answered != null && core != null && (last?.zone !== answered || last.coreId !== core.id)) setLast({ coreId: core.id, zone: answered });
  const zone: ZoneView | null = answered ?? (here?.status === "loading" && last?.coreId === core?.id ? (last?.zone ?? null) : null);
  const notReady = zone?.coresNotReady ?? [];

  /** Every core reloads the store rows now (each answers its zone), then the page reads again. */
  async function refreshAll() {
    await Promise.allSettled(cores.filter((c) => c.joined !== false).map((c) => refreshZone(api, c)));
    setRound((r) => r + 1);
  }

  async function retry(target: CoreRef) {
    await refreshZone(api, target).catch(() => undefined);
    reloadZones();
  }

  /**
   * Runs a confirmed write: a refusal of a guard the administrator may pass
   * knowingly (a CAA set that stops the certificate renewal, an NS set that
   * delegates the zone away) is explained and, once confirmed, sent again
   * with its acknowledgement. Then every core reloads. True when written.
   */
  async function run(work: (acknowledge: string[]) => Promise<WriteAnswer>, done: (answer: WriteAnswer) => string, subdomain: string): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    let acknowledge: string[] = [];
    try {
      for (;;) {
        try {
          const answer = await work(acknowledge);
          const warnings = answer.warnings ?? [];
          setMessage({
            tone: "success",
            text: (
              <>
                {done(answer)}
                {warnings.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-sm" aria-label={t("done.warnings")}>
                    {warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
              </>
            ),
          });
          await refreshAll();
          return true;
        } catch (err) {
          const r = refusalOf(err, subdomain);
          const ack = r.kind === "caa-blocks" ? ACK_CAA_BLOCKS_CERTIFICATES : r.kind === "lock-out" ? ACK_NS_DELEGATES_AWAY : null;
          if (ack != null && !acknowledge.includes(ack)) {
            const which = r.kind === "caa-blocks" ? "caa" : "ns";
            // An NS set that delegates the zone away takes the platform off its own domain: the domain is typed,
            // and without the domain read there is nothing to type: the act stays refused until it is read.
            // The other forced acts keep the plain danger confirmation.
            const domain = zone?.domain ?? "";
            const typed = which === "ns";
            if (typed && domain === "") {
              setMessage({ tone: "danger", text: t("acknowledge.nsDomainUnknown") });
              return false;
            }
            const ok = await confirm({
              title: t(`acknowledge.${which}Title`),
              message: (
                <>
                  <p>{t(`acknowledge.${which}Body`)}</p>
                  <p className="mt-2">{t(which === "ns" ? "acknowledge.nsUndo" : "acknowledge.caaUndo")}</p>
                </>
              ),
              confirmLabel: t("acknowledge.confirm"),
              tone: "danger",
              ...(typed ? { typeToConfirm: domain } : {}),
            });
            if (ok) {
              acknowledge = [...acknowledge, ack];
              continue;
            }
            setMessage({ tone: "danger", text: t(`acknowledge.${which}Refused`) });
            return false;
          }
          setMessage({ tone: "danger", text: refusalText(err, t, subdomain, core?.id) });
          return false;
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(record: DnsRecord, isNew: boolean) {
    const replaces = rows.some((r) => r.subdomain === record.subdomain);
    const ok = await confirm({
      title: t(replaces ? "confirm.replaceTitle" : "confirm.addTitle", { name: record.subdomain }),
      message: (
        <>
          <RecordValues records={record.records} />
          <p className="mt-2">{t("confirm.body")}</p>
          {replaces && isNew && <p className="mt-2">{t("confirm.replacesExisting")}</p>}
        </>
      ),
      confirmLabel: t(replaces ? "confirm.replace" : "confirm.add"),
    });
    if (!ok) return;
    if (await run((ack) => setRecord(api, record, ack), () => t("done.saved", { name: record.subdomain }), record.subdomain)) setForm(null);
  }

  async function remove(record: DnsRecord) {
    const ok = await confirm({
      title: t("confirm.deleteTitle", { name: record.subdomain }),
      message: (
        <>
          <RecordValues records={record.records} />
          <p className="mt-2">{t("confirm.deleteBody")}</p>
          <p className="mt-2">{t("confirm.deleteUndo")}</p>
        </>
      ),
      confirmLabel: t("confirm.delete"),
      tone: "danger",
    });
    if (!ok) return;
    const deleted = await run(
      async () => {
        await deleteRecord(api, record.subdomain);
        return {};
      },
      () => t("done.deleted", { name: record.subdomain }),
      record.subdomain,
    );
    if (deleted && form?.values.subdomain === record.subdomain) setForm(null);
  }

  async function changeApex(change: ApexChange): Promise<boolean> {
    const ok = await confirm({
      title: t("apex.confirmTitle"),
      message: (
        <>
          {change.summary}
          <p>{t("apex.confirmBody")}</p>
        </>
      ),
      confirmLabel: t("apex.confirm"),
    });
    if (!ok) return false;
    const { row } = change;
    return run(
      async (ack) => {
        if (row != null) return setRecord(api, { subdomain: APEX, records: row }, ack);
        await deleteRecord(api, APEX);
        return {};
      },
      () => change.done,
      APEX,
    );
  }

  async function move(from: CoreRef, entry: ZoneView["staticEntries"][number]) {
    const ok = await confirm({
      title: t("files.confirmTitle", { name: entry.subdomain }),
      message: (
        <>
          <RecordValues records={entry.records} />
          <p className="mt-2">{t("files.confirmBody", { core: from.id })}</p>
          {entry.inStore === "different" && <p className="mt-2">{t("files.confirmReplaces")}</p>}
        </>
      ),
      confirmLabel: t("files.move"),
    });
    if (!ok) return;
    await run(
      (ack) => setRecord(api, { subdomain: entry.subdomain, records: entry.records }, ack),
      (answer) => t(answer.adopted === true ? "done.moved" : "done.saved", { name: entry.subdomain }),
      entry.subdomain,
    );
  }

  const columns: Column<DnsRecord>[] = [
    { key: "subdomain", header: t("col.name"), render: (r) => <code>{r.subdomain}</code> },
    { key: "records", header: t("col.records"), render: (r) => <RecordValues records={r.records} /> },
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
                  <Button variant="danger-outline" disabled={busy} onClick={() => remove(r)} aria-label={t("action.deleteId", { name: r.subdomain })}>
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
      <p className="mb-1 max-w-prose text-muted">{t("intro", { core: core?.id ?? "" })}</p>
      <p className="mb-1 max-w-prose text-sm text-muted">{t("propagation")}</p>
      <p className="mb-3 max-w-prose text-sm text-muted">{t("reserved")}</p>
      {readOnly && <Notice tone="warning">{t("readOnly")}</Notice>}
      {!readOnly && !mayWrite && <Notice>{t("noWrite")}</Notice>}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      <AppliedOn zones={zones} writer={core?.id ?? null} onRetry={retry} />
      <DomainMismatch zones={zones} />
      {mayWrite && zoneLocked && <Notice tone="warning">{t("zoneLocked")}</Notice>}
      {mayWrite && !zoneLocked && !mayZone && <Notice>{t("noZone")}</Notice>}
      {notReady.length > 0 && <Notice tone="warning">{t("notReady", { cores: notReady.join(", ") })}</Notice>}
      {here?.status === "loading" && zone == null && <p role="status">{t("loading")}</p>}
      {here?.status === "error" && <Notice tone="danger">{t("zoneError", { message: here.error.message })}</Notice>}
      {zone != null && (
        <ApexCard zone={zone} stored={current?.rows != null ? (current.apex ?? null) : undefined} editable={mayZone && notReady.length === 0} busy={busy} onChange={changeApex} />
      )}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && (
        <Notice tone="danger">
          <p>{current.error}</p>
          <Button variant="secondary" className="mt-2" onClick={() => setRound((r) => r + 1)}>
            {t("action.retry")}
          </Button>
        </Notice>
      )}
      {current?.rows != null && (
        <section aria-labelledby="dns-records" className="mb-4">
          <h2 id="dns-records" className="mb-2 text-lg font-medium">
            {t("stored")}
          </h2>
          <Table columns={columns} rows={rows} rowKey={(r) => r.subdomain} empty={t("none")} />
          {mayWrite && form == null && (
            <Button className="mt-2" onClick={() => setForm({ values: emptyForm(), isNew: true })}>
              {t("action.new")}
            </Button>
          )}
        </section>
      )}
      <FromFiles zones={zones} mayMove={mayZone} busy={busy} onMove={move} />
      {zone != null && <AnsweredByPlatform zone={zone} />}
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
            notReady={notReady}
            onSubmit={(record) => save(record, form.isNew)}
            onClose={() => setForm(null)}
          />
        )}
      </Modal>
      {/* After the forms, so its confirmation shows over them. */}
      {dialog}
    </section>
  );
}

/** How each text record type's values are typed: the hint, the field's height, and the problems that are its own. */
const TYPE_FIELD: Record<"a" | "aaaa" | "cname" | "txt", { hint: string; rows: number; problems: string[]; placeholder: string }> = {
  a: { hint: "form.listHint", rows: 2, problems: ["form.aInvalid"], placeholder: "192.0.2.10" },
  aaaa: { hint: "form.listHint", rows: 2, problems: ["form.aaaaInvalid"], placeholder: "2001:db8::10" },
  cname: { hint: "form.cnameHint", rows: 1, problems: ["form.cnameInvalid", "form.cnameOne", "form.cnameAlone"], placeholder: "host.example.com" },
  txt: { hint: "form.txtHint", rows: 2, problems: [], placeholder: "v=spf1 -all" },
};
const MX_PROBLEMS = ["form.mxTooMany", "form.mxPriority", "form.mxNull", "form.mxExchange"];
const CAA_PROBLEMS = ["form.caaTooMany", "form.caaValue", "form.caaIodef", "form.caaIssuer"];

interface Entry {
  type: RecordType;
  text: string;
  mx: MxRow[];
  caa: CaaRow[];
}

const hasValues = (values: FormValues, type: RecordType) =>
  type === "mx" ? (values.mx ?? []).length > 0 : type === "caa" ? (values.caa ?? []).length > 0 : values[type].trim() !== "";

/**
 * One name, its records as rows of a type (a list of the types the core
 * serves) and its values; another type is added with "Add a type" (each type
 * once per name). MX and CAA are typed as rows; while a core of an earlier
 * release is listed they cannot be added (it would drop the whole record).
 */
function RecordForm(props: { initial: FormValues; isNew: boolean; busy: boolean; notReady: string[]; onSubmit: (r: DnsRecord) => void; onClose: () => void }) {
  const { t } = useTranslation("dns");
  const [subdomain, setSubdomain] = useState(props.initial.subdomain);
  const [entries, setEntries] = useState<Entry[]>(() => {
    const present = RECORD_TYPES.filter((type) => hasValues(props.initial, type)).map((type) => ({
      type,
      text: type === "mx" || type === "caa" ? "" : props.initial[type],
      mx: props.initial.mx ?? [],
      caa: props.initial.caa ?? [],
    }));
    return present.length > 0 ? present : [{ type: "a", text: "", mx: [], caa: [] }];
  });
  const [problem, setProblem] = useState<string | null>(null);
  const title = props.isNew ? t("form.newTitle") : t("form.editTitle", { name: props.initial.subdomain });
  const unused = RECORD_TYPES.filter((type) => !entries.some((e) => e.type === type));
  const blocked = (type: RecordType) => props.notReady.length > 0 && (type === "mx" || type === "caa");
  const update = (i: number, patch: Partial<Entry>) => setEntries(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const addable = unused.filter((type) => !blocked(type));

  function submit(ev: FormEvent) {
    ev.preventDefault();
    const values: FormValues = { ...emptyForm(), subdomain };
    for (const e of entries) {
      if (e.type === "mx") values.mx = e.mx;
      else if (e.type === "caa") values.caa = e.caa;
      else values[e.type] = e.text;
    }
    const { record, problem: p } = recordOf(values);
    setProblem(p);
    if (record != null) props.onSubmit(record);
  }

  return (
    <form aria-label={title} onSubmit={submit}>
      <FormField label={t("form.name")} hint={t("form.nameHint")} error={problem === "form.nameInvalid" || problem === "form.nameAcme" ? t(problem) : null}>
        <TextInput value={subdomain} readOnly={!props.isNew} onChange={(e) => setSubdomain(e.target.value)} autoComplete="off" spellCheck={false} />
      </FormField>
      {props.notReady.length > 0 && <p className="mb-2 text-sm text-muted">{t("notReadyTypes", { cores: props.notReady.join(", ") })}</p>}
      {entries.map((entry, i) => {
        const typeName = t(`type.${entry.type}`);
        let values: ReactNode;
        if (entry.type === "mx") {
          values = <MxRowsEditor legend={typeName} rows={entry.mx} onChange={(mx) => update(i, { mx })} error={problem != null && MX_PROBLEMS.includes(problem) ? t(problem) : null} />;
        } else if (entry.type === "caa") {
          values = <CaaRowsEditor legend={typeName} rows={entry.caa} onChange={(caa) => update(i, { caa })} error={problem != null && CAA_PROBLEMS.includes(problem) ? t(problem) : null} />;
        } else {
          const field = TYPE_FIELD[entry.type];
          values = (
            <FormField label={t("form.values", { type: typeName })} hint={t(field.hint)} error={problem != null && field.problems.includes(problem) ? t(problem) : null}>
              <TextArea rows={field.rows} value={entry.text} placeholder={field.placeholder} onChange={(e) => update(i, { text: e.target.value })} className="font-mono" spellCheck={false} />
            </FormField>
          );
        }
        return (
          <fieldset key={i} className="mb-3 rounded border border-divider p-3">
            <legend className="sr-only">{t("form.entry", { n: i + 1 })}</legend>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-48">
                <FormField label={t("form.type")}>
                  <Select
                    value={entry.type}
                    onChange={(e) => {
                      const type = e.target.value as RecordType;
                      update(i, { type, mx: type === "mx" && entry.mx.length === 0 ? [{ priority: "10", exchange: "" }] : entry.mx, caa: type === "caa" && entry.caa.length === 0 ? [{ critical: false, tag: "issue", value: "" }] : entry.caa });
                    }}
                  >
                    {RECORD_TYPES.filter((type) => type === entry.type || unused.includes(type)).map((type) => (
                      <option key={type} value={type} disabled={type !== entry.type && blocked(type)}>
                        {t(`type.${type}`)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              {entries.length > 1 && (
                <Button variant="secondary" className="mb-3" onClick={() => setEntries(entries.filter((_, j) => j !== i))} aria-label={t("form.removeType", { type: typeName })}>
                  {t("form.remove")}
                </Button>
              )}
            </div>
            {values}
          </fieldset>
        );
      })}
      {addable.length > 0 && (
        <Button variant="secondary" className="mb-3" onClick={() => setEntries([...entries, { type: addable[0], text: "", mx: [], caa: [] }])}>
          {t("form.addType")}
        </Button>
      )}
      {problem === "form.empty" && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {t(problem)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={props.onClose}>
          {t("form.cancel")}
        </Button>
        <Button type="submit" disabled={props.busy}>
          {t("form.save")}
        </Button>
      </div>
    </form>
  );
}
