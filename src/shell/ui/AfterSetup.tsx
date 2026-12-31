import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge, Button } from "../../contract";
import type { AfterSetupReader, AfterSetupStatus } from "../../contract";
import { readChecklist, writeChecklist, type ChecklistMark } from "../checklistStore";
import { evaluateGate } from "../gates";
import { fullPath } from "../registry";
import { useShell } from "../shellContext";
import { PageFrame } from "./parts";
import { SpaceGuard } from "./routes";

/**
 * The "after setup" checklist: once the platform is ready, what a new owner
 * reviews next (sign-in pages, what the configuration files still hold,
 * identity, registration, mail, this core, certificates, account policy,
 * apps...). Each entry comes from a module (`afterSetup` in its manifest) and
 * opens that module's page with the administrator's own session. An entry
 * whose module is switched off, or not available to this administrator on
 * the current core, is shown greyed with the reason, never as a broken link.
 * An entry may say whether it is done (`status`, read on the current core:
 * setup checks, platform configuration); without an answer it is listed
 * without a state. Opening an entry or skipping it ticks it, in this browser
 * only; nothing blocks on it.
 */
export default function AfterSetupPage() {
  return (
    <SpaceGuard space="admin">
      <AfterSetup />
    </SpaceGuard>
  );
}

const STATE_TONE: Record<AfterSetupStatus["state"], "ok" | "info" | "warning" | "neutral"> = { done: "ok", review: "info", todo: "warning", optional: "neutral" };

function AfterSetup() {
  const { t } = useTranslation();
  const shell = useShell();
  const [marks, setMarks] = useState<Record<string, ChecklistMark>>(() => readChecklist(shell.apiRoot));
  const [statuses, setStatuses] = useState<{ core: string | undefined; byId: Record<string, AfterSetupStatus | null> } | null>(null);
  const ready = shell.boot.status === "ready";
  const setup = shell.boot.status === "ready" ? shell.boot.setup : null;
  const coreId = shell.core?.id;
  const entries = useMemo(
    () =>
      setup == null
        ? []
        : shell.allModules
            .filter((m) => m.space === "admin" && (m.afterSetup?.length ?? 0) > 0)
            .flatMap((m) => {
              let reason: string | null = null;
              if (!shell.modules.includes(m)) reason = "disabled";
              else {
                const gate = evaluateGate(m, { spaceEnabled: true, setup, context: shell.context, debug: shell.debug });
                if (!gate.visible) reason = gate.reason ?? "disabled";
              }
              return (m.afterSetup ?? []).map((a) => ({ ...a, id: `${m.id}:${a.path}`, to: fullPath(m, a.path), reason }));
            })
            .sort((a, b) => a.order - b.order),
    [setup, shell.allModules, shell.modules, shell.context, shell.debug],
  );

  // The states of the entries that tell one, read once per showing of the list (each path read once); each
  // badge is set as its own reads settle, so a slow read holds back only the entries that need it.
  const { moduleApi, core } = shell;
  const asking = useMemo(() => entries.filter((e) => e.reason == null && e.status != null), [entries]);
  useEffect(() => {
    if (asking.length === 0) return;
    let live = true;
    const coreKey = core?.id;
    const reads = new Map<string, Promise<unknown>>();
    const reader: AfterSetupReader = {
      core,
      get<T>(path: string): Promise<T> {
        let p = reads.get(path);
        if (p == null) {
          p = moduleApi.admin<unknown>(path);
          reads.set(path, p);
        }
        return p as Promise<T>;
      },
    };
    for (const e of asking) {
      void (async () => {
        let status: AfterSetupStatus | null = null;
        try {
          status = (await e.status?.(reader)) ?? null;
        } catch {
          status = null;
        }
        if (!live) return;
        setStatuses((prev) => ({ core: coreKey, byId: { ...(prev != null && prev.core === coreKey ? prev.byId : {}), [e.id]: status } }));
      })();
    }
    return () => {
      live = false;
    };
  }, [asking, moduleApi, core]);

  if (!ready) return null;
  const mark = (id: string, m: ChecklistMark) => {
    const next = { ...marks, [id]: m };
    setMarks(next);
    writeChecklist(shell.apiRoot, next);
  };
  const statusOf = (id: string): AfterSetupStatus | null => (statuses?.core === coreId ? (statuses?.byId[id] ?? null) : null);
  // While states are still being read; once all are in, a polite announcement for a screen reader already in the list.
  const reading = asking.some((e) => statuses?.core !== coreId || !(e.id in (statuses?.byId ?? {})));
  return (
    <PageFrame title={t("afterSetup.title")}>
      <p className="mb-1 text-muted">{t("afterSetup.intro")}</p>
      <p className="mb-3 text-sm text-muted">{t("afterSetup.local")}</p>
      <p className="sr-only" role="status" aria-live="polite">
        {asking.length > 0 && !reading ? t("afterSetup.statesRead") : ""}
      </p>
      {entries.length === 0 ? (
        <p className="text-muted">{t("afterSetup.empty")}</p>
      ) : (
        <ol className="list-decimal space-y-2 pl-6" aria-busy={reading}>
          {entries.map((e) => {
            const state = marks[e.id];
            const status = e.reason == null ? statusOf(e.id) : null;
            return (
              <li
                key={e.id}
                data-entry={e.id}
                data-state={e.reason != null ? "unavailable" : (state ?? "todo")}
                data-status={status?.state}
              >
                {e.reason != null ? (
                  <span className="text-muted">
                    {t(e.label)}
                    <span className="block text-sm">{t("afterSetup.unavailable", { reason: t(`gate.${e.reason}`) })}</span>
                  </span>
                ) : (
                  <>
                    {status != null && (
                      <span className="mr-2">
                        <span className="sr-only">{t("afterSetup.stateLabel")} </span>
                        <Badge tone={STATE_TONE[status.state]}>{t(`afterSetup.state.${status.state}`)}</Badge>
                      </span>
                    )}
                    <Link to={`/${e.to}`} className="text-primary underline" onClick={() => mark(e.id, "opened")}>
                      {t(e.label)}
                    </Link>
                    {state != null && <span className="ml-2 text-sm text-muted">{t(`afterSetup.${state}`)}</span>}
                    {state == null && (
                      <Button variant="secondary" className="ml-2 py-0.5 text-sm" onClick={() => mark(e.id, "skipped")} aria-label={t("afterSetup.skipEntry", { entry: t(e.label) })}>
                        {t("afterSetup.skip")}
                      </Button>
                    )}
                    {e.hint != null && <span className="block text-sm text-muted">{t(e.hint)}</span>}
                    {status?.detailText != null && <span className="block text-sm break-words">{status.detailText}</span>}
                    {status?.detail != null && <span className="block text-sm">{t(status.detail, status.detailParams ?? {})}</span>}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {Object.keys(marks).length > 0 && (
        <Button
          variant="secondary"
          className="mt-3"
          onClick={() => {
            setMarks({});
            writeChecklist(shell.apiRoot, {});
          }}
        >
          {t("afterSetup.reset")}
        </Button>
      )}
    </PageFrame>
  );
}
