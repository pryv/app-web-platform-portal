import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { accountAppPage, ApiError, Badge, Button, Notice, useConfirm, usePortal } from "../../contract";

/**
 * The three setup steps, run with the setup session the shell holds (opened
 * from the setup code on the shell's `setup` page): Checks (advisory, they
 * never block Finish), First administrator (the signed-in account becomes the
 * platform's first `owner`), Finish (the platform is ready; the "after setup"
 * checklist follows, with the new administrator's own session).
 */

type StepId = "checks" | "first-admin" | "finish";
const STEPS: StepId[] = ["checks", "first-admin", "finish"];

interface SetupCheck {
  id: string;
  status: "ok" | "info" | "warn" | "blocking" | string;
  title?: string;
  detail?: string;
  /** Older answers carried one text. */
  message?: string;
}

/** A check's state as a coloured badge; the word stays (the colour only repeats it). */
const CHECK_TONE: Record<string, "ok" | "info" | "warning" | "danger"> = { ok: "ok", info: "info", warn: "warning", blocking: "danger" };

function StepFrame(props: { step: StepId; children: ReactNode }) {
  const { t } = useTranslation("setup");
  const { setup } = usePortal();
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <nav aria-label={t("steps")} className="mb-4">
        <ol className="flex flex-wrap gap-4">
          {STEPS.map((s, i) => (
            <li key={s}>
              <Link to={`/setup/${s}`} aria-current={s === props.step ? "step" : undefined} className={s === props.step ? "font-medium" : "text-primary underline"}>
                {i + 1}. {t(`step.${s}`)}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      {setup?.open === true ? (
        props.children
      ) : (
        <Notice tone="warning">
          {t("noSession")}{" "}
          <Link to="/setup" className="text-primary underline">
            {t("enterCode")}
          </Link>
        </Notice>
      )}
    </section>
  );
}

/** A refusal of a setup route, as a sentence. */
function useRefusal() {
  const { t } = useTranslation("setup");
  return useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError) {
        if (err.id === "no-setup-session") return t("noSession");
        if (err.status === 404) return t("error.sessionEnded");
        if (err.mfaRequired) return t("error.mfaRequired");
        if (err.accountHasDelegate) return t("error.hasDelegate");
        if (err.status === 429) return t("error.tooMany");
        return t("error.other", { message: err.message });
      }
      return t("error.other", { message: err instanceof Error ? err.message : String(err) });
    },
    [t],
  );
}

export function ChecksStep() {
  const { t } = useTranslation("setup");
  const { api, setup } = usePortal();
  const refusal = useRefusal();
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ round: number; checks?: SetupCheck[]; error?: string } | null>(null);
  const open = setup?.open === true;

  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .setup<{ checks?: SetupCheck[] }>("setup/checks")
      .then((body) => live && setResult({ round, checks: Array.isArray(body?.checks) ? body.checks : [] }))
      .catch((err: unknown) => live && setResult({ round, error: refusal(err) }));
    return () => {
      live = false;
    };
  }, [api, open, round, refusal]);
  const current = result?.round === round ? result : null;
  const checks = current?.checks ?? null;
  const blocking = (checks ?? []).filter((c) => c.status === "blocking").length;

  return (
    <StepFrame step="checks">
      <p className="mb-3">{t("checks.intro")}</p>
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      {checks != null && (
        <>
          {blocking > 0 && <Notice tone="warning">{t("checks.blocking", { count: blocking })}</Notice>}
          <ul className="mb-3 space-y-2" aria-label={t("checks.list")}>
            {checks.map((c) => (
              <li key={c.id} data-check={c.id} data-status={c.status} className="rounded border border-divider bg-card px-3 py-2">
                <span className="mr-2">
                  <Badge tone={CHECK_TONE[c.status] ?? "neutral"}>{t(`status.${c.status}`, { defaultValue: c.status })}</Badge>
                </span>
                <span className="font-medium">{c.title ?? c.id}</span>
                {(c.detail ?? c.message) != null && <span className="block text-sm text-muted">{c.detail ?? c.message}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => setRound((r) => r + 1)}>
          {t("checks.again")}
        </Button>
        <Link to="/setup/first-admin" className="self-center text-primary underline">
          {t("next.firstAdmin")}
        </Link>
      </div>
    </StepFrame>
  );
}

interface RoleAnswer {
  role?: { userId?: string; grants?: Array<{ role: string; scope: string }> };
}

export function FirstAdminStep() {
  const { t } = useTranslation("setup");
  const { api, username, accountAppUrl } = usePortal();
  const refusal = useRefusal();
  const [dialog, confirm] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Array<{ role: string; scope: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Refused for want of a second factor: the step offers to set one up in the account app.
  const [mfa, setMfa] = useState(false);

  async function make() {
    const ok = await confirm({
      title: t("firstAdmin.confirmTitle", { username }),
      message: t("firstAdmin.confirmBody", { username }),
      confirmLabel: t("firstAdmin.confirm"),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setMfa(false);
    try {
      const body = await api.setupFirstAdmin<RoleAnswer>();
      setDone(body?.role?.grants ?? [{ role: "owner", scope: "platform" }]);
    } catch (err) {
      setError(refusal(err));
      setMfa(err instanceof ApiError && err.mfaRequired);
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepFrame step="first-admin">
      {dialog}
      <p className="mb-2">{t("firstAdmin.intro", { username })}</p>
      <p className="mb-3 text-sm text-muted">{t("firstAdmin.hint")}</p>
      {error != null && (
        <Notice tone="danger">
          <p>{error}</p>
          {mfa && (
            <div data-testid="second-factor-setup" className="mt-2 space-y-2">
              {accountAppUrl != null ? (
                <p>
                  <a
                    href={accountAppPage(accountAppUrl, "security", username)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block rounded bg-primary-fill px-3 py-1.5 text-white"
                  >
                    {t("error.mfaSetUp")}
                  </a>{" "}
                  <span className="text-sm">{t("error.mfaNewTab")}</span>
                </p>
              ) : (
                <p>{t("error.mfaSetUpElsewhere")}</p>
              )}
              <p>{t("error.mfaThen")}</p>
            </div>
          )}
        </Notice>
      )}
      {done != null ? (
        <Notice tone="success">
          <p className="mb-1">{t("firstAdmin.done", { username })}</p>
          <ul className="mb-2 list-disc pl-6">
            {done.map((g) => (
              <li key={`${g.role}:${g.scope}`}>{t("firstAdmin.grant", { role: g.role, scope: g.scope })}</li>
            ))}
          </ul>
          <Link to="/setup/finish" className="text-primary underline">
            {t("next.finish")}
          </Link>
        </Notice>
      ) : (
        <Button onClick={make} disabled={busy || username == null}>
          {t("firstAdmin.submit", { username })}
        </Button>
      )}
    </StepFrame>
  );
}

export function FinishStep() {
  const { t } = useTranslation("setup");
  const { api, setup } = usePortal();
  const navigate = useNavigate();
  const refusal = useRefusal();
  const [dialog, confirm] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  async function finish() {
    const ok = await confirm({ title: t("finish.confirmTitle"), message: t("finish.confirmBody"), confirmLabel: t("finish.confirm") });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.setup("setup/finish", { method: "POST" });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 400) {
        setError(
          <>
            {t("finish.needsOwner")}{" "}
            <Link to="/setup/first-admin" className="text-primary underline">
              {t("step.first-admin")}
            </Link>
          </>,
        );
      } else setError(refusal(err));
      return;
    }
    // The platform is ready: the setup steps are gone, the checklist follows.
    await setup?.refresh();
    navigate("/after-setup");
  }

  return (
    <StepFrame step="finish">
      {dialog}
      <p className="mb-2">{t("finish.intro")}</p>
      <ul className="mb-3 list-disc pl-6 text-sm">
        <li>{t("finish.advisory")}</li>
        <li>{t("finish.after")}</li>
        <li>{t("finish.cli")}</li>
      </ul>
      {error != null && <Notice tone="danger">{error}</Notice>}
      <Button onClick={finish} disabled={busy}>
        {t("finish.submit")}
      </Button>
    </StepFrame>
  );
}
