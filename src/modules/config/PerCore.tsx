import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal, Notice, TableScroll, useConfirm, useFanOut, usePortal, useWhyNotHere, type CoreRef, type FanOutResult } from "../../contract";
import { parseWriteAnswer, secretView, shownValue, writeFailure, type DryRun, type HistoryChange, type SeedResult, type WriteFailure } from "./api";
import HistoryPanel from "./HistoryPanel";
import {
  coreBlocked,
  coreListPath,
  parseCoreList,
  removeCoreRow,
  sessionPermissions,
  validateCoreWrite,
  valueAfterCoreRemoval,
  writeCoreRow,
  writeCoreRowAnswer,
  wrongCoreOf,
  type CoreConfigEntry,
  type CoreConfigList,
} from "./coreConfig";
import { Fingerprint, NewFingerprint, SecretDialog, SecretState, type SecretSubmit } from "./SecretField";
import { MAIL_DELIVERY_KEYS, secretFormOf } from "./secrets";
import MailDelivery from "./MailDelivery";
import SsoSection, { type SsoMessage } from "./SsoSection";
import { SSO_KEYS } from "./sso";
import { CORE_GROUPS, coreGroupOf, draftErrorText, editorFor, fromDraft, hostingEditor, keyValueText, toDraft, type Editor, type Translate } from "./keys";
import { hostingKeys } from "./hostings";
import RestartBanner from "./RestartBanner";
import TakeOver from "./TakeOver";
import { ValueField } from "./ValueField";
import { BootCacheState, EarlyBadge } from "./BootCache";

type Admin = (path: string, init?: RequestInit) => Promise<unknown>;

/** A cell being edited (`coreId`), or a value to set on every core (`coreId` null). */
/** `initial`: the draft of a core's own row (Save waits for a change of it); absent for a value it has no row of, and for "Set on every core", where the value of one core may be what is copied. */
type Editing = { key: string; coreId: string | null; draft: string | string[]; initial?: string | string[]; error: string | null };

/**
 * "Per core": the keys each core decides for itself (its rows in the
 * platform store, `GET /system/admin/core-config/<coreId>` on each core's own
 * address), one column per core. A cell says what that core reads and where
 * it comes from (its own row, the platform row of a key that takes both, its
 * files), whether a row is applied there, and offers to change or remove the
 * row through that core, after the core's dry run. "Set on every core"
 * writes the same value core after core (each result shown, nothing undone).
 */
export default function PerCoreTab() {
  const { t } = useTranslation("config");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const { api, core, cores, context } = usePortal();
  const notHereWhy = useWhyNotHere();
  const [round, setRound] = useState(0);
  const { results } = useFanOut((c) => api.adminOn(c, coreListPath(c.id)).then(parseCoreList), [round]);
  // The administrator's permissions on each core (its session there).
  const { results: sessions } = useFanOut((c) => api.adminOn(c, "admin/session").then(sessionPermissions), [round]);
  const [hostings, setHostings] = useState<{ round: number; keys: string[] | null } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [takeOver, setTakeOver] = useState<{ core: CoreRef; keys: CoreConfigEntry[] } | null>(null);
  // The secret being set on a core (its dialog holds what is typed), and the core whose mail delivery is open.
  const [secretEditing, setSecretEditing] = useState<{ key: string; coreId: string } | null>(null);
  const [mailOn, setMailOn] = useState<string | null>(null);
  // The core whose own history is open.
  const [historyOn, setHistoryOn] = useState<CoreRef | null>(null);
  // The notice of each core's sign-in section (kept while that core's list is read again).
  const [ssoMessages, setSsoMessages] = useState<Record<string, SsoMessage | null>>({});
  const [dialog, confirm] = useConfirm();

  // The hostings the hierarchy lists (as the current core reads it): `core.hosting` is chosen among them.
  useEffect(() => {
    let live = true;
    api
      .admin<{ entry?: { effective?: unknown } }>("admin/platform-config/hostings")
      .then((b) => live && setHostings({ round, keys: b?.entry?.effective == null ? null : hostingKeys(b.entry.effective) }))
      .catch(() => live && setHostings({ round, keys: null }));
    return () => {
      live = false;
    };
  }, [api, round]);

  const lists = useMemo(() => {
    const out = new Map<string, CoreConfigList>();
    for (const r of results) if (r.status === "ok") out.set(r.core.id, r.data);
    return out;
  }, [results]);
  /** Every key a core lists, by group (a core of another release may list more or fewer). */
  const keys = useMemo(() => {
    const byKey = new Map<string, CoreConfigEntry>();
    for (const l of lists.values()) for (const e of l.entries) if (!byKey.has(e.key)) byKey.set(e.key, e);
    const order = CORE_GROUPS.map((g) => g.id);
    return [...byKey.values()].sort((a, b) => order.indexOf(coreGroupOf(a.key)) - order.indexOf(coreGroupOf(b.key)) || a.key.localeCompare(b.key));
  }, [lists]);

  const admin = (c: CoreRef): Admin => (path, init) => api.adminOn(c, path, init);
  /** Calls sent once, never repeated after a step-up (a secret's value): the second factor is asked for first. */
  const once = (c: CoreRef): Admin => (path, init) => api.adminOn(c, path, init, { once: true });
  const show = (e: Pick<CoreConfigEntry, "key" | "sensitive">, v: unknown) => shownValue(e, v, (x) => keyValueText(e.key, x, tr), t("state.hidden"));
  const permissionsOn = (coreId: string): string[] | null => {
    const s = sessions.find((r) => r.core.id === coreId);
    if (s?.status === "ok" && s.data != null) return s.data;
    return coreId === core?.id ? (context?.permissions ?? null) : null;
  };
  // Each core's own lockdown: its list's `locked`, and for the current core its context (a `config` lockdown of the
  // current core, which makes the page `readOnly`, does not refuse the rows of a core: their capability is `coreConfig`).
  const lockedThere = (coreId: string) =>
    coreId === core?.id && (context?.lockdown.coreConfig === "readonly" || (context?.refusedPermissions ?? []).includes("coreConfig:write"));
  /**
   * Why a core's rows were not read (404): the session read on that core tells the two causes apart. A core that
   * answers the session with config:read has no per-core rows (an earlier release); a core whose gate refuses the
   * session is out of the roles' reach; otherwise both are said.
   */
  const notHereText = (coreId: string): string => {
    const s = sessions.find((r) => r.core.id === coreId);
    if (s?.status === "ok" && s.data != null && s.data.includes("config:read")) return t("perCore.notHereRelease");
    if (s?.status === "not-here") return t("perCore.notHereRoles");
    return t("perCore.notHere", { why: notHereWhy(coreId) });
  };
  const blockedOn = (coreId: string, e: CoreConfigEntry) => coreBlocked(e, { permissions: permissionsOn(coreId), lockedThere: lockedThere(coreId) });
  const editorOf = (key: string, current: unknown): Editor =>
    key === "core.hosting" && hostings?.keys != null ? hostingEditor(hostings.keys, current) : editorFor(key, current);
  const reload = () => {
    setStale(false);
    setEditing(null);
    setRound((r) => r + 1);
  };

  function failureText(f: WriteFailure, coreId: string): string {
    switch (f.kind) {
      case "stale":
        return t("perCore.stale");
      case "invalid":
        return t("error.invalid", { errors: f.messages.join("; ") });
      case "cross-check":
        return t("error.cross-check", { problems: f.messages.join("; ") });
      case "lengthen-only":
        // The core sends null when it has no value of its own: the release keeps them forever (0).
        return f.local !== undefined
          ? t("perCore.error.lengthenOnly", { core: coreId, local: keyValueText(f.key, f.local ?? 0, tr) })
          : t("error.lengthen-only", { current: keyValueText(f.key, f.current, tr) });
      case "wrong-core":
        return t("perCore.error.wrongCore", { core: coreId, answered: f.answered });
      case "hosting-unknown":
        return f.hostings.length > 0
          ? t("perCore.error.hostingUnknown", { core: coreId, hostings: f.hostings.join(", ") })
          : t("perCore.error.noHierarchy", { core: coreId });
      case "owner-only":
        return t("perCore.error.platformScope", { core: coreId });
      case "permission":
        return f.permission != null ? t("perCore.error.permission", { core: coreId, permission: f.permission }) : t("error.other", { message: f.message });
      case "locked":
        return t("perCore.error.locked", { core: coreId });
      case "pinned":
        return t("perCore.error.pinned", { core: coreId });
      case "step-up":
        return t("error.step-up");
      case "not-here":
        return t("perCore.error.notHere", { core: coreId, why: notHereWhy(coreId) });
      case "in-use":
        return t("error.in-use", { message: f.message });
      case "secrets-key-missing":
      case "key-root-unset":
      case "secrets-off":
        return t(`error.${f.kind}`, { core: coreId });
      case "secret-bound":
        return t("error.secret-bound", { key: f.key, secrets: f.secrets.join(", ") });
      case "secret-invalid":
        return f.paths.length > 0 ? t("error.secret-invalid-at", { paths: f.paths.join(", ") }) : t("error.secret-invalid");
      default:
        return t("error.other", { message: "message" in f ? f.message : "" });
    }
  }

  /** The editor of a cell, or of a value for every core (from the first core that lists the key). */
  function open(key: string, coreId: string | null) {
    const entry = coreId != null ? lists.get(coreId)?.entries.find((e) => e.key === key) : keys.find((e) => e.key === key);
    if (entry == null) return;
    setMessage(null);
    const editor = editorOf(key, entry.effective);
    const draft = entry.sensitive === true ? "" : toDraft(editor, entry.effective);
    // One core's cell: Save waits for a change of its own row (a sensitive value must be typed); a value read from its
    // files or the platform row has no row of its own yet, so saving the value shown writes one.
    const initial = coreId == null ? undefined : entry.sensitive === true ? "" : entry.source === "core-db" && entry.value !== undefined ? toDraft(editor, entry.value) : undefined;
    setEditing({ key, coreId, draft, ...(initial !== undefined ? { initial } : {}), error: null });
  }

  /** The value of the form, or null (the form says why). */
  function parsed(entry: CoreConfigEntry): { value: unknown } | null {
    if (editing == null) return null;
    const editor = editorOf(entry.key, entry.effective);
    const v = fromDraft(editor, editing.draft);
    if ("error" in v) {
      setEditing({ ...editing, error: draftErrorText(editor, v, tr) });
      return null;
    }
    return v;
  }

  async function saveOne(c: CoreRef, list: CoreConfigList, entry: CoreConfigEntry) {
    const v = parsed(entry);
    if (v == null || editing == null) return;
    setBusy(true);
    let check = await validateCoreWrite(admin(c), c.id, entry.key, v.value, list.rev).finally(() => setBusy(false));
    // A destination of stored secrets (the SMTP host...): the change removes them, said in the confirmation.
    let clearSecrets = false;
    if ("failure" in check && check.failure.kind === "secret-bound") {
      clearSecrets = true;
      setBusy(true);
      check = await validateCoreWrite(admin(c), c.id, entry.key, v.value, list.rev, true).finally(() => setBusy(false));
    }
    if ("failure" in check) {
      if (check.failure.kind === "stale") failed(check.failure, c.id);
      else setEditing({ ...editing, error: failureText(check.failure, c.id) });
      return;
    }
    const cleared = check.ok.wouldClearSecrets ?? [];
    const ok = await confirm({
      title: t("perCore.confirm.setTitle", { key: entry.key, core: c.id }),
      message: (
        <>
          <CoreSummary entry={entry} after={{ value: v.value }} lines={[...dryRunLines(c.id, entry, v.value, check.ok), t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })]} />
          {cleared.length > 0 && (
            <p className="mt-2 text-sm text-danger" data-testid="clears-secrets">
              {t("perCore.secretBound.clears", { key: entry.key, core: c.id, secrets: cleared.join(", ") })}
            </p>
          )}
          <p className="mt-2 text-sm" data-testid="undo-line">
            {t(cleared.length > 0 ? "perCore.undo.bound" : entry.sensitive === true ? "perCore.undo.setPlain" : "perCore.undo.set", { core: c.id })}
          </p>
        </>
      ),
      confirmLabel: t("confirm.set"),
      tone: cleared.length > 0 ? "danger" : "primary",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const answer = await writeCoreRowAnswer(admin(c), c.id, entry.key, v.value, list.rev, clearSecrets);
      const done = `${t("perCore.done.set", { key: entry.key, core: c.id })} ${t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })}`;
      setMessage({ tone: answer.notClearedSecrets.length > 0 ? "danger" : "success", text: withCleared(done, c.id, answer) });
      reload();
    } catch (err) {
      // Said where the administrator looks: in the open form; a revision that moved closes it (the page's notice reloads).
      const f = writeFailure(err);
      if (f.kind === "stale") failed(f, c.id);
      else setEditing((prev) => (prev == null ? prev : { ...prev, error: failureText(f, c.id) }));
    } finally {
      setBusy(false);
    }
  }

  /** The dry run's notes: where it would not apply, and the warnings. */
  function dryRunLines(coreId: string, entry: CoreConfigEntry, value: unknown, d: DryRun): string[] {
    const out: string[] = [];
    if (d.wouldApplyHere === false) {
      out.push(
        d.clampedBy != null
          ? t("floorNote.clampedOn", { core: coreId, local: show(entry, d.clampedBy.local), value: show(entry, value) })
          : t("state.notAppliedOn", { core: coreId, reason: d.notApplied ?? "" }),
      );
    }
    for (const w of d.warnings) out.push(t("warnings.onCores", { cores: coreId, warning: w }));
    if ((d.wouldNotApplySecrets ?? []).length > 0) out.push(t("perCore.secretBound.wouldNotApply", { core: coreId, key: entry.key, secrets: (d.wouldNotApplySecrets ?? []).join(", ") }));
    return out;
  }

  /**
   * A write's notice, with the stored secrets a change of their destination removed, the ones it failed to remove,
   * and the platform secrets this core no longer applies.
   */
  function withCleared(done: string, coreId: string, answer: { clearedSecrets: string[]; notClearedSecrets: string[]; wouldNotApplySecrets: string[] }): string {
    const out = [done];
    if (answer.clearedSecrets.length > 0) out.push(t("perCore.secretBound.cleared", { core: coreId, secrets: answer.clearedSecrets.join(", ") }));
    if (answer.notClearedSecrets.length > 0) out.push(t("perCore.secretBound.notCleared", { core: coreId, secrets: answer.notClearedSecrets.join(", ") }));
    if (answer.wouldNotApplySecrets.length > 0) out.push(t("perCore.secretBound.notApplied", { core: coreId, secrets: answer.wouldNotApplySecrets.join(", ") }));
    return out.join(" ");
  }

  function failed(f: WriteFailure, coreId: string) {
    if (f.kind === "stale") {
      // The form would hide the notice and its Reload button.
      setEditing(null);
      setStale(true);
      return;
    }
    setMessage({ tone: "danger", text: failureText(f, coreId) });
  }

  /** The cores a value for every core goes to: each core that lists the key and where the administrator may write it. */
  const writableOn = (key: string) =>
    results.flatMap((r) => {
      if (r.status !== "ok") return [];
      const entry = r.data.entries.find((e) => e.key === key);
      return entry != null && blockedOn(r.core.id, entry) == null ? [{ core: r.core, list: r.data, entry }] : [];
    });

  async function saveEvery(sample: CoreConfigEntry) {
    const v = parsed(sample);
    if (v == null || editing == null) return;
    const targets = writableOn(sample.key);
    const left = cores.filter((c) => !targets.some((x) => x.core.id === c.id));
    let rev = Math.max(0, ...targets.map((x) => x.list.rev));
    setBusy(true);
    const checks = await Promise.all(targets.map(async (x) => ({ ...x, check: await validateCoreWrite(admin(x.core), x.core.id, sample.key, v.value, rev) }))).finally(() =>
      setBusy(false),
    );
    if (checks.some((x) => "failure" in x.check && x.check.failure.kind === "stale")) {
      failed({ kind: "stale" }, "");
      return;
    }
    const accepted = checks.filter((x) => "ok" in x.check);
    const refused = checks.flatMap((x) => ("failure" in x.check ? [t("perCore.every.refused", { core: x.core.id, reason: failureText(x.check.failure, x.core.id) })] : []));
    if (accepted.length === 0) {
      setEditing({ ...editing, error: [t("perCore.every.none"), ...refused].join(" ") });
      return;
    }
    const ok = await confirm({
      title: t("perCore.confirm.everyTitle", { key: sample.key, count: accepted.length }),
      message: (
        <>
          <p className="mb-2">{t("perCore.confirm.everyBody")}</p>
          <ol className="mb-2 list-decimal pl-6" data-testid="every-order">
            {accepted.map((x) => (
              <li key={x.core.id}>{x.core.id}</li>
            ))}
          </ol>
          <CoreSummary
            entry={sample}
            after={{ value: v.value }}
            lines={[
              ...accepted.flatMap((x) => ("ok" in x.check ? dryRunLines(x.core.id, x.entry, v.value, x.check.ok) : [])),
              ...refused,
              ...left.map((c) => t("perCore.every.leftOut", { core: c.id })),
              t(`perCore.appliesAt.${sample.appliesAt}`, { core: t("perCore.every.eachCore") }),
            ]}
          />
          <p className="mt-2 text-sm" data-testid="undo-line">{t(sample.sensitive === true ? "perCore.undo.everyPlain" : "perCore.undo.every")}</p>
        </>
      ),
      confirmLabel: t("perCore.confirm.every"),
    });
    if (!ok) return;
    setBusy(true);
    const outcomes: Array<{ ok: boolean; text: string }> = [];
    // Why the run stopped: the cores after the one that stopped it are not written.
    let stopped: "stale" | "stepUp" | null = null;
    for (const x of accepted) {
      if (stopped != null) {
        outcomes.push({ ok: false, text: t(stopped === "stale" ? "perCore.every.notWritten" : "perCore.every.notWrittenStepUp", { core: x.core.id }) });
        continue;
      }
      try {
        rev = (await writeCoreRow(admin(x.core), x.core.id, sample.key, v.value, rev)) ?? rev;
        outcomes.push({ ok: true, text: t("perCore.every.written", { core: x.core.id }) });
      } catch (err) {
        const f = writeFailure(err);
        // Another administrator changed the configuration meanwhile, or the second factor was not confirmed (a
        // cancelled prompt): the run stops there, not one prompt per remaining core.
        if (f.kind === "stale") stopped = "stale";
        if (f.kind === "step-up") stopped = "stepUp";
        outcomes.push({ ok: false, text: t("perCore.every.refused", { core: x.core.id, reason: failureText(f, x.core.id) }) });
      }
    }
    setBusy(false);
    setMessage({
      tone: outcomes.every((o) => o.ok) ? "success" : "danger",
      text: (
        <div data-testid="every-results">
          <p>{t("perCore.every.title", { key: sample.key })}</p>
          <ul className="list-disc pl-6">
            {outcomes.map((o, i) => (
              <li key={i}>{o.text}</li>
            ))}
          </ul>
          {outcomes.some((o) => !o.ok) && <p className="text-sm">{t("perCore.every.noUndo")}</p>}
        </div>
      ),
    });
    reload();
  }

  async function remove(c: CoreRef, list: CoreConfigList, entry: CoreConfigEntry) {
    setMessage(null);
    const after = valueAfterCoreRemoval(entry);
    const ok = await confirm({
      title: t("perCore.confirm.unsetTitle", { key: entry.key, core: c.id }),
      message: (
        <>
          <p className="mb-2">{t("perCore.confirm.unsetBody", { core: c.id })}</p>
          <CoreSummary
            entry={entry}
            after={after === "same" ? null : { value: after.value }}
            lines={[t(after === "same" ? "perCore.removal.same" : after.from === "platform" ? "perCore.removal.platform" : "perCore.removal.files", { core: c.id })]}
          />
          <p className="mt-2 text-sm" data-testid="undo-line">{undoUnset(c.id, entry)}</p>
        </>
      ),
      confirmLabel: t("perCore.confirm.unset"),
    });
    if (!ok) return;
    await removeRow(c, list, entry, false);
  }

  /** How to undo the removal of a row: its core's history can revert it, unless it keeps the value's fingerprint only. */
  const undoUnset = (coreId: string, entry: CoreConfigEntry) => t(entry.sensitive === true || entry.secret === true ? "perCore.undo.unsetPlain" : "perCore.undo.unset", { core: coreId });

  /**
   * The removal itself; a key the boot checks require is removed only once the core's refusal is confirmed (`force`),
   * a destination of stored secrets only once their removal is confirmed (`clearSecrets`). `doneText`: the notice of
   * a revert, instead of the removal's.
   */
  async function removeRow(c: CoreRef, list: CoreConfigList, entry: CoreConfigEntry, force: boolean, clearSecrets = false, doneText?: string) {
    setBusy(true);
    try {
      const answer = parseWriteAnswer(await removeCoreRow(admin(c), c.id, entry.key, list.rev, force, clearSecrets));
      const done = `${doneText ?? t("perCore.done.unset", { key: entry.key, core: c.id })} ${t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })}`;
      setMessage({ tone: answer.notClearedSecrets.length > 0 ? "danger" : "success", text: withCleared(done, c.id, answer) });
      reload();
    } catch (err) {
      const f = writeFailure(err);
      if (f.kind === "secret-bound" && !clearSecrets) {
        setBusy(false);
        const anyway = await confirm({
          title: t("perCore.secretBound.removeTitle", { key: entry.key, core: c.id }),
          message: (
            <div className="text-sm" data-testid="secret-bound">
              <p className="mb-2">{t("perCore.secretBound.removeBody", { key: entry.key, core: c.id, secrets: f.secrets.join(", ") })}</p>
              <p>{t("perCore.undo.bound", { core: c.id })}</p>
            </div>
          ),
          confirmLabel: t("perCore.secretBound.removeConfirm"),
          tone: "danger",
        });
        if (anyway) await removeRow(c, list, entry, force, true, doneText);
        return;
      }
      if (f.kind === "boot-required" && !force) {
        setBusy(false);
        const anyway = await confirm({
          title: t("bootRequired.titleOn", { key: f.key !== "" ? f.key : entry.key, core: c.id }),
          message: (
            <div data-testid="boot-required">
              <p className="mb-2">{f.message}</p>
              <p className="text-sm text-muted">{t("bootRequired.hintOn", { core: c.id })}</p>
              <p className="mt-2 text-sm">{undoUnset(c.id, entry)}</p>
            </div>
          ),
          confirmLabel: t("bootRequired.confirm"),
          tone: "danger",
        });
        if (anyway) await removeRow(c, list, entry, true, false, doneText);
        return;
      }
      failed(f, c.id);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Set or replace a secret of a core, through that core: one write (no dry run, and the second factor asked for
   * before it: the value is sent once); the core answers its fingerprint.
   */
  async function saveSecretOn(c: CoreRef, list: CoreConfigList, entry: CoreConfigEntry, value: unknown): Promise<SecretSubmit> {
    setMessage(null);
    try {
      if (entry.stepUp === true) await api.stepUp?.();
      const answer = await writeCoreRowAnswer(once(c), c.id, entry.key, value, list.rev);
      setSecretEditing(null);
      setMessage({
        tone: "success",
        text: (
          <span data-testid="secret-done">
            {t("perCore.secret.done", { key: entry.key, core: c.id })}
            <NewFingerprint fp={answer.fingerprint} /> {t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })}
          </span>
        ),
      });
      reload();
      return { done: true };
    } catch (err) {
      const f = writeFailure(err);
      if (f.kind === "stale") {
        setSecretEditing(null);
        failed(f, c.id);
        return { done: true };
      }
      return { error: failureText(f, c.id) };
    }
  }

  /** Remove a core's stored secret, confirmed first: the core uses the platform's, its files' one, or none. */
  async function removeSecretOn(c: CoreRef, list: CoreConfigList, entry: CoreConfigEntry) {
    const v = secretView(entry);
    if (v == null) return;
    setMessage(null);
    const then = entry.platformRow != null ? "perCore.secret.thenPlatform" : v.local != null ? "perCore.secret.thenFiles" : "perCore.secret.thenNone";
    const ok = await confirm({
      title: t("perCore.secret.removeTitle", { key: entry.key, core: c.id }),
      message: (
        <div className="text-sm" data-testid="secret-removal">
          <p className="mb-2">
            {t("perCore.secret.removeBody", { core: c.id })} {v.fingerprint != null && <Fingerprint fp={v.fingerprint} />}
          </p>
          <p className="mb-2">{t(then, { core: c.id })}</p>
          <p>{t("perCore.undo.secret", { core: c.id })}</p>
        </div>
      ),
      confirmLabel: t("secret.action.remove"),
      tone: "danger",
    });
    if (ok) await removeRow(c, list, entry, false);
  }

  /**
   * Revert a change of a core's history: the value it replaced is written back through that core (its dry run, then
   * the confirmation, then the write, with the second factor the key asks for), or, when there was no row before, the
   * row is removed (with the removal's own confirmations: a key the boot checks require, a destination of secrets).
   */
  async function revertOn(c: CoreRef, list: CoreConfigList, change: HistoryChange, rev: number) {
    const entry = list.entries.find((e) => e.key === change.key);
    const before = change.before;
    if (entry == null || (before != null && !("value" in before))) return;
    setMessage(null);
    const title = t("perCore.history.confirmTitle", { key: entry.key, core: c.id, rev });
    const doneText = t("perCore.history.done", { key: entry.key, core: c.id, rev });
    if (before == null) {
      const after = valueAfterCoreRemoval(entry);
      const ok = await confirm({
        title,
        message: (
          <>
            <p className="mb-2">{t("perCore.history.confirmUnset", { core: c.id })}</p>
            <CoreSummary
              entry={entry}
              after={after === "same" ? null : { value: after.value }}
              lines={[t(after === "same" ? "perCore.removal.same" : after.from === "platform" ? "perCore.removal.platform" : "perCore.removal.files", { core: c.id })]}
            />
            <p className="mt-2 text-sm" data-testid="undo-line">{t("perCore.undo.set", { core: c.id })}</p>
          </>
        ),
        confirmLabel: t("history.confirm"),
      });
      if (ok) await removeRow(c, list, entry, false, false, doneText);
      return;
    }
    setBusy(true);
    let check = await validateCoreWrite(admin(c), c.id, entry.key, before.value, list.rev).finally(() => setBusy(false));
    // A destination of stored secrets: the revert removes them, said in the confirmation (as for a change).
    let clearSecrets = false;
    if ("failure" in check && check.failure.kind === "secret-bound") {
      clearSecrets = true;
      setBusy(true);
      check = await validateCoreWrite(admin(c), c.id, entry.key, before.value, list.rev, true).finally(() => setBusy(false));
    }
    if ("failure" in check) {
      failed(check.failure, c.id);
      return;
    }
    const cleared = check.ok.wouldClearSecrets ?? [];
    const ok = await confirm({
      title,
      message: (
        <>
          <p className="mb-2">{t("perCore.history.confirmSet", { core: c.id })}</p>
          <CoreSummary entry={entry} after={{ value: before.value }} lines={[...dryRunLines(c.id, entry, before.value, check.ok), t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })]} />
          {cleared.length > 0 && (
            <p className="mt-2 text-sm text-danger" data-testid="clears-secrets">
              {t("perCore.secretBound.clears", { key: entry.key, core: c.id, secrets: cleared.join(", ") })}
            </p>
          )}
          <p className="mt-2 text-sm" data-testid="undo-line">{t(cleared.length > 0 ? "perCore.undo.bound" : "perCore.undo.set", { core: c.id })}</p>
        </>
      ),
      confirmLabel: t("history.confirm"),
      tone: cleared.length > 0 ? "danger" : "primary",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const answer = await writeCoreRowAnswer(admin(c), c.id, entry.key, before.value, list.rev, clearSecrets);
      const done = `${doneText} ${t(`perCore.appliesAt.${entry.appliesAt}`, { core: c.id })}`;
      setMessage({ tone: answer.notClearedSecrets.length > 0 ? "danger" : "success", text: withCleared(done, c.id, answer) });
      reload();
    } catch (err) {
      failed(writeFailure(err), c.id);
    } finally {
      setBusy(false);
    }
  }

  function tookOver(c: CoreRef, result: SeedResult) {
    setTakeOver(null);
    setMessage({
      tone: result.written.length > 0 ? "success" : "danger",
      text: (
        <>
          <p>{result.written.length > 0 ? t("perCore.takeOver.written", { core: c.id, keys: result.written.join(", ") }) : t("takeOver.none")}</p>
          {result.skipped.map((s) => (
            <p key={s.key}>{t("takeOver.skipped", { key: s.key, reason: s.reason })}</p>
          ))}
        </>
      ),
    });
    reload();
  }

  /**
   * The keys of a core "Take over from its files" may copy: no row there, a value of its files, writable by this
   * administrator. Its hosting only when the hierarchy lists it: the core refuses the whole copy otherwise
   * (409 `core-hosting-unknown`).
   */
  const copyable = (c: CoreRef, list: CoreConfigList) =>
    list.entries.filter(
      (e) =>
        // A secret is never copied out of a core's files through the API; the sign-in rows are set in their section.
        e.secret !== true &&
        !SSO_KEYS.includes(e.key) &&
        e.value === undefined &&
        e.source === "local" &&
        blockedOn(c.id, e) == null &&
        e.effective != null &&
        e.effective !== "" &&
        (e.key !== "core.hosting" || (hostings?.keys != null && hostings.keys.includes(String(e.effective)))),
    );

  function headerCell(r: FanOutResult<CoreConfigList>): ReactNode {
    const list = r.status === "ok" ? r.data : null;
    const keysToCopy = list == null ? [] : copyable(r.core, list);
    return (
      <th key={r.core.id} scope="col" className="py-1 pr-3 align-top font-medium" data-core={r.core.id}>
        {r.core.id}
        {list?.restartPending === true && <span className="block text-sm font-normal text-danger">{t("perCore.restart.workers")}</span>}
        {list?.hostRestartPending === true && <span className="block text-sm font-normal text-danger">{t("perCore.restart.host")}</span>}
        {list?.bootCache != null && <BootCacheState cache={list.bootCache} />}
        {list?.secretsOff === true && (
          <span className="block text-sm font-normal text-muted" data-testid="secrets-off">
            {t("perCore.secret.off")}
          </span>
        )}
        {list != null && keysToCopy.length > 0 && (
          <Button
            variant="secondary"
            className="mt-1 block text-sm font-normal"
            disabled={busy || stale}
            aria-label={t("perCore.takeOver.openOn", { core: r.core.id })}
            onClick={() => setTakeOver({ core: r.core, keys: keysToCopy })}
          >
            {t("perCore.takeOver.open")}
          </Button>
        )}
        {list != null && (
          <Button
            variant="secondary"
            className="mt-1 block text-sm font-normal"
            aria-label={t("perCore.history.openOn", { core: r.core.id })}
            onClick={() => {
              setMessage(null);
              setHistoryOn(r.core);
            }}
          >
            {t("perCore.history.open")}
          </Button>
        )}
      </th>
    );
  }

  function cell(r: FanOutResult<CoreConfigList>, key: string): ReactNode {
    const td = (content: ReactNode) => (
      <td key={r.core.id} className="py-1 pr-3 align-top" data-cell={`${r.core.id}:${key}`}>
        {content}
      </td>
    );
    if (r.status === "loading") return td(<span className="text-muted">{t("loading")}</span>);
    if (r.status === "unavailable") return td(<span className="text-muted">{t("perCore.notJoined")}</span>);
    if (r.status === "not-here") return td(<span className="text-muted">{notHereText(r.core.id)}</span>);
    if (r.status === "error") {
      const answered = wrongCoreOf(r.error);
      return td(<span className="text-danger">{answered != null ? t("perCore.error.wrongCore", { core: r.core.id, answered }) : t("perCore.loadError", { message: r.error.message })}</span>);
    }
    const list = r.data;
    const e = list.entries.find((x) => x.key === key);
    if (e == null) return td(<span className="text-muted">{t("perCore.notInRelease")}</span>);
    const why = blockedOn(r.core.id, e);
    const secret = secretView(e);
    if (secret != null) {
      return td(
        <>
          <SecretState view={secret} family={e.family} core={r.core.id} />
          {why != null ? (
            <span className="block text-sm text-muted" data-testid="blocked">
              <LockIcon label={t("state.lockedIcon")} />
              {t(`perCore.blocked.${why.reason}`, { core: r.core.id, permission: why.permission ?? "" })}
            </span>
          ) : secretFormOf(key) == null ? (
            <span className="block text-sm text-muted">{t("secret.shellOnly")}</span>
          ) : (
            <span className="mt-1 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy || stale}
                aria-label={t(secret.set ? "perCore.secret.replaceOn" : "perCore.secret.setOn", { key, core: r.core.id })}
                onClick={() => {
                  setMessage(null);
                  setSecretEditing({ key, coreId: r.core.id });
                }}
              >
                {t(secret.set ? "secret.action.replace" : "secret.action.set")}
              </Button>
              {secret.set && (
                <Button variant="secondary" disabled={busy || stale} aria-label={t("perCore.secret.removeOn", { key, core: r.core.id })} onClick={() => void removeSecretOn(r.core, list, e)}>
                  {t("secret.action.remove")}
                </Button>
              )}
            </span>
          )}
        </>,
      );
    }
    return td(
      <>
        <span className="break-all">{show(e, e.effective)}</span>
        <span className="block text-sm text-muted" data-testid="source">
          {t(`perCore.source.${e.source}`)}
        </span>
        {e.source === "core-db" && e.localOverride != null && <span className="block text-sm text-muted">{t("perCore.filesSay", { value: show(e, e.localOverride.value) })}</span>}
        {e.clampedBy != null ? (
          <span className="block text-sm text-danger">{t("perCore.clamped", { local: show(e, e.clampedBy.local), value: show(e, e.value) })}</span>
        ) : (
          e.notApplied != null && <span className="block text-sm text-danger">{t("perCore.notApplied", { reason: e.notApplied })}</span>
        )}
        {why != null ? (
          <span className="block text-sm text-muted" data-testid="blocked">
            <LockIcon label={t("state.lockedIcon")} />
            {t(`perCore.blocked.${why.reason}`, { core: r.core.id, permission: why.permission ?? "" })}
          </span>
        ) : (
          <span className="mt-1 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy || stale} aria-label={t("perCore.action.editOn", { key, core: r.core.id })} onClick={() => open(key, r.core.id)}>
              {t("action.edit")}
            </Button>
            {e.value !== undefined && (
              <Button variant="secondary" disabled={busy || stale} aria-label={t("perCore.action.unsetOn", { key, core: r.core.id })} onClick={() => void remove(r.core, list, e)}>
                {t("perCore.action.unset")}
              </Button>
            )}
          </span>
        )}
      </>,
    );
  }

  const pending = results.flatMap((r) => (r.status === "ok" && r.data.restartPending ? [r.core.id] : []));
  const hostPending = results.flatMap((r) => (r.status === "ok" && r.data.hostRestartPending ? [r.core.id] : []));
  // The sign-in rows are shown in their own section, below the table.
  const groups = CORE_GROUPS.filter((g) => g.id !== "sso")
    .map((g) => ({ id: g.id, rows: keys.filter((e) => coreGroupOf(e.key) === g.id) }))
    .filter((g) => g.rows.length > 0);
  /** The cores whose release has the sign-in rows. */
  const ssoCores = results.flatMap((r) => (r.status === "ok" && r.data.entries.some((e) => e.key === SSO_KEYS[0]) ? [{ core: r.core, list: r.data }] : []));
  const editedCore = editing?.coreId != null ? (cores.find((c) => c.id === editing.coreId) ?? null) : null;
  const editedList = editedCore != null ? (lists.get(editedCore.id) ?? null) : null;
  const edited = editing == null ? null : editedList != null ? (editedList.entries.find((e) => e.key === editing.key) ?? null) : (keys.find((e) => e.key === editing.key) ?? null);
  const everyTargets = (key: string) => writableOn(key).length;
  /** Whether a core's mail delivery may be written here: its SMTP keys listed and none blocked for this administrator. */
  function mailDeliveryOpen(coreId: string, list: CoreConfigList): boolean {
    const smtp = MAIL_DELIVERY_KEYS.map((k) => list.entries.find((e) => e.key === k));
    return smtp.every((e) => e != null && blockedOn(coreId, e) == null);
  }
  const secretCore = secretEditing != null ? (cores.find((c) => c.id === secretEditing.coreId) ?? null) : null;
  const secretList = secretCore != null ? (lists.get(secretCore.id) ?? null) : null;
  const secretEntry = secretEditing != null && secretList != null ? (secretList.entries.find((e) => e.key === secretEditing.key && e.secret === true) ?? null) : null;
  const secretForm = secretEntry != null ? secretFormOf(secretEntry.key) : null;
  const mailCore = mailOn != null ? (cores.find((c) => c.id === mailOn) ?? null) : null;
  const mailList = mailCore != null ? (lists.get(mailCore.id) ?? null) : null;
  const historyList = historyOn != null ? (lists.get(historyOn.id) ?? null) : null;
  const notices = (
    <>
      {stale && (
        <Notice tone="danger">
          <p className="mb-2">{t("perCore.stale")}</p>
          <Button onClick={reload}>{t("action.reload")}</Button>
        </Notice>
      )}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
    </>
  );

  return (
    <div data-testid="per-core">
      <p className="mb-3 text-sm text-muted">{t("perCore.intro")}</p>
      {/* While a core's history is open, its notices show there. */}
      {historyOn == null && notices}
      <RestartBanner pending={pending} hostPending={hostPending} onDone={() => setRound((r) => r + 1)} />
      {lists.size === 0 && results.every((r) => r.status !== "loading") && <Notice>{t("perCore.noCore")}</Notice>}
      <TableScroll>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-divider">
              <th scope="col" className="py-1 pr-3 font-medium">
                {t("col.key")}
              </th>
              {results.map(headerCell)}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => [
              g.id === "mail" && g.rows.some((e) => MAIL_DELIVERY_KEYS.includes(e.key)) ? (
                // The mail group: each core's mail delivery (host, port, TLS and credential written together, then a test mail).
                <tr key={`g-${g.id}`} className="border-b border-divider">
                  <th scope="colgroup" className="pt-3 pb-1 text-lg font-medium">
                    {t(`perCore.group.${g.id}`)}
                  </th>
                  {results.map((r) => (
                    <td key={r.core.id} className="pt-3 pb-1 pr-3 align-bottom">
                      {r.status === "ok" && mailDeliveryOpen(r.core.id, r.data) && (
                        <Button variant="secondary" disabled={busy || stale} aria-label={t("mailDelivery.openOn", { core: r.core.id })} onClick={() => setMailOn(r.core.id)}>
                          {t("mailDelivery.open")}
                        </Button>
                      )}
                    </td>
                  ))}
                </tr>
              ) : (
                <tr key={`g-${g.id}`} className="border-b border-divider">
                  <th colSpan={results.length + 1} scope="colgroup" className="pt-3 pb-1 text-lg font-medium">
                    {t(`perCore.group.${g.id}`)}
                  </th>
                </tr>
              ),
              ...g.rows.map((e) => (
                <tr key={e.key} className="border-b border-divider" data-key={e.key}>
                  <th scope="row" className="py-1 pr-3 align-top font-normal whitespace-nowrap">
                    <span className="font-medium">{t(`label.${e.key}`, { defaultValue: e.key })}</span>
                    <code className="block text-sm text-muted">{e.key}</code>
                    <span className="block text-sm text-muted">{t(`perCore.applies.${e.appliesAt}`)}</span>
                    {e.platformScope === true && <span className="block text-sm text-muted">{t("perCore.platformScope")}</span>}
                    {e.ownerOnly === true && <span className="block text-sm text-muted">{t("perCore.ownerOnly")}</span>}
                    {e.stepUp === true && <span className="block text-sm text-muted">{t("state.stepUp")}</span>}
                    {e.early === true && (
                      <span className="block">
                        <EarlyBadge />
                      </span>
                    )}
                    {e.secret === true && <span className="block text-sm text-muted">{t("state.secret")}</span>}
                    {/* A secret is set core by core (each sealed under its core's own key). */}
                    {cores.length > 1 && e.secret !== true && everyTargets(e.key) > 0 && (
                      <Button variant="secondary" className="mt-1 block" disabled={busy || stale} aria-label={t("perCore.action.everyKey", { key: e.key })} onClick={() => open(e.key, null)}>
                        {t("perCore.action.every")}
                      </Button>
                    )}
                  </th>
                  {results.map((r) => cell(r, e.key))}
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </TableScroll>
      {ssoCores.length > 0 && cores.length > 1 ? (
        // Third-party sign-in is single-core only in this release (each core refuses it with the embedded DNS).
        <section aria-label={t("sso.titlePlatform")} className="mt-6" data-testid="sso-section">
          <h2 className="mb-1 text-lg font-medium">{t("sso.titlePlatform")}</h2>
          <Notice>{t("sso.multiCore", { count: cores.length })}</Notice>
        </section>
      ) : (
        ssoCores.map(({ core: c, list }) => (
          <SsoSection
            key={c.id}
            core={c}
            list={list}
            admin={admin(c)}
            writeOnce={once(c)}
            stepUp={() => api.stepUp?.() ?? Promise.resolve()}
            blocked={(e) => blockedOn(c.id, e)}
            failureText={(f) => failureText(f, c.id)}
            onChanged={() => setRound((r) => r + 1)}
            message={ssoMessages[c.id] ?? null}
            onMessage={(m) => setSsoMessages((prev) => ({ ...prev, [c.id]: m }))}
          />
        ))
      )}
      <Modal
        wide
        open={editing != null && edited != null}
        title={
          editing == null
            ? ""
            : editing.coreId != null
              ? t("perCore.editTitle", { name: t(`label.${editing.key}`, { defaultValue: editing.key }), core: editing.coreId })
              : t("perCore.everyTitle", { name: t(`label.${editing.key}`, { defaultValue: editing.key }) })
        }
        onClose={() => setEditing(null)}
      >
        {editing != null && edited != null && (
          <form
            aria-label={editing.coreId != null ? t("perCore.action.editOn", { key: editing.key, core: editing.coreId }) : t("perCore.action.everyKey", { key: editing.key })}
            onSubmit={(ev) => {
              ev.preventDefault();
              if (editedCore != null && editedList != null) void saveOne(editedCore, editedList, edited);
              else void saveEvery(edited);
            }}
          >
            <p className="-mt-2 mb-3 font-mono text-sm text-muted">{editing.key}</p>
            <ValueField
              editor={editorOf(edited.key, edited.effective)}
              stored={edited.value === undefined ? undefined : keyValueText(edited.key, edited.value, tr)}
              label={t(`label.${edited.key}`, { defaultValue: edited.key })}
              draft={editing.draft}
              error={editing.error}
              onChange={(draft) => setEditing({ ...editing, draft, error: null })}
            />
            <p className="mb-2 text-sm text-muted">{editing.coreId != null ? t("perCore.dryRunOne", { core: editing.coreId }) : t("perCore.dryRunEvery")}</p>
            {(edited.stepUp === true || edited.platformScope === true) && <p className="mb-2 text-sm text-muted">{t("state.stepUp")}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>
                {t("action.cancel")}
              </Button>
              <Button type="submit" disabled={busy || stale || (editing.initial !== undefined && JSON.stringify(editing.draft) === JSON.stringify(editing.initial))}>
                {t("action.save")}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      {secretCore != null && secretList != null && secretEntry != null && secretForm != null && (
        <SecretDialog
          title={t(secretEntry.set === true ? "perCore.secret.replaceTitle" : "perCore.secret.setTitle", { name: t(`label.${secretEntry.key}`, { defaultValue: secretEntry.key }), core: secretCore.id })}
          keyName={secretEntry.key}
          form={secretForm}
          replacing={secretEntry.set === true}
          busy={stale}
          notes={
            <ul className="mb-2 text-sm text-muted">
              <li>{t(secretEntry.family === "core" ? "perCore.secret.sealedCore" : "perCore.secret.sealedOverride", { core: secretCore.id })}</li>
              {(secretEntry.boundTo ?? []).length > 0 && <li>{t("perCore.secret.boundTo", { keys: (secretEntry.boundTo ?? []).join(", "), core: secretCore.id })}</li>}
              <li>{t("state.stepUp")}</li>
            </ul>
          }
          onSubmit={(value) => saveSecretOn(secretCore, secretList, secretEntry, value)}
          onClose={() => setSecretEditing(null)}
        />
      )}
      {mailCore != null && mailList != null && (
        <MailDelivery
          core={mailCore}
          list={mailList}
          admin={admin(mailCore)}
          writeOnce={once(mailCore)}
          stepUp={() => api.stepUp?.() ?? Promise.resolve()}
          failureText={(f) => failureText(f, mailCore.id)}
          onClose={(wrote) => {
            setMailOn(null);
            if (wrote) setRound((r) => r + 1);
          }}
        />
      )}
      {takeOver != null && (
        <TakeOver
          section="per-core"
          keys={takeOver.keys}
          others={[]}
          core={{ id: takeOver.core.id, admin: admin(takeOver.core) }}
          show={show}
          failureText={(f) => failureText(f, takeOver.core.id)}
          onClose={() => setTakeOver(null)}
          onDone={(result) => tookOver(takeOver.core, result)}
          onStale={() => {
            setTakeOver(null);
            setStale(true);
          }}
        />
      )}
      {/* After the other dialogs, before the confirmation, so the confirmation shows over it. */}
      <Modal wide open={historyOn != null} title={historyOn == null ? "" : t("perCore.history.title", { core: historyOn.id })} onClose={() => setHistoryOn(null)}>
        {historyOn != null && (
          <div data-testid="core-history">
            <p className="mb-3 text-sm text-muted">{t("perCore.history.intro", { core: historyOn.id })}</p>
            {notices}
            <HistoryPanel
              round={round}
              onCore={historyOn}
              label={t("perCore.history.title", { core: historyOn.id })}
              notHere={t("perCore.history.notHere", { core: historyOn.id, why: notHereWhy(historyOn.id) })}
              entries={historyList?.entries ?? []}
              blocked={(e) => {
                const why = blockedOn(historyOn.id, e);
                return why == null ? null : t(`perCore.blocked.${why.reason}`, { core: historyOn.id, permission: why.permission ?? "" });
              }}
              busy={busy || stale || historyList == null}
              onRevert={(c, rev) => {
                if (historyList != null) void revertOn(historyOn, historyList, c, rev);
              }}
            />
            <div className="mt-3 flex justify-end">
              <Button variant="secondary" onClick={() => setHistoryOn(null)}>
                {t("history.close")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
      {dialog}
    </div>
  );
}

/** Before / after of a row's change on a core, and the notes of the dry run. `after` null: the same value as now. */
function CoreSummary(props: { entry: CoreConfigEntry; after: { value: unknown } | null; lines: string[] }) {
  const { t } = useTranslation("config");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const e = props.entry;
  const show = (v: unknown) => shownValue(e, v, (x) => keyValueText(e.key, x, tr), t("state.hidden"));
  return (
    <dl className="text-sm">
      <dt className="font-medium">{t("confirm.before")}</dt>
      <dd className="mb-1 break-all">{show(e.effective)}</dd>
      <dt className="font-medium">{t("confirm.after")}</dt>
      <dd className="mb-1 break-all">{props.after == null ? show(e.effective) : show(props.after.value)}</dd>
      {props.lines.map((l, i) => (
        <dd key={i} className="mb-1" data-testid="summary-line">
          {l}
        </dd>
      ))}
      {e.stepUp === true && <dd>{t("state.stepUp")}</dd>}
    </dl>
  );
}

function LockIcon(props: { label: string }) {
  return (
    <svg role="img" aria-label={props.label} viewBox="0 0 16 16" className="mr-1 inline h-4 w-4 fill-current">
      <title>{props.label}</title>
      <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm-2 6V4.5a2 2 0 1 1 4 0V7H6Z" />
    </svg>
  );
}
