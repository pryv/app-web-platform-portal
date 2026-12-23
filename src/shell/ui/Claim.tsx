import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, FormField, Notice, TextInput } from "../../contract";
import type { RoleGrantView } from "../api/types";
import { useShell } from "../shellContext";
import { Loading, NotAvailable, PageFrame, RecoveryHelp } from "./parts";
import SecondFactorSetup from "./SecondFactorSetup";
import SignIn from "./SignIn";

/**
 * "Enter an administrator code": an owner minted a code for a role and a
 * scope; the signed-in account redeems it (`POST <home>/system/admin/roles/claim`)
 * and the portal opens the admin session with the new role.
 */
export default function ClaimPage() {
  const { t } = useTranslation();
  const shell = useShell();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // A refusal belongs to the sign-in it was answered for: signing in again (with the second factor) clears it.
  // `mfa`: refused for want of a second factor (the code was not used): the page offers to set one up.
  // `unknown`: unknown, expired or used: a new code is needed (an owner's, or the shell's when no owner can).
  const [refusal, setRefusal] = useState<{ token: string; text: string; mfa: boolean; unknown: boolean } | null>(null);
  const [granted, setGranted] = useState<RoleGrantView[] | null>(null);

  if (shell.boot.status !== "ready") return <Loading />;
  if (!shell.boot.settings.spaces.includes("admin")) return <NotAvailable reason="space-disabled" />;
  if (shell.boot.setup === "pending") return <NotAvailable reason="setup" />;
  const account = shell.session.status === "account" || shell.session.status === "admin" ? shell.session.account : null;
  if (account == null) return <SignIn space="admin" />;
  const current = refusal != null && refusal.token === account.token ? refusal : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const token = account.token;
    setBusy(true);
    setRefusal(null);
    try {
      setGranted(await shell.claim(code));
      setCode("");
    } catch (err) {
      setRefusal({
        token,
        text: claimError(err, t),
        mfa: err instanceof ApiError && err.mfaRequired,
        unknown: err instanceof ApiError && err.status === 404 && !err.accountHasDelegate,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame title={t("claim.title")}>
      {granted != null ? (
        <>
          <Notice tone="success">{t("claim.done")}</Notice>
          <ul className="mb-3 list-disc pl-6">
            {granted.map((g) => (
              <li key={`${g.role}@${g.scope}`}>{t("claim.grant", { role: g.role, scope: g.scope })}</li>
            ))}
          </ul>
          <Link to="/" className="text-primary underline">
            {t("claim.continue")}
          </Link>
        </>
      ) : (
        <form onSubmit={submit}>
          <p className="mb-3 text-muted">{t("claim.intro", { username: account.username })}</p>
          {current?.mfa === true ? (
            <div className="mb-3">
              <SecondFactorSetup username={account.username} codeKept />
            </div>
          ) : (
            current != null && (
              <Notice tone="danger">
                <p>{current.text}</p>
                {current.unknown && <RecoveryHelp command="node bin/admin.js claim-code --role <role> --scope <scope>" intro={t("claim.unknownNew")} />}
              </Notice>
            )
          )}
          <FormField label={t("claim.code")} hint={t("claim.codeHint")}>
            <TextInput value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
          </FormField>
          <Button type="submit" disabled={busy || code.trim() === ""}>
            {t("claim.submit")}
          </Button>
        </form>
      )}
    </PageFrame>
  );
}

function claimError(err: unknown, t: (key: string) => string): string {
  if (err instanceof ApiError) {
    if (err.accountHasDelegate) return t("claim.hasDelegate");
    if (err.status === 404) return t("claim.unknown");
    if (err.status === 429) return t("claim.tooMany");
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
