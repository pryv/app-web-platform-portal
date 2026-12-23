import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, FormField, Modal, Select, TextArea, TextInput, formatTime } from "../../contract";
import { fingerprintText, type SecretView } from "./api";
import {
  NOT_A_LOGIN,
  SMS_ENDPOINTS,
  SUCCESS_TYPES,
  emptyDraft,
  secretReasonKey,
  secretValue,
  type EndpointDraft,
  type SecretDraft,
  type SecretForm,
  type SmsEndpointId,
  type SuccessType,
} from "./secrets";

/** "Fingerprint 0f1e 2d3c." after a write, or nothing when the core gave none. */
export function NewFingerprint(props: { fp: string | null }) {
  const { t } = useTranslation("config");
  if (props.fp == null) return null;
  return (
    <>
      {" "}
      {t("secret.fingerprintWord")}{" "}
      {/* The full stop stays on the fingerprint's line. */}
      <span className="whitespace-nowrap">
        <Fingerprint fp={props.fp} />.
      </span>
    </>
  );
}

/** A fingerprint: monospace, its meaning as a tooltip, and for screen readers once per place (`explain` false: said before). */
export function Fingerprint(props: { fp: string; explain?: boolean }) {
  const { t } = useTranslation("config");
  const tip = t("secret.fingerprintTip");
  return (
    <code className="font-mono" title={tip} data-testid="fingerprint">
      {fingerprintText(props.fp)}
      {props.explain !== false && <span className="sr-only"> ({tip})</span>}
    </code>
  );
}

/**
 * What a core says of a secret key: whether the store holds one (its
 * fingerprint, by whom and when), what this core uses (the stored one, its
 * files' one, none), and why the stored one does not apply here. Never a value.
 */
export function SecretState(props: { view: SecretView; family: "platform" | "core"; core?: string }) {
  const { t } = useTranslation("config");
  const v = props.view;
  const lines: Array<{ key: string; node: ReactNode; tone?: "danger" | "muted" }> = [];
  lines.push({
    key: "row",
    node:
      v.set && v.fingerprint != null ? (
        <>
          {t("secret.set")}
          {t("secret.withFingerprint")} <Fingerprint fp={v.fingerprint} />
        </>
      ) : v.set ? (
        t("secret.set")
      ) : (
        t("secret.notSet")
      ),
  });
  if (v.set && v.updatedBy != null) {
    lines.push({
      key: "by",
      tone: "muted",
      node: t(`updatedBy.${v.updatedBy.kind}`, {
        defaultValue: v.updatedBy.kind,
        userId: v.updatedBy.userId ?? "",
        coreId: v.updatedBy.coreId,
        at: formatTime(v.updatedAt, { fallback: "" }),
      }),
    });
  }
  // What a fingerprint is, said once per cell to screen readers.
  const explained = v.set && v.fingerprint != null;
  const fpOrNone = (fp: string | null) => (fp != null ? <Fingerprint fp={fp} explain={!explained} /> : t("secret.noFingerprint"));
  // What this core uses.
  const src = v.effective.source;
  if (v.pinnedLocal) {
    lines.push({ key: "uses", node: v.local != null ? <>{t("secret.uses.pinned")} {fpOrNone(v.local.fingerprint)}</> : t("secret.uses.pinnedNone") });
  } else if (src === "platform-db" || src === "core-db") {
    lines.push({ key: "uses", node: t(src === "core-db" ? "secret.uses.coreRow" : "secret.uses.platformRow") });
  } else if (v.effective.set) {
    lines.push({ key: "uses", node: <>{t("secret.uses.files")} {fpOrNone(v.effective.fingerprint)}</> });
  } else {
    lines.push({ key: "uses", node: t("secret.uses.none") });
  }
  if (v.set && v.reason != null && !v.pinnedLocal) {
    const reason = secretReasonKey(v.reason, props.family);
    lines.push({ key: "reason", tone: "danger", node: reason != null ? t(reason) : t("secret.reason.other", { reason: v.detail ?? v.reason }) });
  } else if (v.set && v.opensHere === false && !v.pinnedLocal) {
    lines.push({ key: "reason", tone: "danger", node: t(secretReasonKey("secret-key", props.family) as string) });
  }
  // The files hold another one than the store row this core applies (the core gives the files' fingerprint under the
  // key of that row, so equal values have equal fingerprints).
  if (v.set && v.local != null && (src === "platform-db" || src === "core-db") && v.local.fingerprint !== v.effective.fingerprint) {
    lines.push({ key: "local", tone: "muted", node: <>{t("secret.filesOther")} {fpOrNone(v.local.fingerprint)}</> });
  }
  if (!v.set && v.local != null) lines.push({ key: "seed", tone: "muted", node: t("secret.notCopied") });
  return (
    <span className="block text-sm" data-testid="secret-state">
      {lines.map((l) => (
        <span key={l.key} className={`block ${l.tone === "danger" ? "text-danger" : l.tone === "muted" ? "text-muted" : ""}`}>
          {l.node}
        </span>
      ))}
    </span>
  );
}

/** What a submit gives back to the dialog: done (it closes, the typed value is dropped), or why not (the form stays). */
export type SecretSubmit = { done: true } | { error: string };

/**
 * Set or replace a secret: typed in password fields, never prefilled, sent
 * once on Save, dropped when the dialog closes (mounted while open only, its
 * state goes with it). Never put in a URL, the query cache, the storage or a
 * message. A "show what I type" switch shows the new value, never a stored one.
 */
export function SecretDialog(props: {
  title: string;
  keyName: string;
  form: SecretForm;
  /** A row exists: the new value replaces it. */
  replacing: boolean;
  /** Notes under the form (where it applies, the second factor, the destination it is sent to). */
  notes?: ReactNode;
  busy?: boolean;
  onSubmit: (value: unknown) => Promise<SecretSubmit>;
  onClose: () => void;
}) {
  const { t } = useTranslation("config");
  const fields = useId();
  const [draft, setDraft] = useState<SecretDraft>(() => emptyDraft(props.form));
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = sending || props.busy === true;
  // Nothing typed yet: there is nothing to send (a secret is never prefilled).
  const untouched = JSON.stringify(draft) === JSON.stringify(emptyDraft(props.form));

  async function submit() {
    const v = secretValue(draft);
    if ("error" in v) {
      setError(t(v.error, v.params ?? {}));
      return;
    }
    setSending(true);
    setError(null);
    try {
      const answer = await props.onSubmit(v.value);
      // Done: nothing typed is kept, even while the dialog is still on screen.
      if ("done" in answer) setDraft(emptyDraft(props.form));
      else setError(answer.error);
    } finally {
      setSending(false);
    }
  }

  const secretInput = (label: string, name: string, value: string, onChange: (v: string) => void) => (
    <TextInput
      aria-label={label}
      name={name}
      type={show ? "text" : "password"}
      autoComplete="new-password"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(ev) => onChange(ev.target.value)}
      {...NOT_A_LOGIN}
    />
  );

  return (
    // Not closed while the write is on its way (a confirmation of the core's refusal may be open over it).
    <Modal wide open title={props.title} onClose={() => !sending && props.onClose()}>
      <form
        aria-label={props.title}
        autoComplete="off"
        {...NOT_A_LOGIN}
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <p className="-mt-2 mb-3 font-mono text-sm text-muted" data-testid="secret-key">
          {props.keyName}
        </p>
        <p className="mb-2 text-sm text-muted">{t(props.replacing ? "secret.dialog.replaceIntro" : "secret.dialog.setIntro")}</p>
        <div id={fields}>
          {draft.form === "password" && (
            <FormField label={t(`secret.field.${props.keyName}`, { defaultValue: t("secret.field.value") })}>
              {secretInput(t(`secret.field.${props.keyName}`, { defaultValue: t("secret.field.value") }), "secret-value", draft.value, (value) => setDraft({ form: "password", value }))}
            </FormField>
          )}
          {draft.form === "smtpAuth" && (
            <>
              <FormField label={t("secret.field.smtpUser")}>
                <TextInput name="smtp-relay-account" autoComplete="off" autoCapitalize="off" spellCheck={false} value={draft.user} onChange={(ev) => setDraft({ ...draft, user: ev.target.value })} {...NOT_A_LOGIN} />
              </FormField>
              <FormField label={t("secret.field.smtpPass")}>{secretInput(t("secret.field.smtpPass"), "smtp-relay-secret", draft.pass, (pass) => setDraft({ ...draft, pass }))}</FormField>
            </>
          )}
          {draft.form === "smsEndpoints" && <SmsEndpointsForm draft={draft} show={show} onChange={setDraft} />}
          {draft.form === "json" && (
            <FormField label={t(`secret.field.${props.keyName}`, { defaultValue: t("secret.field.json") })} hint={t("secret.json.hint")}>
              <TextArea
                aria-label={t(`secret.field.${props.keyName}`, { defaultValue: t("secret.field.json") })}
                name="secret-json"
                rows={8}
                spellCheck={false}
                autoComplete="off"
                // A text area has no password type: its characters are masked (the browsers that know this property).
                className={`font-mono ${show ? "" : "[-webkit-text-security:disc]"}`}
                data-masked={show ? undefined : "true"}
                value={draft.text}
                onChange={(ev) => setDraft({ form: "json", text: ev.target.value })}
                {...NOT_A_LOGIN}
              />
            </FormField>
          )}
        </div>
        <Checkbox className="mb-3 text-sm" label={t("secret.dialog.show")} aria-controls={fields} checked={show} onChange={(ev) => setShow(ev.target.checked)} />
        {props.notes}
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger" data-testid="secret-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={sending} onClick={props.onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" disabled={busy || untouched}>
            {t(props.replacing ? "secret.action.replaceSave" : "secret.action.setSave")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The SMS provider's endpoints: per endpoint its URL, method, body template, headers (values hidden) and, to check a code, the success rule. */
function SmsEndpointsForm(props: { draft: Extract<SecretDraft, { form: "smsEndpoints" }>; show: boolean; onChange: (d: SecretDraft) => void }) {
  const { t } = useTranslation("config");
  const { draft } = props;
  const set = (id: SmsEndpointId, next: Partial<EndpointDraft>) => props.onChange({ ...draft, endpoints: { ...draft.endpoints, [id]: { ...draft.endpoints[id], ...next } } });
  return (
    <div className="mb-2">
      <p className="mb-2 text-sm text-muted">{t("secret.sms.intro")}</p>
      {SMS_ENDPOINTS.map((id) => {
        const e = draft.endpoints[id];
        const name = t(`secret.sms.endpoint.${id}`);
        return (
          <fieldset key={id} className="mb-3 rounded border border-divider p-2" data-endpoint={id}>
            <legend className="px-1 font-medium">
              <Checkbox label={t("secret.sms.use", { endpoint: name })} checked={e.use} onChange={(ev) => set(id, { use: ev.target.checked })} />
            </legend>
            {e.use && (
              <>
                {/* The URL and the body may carry a provider's key too (a query parameter, a template): hidden as the header values are. */}
                <FormField label={t("secret.sms.url", { endpoint: name })}>
                  <TextInput
                    name={`sms-${id}-address`}
                    type={props.show ? "text" : "password"}
                    inputMode="url"
                    autoComplete="new-password"
                    spellCheck={false}
                    value={e.url}
                    onChange={(ev) => set(id, { url: ev.target.value })}
                    {...NOT_A_LOGIN}
                  />
                </FormField>
                <FormField label={t("secret.sms.method", { endpoint: name })}>
                  <Select value={e.method} onChange={(ev) => set(id, { method: ev.target.value === "GET" ? "GET" : "POST" })}>
                    <option value="POST">POST</option>
                    <option value="GET">GET</option>
                  </Select>
                </FormField>
                <FormField label={t("secret.sms.body", { endpoint: name })} hint={t("secret.sms.bodyHint")}>
                  <TextArea
                    name={`sms-${id}-template`}
                    rows={3}
                    spellCheck={false}
                    autoComplete="off"
                    // A text area has no password type: its characters are masked (the browsers that know this property).
                    className={props.show ? "" : "[-webkit-text-security:disc]"}
                    data-masked={props.show ? undefined : "true"}
                    value={e.body}
                    onChange={(ev) => set(id, { body: ev.target.value })}
                    {...NOT_A_LOGIN}
                  />
                </FormField>
                <p className="font-medium">{t("secret.sms.headers")}</p>
                {e.headers.map((h, i) => (
                  <span key={i} className="mb-1 flex gap-2" data-testid="sms-header">
                    <TextInput
                      aria-label={t("secret.sms.headerName", { endpoint: name, n: i + 1 })}
                      name={`sms-${id}-header-${i + 1}`}
                      autoComplete="off"
                      spellCheck={false}
                      value={h.name}
                      onChange={(ev) => set(id, { headers: e.headers.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)) })}
                      {...NOT_A_LOGIN}
                    />
                    <TextInput
                      aria-label={t("secret.sms.headerValue", { endpoint: name, n: i + 1 })}
                      name={`sms-${id}-header-${i + 1}-value`}
                      type={props.show ? "text" : "password"}
                      autoComplete="new-password"
                      spellCheck={false}
                      value={h.value}
                      onChange={(ev) => set(id, { headers: e.headers.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)) })}
                      {...NOT_A_LOGIN}
                    />
                    <Button variant="secondary" aria-label={t("secret.sms.headerRemove", { endpoint: name, n: i + 1 })} onClick={() => set(id, { headers: e.headers.filter((_, j) => j !== i) })}>
                      {t("trustedApps.removeShort")}
                    </Button>
                  </span>
                ))}
                <Button variant="secondary" className="mb-2" aria-label={t("secret.sms.headerAddTo", { endpoint: name })} onClick={() => set(id, { headers: [...e.headers, { name: "", value: "" }] })}>
                  {t("secret.sms.headerAdd")}
                </Button>
                {id === "verify" && (
                  <>
                    <FormField label={t("secret.sms.successPath")} hint={t("secret.sms.successHint")}>
                      <TextInput autoComplete="off" spellCheck={false} value={e.successPath} onChange={(ev) => set(id, { successPath: ev.target.value })} {...NOT_A_LOGIN} />
                    </FormField>
                    <FormField label={t("secret.sms.successType")} hint={t("secret.sms.successTypeHint")}>
                      <Select value={e.successType} onChange={(ev) => set(id, { successType: (SUCCESS_TYPES as readonly string[]).includes(ev.target.value) ? (ev.target.value as SuccessType) : "text" })}>
                        {SUCCESS_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {t(`secret.sms.successTypes.${type}`)}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    {(e.successType === "text" || e.successType === "number") && (
                      <FormField label={t("secret.sms.successEquals")}>
                        <TextInput
                          inputMode={e.successType === "number" ? "decimal" : undefined}
                          autoComplete="off"
                          spellCheck={false}
                          value={e.successEquals}
                          onChange={(ev) => set(id, { successEquals: ev.target.value })}
                          {...NOT_A_LOGIN}
                        />
                      </FormField>
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
