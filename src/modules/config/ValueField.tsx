import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Select, TableScroll, TextArea, TextInput } from "../../contract";
import { DURATION_UNITS, PORTAL_APP_ID, entryTrusts, hintKey, hintParams, rowParts, trustedRow, type Editor, type Translate } from "./keys";
import HostingsField, { type HostingCore } from "./HostingsField";
import { AdapterRoutesField, HostedSitesField } from "./SitesField";

/**
 * The form field of a value, after its editor (keys.ts editorFor): the
 * platform tab and the per-core tab edit a value with it.
 */
export function ValueField(props: {
  editor: Editor;
  label: string;
  /** The store value in force, as shown (undefined: no store value). */
  stored?: string;
  draft: string | string[];
  error: string | null;
  /** The origin this portal is opened from (the trusted applications mark its own entry). */
  portalOrigin?: string;
  /** The cores and the hosting each one names (the hostings editor). */
  cores?: readonly HostingCore[];
  /** The entries of this core's own files beside a row merged with them by name (the sites and routes editors name them). */
  files?: readonly string[];
  onChange: (draft: string | string[]) => void;
}) {
  const { t } = useTranslation("config");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const { editor, draft, onChange } = props;
  if (editor.kind === "hostings") {
    return <HostingsField label={props.label} hint={t(hintKey(editor))} error={props.error} draft={Array.isArray(draft) ? draft.join("") : draft} cores={props.cores ?? []} onChange={onChange} />;
  }
  if (editor.kind === "hostedSites" || editor.kind === "adapterRoutes") {
    const Field = editor.kind === "hostedSites" ? HostedSitesField : AdapterRoutesField;
    return <Field label={props.label} hint={t(hintKey(editor))} error={props.error} draft={Array.isArray(draft) ? draft.join("") : draft} files={props.files ?? []} onChange={onChange} />;
  }
  const base = t(hintKey(editor), hintParams(editor, tr));
  // A key that only lengthens: the value in force is the floor of a write (the core refuses below it, no pre-check here).
  // A limiter: its lax bound is the release's default.
  const hint =
    editor.kind === "number" && editor.lengthenOnly === true
      ? `${base} ${props.stored == null ? t("hint.lengthenOnlyNone") : t("hint.lengthenOnly", { current: props.stored })}`
      : (editor.kind === "number" || editor.kind === "duration") && editor.limit === true
        ? `${base} ${t("hint.limit")}`
        : base;
  if (editor.kind === "strict") {
    return (
      <div className="mb-3" data-testid="strict-switch">
        <p className="font-medium">{props.label}</p>
        <p className="mt-1">{t(`strict.set-${String(editor.value)}`)}</p>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </div>
    );
  }
  if (editor.kind === "trustedApps") {
    return <TrustedAppsField label={props.label} hint={hint} error={props.error} draft={Array.isArray(draft) ? draft : [draft]} portalOrigin={props.portalOrigin ?? ""} onChange={onChange} />;
  }
  if (editor.kind === "boolean") {
    return (
      <div className="mb-3">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={draft === "true"} onChange={(ev) => onChange(ev.target.checked ? "true" : "false")} />
          <span className="font-medium">{props.label}</span>
        </label>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </div>
    );
  }
  if (editor.kind === "duration") {
    const [amount = "", unit = "s"] = Array.isArray(draft) ? draft : [draft, "s"];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        <span className="flex gap-2">
          <TextInput type="text" inputMode="decimal" aria-label={t("duration.amount")} value={amount} onChange={(ev) => onChange([ev.target.value, unit])} />
          <Select aria-label={t("duration.unit")} value={unit} onChange={(ev) => onChange([amount, ev.target.value])}>
            {DURATION_UNITS.map((u) => (
              <option key={u.id} value={u.id}>
                {t(`duration.${u.id}`)}
              </option>
            ))}
          </Select>
        </span>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  if (editor.kind === "terms") {
    const [url = "", version = ""] = Array.isArray(draft) ? draft : [draft, ""];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        <FormField label={t("terms.url")}>
          <TextInput type="text" inputMode="url" value={url} onChange={(ev) => onChange([ev.target.value, version])} />
        </FormField>
        <FormField label={t("terms.version")}>
          <TextInput type="text" value={version} onChange={(ev) => onChange([url, ev.target.value])} />
        </FormField>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  if (editor.kind === "list" && editor.options != null) {
    const selected = Array.isArray(draft) ? draft : [];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        {editor.options.map((o) => (
          <label key={o} className="mr-4 inline-flex items-center gap-1">
            <input
              type="checkbox"
              checked={selected.includes(o)}
              onChange={(ev) => onChange(ev.target.checked ? [...selected, o] : selected.filter((x) => x !== o))}
            />
            {o}
          </label>
        ))}
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  let control: ReactNode;
  if (editor.kind === "enum") {
    const options = editor.options;
    control = (
      <Select value={String(draft)} onChange={(ev) => onChange(ev.target.value)}>
        {!options.includes(String(draft)) && <option value={String(draft)}>{String(draft)}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  } else if (editor.kind === "list" || editor.kind === "numberList" || editor.kind === "peers" || editor.kind === "json") {
    control = (
      <TextArea
        rows={editor.kind === "json" ? 6 : 4}
        value={Array.isArray(draft) ? draft.join("\n") : draft}
        onChange={(ev) => onChange(editor.kind === "json" ? ev.target.value : ev.target.value.split("\n"))}
      />
    );
  } else {
    const unit = editor.kind === "number" ? editor.unit : undefined;
    const input = (
      <TextInput
        // The core checks the value against the key's schema and says why it refuses one.
        type="text"
        inputMode={editor.kind === "url" ? "url" : editor.kind === "number" ? "numeric" : editor.kind === "text" && editor.format === "email" ? "email" : "text"}
        value={String(draft)}
        onChange={(ev) => onChange(ev.target.value)}
      />
    );
    control =
      unit == null ? (
        input
      ) : (
        <span className="flex items-center gap-2">
          {input}
          <span className="mt-1 text-muted">{t(`unitName.${unit}`)}</span>
        </span>
      );
  }
  return (
    <FormField label={props.label} hint={hint} error={props.error}>
      {control}
    </FormField>
  );
}

/**
 * The trusted applications, one entry per row (app id, origin pattern). The
 * entry that trusts this portal from the origin it is opened from is marked,
 * and cannot be removed while it is the only one (the core refuses a value
 * without it: 409 `would-lock-out`); the core's dry run is the authority.
 */
function TrustedAppsField(props: { label: string; hint: string; error: string | null; draft: string[]; portalOrigin: string; onChange: (draft: string[]) => void }) {
  const { t } = useTranslation("config");
  const rows = props.draft.map(rowParts);
  const trustsPortal = (r: { appId: string; origin: string }) =>
    props.portalOrigin !== "" && entryTrusts({ appId: r.appId.trim(), origin: r.origin.trim() }, PORTAL_APP_ID, props.portalOrigin);
  const portalRows = rows.filter(trustsPortal).length;
  const write = (next: Array<{ appId: string; origin: string }>) => props.onChange(next.map((r) => trustedRow(r.appId, r.origin)));
  return (
    <fieldset className="mb-3">
      <legend className="font-medium">{props.label}</legend>
      <TableScroll>
        <table className="mb-2 w-full text-sm">
          <thead>
            <tr>
              <th className="text-left">{t("trustedApps.appId")}</th>
              <th className="text-left">{t("trustedApps.origin")}</th>
              <th>
                <span className="sr-only">{t("col.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const mine = trustsPortal(r);
              const only = mine && portalRows === 1;
              return (
                <tr key={i} data-testid="trusted-row">
                  <td className="pr-2">
                    <TextInput aria-label={t("trustedApps.appIdOf", { n: i + 1 })} value={r.appId} onChange={(ev) => write(rows.map((x, j) => (j === i ? { ...x, appId: ev.target.value } : x)))} />
                  </td>
                  <td className="pr-2">
                    <TextInput aria-label={t("trustedApps.originOf", { n: i + 1 })} value={r.origin} onChange={(ev) => write(rows.map((x, j) => (j === i ? { ...x, origin: ev.target.value } : x)))} />
                    {mine && <span className="block text-sm text-muted">{only ? t("trustedApps.thisPortalOnly") : t("trustedApps.thisPortal")}</span>}
                  </td>
                  <td>
                    <Button variant="secondary" disabled={only} aria-label={t("trustedApps.remove", { n: i + 1 })} onClick={() => write(rows.filter((_, j) => j !== i))}>
                      {t("trustedApps.removeShort")}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {portalRows === 0 && props.portalOrigin !== "" && (
        <p className="mb-2 text-sm text-danger" data-testid="no-portal-entry">
          {t("trustedApps.noPortal", { appId: PORTAL_APP_ID, origin: props.portalOrigin })}
        </p>
      )}
      <Button variant="secondary" onClick={() => write([...rows, { appId: "", origin: "" }])}>
        {t("trustedApps.add")}
      </Button>
      <span className="mt-1 block text-sm text-muted">{props.hint}</span>
      {props.error != null && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {props.error}
        </span>
      )}
    </fieldset>
  );
}
