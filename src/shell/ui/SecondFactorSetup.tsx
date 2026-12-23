import { useTranslation } from "react-i18next";
import { accountAppPage } from "../../contract";
import { useShell } from "../shellContext";

/**
 * Administrators must sign in with a second factor and this sign-in proved
 * none: a link to the account app's second-factor page (new tab), then sign
 * out and sign in again. `codeKept`: on the claim page, the code was not used.
 */
export default function SecondFactorSetup(props: { username: string; codeKept?: boolean }) {
  const { t } = useTranslation();
  const shell = useShell();
  const { username } = props;
  return (
    <div role="alert" data-testid="second-factor-setup" className="space-y-2">
      <p className="text-danger">{t("secondFactor.required", { username })}</p>
      {props.codeKept === true && <p>{t("secondFactor.codeKept")}</p>}
      {shell.accountAppUrl != null ? (
        <p>
          <a
            href={accountAppPage(shell.accountAppUrl, "security", username)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded bg-primary-fill px-3 py-1.5 text-white"
          >
            {t("secondFactor.setUp")}
          </a>{" "}
          <span className="text-sm text-muted">{t("secondFactor.newTab")}</span>
        </p>
      ) : (
        <p>{t("secondFactor.setUpElsewhere", { username })}</p>
      )}
      <p>{t("secondFactor.then")}</p>
      <button type="button" onClick={() => shell.signOut()} className="rounded border border-divider px-2 py-1 text-sm">
        {t("common.signOut")}
      </button>
    </div>
  );
}
