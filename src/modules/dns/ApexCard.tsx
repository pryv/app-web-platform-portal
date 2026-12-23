import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Modal, Table, TextArea, TextInput, type Column } from "../../contract";
import {
  APEX_TYPES,
  apexFormOf,
  apexValueFromForm,
  apexValueOf,
  describeApex,
  mergeApex,
  SOA_FIELDS,
  soaOf,
  type ApexForm,
  type ApexRow,
  type ApexSource,
  type ApexType,
  type ApexValue,
  type ZoneView,
} from "./api";
import { CaaRowsEditor, MxRowsEditor } from "./editors";

/**
 * The bare domain (`@`): what this core serves for each type and where it
 * comes from (the platform store, this core's files, generated, none), an
 * editor per type, "Take over from the files" (the served value written to
 * the platform store), and back to the files. The `@` row is written whole:
 * a change of one type keeps the row's other types.
 */

const MAIN: readonly ApexType[] = ["a", "aaaa", "mx", "txt", "caa"];
const ADVANCED: readonly ApexType[] = ["ns", "soa"];

export interface ApexChange {
  /** The row to write; null: the row is removed (every type back to the files or generated). */
  row: ApexRow | null;
  /** What changes, for the confirmation. */
  summary: ReactNode;
  /** The message once done. */
  done: string;
}

function SourceBadge(props: { source: ApexSource }) {
  const { t } = useTranslation("dns");
  return <span className="rounded border border-divider px-1.5 text-xs">{t(`source.${props.source ?? "none"}`)}</span>;
}

export function ApexCard(props: {
  zone: ZoneView;
  /** The stored `@` row; undefined while the list is not read (no write then: the row is written whole). */
  stored: ApexRow | null | undefined;
  /** The administrator may write it (dns:zone, not locked, every core ready). */
  editable: boolean;
  busy: boolean;
  onChange: (change: ApexChange) => Promise<boolean>;
}) {
  const { t } = useTranslation("dns");
  const { zone } = props;
  const [editing, setEditing] = useState<ApexType | null>(null);
  const canWrite = props.editable && props.stored !== undefined;
  const typeName = (type: ApexType) => t(`apexType.${type}`);
  const fromFiles = APEX_TYPES.filter((type) => zone.apex[type].source === "files");

  /** The value as served, in the row's shape: what a take-over writes. */
  const served = (type: ApexType): ApexValue => apexValueOf(type, zone.apex[type].value);

  function summaryOf(change: Partial<Record<ApexType, ApexValue | undefined>>): ReactNode {
    return (
      <ul className="mb-2">
        {Object.entries(change).map(([type, value]) => (
          <li key={type}>
            <span className="font-medium">{typeName(type as ApexType)}</span>{" "}
            {value === undefined ? (
              <span className="text-muted">{t("apex.backToFiles")}</span>
            ) : (
              <ValueLines type={type as ApexType} value={value} />
            )}
          </li>
        ))}
      </ul>
    );
  }

  async function apply(change: Partial<Record<ApexType, ApexValue | undefined>>, done: string): Promise<boolean> {
    const row = mergeApex(props.stored ?? null, change);
    return props.onChange({ row: Object.keys(row).length === 0 ? null : row, summary: summaryOf(change), done });
  }

  async function save(type: ApexType, value: ApexValue | undefined) {
    if (await apply({ [type]: value }, t("done.apexSaved", { type: typeName(type) }))) setEditing(null);
  }

  const takeOver = (types: ApexType[]) =>
    apply(Object.fromEntries(types.map((type) => [type, served(type)])), t("done.apexTakenOver", { types: types.map(typeName).join(", ") }));

  const columns: Column<ApexType>[] = [
    { key: "type", header: t("col.type"), className: "whitespace-nowrap", render: (type) => typeName(type) },
    {
      key: "value",
      header: t("col.value"),
      render: (type) => <ValueLines type={type} value={zone.apex[type].value} />,
    },
    { key: "source", header: t("col.source"), render: (type) => <SourceBadge source={zone.apex[type].source} /> },
    ...(canWrite
      ? [
          {
            key: "actions",
            header: t("col.actions"),
            render: (type: ApexType) => {
              const source = zone.apex[type].source;
              return (
                <span className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={props.busy} onClick={() => setEditing(type)} aria-label={t("apex.editId", { type: typeName(type) })}>
                    {t("action.edit")}
                  </Button>
                  {source === "files" && (
                    <Button variant="secondary" disabled={props.busy} onClick={() => takeOver([type])} aria-label={t("apex.takeOverId", { type: typeName(type) })}>
                      {t("apex.takeOver")}
                    </Button>
                  )}
                  {source === "store" && (
                    <Button variant="secondary" disabled={props.busy} onClick={() => apply({ [type]: undefined }, t("done.apexBack", { type: typeName(type) }))} aria-label={t("apex.backId", { type: typeName(type) })}>
                      {t("apex.back")}
                    </Button>
                  )}
                </span>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <section aria-labelledby="dns-apex" className="mb-4 rounded border border-divider bg-card p-4">
      <h2 id="dns-apex" className="mb-1 text-lg font-medium">
        {t("apex.title", { domain: zone.domain })}
      </h2>
      <p className="mb-2 text-sm text-muted">{t("apex.intro")}</p>
      <Table<ApexType> columns={columns} rows={MAIN} rowKey={(type) => type} />
      <details className="mt-3">
        <summary className="cursor-pointer font-medium">{t("apex.advanced")}</summary>
        <p className="my-2 text-sm text-muted">{t("apex.advancedHint")}</p>
        <Table<ApexType> columns={columns} rows={ADVANCED} rowKey={(type) => type} />
      </details>
      {canWrite && fromFiles.length > 1 && (
        <Button variant="secondary" className="mt-3" disabled={props.busy} onClick={() => takeOver(fromFiles)}>
          {t("apex.takeOverAll")}
        </Button>
      )}
      <Modal wide open={canWrite && editing != null} title={editing == null ? "" : t("apex.editTitle", { type: typeName(editing) })} onClose={() => setEditing(null)}>
        {canWrite && editing != null && (
          <ApexEditor
            key={editing}
            type={editing}
            zone={zone}
            stored={props.stored ?? null}
            busy={props.busy}
            onSubmit={(value) => save(editing, value)}
            onClose={() => setEditing(null)}
          />
        )}
      </Modal>
    </section>
  );
}

/** A served or typed value of the bare domain, one entry per line; an empty list says "none". */
function ValueLines(props: { type: ApexType; value: unknown }) {
  const { t } = useTranslation("dns");
  const shown = describeApex(props.type, props.value);
  if (shown.length === 0) return <span className="text-muted">{t("apex.none")}</span>;
  return (
    <ul className="font-mono text-sm">
      {shown.map((line, i) => (
        <li key={i} className="break-all">
          {line}
        </li>
      ))}
    </ul>
  );
}

/** The editor's starting point: the stored value, else the files' one; NS and SOA start empty when generated. */
function initialOf(type: ApexType, zone: ZoneView, stored: ApexRow | null): ApexValue {
  const source = zone.apex[type].source;
  if (source === "store" && stored?.[type] !== undefined) return stored[type];
  if (source === "generated") return type === "soa" ? {} : [];
  return apexValueOf(type, zone.apex[type].value);
}

function ApexEditor(props: { type: ApexType; zone: ZoneView; stored: ApexRow | null; busy: boolean; onSubmit: (value: ApexValue | undefined) => void; onClose: () => void }) {
  const { t } = useTranslation("dns");
  const { type, zone } = props;
  const [form, setForm] = useState<ApexForm>(() => apexFormOf(type, initialOf(type, zone, props.stored)));
  const [problem, setProblem] = useState<string | null>(null);
  const typeName = t(`apexType.${type}`);
  const servedSoa = soaOf(zone.apex.soa.value);
  const generatedNs = zone.apex.ns.source === "generated" ? describeApex("ns", zone.apex.ns.value) : [];

  function submit(ev: FormEvent) {
    ev.preventDefault();
    const { value, problem: p } = apexValueFromForm(type, form);
    setProblem(p);
    if (p == null) props.onSubmit(value);
  }

  const error = problem != null ? t(problem) : null;
  let body: ReactNode;
  if (type === "mx") body = <MxRowsEditor legend={typeName} rows={form.mx} onChange={(mx) => setForm({ ...form, mx })} error={error} />;
  else if (type === "caa") body = <CaaRowsEditor legend={typeName} rows={form.caa} onChange={(caa) => setForm({ ...form, caa })} error={error} />;
  else if (type === "soa") {
    body = (
      <>
        <p className="mb-2 text-sm text-muted">{t("apex.soaGenerated", { primary: servedSoa?.primary ?? "", serial: servedSoa?.serial ?? "" })}</p>
        {SOA_FIELDS.map((f) => (
          <FormField key={f} label={t(`soa.${f}`)} hint={f === "admin" ? t("soa.adminHint") : t("soa.secondsHint")}>
            <TextInput
              value={form.soa[f]}
              placeholder={servedSoa == null ? "" : String(servedSoa[f])}
              inputMode={f === "admin" ? undefined : "numeric"}
              spellCheck={false}
              onChange={(e) => setForm({ ...form, soa: { ...form.soa, [f]: e.target.value } })}
            />
          </FormField>
        ))}
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger">
            {error}
          </p>
        )}
      </>
    );
  } else {
    body = (
      <FormField label={typeName} hint={t(`apex.hint.${type}`)} error={error}>
        <TextArea
          rows={type === "txt" ? 3 : 2}
          value={form.text}
          placeholder={type === "ns" ? generatedNs.join("\n") : type === "a" ? "192.0.2.10" : type === "aaaa" ? "2001:db8::10" : "v=spf1 -all"}
          onChange={(e) => setForm({ ...form, text: e.target.value })}
          className="font-mono"
          spellCheck={false}
        />
      </FormField>
    );
  }

  return (
    <form aria-label={t("apex.editTitle", { type: typeName })} onSubmit={submit}>
      {body}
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
