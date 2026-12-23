import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice, useConfirm, usePortal } from "../../contract";
import { parseList } from "./api";
import { applyOnAllCores, RESTART_TIMING, type RestartStep, type RunOutcome } from "./restart";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * "Worker restart needed": the cores whose workers run an older value of a key
 * read at boot (`restartPending` of the list), with "Restart the workers of N
 * cores..." (a rolling worker restart, core after core, with its progress), and
 * the cores whose service must restart on its host (`hostRestartPending`), which
 * no route does. The core does not say which value changed, so no key is listed:
 * the cores are what matters.
 */
export default function RestartBanner(props: { pending: string[]; hostPending: string[]; onDone: () => void }) {
  const { t } = useTranslation("config");
  const { api, cores, context, readOnly } = usePortal();
  const [dialog, confirm] = useConfirm();
  const [steps, setSteps] = useState<RestartStep[] | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);

  const permissions = context?.permissions ?? [];
  // Restarting a core's workers is an act of the `cores` capability, under `cores:write`.
  const why =
    readOnly || context?.lockdown.cores === "readonly" || (context?.refusedPermissions ?? []).includes("cores:write")
      ? t("restartBanner.locked")
      : !permissions.includes("cores:write")
        ? t("restartBanner.noPermission")
        : null;

  async function apply() {
    const order = [...props.pending];
    const ok = await confirm({
      title: t("restartBanner.confirmTitle", { count: order.length }),
      message: (
        <>
          <p className="mb-2">{t("restartBanner.confirmBody")}</p>
          <ol className="list-decimal pl-6">
            {order.map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ol>
        </>
      ),
      confirmLabel: t("restartBanner.confirm"),
    });
    if (!ok) return;
    setRunning(true);
    setOutcome(null);
    setSteps(order.map((coreId) => ({ coreId, status: "waiting" })));
    // The run is watched, not clicked: it must not end in an idle sign-out between two cores.
    const release = api.holdSession?.();
    let result: RunOutcome;
    try {
      result = await applyOnAllCores(order, cores, {
        start: (core) => api.adminOn(core, "admin/core/restart-workers", { method: "POST" }),
        // A core that does not answer must not hold the run.
        status: (core) => api.adminOn(core, "admin/core/restart-workers", { signal: AbortSignal.timeout(RESTART_TIMING.readMs) }),
        pending: async () => parseList(await api.admin("admin/platform-config")).restartPending ?? [],
        sleep,
        onStep: (step) => setSteps((prev) => (prev ?? []).map((s) => (s.coreId === step.coreId ? step : s))),
      });
    } finally {
      release?.();
    }
    setRunning(false);
    setOutcome(result);
    props.onDone();
  }

  const shownSteps = steps != null && (running || outcome != null);
  if (props.pending.length === 0 && props.hostPending.length === 0 && !shownSteps) return null;
  return (
    <Notice tone={outcome === "failed" ? "danger" : outcome === "done" && props.pending.length === 0 ? "success" : "warning"}>
      <div data-testid="restart-banner">
        {props.pending.length > 0 && (
          <>
            <p className="font-medium">{t("restartBanner.title")}</p>
            <p className="mb-1">{t("restartBanner.cores", { cores: props.pending.join(", ") })}</p>
            {why == null ? (
              <Button disabled={running} onClick={() => void apply()}>
                {t("restartBanner.apply", { count: props.pending.length })}
              </Button>
            ) : (
              <p className="text-sm">{why}</p>
            )}
          </>
        )}
        {props.hostPending.length > 0 && (
          <div className="mt-2" data-testid="host-restart">
            <p className="font-medium">{t("restartBanner.hostTitle")}</p>
            <ul className="list-disc pl-6">
              {props.hostPending.map((id) => (
                <li key={id}>{t("restartBanner.hostCore", { core: id })}</li>
              ))}
            </ul>
          </div>
        )}
        {shownSteps && (
          <ol aria-label={t("restartBanner.progress")} className="mt-2 list-decimal pl-6">
            {steps.map((s) => (
              <li key={s.coreId}>{stepText(s, t)}</li>
            ))}
          </ol>
        )}
        {outcome === "done" && <p className="mt-2">{t("restartBanner.allDone")}</p>}
        {outcome === "partial" && <p className="mt-2">{t("restartBanner.partial")}</p>}
        {outcome === "failed" && <p className="mt-2">{t("restartBanner.stopped")}</p>}
      </div>
      {dialog}
    </Notice>
  );
}

function stepText(s: RestartStep, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const core = s.coreId;
  switch (s.status) {
    case "waiting":
      return t("restartBanner.step.waiting", { core });
    case "restarting":
      return s.total != null && s.replaced != null
        ? t("restartBanner.step.progress", { core, replaced: s.replaced, total: s.total })
        : t("restartBanner.step.restarting", { core });
    case "confirming":
      return t("restartBanner.step.confirming", { core });
    case "done":
      return t("restartBanner.step.done", { core });
    case "skipped":
      return t("restartBanner.step.skipped", { core });
    case "failed":
      return t(`restartBanner.fail.${s.reason ?? "error"}`, { core, message: s.message ?? "" });
  }
}
