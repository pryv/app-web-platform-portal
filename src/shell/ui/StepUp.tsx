import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Modal, Notice, TextInput } from "../../contract";
import { ADMIN_HAS_DELEGATE, STEP_UP_WRONG_CODE, STEP_UP_WRONG_PASSWORD } from "../session";
import { useShell } from "../shellContext";

const STEP_UP_ERRORS: Record<string, string> = {
  [ADMIN_HAS_DELEGATE]: "stepUp.hasDelegate",
  [STEP_UP_WRONG_PASSWORD]: "stepUp.wrongPassword",
  [STEP_UP_WRONG_CODE]: "stepUp.wrongCode",
};

/**
 * The step-up prompt: a core refused an act until the administrator proves a
 * recent sign-in (403 with data `{ stepUp: true }`). The administrator signs
 * in again with the password, and the second factor when the account has
 * one; the shell then confirms the step-up on the home core and repeats the
 * refused call.
 */
export default function StepUpDialog() {
  const { t } = useTranslation();
  const { stepUp } = useShell();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  if (stepUp == null) return null;

  const run = async (event: FormEvent, act: () => Promise<void>) => {
    event.preventDefault();
    setBusy(true);
    try {
      await act();
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    setPassword("");
    setCode("");
    stepUp.cancel();
  };

  return (
    <Modal open title={t("stepUp.title")} onClose={cancel}>
      <form
        onSubmit={(e) =>
          run(e, async () => {
            if (stepUp.mfa) await stepUp.submitCode(code);
            else await stepUp.submitPassword(password);
            setPassword("");
            setCode("");
          })
        }
      >
        <p className="mb-3 text-muted">{stepUp.mfa ? t("stepUp.mfaIntro") : t("stepUp.intro", { username: stepUp.username })}</p>
        {stepUp.error != null && <Notice tone="danger">{STEP_UP_ERRORS[stepUp.error] != null ? t(STEP_UP_ERRORS[stepUp.error]) : stepUp.error}</Notice>}
        {stepUp.mfa ? (
          <FormField label={t("signIn.mfaCode")}>
            {/* Mounted for the second step: the code field takes the focus. */}
            <TextInput value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" required autoFocus />
          </FormField>
        ) : (
          <FormField label={t("signIn.password")}>
            <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </FormField>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={cancel} disabled={busy}>
            {t("kit.cancel")}
          </Button>
          <Button type="submit" disabled={busy}>
            {t(stepUp.mfa ? "signIn.mfaSubmit" : "stepUp.submit")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
