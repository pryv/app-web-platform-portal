import { useTranslation } from "react-i18next";
import { FormField, Select, TextArea, TextInput } from "../../contract";
import { NS } from "./logic";
import { APPLICATION_TYPES, AUTH_METHODS, type FormProblems, type RegistrationForm } from "./registration";

/**
 * The registration fields of an application, for a creation or a draft.
 * `authMethods`: the token endpoint authentication methods offered (a draft
 * may not switch to or from `client_secret_basic`: register another app).
 */
export default function RegistrationFields(props: {
  form: RegistrationForm;
  onChange: (form: RegistrationForm) => void;
  problems: FormProblems;
  /** Show the problems (after a first attempt to send). */
  shown: boolean;
  authMethods?: readonly string[];
  disabled?: boolean;
  /** The audiences the platform offers (its `oauthPublisher.get` answer), or null when the core does not say: free text then. */
  audienceChoices?: readonly string[] | null;
}) {
  const { t } = useTranslation(NS);
  const { form, problems } = props;
  const set = <K extends keyof RegistrationForm>(k: K, v: RegistrationForm[K]) => props.onChange({ ...form, [k]: v });
  const error = (k: keyof RegistrationForm) => {
    const p = props.shown ? problems[k] : undefined;
    return p != null ? t(p.key, p.params) : undefined;
  };
  const methods = props.authMethods ?? AUTH_METHODS;
  const d = props.disabled === true;
  return (
    <fieldset disabled={d}>
      <FormField label={t("form.name")} error={error("name")}>
        <TextInput value={form.name} onChange={(e) => set("name", e.target.value)} autoComplete="off" />
      </FormField>
      <FormField label={t("form.description")} error={error("description")}>
        <TextArea rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} />
      </FormField>
      <FormField label={t("form.redirectUris")} hint={t("form.redirectUrisHint")} error={error("redirectUris")}>
        <TextArea rows={3} value={form.redirectUris} onChange={(e) => set("redirectUris", e.target.value)} spellCheck={false} />
      </FormField>
      <FormField label={t("form.scope")} hint={t("form.scopeHint")} error={error("scope")}>
        <TextInput value={form.scope} onChange={(e) => set("scope", e.target.value)} autoComplete="off" spellCheck={false} />
      </FormField>
      {props.audienceChoices != null ? (
        <AudienceChoices choices={props.audienceChoices} value={form.audiences} onChange={(v) => set("audiences", v)} error={error("audiences")} />
      ) : (
        <FormField label={t("form.audiences")} hint={t("form.audiencesHint")} error={error("audiences")}>
          <TextArea rows={2} value={form.audiences} onChange={(e) => set("audiences", e.target.value)} spellCheck={false} />
        </FormField>
      )}
      <FormField label={t("form.authMethod")} hint={t("form.authMethodHint")}>
        <Select value={form.authMethod} onChange={(e) => set("authMethod", e.target.value)} disabled={methods.length < 2}>
          {methods.map((m) => (
            <option key={m} value={m}>
              {t(`form.authMethods.${m}`)}
            </option>
          ))}
        </Select>
      </FormField>
      {form.authMethod === "private_key_jwt" && (
        <FormField label={t("form.jwksUri")} error={error("jwksUri")}>
          <TextInput value={form.jwksUri} onChange={(e) => set("jwksUri", e.target.value)} autoComplete="off" />
        </FormField>
      )}
      <label className="mb-3 flex items-center gap-2">
        <input type="checkbox" checked={form.refreshToken} onChange={(e) => set("refreshToken", e.target.checked)} />
        <span>{t("form.refreshToken")}</span>
      </label>
      <FormField label={t("form.applicationType")}>
        <Select value={form.applicationType} onChange={(e) => set("applicationType", e.target.value)}>
          {APPLICATION_TYPES.map((v) => (
            <option key={v} value={v}>
              {t(`form.applicationTypes.${v === "" ? "unset" : v}`)}
            </option>
          ))}
        </Select>
      </FormField>
      <details className="mb-3" open={props.shown && (["clientUri", "logoUri", "policyUri", "tosUri", "contacts"] as const).some((k) => problems[k] != null) ? true : undefined}>
        <summary className="cursor-pointer">{t("form.more")}</summary>
        <div className="mt-2">
          {(["clientUri", "logoUri", "policyUri", "tosUri"] as const).map((k) => (
            <FormField key={k} label={t(`form.${k}`)} error={error(k)}>
              <TextInput value={form[k]} onChange={(e) => set(k, e.target.value)} autoComplete="off" />
            </FormField>
          ))}
          <FormField label={t("form.contacts")} hint={t("form.contactsHint")} error={error("contacts")}>
            <TextArea rows={2} value={form.contacts} onChange={(e) => set("contacts", e.target.value)} />
          </FormField>
        </div>
      </details>
    </fieldset>
  );
}

/**
 * The audiences as choices from the platform's list. An audience the
 * registration lists that the platform no longer offers stays shown, checked
 * and marked, so the developer can remove it (the core would refuse it).
 */
function AudienceChoices(props: { choices: readonly string[]; value: string; onChange: (value: string) => void; error?: string }) {
  const { t } = useTranslation(NS);
  const selected = props.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const extra = selected.filter((a) => !props.choices.includes(a));
  const toggle = (a: string, on: boolean) => props.onChange((on ? [...selected, a] : selected.filter((x) => x !== a)).join("\n"));
  return (
    <fieldset className="mb-3">
      <legend className="font-medium">{t("form.audiences")}</legend>
      {props.choices.length === 0 && extra.length === 0 && <p className="text-sm text-muted">{t("form.audiencesNone")}</p>}
      {[...props.choices, ...extra].map((a) => (
        <label key={a} className="flex items-center gap-2">
          <input type="checkbox" checked={selected.includes(a)} onChange={(e) => toggle(a, e.target.checked)} />
          <code className="break-all">{a}</code>
          {extra.includes(a) && <span className="text-sm text-danger">{t("form.audienceNotOffered")}</span>}
        </label>
      ))}
      <span className="mt-1 block text-sm text-muted">{t("form.audiencesChoiceHint")}</span>
      {props.error != null && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {props.error}
        </span>
      )}
    </fieldset>
  );
}
