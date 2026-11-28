import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { SpaceId } from "../../contract";
import { ADMIN_MFA_REQUIRED } from "../session";
import { useShell } from "../shellContext";
import { Card } from "./parts";

const input = "mt-1 block w-full rounded border border-divider bg-body px-2 py-1";
const button = "rounded bg-primary px-3 py-1.5 text-white disabled:opacity-60";

/** Pryv sign-in on the account's home core, then the second factor when the account has one. */
export default function SignIn(props: { space: SpaceId }) {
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
  const error = session.status === "mfa" ? session.error : reason === "idle" || reason === "session-ended" ? null : reason;

  if (session.status === "mfa") {
    return (
      <Card title={t("signIn.mfaTitle")}>
        <form onSubmit={(e) => run(e, () => shell.verifyMfa(code, { admin }))} className="space-y-3">
          <p className="text-muted">{t("signIn.mfaIntro")}</p>
          <label className="block">
            {t("signIn.mfaCode")}
            <input className={input} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" required />
          </label>
          {error && <p role="alert" className="text-danger">{error}</p>}
          <button type="submit" className={button} disabled={busy}>
            {t("signIn.mfaSubmit")}
          </button>
        </form>
      </Card>
    );
  }

  return (
    <Card title={t("signIn.title")}>
      <form onSubmit={(e) => run(e, () => shell.signIn(username, password, { admin }))} className="space-y-3">
        {reason === "idle" && <p role="status">{t("signIn.idle")}</p>}
        {reason === "session-ended" && <p role="status">{t("signIn.sessionEnded")}</p>}
        <p className="text-muted">{t(admin ? "signIn.adminIntro" : "signIn.developerIntro")}</p>
        <label className="block">
          {t("signIn.username")}
          <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label className="block">
          {t("signIn.password")}
          <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <button type="submit" className={button} disabled={busy}>
          {t("signIn.submit")}
        </button>
      </form>
    </Card>
  );
}

/** Signed in with a plain account session: open the admin session, or say the account holds no role. */
export function AdminEntry() {
  const { t } = useTranslation();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  if (shell.session.status !== "account") return null;
  const { account, adminRefused, error } = shell.session;
  if (adminRefused && error === ADMIN_MFA_REQUIRED) {
    return (
      <Card title={t("spaces.admin")}>
        <p role="alert" className="text-danger">
          {t("signIn.adminMfaRequired", { username: account.username })}
        </p>
      </Card>
    );
  }
  if (adminRefused) {
    return (
      <Card title={t("spaces.admin")}>
        <p>{t("signIn.noRole", { username: account.username })}</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <p className="mt-2 text-muted">{t("signIn.noRoleHint")}</p>
        <Link to="/claim" className="mt-2 inline-block text-primary underline">
          {t("signIn.enterCode")}
        </Link>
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
