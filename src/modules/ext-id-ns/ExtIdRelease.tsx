import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, FormField, Notice, TextArea, TextInput, useConfirm, usePortal, type CoreRef } from "../../contract";
import { homeCoreUrlOf, isRedirect, isUnknownExtId, isUnreachable } from "./api";

/**
 * Release an external id the wrong account claimed (`POST
 * /system/admin/ext-id/release`, `extId:release`). The id is named by its
 * namespace and blinded value; the lookup is platform-wide, but only the core
 * that holds the account releases it: a core that does not hold it answers a
 * 400 naming the core that does (an older release: a redirect, not readable
 * from the browser), so the release is sent to the current core first, then
 * to the next listed cores until one answers.
 */
export default function ExtIdRelease() {
  const { t } = useTranslation("ext-id-ns");
  const { api, core, cores, context } = usePortal();
  const [namespace, setNamespace] = useState("");
  const [blindedValue, setBlindedValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [dialog, confirm] = useConfirm();
  if (context == null || !context.capabilities.includes("extId") || !context.permissions.includes("extId:release")) return null;
  const locked = context.lockdown.extId === "readonly";

  async function release(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const ok = await confirm({
      title: t("release.confirmTitle"),
      message: t("release.confirmMessage", { namespace: namespace.trim() }),
      confirmLabel: t("release.submit"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    const order: CoreRef[] = [...(core != null ? [core] : []), ...cores.filter((c) => c.id !== core?.id && c.joined !== false)];
    const body = JSON.stringify({ namespace: namespace.trim(), blindedValue: blindedValue.trim(), reason: reason.trim() });
    // Cores whose admin gate refused this administrator (a grant made on that core is needed there).
    const gated: string[] = [];
    // Cores that gave no answer at all.
    const silent: string[] = [];
    try {
      for (const target of order) {
        try {
          const answer = await api.adminOn<{ released: boolean; notified: "mail" | "audit-only" }>(target, "admin/ext-id/release", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
            redirect: "manual",
          });
          setNotice({ tone: "success", text: t(answer.notified === "mail" ? "release.doneMail" : "release.doneAudit", { core: target.id }) });
          return;
        } catch (err) {
          // Another core holds it: a redirect (older release) or a 400 naming that core; the next cores are asked.
          if (isRedirect(err) || homeCoreUrlOf(err) != null) continue;
          // The lookup is platform-wide: one core saying "unknown" is the answer.
          if (isUnknownExtId(err)) {
            setNotice({ tone: "danger", text: t("release.notHeld", { core: target.id }) });
            return;
          }
          // Any other 404 is the admin gate of that core: try the next one.
          if (err instanceof ApiError && err.notHere) {
            gated.push(target.id);
            continue;
          }
          if (isUnreachable(err)) {
            silent.push(target.id);
            continue;
          }
          setNotice({ tone: "danger", text: err instanceof Error ? err.message : String(err) });
          return;
        }
      }
      const why = [
        ...(gated.length > 0 ? [t("release.needsLocalGrant", { cores: gated.join(", "), count: gated.length })] : []),
        ...(silent.length > 0 ? [t("release.couldNotReach", { cores: silent.join(", "), count: silent.length })] : []),
      ];
      setNotice({ tone: "danger", text: why.length > 0 ? why.join(" ") : t("release.unreachable") });
    } finally {
      setBusy(false);
    }
  }

  const ready = namespace.trim() !== "" && blindedValue.trim() !== "" && reason.trim() !== "";
  return (
    <form onSubmit={release} className="mt-6 rounded border border-divider bg-card p-4" aria-labelledby="ext-id-release">
      {dialog}
      <h2 id="ext-id-release" className="mb-2 text-lg font-medium">
        {t("release.title")}
      </h2>
      <p className="mb-3 max-w-prose text-muted">{t("release.intro")}</p>
      {locked && <Notice tone="warning">{t("release.readOnly")}</Notice>}
      {notice != null && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <FormField label={t("release.namespace")}>
        <TextInput value={namespace} onChange={(e) => setNamespace(e.target.value)} autoComplete="off" disabled={locked} />
      </FormField>
      <FormField label={t("release.blindedValue")} hint={t("release.blindedHint")}>
        <TextInput value={blindedValue} onChange={(e) => setBlindedValue(e.target.value)} autoComplete="off" disabled={locked} />
      </FormField>
      <FormField label={t("release.reason")} hint={t("release.reasonHint")}>
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} disabled={locked} />
      </FormField>
      <Button type="submit" variant="danger-outline" disabled={busy || locked || !ready}>
        {t("release.submit")}
      </Button>
    </form>
  );
}
