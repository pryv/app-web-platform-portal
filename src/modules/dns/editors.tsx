import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select, TextInput } from "../../contract";
import { CAA_TAGS, MAX_CAA, MAX_MX, emptyCaaRow, emptyMxRow, type CaaRow, type CaaTag, type MxRow } from "./api";

/**
 * Row editors of the MX and CAA records, for a name of the zone and for the
 * bare domain: one row per record, added and removed one by one.
 */

function RowsFieldset(props: { legend: ReactNode; hint: ReactNode; error: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="mb-3">
      <legend className="font-medium">{props.legend}</legend>
      {props.children}
      <p className="mt-1 text-sm text-muted">{props.hint}</p>
      {props.error != null && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {props.error}
        </p>
      )}
    </fieldset>
  );
}

export function MxRowsEditor(props: { legend: ReactNode; rows: MxRow[]; onChange: (rows: MxRow[]) => void; error?: ReactNode; disabled?: boolean }) {
  const { t } = useTranslation("dns");
  const { rows, onChange } = props;
  const update = (i: number, patch: Partial<MxRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <RowsFieldset legend={props.legend} hint={t("form.mxHint")} error={props.error}>
      {rows.length === 0 && <p className="text-sm text-muted">{t("form.noRow")}</p>}
      {rows.map((row, i) => (
        <div key={i} className="mt-1 flex flex-wrap items-center gap-2">
          <TextInput
            className="w-24"
            inputMode="numeric"
            value={row.priority}
            disabled={props.disabled}
            onChange={(e) => update(i, { priority: e.target.value })}
            aria-label={t("form.mxPriorityN", { n: i + 1 })}
          />
          <TextInput
            className="min-w-48 flex-1 font-mono"
            value={row.exchange}
            disabled={props.disabled}
            placeholder="mail.example.net"
            spellCheck={false}
            onChange={(e) => update(i, { exchange: e.target.value })}
            aria-label={t("form.mxExchangeN", { n: i + 1 })}
          />
          <Button variant="secondary" disabled={props.disabled} onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={t("form.removeRowN", { n: i + 1 })}>
            {t("form.remove")}
          </Button>
        </div>
      ))}
      {rows.length < MAX_MX && (
        <Button variant="secondary" className="mt-2" disabled={props.disabled} onClick={() => onChange([...rows, emptyMxRow()])}>
          {t("form.addMx")}
        </Button>
      )}
    </RowsFieldset>
  );
}

export function CaaRowsEditor(props: { legend: ReactNode; rows: CaaRow[]; onChange: (rows: CaaRow[]) => void; error?: ReactNode; disabled?: boolean }) {
  const { t } = useTranslation("dns");
  const { rows, onChange } = props;
  const update = (i: number, patch: Partial<CaaRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <RowsFieldset legend={props.legend} hint={t("form.caaHint")} error={props.error}>
      {rows.length === 0 && <p className="text-sm text-muted">{t("form.noRow")}</p>}
      {rows.map((row, i) => (
        <div key={i} className="mt-1 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={row.critical} disabled={props.disabled} onChange={(e) => update(i, { critical: e.target.checked })} aria-label={t("form.caaCriticalN", { n: i + 1 })} />
            {t("form.caaCritical")}
          </label>
          <Select className="w-32" value={row.tag} disabled={props.disabled} onChange={(e) => update(i, { tag: e.target.value as CaaTag })} aria-label={t("form.caaTagN", { n: i + 1 })}>
            {CAA_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </Select>
          <TextInput
            className="min-w-48 flex-1 font-mono"
            value={row.value}
            disabled={props.disabled}
            placeholder={row.tag === "iodef" ? "mailto:security@example.net" : "letsencrypt.org"}
            spellCheck={false}
            onChange={(e) => update(i, { value: e.target.value })}
            aria-label={t("form.caaValueN", { n: i + 1 })}
          />
          <Button variant="secondary" disabled={props.disabled} onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={t("form.removeRowN", { n: i + 1 })}>
            {t("form.remove")}
          </Button>
        </div>
      ))}
      {rows.length < MAX_CAA && (
        <Button variant="secondary" className="mt-2" disabled={props.disabled} onClick={() => onChange([...rows, emptyCaaRow()])}>
          {t("form.addCaa")}
        </Button>
      )}
    </RowsFieldset>
  );
}
