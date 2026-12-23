import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, Checkbox, FormField, Modal, Notice, TableScroll, TextInput, useConfirm, useWhyNotHere, type CoreRef } from "../../contract";
import { writeFailure, type WriteFailure } from "./api";
import { removeCoreRow, validateCoreWrite, writeCoreRowAnswer, type CoreConfigEntry, type CoreConfigList } from "./coreConfig";
import { Fingerprint } from "./SecretField";
import { NOT_A_LOGIN } from "./secrets";
import {
  SSO_MAX_PROVIDERS,
  SSO_PROVIDERS_KEY,
  SSO_SETTING_KEYS,
  cannotRunProblems,
  parseSsoView,
  providerBody,
  providerPath,
  providerRefusal,
  settingProblem,
  ssoPath,
  type ProviderDraft,
  type SsoView,
  type StoredProvider,
} from "./sso";

type Admin = (path: string, init?: RequestInit) => Promise<unknown>;
type Blocked = { reason: string; permission?: string } | null;
export type SsoMessage = { tone: "success" | "danger"; text: ReactNode };

const [ENABLED, LANDING, CALLBACK] = SSO_SETTING_KEYS;

/**
 * Third-party sign-in of one core, in the per-core tab: on or off, the
 * landing page and the callback base (rows of that core), and its providers,
 * added, changed and removed one at a time through that core. A client secret
 * is typed in a password field, sent once, never shown back (a fingerprint
 * says which one is stored); an edit that keeps the issuer may keep the
 * stored one. Everything applies at the next start of the core's workers. A
 * core where sign-in cannot run (the core's own check of turning it on names
 * the embedded DNS, shared secrets off, or no state key in its files) shows
 * why instead.
 */
export default function SsoSection(props: {
  core: CoreRef;
  list: CoreConfigList;
  admin: Admin;
  /** The provider writes: sent once, never repeated after a step-up (a client secret is in the body). */
  writeOnce: Admin;
  stepUp: () => Promise<void>;
  /** Why a row of `e` cannot be written on this core by this administrator, or null. */
  blocked: (e: CoreConfigEntry) => Blocked;
  failureText: (f: Exclude<WriteFailure, { kind: "stale" }>) => string;
  /** A row changed: the page reads the core's list again. */
  onChanged: () => void;
  /** The section's notice (what was done, or refused), kept by the page over the reads of the core's list. */
  message: SsoMessage | null;
  onMessage: (m: SsoMessage | null) => void;
}) {
  const { t } = useTranslation("config");
  const notHereWhy = useWhyNotHere();
  const { core, list } = props;
  const entry = (key: string) => list.entries.find((e) => e.key === key) ?? null;
  const providersEntry = entry(SSO_PROVIDERS_KEY);
  const enabledEntry = entry(ENABLED);
  const [round, setRound] = useState(0);
  const loadKey = `${core.id}:${list.rev}:${round}`;
  const [loaded, setLoaded] = useState<{ key: string; view?: SsoView; error?: string } | null>(null);
  const [probe, setProbe] = useState<{ key: string; problems: string[] } | null>(null);
  // Held by the page: the section is drawn again once the core's list is read again after a write.
  const message = props.message;
  const setMessage = props.onMessage;
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The provider being added (`id` null) or changed: its dialog holds what is typed, never this section.
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    let live = true;
    props
      .admin(ssoPath(core.id))
      .then((body) => live && setLoaded({ key: loadKey, view: parseSsoView(body) }))
      .catch((err: unknown) => {
        if (!live) return;
        const f = writeFailure(err);
        setLoaded({ key: loadKey, error: f.kind === "not-here" ? t("sso.notHere", { core: core.id, why: notHereWhy(core) }) : f.kind === "stale" ? t("perCore.stale") : props.failureText(f) });
      });
    return () => {
      live = false;
    };
    // `props.admin` is a new function at each render of the page: the call follows the core, its revision and this section's reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey]);

  // Whether this core would turn sign-in on (its check of the value, nothing written): asked while it is off and the
  // administrator may turn it on.
  const mayProbe = enabledEntry != null && enabledEntry.effective !== true && props.blocked(enabledEntry) == null;
  useEffect(() => {
    if (!mayProbe) return;
    let live = true;
    void validateCoreWrite(props.admin, core.id, ENABLED, true, list.rev).then((check) => {
      if (!live) return;
      setProbe({ key: loadKey, problems: "failure" in check && check.failure.kind === "cross-check" ? check.failure.messages : [] });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, mayProbe]);

  const current = loaded?.key === loadKey ? loaded : null;
  const view = current?.view ?? null;
  const problems = probe?.key === loadKey ? probe.problems : [];
  const cannotRun = cannotRunProblems(problems);
  const reload = () => {
    setRound((r) => r + 1);
    props.onChanged();
  };

  const providersBlocked = providersEntry != null ? props.blocked(providersEntry) : { reason: "notInRelease" };
  const providersWritable = providersBlocked == null && !list.secretsOff && view?.stored != null;
  const blockedText = (b: NonNullable<Blocked>) =>
    b.reason === "notInRelease" ? t("perCore.notInRelease") : t(`perCore.blocked.${b.reason}`, { core: core.id, permission: b.permission ?? "" });

  /** Remove one provider, confirmed first; the last one removes the row (the files' providers apply again). */
  async function removeProvider(p: StoredProvider) {
    if (view == null) return;
    const last = (view.stored ?? []).length === 1;
    const ok = await confirm({
      title: t("sso.provider.removeTitle", { id: p.id, core: core.id }),
      message: (
        <div className="text-sm" data-testid="provider-removal">
          <p className="mb-2">{t("sso.provider.removeBody", { id: p.id, core: core.id })}</p>
          <p className="mb-2">{t(last ? "sso.provider.removeLast" : "sso.provider.removeOthers", { core: core.id })}</p>
          <p>{t("perCore.undo.provider", { core: core.id })}</p>
        </div>
      ),
      confirmLabel: t("sso.provider.remove"),
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await props.stepUp();
      const answer = parseSsoView(await props.admin(`${providerPath(core.id, p.id)}?ifRev=${view.rev}`, { method: "DELETE" }));
      setMessage({ tone: "success", text: <Done text={t("sso.provider.removed", { id: p.id, core: core.id })} warnings={answer.warnings} core={core.id} /> });
      reload();
    } catch (err) {
      setMessage({ tone: "danger", text: refusalText(err) });
    } finally {
      setBusy(false);
    }
  }

  /** A refusal of this section's calls, in words. */
  function refusalText(err: unknown): string {
    const own = providerRefusal(err);
    if (own != null) return t(own.key, { core: core.id, ...own.values });
    const f = writeFailure(err);
    return f.kind === "stale" ? t("perCore.stale") : props.failureText(f);
  }

  /** Remove the row of a setting, confirmed first: the core reads its files' value again. */
  async function removeSetting(e: CoreConfigEntry) {
    const ok = await confirm({
      title: t("perCore.confirm.unsetTitle", { key: e.key, core: core.id }),
      message: (
        <div className="text-sm">
          <p className="mb-2">{t("sso.settings.removeBody", { core: core.id })}</p>
          <p>{t("perCore.undo.unsetPlain", { core: core.id })}</p>
        </div>
      ),
      confirmLabel: t("perCore.confirm.unset"),
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      await props.stepUp();
      await removeCoreRow(props.admin, core.id, e.key, list.rev);
      setMessage({ tone: "success", text: `${t("perCore.done.unset", { key: e.key, core: core.id })} ${t("perCore.appliesAt.restart", { core: core.id })}` });
      reload();
    } catch (err) {
      setMessage({ tone: "danger", text: refusalText(err) });
    } finally {
      setBusy(false);
    }
  }

  const title = t("sso.title", { core: core.id });
  if (cannotRun.length > 0) {
    return (
      <section aria-label={title} className="mt-6" data-testid="sso-section">
        <h2 className="mb-1 text-lg font-medium">{title}</h2>
        <Notice>
          <p className="mb-1">{t("sso.cannotRun", { core: core.id })}</p>
          <ul className="list-disc pl-6 text-sm" data-testid="sso-cannot-run">
            {cannotRun.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </Notice>
      </section>
    );
  }

  const settingRow = (key: string, shown: string) => {
    const e = entry(key);
    if (e == null) return null;
    const why = props.blocked(e);
    return (
      <div key={key} className="mb-1" data-setting={key}>
        <dt className="font-medium">{t(`label.${key}`, { defaultValue: key })}</dt>
        <dd className="break-all">
          {shown} <span className="text-sm text-muted">({t(`perCore.source.${e.source}`)})</span>
          {e.notApplied != null && <span className="block text-sm text-danger">{t("perCore.notApplied", { reason: e.notApplied })}</span>}
          {e.value !== undefined && why == null && (
            <Button variant="secondary" className="ml-2 text-sm" disabled={busy} aria-label={t("perCore.action.unsetOn", { key, core: core.id })} onClick={() => void removeSetting(e)}>
              {t("perCore.action.unset")}
            </Button>
          )}
        </dd>
      </div>
    );
  };
  const url = (key: string, none: string) => {
    const v = entry(key)?.effective;
    return typeof v === "string" && v !== "" ? v : none;
  };
  const settingsBlocked = SSO_SETTING_KEYS.map((k) => entry(k)).find((e) => e != null && props.blocked(e) != null);
  const storedIds = new Set((view?.stored ?? []).map((p) => p.id));
  const fromFiles = (view?.effective ?? []).filter((p) => p.source === "local" && !storedIds.has(p.id));
  const editedProvider = editing?.id != null ? ((view?.stored ?? []).find((p) => p.id === editing.id) ?? null) : null;

  return (
    <section aria-label={title} className="mt-6" data-testid="sso-section">
      <h2 className="mb-1 text-lg font-medium">{title}</h2>
      <p className="mb-2 text-sm text-muted">{t("sso.intro", { core: core.id })}</p>
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {view?.restartPending === true && (
        <Notice tone="warning">
          <span data-testid="sso-restart">{t("sso.restart", { core: core.id })}</span>
        </Notice>
      )}
      {current == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{current.error}</Notice>}
      <dl className="mb-2 text-sm">
        {settingRow(ENABLED, t(enabledEntry?.effective === true ? "sso.on" : "sso.off"))}
        {settingRow(LANDING, url(LANDING, t("value.none")))}
        {settingRow(CALLBACK, url(CALLBACK, t("sso.settings.callbackDerived")))}
      </dl>
      {problems.length > 0 && (
        <p className="mb-2 text-sm text-danger" data-testid="sso-turn-on-refused">
          {t("sso.turnOnRefused", { core: core.id, problems: problems.join("; ") })}
        </p>
      )}
      {settingsBlocked != null ? (
        <p className="mb-2 text-sm text-muted">{blockedText(props.blocked(settingsBlocked) as NonNullable<Blocked>)}</p>
      ) : (
        <Button variant="secondary" className="mb-3" disabled={busy} aria-label={t("sso.settings.openOn", { core: core.id })} onClick={() => setSettingsOpen(true)}>
          {t("sso.settings.open")}
        </Button>
      )}

      <h3 className="mb-1 font-medium">{t("sso.provider.title")}</h3>
      {view?.stored == null && view?.storedNotOpened != null && (
        <Notice tone="danger">{t(view.storedNotOpened.reason === "secret-key" ? "sso.error.unreadableKey" : "sso.error.unreadable", { core: core.id })}</Notice>
      )}
      {view?.notApplied != null && view.stored != null && <p className="mb-2 text-sm text-danger">{t("perCore.notApplied", { reason: view.notApplied.detail })}</p>}
      {list.secretsOff && <p className="mb-2 text-sm text-muted">{t("perCore.secret.off")}</p>}
      {view != null && (
        <TableScroll>
          <table className="mb-2 w-full border-collapse text-left text-sm" data-testid="sso-providers">
            <thead>
              <tr className="border-b border-divider">
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.id")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.issuer")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.clientId")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.secret")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.callback")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("sso.provider.col.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {(view.stored ?? []).map((p) => (
                <tr key={p.id} className="border-b border-divider" data-provider={p.id}>
                  <th scope="row" className="py-1 pr-3 align-top font-normal">
                    <span className="font-medium">{p.label ?? p.id}</span>
                    <code className="block text-muted">{p.id}</code>
                    {!view.effective.some((x) => x.id === p.id && x.source === "core-db") && <span className="block text-muted">{t("sso.provider.notRunning")}</span>}
                  </th>
                  <td className="py-1 pr-3 align-top break-all">{p.issuer}</td>
                  <td className="py-1 pr-3 align-top break-all">{p.clientId}</td>
                  <td className="py-1 pr-3 align-top">
                    {p.clientSecret.set ? (
                      <>
                        {t("secret.set")}
                        {p.clientSecret.fingerprint != null && (
                          <>
                            {t("secret.withFingerprint")} <Fingerprint fp={p.clientSecret.fingerprint} />
                          </>
                        )}
                      </>
                    ) : (
                      t("secret.notSet")
                    )}
                  </td>
                  <td className="py-1 pr-3 align-top">
                    <CallbackUrl url={view.callbackUrls[p.id] ?? null} />
                  </td>
                  <td className="py-1 pr-3 align-top">
                    {providersWritable && (
                      <span className="flex flex-wrap gap-2">
                        <Button variant="secondary" disabled={busy} aria-label={t("sso.provider.editOn", { id: p.id, core: core.id })} onClick={() => setEditing({ id: p.id })}>
                          {t("action.edit")}
                        </Button>
                        <Button variant="secondary" disabled={busy} aria-label={t("sso.provider.removeOn", { id: p.id, core: core.id })} onClick={() => void removeProvider(p)}>
                          {t("sso.provider.remove")}
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {fromFiles.map((p) => (
                <tr key={`files-${p.id}`} className="border-b border-divider text-muted" data-provider-files={p.id}>
                  <th scope="row" className="py-1 pr-3 align-top font-normal">
                    <span className="font-medium">{p.label ?? p.id}</span>
                    <code className="block">{p.id}</code>
                    <span className="block">{t("sso.provider.fromFiles")}</span>
                  </th>
                  <td className="py-1 pr-3 align-top break-all">{p.issuer}</td>
                  <td className="py-1 pr-3 align-top break-all">{p.clientId}</td>
                  <td className="py-1 pr-3 align-top">{t("sso.provider.filesSecret")}</td>
                  <td className="py-1 pr-3 align-top">
                    <CallbackUrl url={view.callbackUrls[p.id] ?? null} />
                  </td>
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
          {(view.stored ?? []).length === 0 && fromFiles.length === 0 && <p className="mb-2 text-sm text-muted">{t("sso.provider.none")}</p>}
          {fromFiles.length > 0 && <p className="mb-2 text-sm text-muted">{t("sso.provider.filesReplaced", { core: core.id })}</p>}
        </TableScroll>
      )}
      {providersBlocked != null ? (
        <p className="text-sm text-muted">{blockedText(providersBlocked)}</p>
      ) : (
        providersWritable &&
        (view?.stored ?? []).length < SSO_MAX_PROVIDERS && (
          <Button variant="secondary" disabled={busy} aria-label={t("sso.provider.addOn", { core: core.id })} onClick={() => setEditing({ id: null })}>
            {t("sso.provider.add")}
          </Button>
        )
      )}
      {settingsOpen && (
        <SettingsDialog
          core={core}
          list={list}
          admin={props.admin}
          stepUp={props.stepUp}
          refusalText={refusalText}
          onClose={(wrote) => {
            setSettingsOpen(false);
            if (wrote) reload();
          }}
        />
      )}
      {editing != null && view != null && (
        <ProviderDialog
          core={core}
          existing={editedProvider}
          taken={[...storedIds]}
          onClose={() => setEditing(null)}
          onSubmit={async (id, body) => {
            setMessage(null);
            try {
              await props.stepUp();
              const answer = parseSsoView(
                await props.writeOnce(providerPath(core.id, id), {
                  method: "PUT",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ ...body, ifRev: view.rev }),
                }),
              );
              const stored = (answer.stored ?? []).find((p) => p.id === id);
              setEditing(null);
              setMessage({
                tone: "success",
                text: (
                  <Done
                    text={t(editedProvider != null ? "sso.provider.changed" : "sso.provider.added", { id, core: core.id })}
                    fingerprint={stored?.clientSecret.fingerprint ?? null}
                    warnings={answer.warnings}
                    core={core.id}
                  />
                ),
              });
              reload();
              return null;
            } catch (err) {
              if (err instanceof ApiError && err.status === 409 && err.id === "platform-config-rev-moved") {
                setEditing(null);
                setMessage({ tone: "danger", text: t("perCore.stale") });
                reload();
                return null;
              }
              // Sent once, after the second factor: refused for it, it expired before the write (nothing was cancelled).
              if (err instanceof ApiError && err.stepUpRequired) return t("sso.error.stepUpExpired", { core: core.id });
              return refusalText(err);
            }
          }}
        />
      )}
      {dialog}
    </section>
  );
}

/** A provider's callback URL to register at the provider, with a hint; or why there is none. */
function CallbackUrl(props: { url: string | null }) {
  const { t } = useTranslation("config");
  if (props.url == null) return <span className="text-danger">{t("sso.provider.noCallback")}</span>;
  return (
    <>
      <code className="break-all" data-testid="callback-url">
        {props.url}
      </code>
      <span className="block text-muted">{t("sso.provider.callbackHint")}</span>
    </>
  );
}

/** The notice of a write: what was done, the fingerprint of a client secret written, the core's warnings, when it applies. */
function Done(props: { text: string; fingerprint?: string | null; warnings: string[]; core: string }) {
  const { t } = useTranslation("config");
  return (
    <span data-testid="sso-done">
      {props.text}
      {props.fingerprint != null && (
        <>
          {" "}
          {t("sso.provider.secretFingerprint")} <Fingerprint fp={props.fingerprint} />.
        </>
      )}{" "}
      {t("perCore.appliesAt.restart", { core: props.core })}
      {props.warnings.map((w, i) => (
        <span key={i} className="block text-sm" data-testid="sso-warning">
          {t("warnings.line", { warning: w })}
        </span>
      ))}
    </span>
  );
}

/**
 * The sign-in settings of a core: on or off, the landing page, the callback base, written through that core in
 * this order (turning it on last, turning it off first), each its own row; a refusal stops the rest.
 */
function SettingsDialog(props: { core: CoreRef; list: CoreConfigList; admin: Admin; stepUp: () => Promise<void>; refusalText: (err: unknown) => string; onClose: (wrote: boolean) => void }) {
  const { t } = useTranslation("config");
  const { core, list } = props;
  const listed = (key: string): unknown => list.entries.find((e) => e.key === key)?.effective;
  const listedText = (key: string) => (typeof listed(key) === "string" ? (listed(key) as string) : "");
  // What the core holds as far as this dialog knows: the list read before it opened, then what its saves wrote (with
  // the revision the last write answered), so a later save sends only what changed since.
  const [base, setBase] = useState<{ values: Record<string, unknown>; rev: number }>(() => ({
    values: { [ENABLED]: listed(ENABLED) === true, [LANDING]: listedText(LANDING), [CALLBACK]: listedText(CALLBACK) },
    rev: list.rev,
  }));
  const now = (key: string): unknown => base.values[key];
  const text = (key: string) => (typeof now(key) === "string" ? (now(key) as string) : "");
  const [enabled, setEnabled] = useState(now(ENABLED) === true);
  const [landing, setLanding] = useState(text(LANDING));
  const [callback, setCallback] = useState(text(CALLBACK));
  const [error, setError] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Array<{ key: string; ok: boolean; text: string }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrote, setWrote] = useState(false);
  // After a save that wrote something, Save waits for a change (a second Save would send nothing new).
  const changed = enabled !== (now(ENABLED) === true) || landing.trim() !== text(LANDING) || callback.trim() !== text(CALLBACK);
  const close = () => {
    if (!busy) props.onClose(wrote);
  };

  async function save() {
    const steps: Array<{ key: string; value: unknown; label: string }> = [];
    const l = landing.trim();
    const c = callback.trim();
    for (const [key, value] of [
      [LANDING, l],
      [CALLBACK, c],
    ] as const) {
      const p = settingProblem(key, value);
      if (p != null) {
        setError(t(p, { key }));
        return;
      }
    }
    if (c !== text(CALLBACK)) steps.push({ key: CALLBACK, value: c, label: t("sso.settings.step.callback", { value: c === "" ? t("sso.settings.callbackDerived") : c }) });
    if (l !== text(LANDING)) steps.push({ key: LANDING, value: l, label: t("sso.settings.step.landing", { value: l === "" ? t("value.none") : l }) });
    if (enabled !== (now(ENABLED) === true)) {
      const step = { key: ENABLED, value: enabled, label: t(enabled ? "sso.settings.step.on" : "sso.settings.step.off") };
      // Turned on once its pages are written; turned off before them.
      if (enabled) steps.push(step);
      else steps.unshift(step);
    }
    if (steps.length === 0) {
      setError(t("sso.settings.nothing"));
      return;
    }
    setError(null);
    setBusy(true);
    setOutcomes(null);
    try {
      await props.stepUp();
    } catch (err) {
      setError(props.refusalText(err));
      setBusy(false);
      return;
    }
    const done: Array<{ key: string; ok: boolean; text: string }> = [];
    const values = { ...base.values };
    let rev = base.rev;
    let stopped = false;
    for (const s of steps) {
      if (stopped) {
        done.push({ key: s.key, ok: false, text: t("mailDelivery.notWritten", { step: s.label }) });
        continue;
      }
      try {
        const answer = await writeCoreRowAnswer(props.admin, core.id, s.key, s.value, rev);
        rev = answer.rev ?? rev;
        values[s.key] = s.value;
        setWrote(true);
        done.push({ key: s.key, ok: true, text: t("mailDelivery.written", { step: s.label }) });
      } catch (err) {
        stopped = true;
        done.push({ key: s.key, ok: false, text: t("mailDelivery.refused", { step: s.label, reason: props.refusalText(err) }) });
      }
    }
    setBase({ values, rev });
    setOutcomes(done);
    setBusy(false);
  }

  return (
    <Modal wide open title={t("sso.settings.title", { core: core.id })} onClose={close}>
      <form
        aria-label={t("sso.settings.title", { core: core.id })}
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
        }}
      >
        <p className="mb-2 text-sm text-muted">{t("sso.settings.intro", { core: core.id })}</p>
        <Checkbox className="mb-3" label={<span className="font-medium">{t("label.sso.enabled")}</span>} checked={enabled} onChange={(ev) => setEnabled(ev.target.checked)} />
        <FormField label={t("label.sso.landingPageURL")} hint={t("sso.settings.landingHint")}>
          <TextInput inputMode="url" autoComplete="off" spellCheck={false} value={landing} onChange={(ev) => setLanding(ev.target.value)} />
        </FormField>
        <FormField label={t("label.sso.callbackBaseURL")} hint={t("sso.settings.callbackHint")}>
          <TextInput inputMode="url" autoComplete="off" spellCheck={false} value={callback} onChange={(ev) => setCallback(ev.target.value)} />
        </FormField>
        <p className="mb-2 text-sm text-muted">{t("state.stepUp")}</p>
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger" data-testid="sso-settings-error">
            {error}
          </p>
        )}
        {outcomes != null && (
          <Notice tone={outcomes.every((o) => o.ok) ? "success" : "danger"}>
            <ul className="list-disc pl-6" data-testid="sso-settings-outcomes">
              {outcomes.map((o) => (
                <li key={o.key}>{o.text}</li>
              ))}
            </ul>
            {outcomes.some((o) => o.ok) && <p className="text-sm">{t("perCore.appliesAt.restart", { core: core.id })}</p>}
          </Notice>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || (wrote && !changed)}>
            {t("action.save")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={close}>
            {t("mailDelivery.close")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Add or change one provider. The id, label, issuer and client id are public (an edit starts from the stored ones);
 * the client secret is typed in a password field, never prefilled, sent once, dropped with the dialog. On an edit
 * that keeps the issuer it may stay empty: the stored one is kept.
 */
function ProviderDialog(props: {
  core: CoreRef;
  existing: StoredProvider | null;
  taken: string[];
  onClose: () => void;
  /** The write: null when done (the dialog closes), else why it was refused (the form stays as typed). */
  onSubmit: (id: string, body: Record<string, unknown>) => Promise<string | null>;
}) {
  const { t } = useTranslation("config");
  const ids = useId();
  const p = props.existing;
  const [draft, setDraft] = useState<ProviderDraft>(() => ({ id: p?.id ?? "", label: p?.label ?? "", issuer: p?.issuer ?? "", clientId: p?.clientId ?? "", clientSecret: "" }));
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const set = (patch: Partial<ProviderDraft>) => setDraft({ ...draft, ...patch });
  const title = p != null ? t("sso.provider.editTitle", { id: p.id, core: props.core.id }) : t("sso.provider.addTitle", { core: props.core.id });
  const keeps = p != null && draft.issuer.trim() === p.issuer;
  // Not closed while the write is on its way: its answer belongs to this dialog.
  const close = () => {
    if (!sending) props.onClose();
  };

  async function submit() {
    const v = providerBody(draft, p);
    if ("error" in v) {
      setError(t(v.error));
      return;
    }
    const id = p?.id ?? draft.id.trim();
    if (p == null && props.taken.includes(id)) {
      setError(t("sso.invalid.taken", { id }));
      return;
    }
    setSending(true);
    setError(null);
    try {
      const refused = await props.onSubmit(id, v.body);
      if (refused != null) setError(refused);
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal wide open title={title} onClose={close}>
      <form
        aria-label={title}
        autoComplete="off"
        {...NOT_A_LOGIN}
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        {p == null && (
          <FormField label={t("sso.provider.field.id")} hint={t("sso.provider.field.idHint")}>
            <TextInput name="sso-provider-id" autoComplete="off" autoCapitalize="off" spellCheck={false} value={draft.id} onChange={(ev) => set({ id: ev.target.value })} {...NOT_A_LOGIN} />
          </FormField>
        )}
        <FormField label={t("sso.provider.field.label")} hint={t("sso.provider.field.labelHint")}>
          <TextInput name="sso-provider-label" autoComplete="off" value={draft.label} onChange={(ev) => set({ label: ev.target.value })} {...NOT_A_LOGIN} />
        </FormField>
        <FormField label={t("sso.provider.field.issuer")} hint={t("sso.provider.field.issuerHint")}>
          <TextInput name="sso-provider-issuer" inputMode="url" autoComplete="off" spellCheck={false} value={draft.issuer} onChange={(ev) => set({ issuer: ev.target.value })} {...NOT_A_LOGIN} />
        </FormField>
        <FormField label={t("sso.provider.field.clientId")}>
          <TextInput name="sso-provider-client" autoComplete="off" autoCapitalize="off" spellCheck={false} value={draft.clientId} onChange={(ev) => set({ clientId: ev.target.value })} {...NOT_A_LOGIN} />
        </FormField>
        <FormField
          label={t("sso.provider.field.secret")}
          hint={p == null ? t("sso.provider.field.secretNew") : keeps ? t("sso.provider.field.secretKeep") : t("sso.provider.field.secretIssuer")}
        >
          <TextInput
            id={`${ids}-secret`}
            name="sso-provider-secret"
            aria-label={t("sso.provider.field.secret")}
            type={show ? "text" : "password"}
            autoComplete="new-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={draft.clientSecret}
            onChange={(ev) => set({ clientSecret: ev.target.value })}
            {...NOT_A_LOGIN}
          />
        </FormField>
        <Checkbox className="mb-3 text-sm" label={t("secret.dialog.show")} aria-controls={`${ids}-secret`} checked={show} onChange={(ev) => setShow(ev.target.checked)} />
        <ul className="mb-2 text-sm text-muted">
          <li>{t("sso.provider.sealed", { core: props.core.id })}</li>
          <li>{t("perCore.appliesAt.restart", { core: props.core.id })}</li>
          <li>{t("state.stepUp")}</li>
        </ul>
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger" data-testid="provider-error">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={sending}>
            {t(p != null ? "sso.provider.saveChange" : "sso.provider.saveAdd")}
          </Button>
          <Button variant="secondary" disabled={sending} onClick={close}>
            {t("action.cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
