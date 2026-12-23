import type { TFunction } from "i18next";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, type SpaceId } from "../../contract";
import { ADMIN_HAS_DELEGATE, ADMIN_MFA_REQUIRED } from "../session";
import { SIGN_IN_REFUSALS } from "../signInIdentifier";
import { useShell } from "../shellContext";
import { Card, RecoveryHelp } from "./parts";
import SecondFactorSetup from "./SecondFactorSetup";

const input = "mt-1 block w-full rounded border border-divider bg-body px-2 py-1";
const button = "rounded bg-primary-fill px-3 py-1.5 text-white disabled:opacity-60";
/** The sign-in forms keep to a readable width instead of the whole window. */
const FORM_WIDTH = "max-w-md";

/**
 * Pryv sign-in on the account's home core, then the second factor when the
 * account has one. On a setup step (`setup`) with the setup session open, an
 * account can also be created there first: registration may be closed until
 * the setup is finished, and the setup session is what the core accepts then.
 */
export default function SignIn(props: { space: SpaceId; setup?: boolean }) {
  const { t } = useTranslation();
  const shell = useShell();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = props.space === "admin";
  const session = shell.session;

  const run = async (event: FormEvent, act: () => Promise<void>) => {
    event.preventDefault();
    setBusy(true);
    try {
      await act();
    } finally {
      setBusy(false);
    }
  };

  const reason = session.status === "signed-out" ? session.error : null;
  const failure = session.status === "mfa" ? session.error : reason === "idle" || reason === "session-ended" || reason === ADMIN_HAS_DELEGATE ? null : reason;
  // A refusal before the password was sent (not a username or an email, no account with the email): a sentence.
  const error = failure != null && session.status === "signed-out" && SIGN_IN_REFUSALS.includes(failure) ? t(`signIn.refusal.${failure}`) : failure;

  if (session.status === "mfa") {
    return (
      <div className={FORM_WIDTH}>
        <Card title={t("signIn.mfaTitle")} page>
          <form onSubmit={(e) => run(e, () => shell.verifyMfa(code, { admin }))} className="space-y-3">
            <p className="text-muted">{t("signIn.mfaIntro")}</p>
            <label className="block">
              {t("signIn.mfaCode")}
              {/* The step that follows the password: the code field takes the focus. */}
              <input className={input} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" required autoFocus />
            </label>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className={button} disabled={busy}>
                {t("signIn.mfaSubmit")}
              </button>
              <button type="button" className="text-primary underline" onClick={() => shell.signOut()} disabled={busy}>
                {t("signIn.otherAccount")}
              </button>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className={FORM_WIDTH}>
    <Card title={t("signIn.title")} page>
      <form onSubmit={(e) => run(e, () => shell.signIn(username, password, { admin }))} className="space-y-3">
        {reason === "idle" && <p role="status">{t("signIn.idle")}</p>}
        {reason === "session-ended" && <p role="status">{t("signIn.sessionEnded")}</p>}
        {reason === ADMIN_HAS_DELEGATE && <p role="alert" className="text-danger">{t("signIn.hasDelegateEnded")}</p>}
        <p className="text-muted">{t(props.setup === true ? "signIn.setupIntro" : admin ? "signIn.adminIntro" : "signIn.developerIntro")}</p>
        <label className="block">
          {t("signIn.identifier")}
          <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label className="block">
          {t("signIn.password")}
          <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
        {/* No shell command fixes a refused password: the guide covers the administration's locked-out cases. */}
        {error && admin && props.setup !== true && <RecoveryHelp />}
        <button type="submit" className={button} disabled={busy}>
          {t("signIn.submit")}
        </button>
      </form>
      {props.setup === true && shell.setup.open && <SetupRegister />}
    </Card>
    </div>
  );
}

/** A refusal of the registration, as a sentence. */
function registerError(err: unknown, t: TFunction): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return t("signIn.register.taken");
    if (err.status === 400 || err.status === 403) return t("signIn.register.refused", { message: err.message });
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Create the account that becomes the first administrator, with the setup session; then it is signed in. */
function SetupRegister() {
  const { t } = useTranslation();
  const shell = useShell();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Created: the form is done (a second submit would answer "taken"); a sign-in that failed says so above.
  const [created, setCreated] = useState<string | null>(null);
  if (created != null) {
    return (
      <p role="status" className="mt-4 border-t border-divider pt-3">
        {t("signIn.register.created", { username: created })}
      </p>
    );
  }
  if (!open) {
    return (
      <p className="mt-4 border-t border-divider pt-3">
        {t("signIn.register.none")}{" "}
        <button type="button" className="text-primary underline" onClick={() => setOpen(true)}>
          {t("signIn.register.open")}
        </button>
      </p>
    );
  }
  return (
    <form
      aria-label={t("signIn.register.title")}
      className="mt-4 space-y-3 border-t border-divider pt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await shell.setupRegister({ username, email, password });
          setCreated(username.trim().toLowerCase());
        } catch (err) {
          setError(registerError(err, t));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="font-medium">{t("signIn.register.title")}</h3>
      <p className="text-sm text-muted">{t("signIn.register.intro")}</p>
      <label className="block">
        {t("signIn.username")}
        <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
      </label>
      <label className="block">
        {t("signIn.register.email")}
        <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      </label>
      <label className="block">
        {t("signIn.register.password")}
        <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
      </label>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <button type="submit" className={button} disabled={busy}>
        {t("signIn.register.submit")}
      </button>
    </form>
  );
}

/** Signed in with a plain account session: open the admin session, or say the account holds no role. */
export function AdminEntry() {
  const { t } = useTranslation();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  if (shell.session.status !== "account") return null;
  const { account, adminRefused, error } = shell.session;
  const retry = async () => {
    setBusy(true);
    try {
      await shell.openAdmin();
    } finally {
      setBusy(false);
    }
  };
  if (adminRefused && error === ADMIN_MFA_REQUIRED) {
    return (
      <Card title={t("spaces.admin")}>
        <SecondFactorSetup username={account.username} />
      </Card>
    );
  }
  if (adminRefused && error === ADMIN_HAS_DELEGATE) {
    // No code link: a code is refused to it as well.
    return (
      <Card title={t("spaces.admin")}>
        <p role="alert" className="text-danger">
          {t("signIn.adminHasDelegate", { username: account.username })}
        </p>
        <p className="mt-2 text-muted">{t("signIn.adminHasDelegateHint")}</p>
      </Card>
    );
  }
  if (adminRefused && error != null) {
    // Not a refusal (unreachable, an unexpected answer): nothing says the account holds no role.
    return (
      <Card title={t("spaces.admin")} page>
        <p role="alert" className="text-danger">
          {t("signIn.adminOpenFailed", { message: error })}
        </p>
        <button type="button" className={`mt-3 ${button}`} disabled={busy} onClick={retry}>
          {t("error.retry")}
        </button>
      </Card>
    );
  }
  if (adminRefused) {
    return (
      <Card title={t("spaces.admin")} page>
        <p>{t("signIn.noRole", { username: account.username })}</p>
        <p className="mt-2 text-muted">{t("signIn.noRoleHint")}</p>
        <Link to="/claim" className="mt-2 inline-block text-primary underline">
          {t("signIn.enterCode")}
        </Link>
        {/* The case the command-line page cannot be reached for (it is behind an administrator role): the public guide. */}
        <RecoveryHelp command="node bin/admin.js claim-code --role owner --scope platform" intro={t("signIn.noRoleShell")} />
        {shell.boot.status === "ready" && shell.boot.settings.spaces.includes("developer") && (
          <p className="mt-3">
            {t("signIn.lookingForApps")}{" "}
            <Link to="/developer" className="text-primary underline">
              {t("signIn.openDevelopers")}
            </Link>
          </p>
        )}
      </Card>
    );
  }
  return (
    <Card title={t("spaces.admin")}>
      <button
        type="button"
        className={button}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await shell.openAdmin();
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("signIn.openAdmin", { username: account.username })}
      </button>
    </Card>
  );
}
