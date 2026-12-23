import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "../../contract";
import { readChecklist, writeChecklist, type ChecklistMark } from "../checklistStore";
import { evaluateGate } from "../gates";
import { fullPath } from "../registry";
import { useShell } from "../shellContext";
import { PageFrame } from "./parts";
import { SpaceGuard } from "./routes";

/**
 * The "after setup" checklist: once the platform is ready, what a new owner
 * reviews next (identity, registration, mail, account policy, apps...). Each
 * entry comes from a module (`afterSetup` in its manifest) and opens that
 * module's page with the administrator's own session. An entry whose module
 * is switched off, or not available to this administrator on the current
 * core, is shown greyed with the reason, never as a broken link. Opening an
 * entry or skipping it ticks it, in this browser only; nothing blocks on it.
 */
export default function AfterSetupPage() {
  return (
    <SpaceGuard space="admin">
      <AfterSetup />
    </SpaceGuard>
  );
}

function AfterSetup() {
  const { t } = useTranslation();
  const shell = useShell();
  const [marks, setMarks] = useState<Record<string, ChecklistMark>>(() => readChecklist(shell.apiRoot));
  if (shell.boot.status !== "ready") return null;
  const { setup } = shell.boot;
  const mark = (id: string, m: ChecklistMark) => {
    const next = { ...marks, [id]: m };
    setMarks(next);
    writeChecklist(shell.apiRoot, next);
  };
  const entries = shell.allModules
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
    .sort((a, b) => a.order - b.order);
  return (
    <PageFrame title={t("afterSetup.title")}>
      <p className="mb-1 text-muted">{t("afterSetup.intro")}</p>
      <p className="mb-3 text-sm text-muted">{t("afterSetup.local")}</p>
      {entries.length === 0 ? (
        <p className="text-muted">{t("afterSetup.empty")}</p>
      ) : (
        <ol className="list-decimal space-y-2 pl-6">
          {entries.map((e) => {
            const state = marks[e.id];
            return (
              <li key={e.id} data-entry={e.id} data-state={e.reason != null ? "unavailable" : (state ?? "todo")}>
                {e.reason != null ? (
                  <span className="text-muted">
                    {t(e.label)}
                    <span className="block text-sm">{t("afterSetup.unavailable", { reason: t(`gate.${e.reason}`) })}</span>
                  </span>
                ) : (
                  <>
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
