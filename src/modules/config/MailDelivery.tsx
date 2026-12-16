import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Modal, Notice, TextInput, useConfirm, type CoreRef } from "../../contract";
import { fingerprintText, secretView, writeFailure, type WriteFailure } from "./api";
import { writeCoreRowAnswer, type CoreConfigList } from "./coreConfig";
import { SecretState } from "./SecretField";
import { MAIL_DELIVERY_KEYS, NOT_A_LOGIN } from "./secrets";

const [HOST, PORT, SECURE, AUTH] = MAIL_DELIVERY_KEYS;

/** The mail type of the test send (a template every core ships). */
const TEST_TYPE = "welcome-email";

type Admin = (path: string, init?: RequestInit) => Promise<unknown>;
type Step = { key: string; value: unknown; clear: boolean; label: string };
type Outcome = { key: string; ok: boolean; text: string };

/**
 * The mail delivery of one core: the SMTP host, port and TLS, and the
 * credential sent there, written together through that core in this order
 * (a change of the host, the port or TLS removes the stored credential in the
 * same write, `clearSecrets`: the new one is written right after). The
 * credential is typed in password fields, sent once and dropped once written;
 * when its write did not happen it stays in the form. Then a test mail through
 * that core, to an address the administrator types.
 */
export default function MailDelivery(props: {
  core: CoreRef;
  list: CoreConfigList;
  admin: Admin;
  /** The writes: sent once, never repeated after a step-up (the credential is in a body). */
  writeOnce: Admin;
  /** A recent second factor, asked for before the first write (so no write is refused for it, and none is sent twice). */
  stepUp: () => Promise<void>;
  failureText: (f: Exclude<WriteFailure, { kind: "stale" }>) => string;
  /** `wrote`: a row changed (the page reads the core's list again). */
  onClose: (wrote: boolean) => void;
}) {
  const { t } = useTranslation("config");
  const { core, list } = props;
  const ids = useId();
  const entry = (key: string) => list.entries.find((e) => e.key === key);
  const auth = (() => {
    const e = entry(AUTH);
    return e != null ? secretView(e) : null;
  })();
  const now = {
    host: typeof entry(HOST)?.effective === "string" ? (entry(HOST)?.effective as string) : "",
    port: typeof entry(PORT)?.effective === "number" ? String(entry(PORT)?.effective) : "",
    secure: entry(SECURE)?.effective === true,
  };
  const [host, setHost] = useState(now.host);
  const [port, setPort] = useState(now.port);
  const [secure, setSecure] = useState(now.secure);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrote, setWrote] = useState(false);
  const [rev, setRev] = useState(list.rev);
  const [recipient, setRecipient] = useState("");
  const [tested, setTested] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dialog, confirm] = useConfirm();
  // The writes go on once started: the dialog stays until they are done, so their outcome is said.
  const close = () => {
    if (!busy) props.onClose(wrote);
  };

  /** The writes of the form, in order, or why the form refuses them. */
  function plan(): Step[] | string {
    const h = host.trim();
    const p = port.trim();
    const steps: Step[] = [];
    if (h === "") return t("mailDelivery.invalid.host");
    if (!/^\d+$/.test(p) || Number(p) < 1 || Number(p) > 65535) return t("mailDelivery.invalid.port");
    const typed = user.trim() !== "" || pass !== "";
    if (typed && (user.trim() === "" || pass === "")) return t("secret.invalid.smtpAuth");
    // The stored credential was entered for the destination now (host, port, TLS): a new destination needs its own.
    const stored = auth?.set === true;
    const moves = h !== now.host || p !== now.port || secure !== now.secure;
    if (moves && stored && !typed) return t("mailDelivery.invalid.newCredential", { host: now.host, newHost: h });
    if (h !== now.host) steps.push({ key: HOST, value: h, clear: stored, label: t("mailDelivery.step.host", { value: h }) });
    if (p !== now.port) steps.push({ key: PORT, value: Number(p), clear: stored, label: t("mailDelivery.step.port", { value: p }) });
    if (secure !== now.secure) steps.push({ key: SECURE, value: secure, clear: stored, label: t(secure ? "mailDelivery.step.tlsOn" : "mailDelivery.step.tlsOff") });
    if (typed) steps.push({ key: AUTH, value: { user: user.trim(), pass }, clear: false, label: t("mailDelivery.step.credential") });
    return steps.length === 0 ? t("mailDelivery.invalid.nothing") : steps;
  }

  /** The text of a step written, with the stored secrets it removed (or failed to remove). */
  function writtenText(s: Step, answer: { fingerprint: string | null; clearedSecrets: string[]; notClearedSecrets: string[] }): string {
    const out = [t("mailDelivery.written", { step: s.label })];
    if (s.key === AUTH && answer.fingerprint != null) out.push(t("secret.fingerprintShort", { fingerprint: fingerprintText(answer.fingerprint) }));
    if (answer.clearedSecrets.length > 0) out.push(t("perCore.secretBound.cleared", { core: core.id, secrets: answer.clearedSecrets.join(", ") }));
    if (answer.notClearedSecrets.length > 0) out.push(t("perCore.secretBound.notCleared", { core: core.id, secrets: answer.notClearedSecrets.join(", ") }));
    return out.join(" ");
  }

  async function save() {
    const steps = plan();
    if (typeof steps === "string") {
      setError(steps);
      return;
    }
    setError(null);
    const ok = await confirm({
      title: t("mailDelivery.confirmTitle", { core: core.id }),
      message: (
        <div className="text-sm">
          <p className="mb-2">{t("mailDelivery.confirmBody", { core: core.id })}</p>
          <ol className="mb-2 list-decimal pl-6" data-testid="mail-steps">
            {steps.map((s) => (
              <li key={s.key}>{s.label}</li>
            ))}
          </ol>
          {steps.some((s) => s.clear) && <p className="text-danger">{t("mailDelivery.clears", { core: core.id })}</p>}
          <p className="text-muted">{t("state.stepUp")}</p>
        </div>
      ),
      confirmLabel: t("mailDelivery.confirm"),
    });
    if (!ok) return;
    setBusy(true);
    setOutcomes(null);
    try {
      await props.stepUp();
    } catch (err) {
      const f = writeFailure(err);
      setError(f.kind === "stale" ? t("perCore.stale") : props.failureText(f));
      setBusy(false);
      return;
    }
    const done: Outcome[] = [];
    let at = rev;
    let stopped = false;
    let credentialWritten = false;
    for (const s of steps) {
      if (stopped) {
        done.push({ key: s.key, ok: false, text: t("mailDelivery.notWritten", { step: s.label }) });
        continue;
      }
      try {
        const answer = await writeCoreRowAnswer(props.writeOnce, core.id, s.key, s.value, at, s.clear);
        // The revision after the whole write (the removals of the stored credential included).
        at = answer.rev ?? at;
        setWrote(true);
        if (s.key === AUTH) credentialWritten = true;
        done.push({ key: s.key, ok: answer.notClearedSecrets.length === 0, text: writtenText(s, answer) });
      } catch (err) {
        const f = writeFailure(err);
        stopped = true;
        done.push({ key: s.key, ok: false, text: f.kind === "stale" ? t("perCore.stale") : t("mailDelivery.refused", { step: s.label, reason: props.failureText(f) }) });
      }
    }
    setRev(at);
    // The credential is dropped once written; not written, it stays in the form to save again.
    if (credentialWritten) {
      setUser("");
      setPass("");
    } else if (steps.some((s) => s.key === AUTH)) {
      done.push({ key: "kept", ok: false, text: t("mailDelivery.credentialKept") });
    }
    setOutcomes(done);
    setBusy(false);
  }

  async function sendTest() {
    setTested(null);
    setBusy(true);
    try {
      const body = (await props.admin("admin/mail/send-test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: TEST_TYPE, lang: "en", recipient: recipient.trim() }),
      })) as { sent?: unknown } | null;
      setTested(body?.sent === true ? { tone: "success", text: t("mailDelivery.test.sent", { recipient: recipient.trim(), core: core.id }) } : { tone: "danger", text: t("mailDelivery.test.notSent", { core: core.id }) });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
      setTested({ tone: "danger", text: t("mailDelivery.test.failed", { core: core.id, message }) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal wide open title={t("mailDelivery.title", { core: core.id })} onClose={close}>
      <p className="mb-2 text-sm text-muted">{t("mailDelivery.intro", { core: core.id })}</p>
      <div className="mb-3 text-sm" data-testid="mail-now">
        <p>{t("mailDelivery.now", { host: now.host === "" ? t("value.none") : now.host, port: now.port === "" ? t("value.none") : now.port, tls: t(now.secure ? "mailDelivery.tlsOn" : "mailDelivery.tlsOff") })}</p>
        {auth != null && (
          <div className="mt-1">
            <span className="font-medium">{t("mailDelivery.credential")}</span>
            <SecretState view={auth} family="core" core={core.id} />
          </div>
        )}
      </div>
      <form
        aria-label={t("mailDelivery.title", { core: core.id })}
        autoComplete="off"
        {...NOT_A_LOGIN}
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
        }}
      >
        <FormField label={t("label.services.email.smtp.host")}>
          <TextInput name="smtp-relay-host" autoComplete="off" spellCheck={false} value={host} onChange={(ev) => setHost(ev.target.value)} {...NOT_A_LOGIN} />
        </FormField>
        <FormField label={t("label.services.email.smtp.port")}>
          <TextInput name="smtp-relay-port" inputMode="numeric" autoComplete="off" value={port} onChange={(ev) => setPort(ev.target.value)} {...NOT_A_LOGIN} />
        </FormField>
        <label className="mb-3 inline-flex items-center gap-2">
          <input type="checkbox" checked={secure} onChange={(ev) => setSecure(ev.target.checked)} />
          <span className="font-medium">{t("label.services.email.smtp.secure")}</span>
        </label>
        <fieldset className="mb-3 rounded border border-divider p-2">
          <legend className="px-1 font-medium">{t("mailDelivery.newCredential")}</legend>
          <p className="mb-2 text-sm text-muted">{t(auth?.set === true ? "mailDelivery.credentialReplace" : "mailDelivery.credentialSet")}</p>
          <FormField label={t("secret.field.smtpUser")}>
            <TextInput name="smtp-relay-account" autoComplete="off" autoCapitalize="off" spellCheck={false} value={user} onChange={(ev) => setUser(ev.target.value)} {...NOT_A_LOGIN} />
          </FormField>
          <FormField label={t("secret.field.smtpPass")}>
            <TextInput
              id={`${ids}-pass`}
              name="smtp-relay-secret"
              aria-label={t("secret.field.smtpPass")}
              type={show ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              value={pass}
              onChange={(ev) => setPass(ev.target.value)}
              {...NOT_A_LOGIN}
            />
          </FormField>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" aria-controls={`${ids}-pass`} checked={show} onChange={(ev) => setShow(ev.target.checked)} />
            {t("secret.dialog.show")}
          </label>
        </fieldset>
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger" data-testid="mail-error">
            {error}
          </p>
        )}
        {outcomes != null && (
          <Notice tone={outcomes.every((o) => o.ok) ? "success" : "danger"}>
            <ul className="list-disc pl-6" data-testid="mail-outcomes">
              {outcomes.map((o) => (
                <li key={o.key}>{o.text}</li>
              ))}
            </ul>
          </Notice>
        )}
        <div className="mb-4 flex gap-2">
          <Button type="submit" disabled={busy}>
            {t("action.save")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {t("mailDelivery.close")}
          </Button>
        </div>
      </form>
      <form
        aria-label={t("mailDelivery.test.title", { core: core.id })}
        className="border-t border-divider pt-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          void sendTest();
        }}
      >
        <p className="mb-2 font-medium">{t("mailDelivery.test.title", { core: core.id })}</p>
        <p className="mb-2 text-sm text-muted">{t("mailDelivery.test.intro")}</p>
        <FormField label={t("mailDelivery.test.recipient")}>
          <TextInput type="email" autoComplete="email" value={recipient} onChange={(ev) => setRecipient(ev.target.value)} />
        </FormField>
        {tested != null && <Notice tone={tested.tone}>{tested.text}</Notice>}
        <Button type="submit" variant="secondary" disabled={busy || recipient.trim() === ""}>
          {t("mailDelivery.test.send")}
        </Button>
      </form>
      {dialog}
    </Modal>
  );
}
