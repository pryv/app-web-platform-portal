import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { Badge, Button, Modal, Notice, Table, formatTime, useConfirm, usePortal, useWhyNotHere, type Column } from "../../contract";
import {
  fingerprintOf,
  fingerprintText,
  floorOf,
  keyPath,
  parseList,
  parseWriteAnswer,
  readOnCores,
  secretView,
  shownValue,
  validateOnCores,
  validateWrite,
  valueAfterRemoval,
  warningsOf,
  writeFailure,
  type ConfigEntry,
  type ConfigList,
  type CoreAnswer,
  type DryRun,
  type FloorOrder,
  type HistoryChange,
  type LeftSecret,
  type SeedResult,
  type WriteFailure,
} from "./api";
import {
  ADMIN_MFA_KEYS,
  ALL_SECTIONS,
  FILES_ONLY_KEYS,
  LISTED_WHEN_OFFERED,
  NAV_SECTIONS,
  PORTAL_APP_ID,
  PORTAL_CORS_KEY,
  PORTAL_ORIGIN_KEYS,
  SECTION_GROUPS,
  SHOWN_SECTIONS,
  TRUSTED_APPS_KEY,
  WARN_WHEN,
  draftErrorText,
  editorFor,
  fromDraft,
  keyValueText,
  sectionOf,
  toDraft,
  type SectionId,
  type Translate,
} from "./keys";
import ShownSection from "./ShownSection";
import RestartBanner from "./RestartBanner";
import HistoryPanel from "./HistoryPanel";
import TakeOver, { type CoreTarget } from "./TakeOver";
import { type HostingCore } from "./HostingsField";
import { ValueField } from "./ValueField";
import PerCoreTab from "./PerCore";
import { EarlyBadge } from "./BootCache";
import { MERGED_ROW_KEYS, mergedParts } from "./sites";
import { Fingerprint, NewFingerprint, SecretDialog, SecretState, type SecretSubmit } from "./SecretField";
import { ROTATED_KEYS, secretFormOf, secretReasonKey } from "./secrets";
import SigningKeys from "./SigningKeys";
import { SIGNING_KEYS_KEY } from "./signingKeysApi";

/** Where the signing keys are rotated: their section of this page. */
const SIGNING_KEYS_LINK = "?section=oauth-secrets#signing-keys";
/** The `section` value that shows every section. */
const ALL_SECTIONS_PARAM = "all";

/** The text of `config:appliesAt.*` for a key. */
const appliesKey = (e: Pick<ConfigEntry, "appliesAt">) =>
  e.appliesAt === "restart" ? "appliesAt.restart" : e.appliesAt === "host-restart" ? "appliesAt.host-restart" : "appliesAt.live";
import { AboutButton } from "../config-effective/AboutButton";
import { useKeyDocs } from "../config-effective/keyDocs";

/**
 * The platform configuration held in the platform store, edited key by key
 * from `GET /system/admin/platform-config` (every key the core may hold in
 * the store, with its source and state), plus what this core's files decide
 * (registration, account policy), shown read-only. Every write is confirmed,
 * carries the revision the form was read at (`ifRev`) and says when it
 * applies.
 */
export default function ConfigPage() {
  const { t } = useTranslation("config");
  const { api, core, cores, context, readOnly } = usePortal();
  const notHereWhy = useWhyNotHere();
  const [params] = useSearchParams();
  const asked = params.get("section");
  // One section, or a group of them (`account-policy`); null: every section (`?section=all`). Without a section
  // asked, the first one: the whole list is a very long page.
  const section =
    asked === ALL_SECTIONS_PARAM ? null : asked != null && (ALL_SECTIONS.includes(asked as SectionId) || SECTION_GROUPS[asked] != null) ? asked : NAV_SECTIONS[0];
  const inGroup = section != null && SECTION_GROUPS[section] != null;
  const coreId = core?.id;
  // The keys each core decides for itself (`?tab=per-core`), on a core that offers them (capability `coreConfig`).
  const perCoreOffered = (context?.capabilities ?? []).includes("coreConfig");
  const perCoreTab = perCoreOffered && params.get("tab") === "per-core";

  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ round: number; core: string | undefined; list?: ConfigList; error?: string } | null>(null);
  // `initial`: the draft as the form opened (Save waits for a change); absent, the draft is already a change.
  const [editing, setEditing] = useState<{ key: string; draft: string | string[]; initial?: string | string[]; error: string | null } | null>(null);
  // The secret being set or replaced (its dialog holds what is typed, never this page).
  const [secretEditing, setSecretEditing] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const docs = useKeyDocs();
  // Keys whose description is open; sections folded away.
  const [opened, setOpened] = useState<string[]>([]);
  const [folded, setFolded] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    api
      .admin("admin/platform-config")
      .then((body) => live && setResult({ round, core: coreId, list: parseList(body) }))
      .catch((err: unknown) => live && setResult({ round, core: coreId, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [api, coreId, round]);
  const current = result?.core === coreId && result?.round === round ? result : null;
  const list = current?.list ?? null;
  // The last list read through this core, kept while a newer one loads (the restart banner stays in place).
  const lastList = result?.core === coreId ? (result?.list ?? null) : null;
  // What the page draws: the list read, or the last one while it is read again after a write. The sections stay
  // mounted (a section's own outcome, the signing keys' one above all, stays on screen) and the page does not jump
  // to its top; writes wait for the new list (`list`).
  const shownList = list ?? lastList;
  const [historyOpen, setHistoryOpen] = useState(false);
  function reload() {
    setStale(false);
    setEditing(null);
    setRound((r) => r + 1);
  }

  // The other cores of the platform: a key may not apply on one of them, a
  // portal key may lock this portal out of one, a take-over changes what they read.
  const others = useMemo<CoreTarget[]>(
    () =>
      (cores ?? [])
        .filter((c) => c.id !== coreId)
        // A core closed to new accounts still runs and serves: only a core that has not joined is left out.
        .map((c) => ({ id: c.id, joined: c.joined !== false, admin: (path: string, init?: RequestInit) => api.adminOn(c, path, init) })),
    [api, cores, coreId],
  );
  const here = useMemo<CoreTarget>(() => ({ id: coreId ?? "", joined: true, admin: (path, init) => api.admin(path, init) }), [api, coreId]);
  const [elsewhere, setElsewhere] = useState<{ round: number; core: string | undefined; answers: Array<CoreAnswer<ConfigList>> } | null>(null);
  useEffect(() => {
    if (others.length === 0) return;
    let live = true;
    void readOnCores(others, "admin/platform-config", parseList).then((answers) => live && setElsewhere({ round, core: coreId, answers }));
    return () => {
      live = false;
    };
  }, [others, coreId, round]);
  /** The key as each other core lists it (a core of an earlier release may not list it). */
  const entriesElsewhere = (key: string): Array<{ coreId: string; entry: ConfigEntry }> => {
    if (elsewhere == null || elsewhere.core !== coreId) return [];
    const out: Array<{ coreId: string; entry: ConfigEntry }> = [];
    for (const a of elsewhere.answers) {
      if (!("ok" in a)) continue;
      const e = a.ok.entries.find((x) => x.key === key);
      if (e != null) out.push({ coreId: a.coreId, entry: e });
    }
    return out;
  };

  // Whether the sign-in behind this administrator session passed a second factor (null: the core does not say).
  const [session, setSession] = useState<{ core: string | undefined; secondFactor: boolean | null } | null>(null);
  useEffect(() => {
    let live = true;
    api
      .admin<{ adminSession?: { secondFactor?: unknown } }>("admin/session")
      .then((b) => {
        const v = b?.adminSession?.secondFactor;
        if (live) setSession({ core: coreId, secondFactor: typeof v === "boolean" ? v : null });
      })
      .catch(() => live && setSession({ core: coreId, secondFactor: null }));
    return () => {
      live = false;
    };
  }, [api, coreId]);
  const withoutSecondFactor = session != null && session.core === coreId && session.secondFactor === false;
  const portalOrigin = typeof window !== "undefined" ? window.location.origin : "";

  // A change refused because it would lock this portal out: the cores that refuse it, and why.
  const [lockout, setLockout] = useState<{ kind: "origin" | "trustedApps" | "secondFactor"; origin: string; appId?: string; cores: string[]; message: string } | null>(null);
  // A hostings hierarchy refused because it would leave out cores or administrator grants in use.
  const [inUse, setInUse] = useState<Extract<WriteFailure, { kind: "in-use" }> | null>(null);
  const [takeOver, setTakeOver] = useState<{ section: string; keys: ConfigEntry[]; secrets: string[] } | null>(null);
  const tr: Translate = (k, o) => t(k, o ?? {});
  const show = (e: Pick<ConfigEntry, "key" | "sensitive">, v: unknown) => shownValue(e, v, (x) => keyValueText(e.key, x, tr), t("state.hidden"));

  const permissions = context?.permissions ?? [];
  const mayWrite = !readOnly && permissions.includes("config:write");
  const lockedHere = (e: ConfigEntry) => e.locked || (context?.lockdownKeys ?? []).includes(e.key);
  /** Why a key cannot be written through this core, or null. */
  const blocked = (e: ConfigEntry): string | null => {
    if (FILES_ONLY_KEYS.includes(e.key)) return t("blocked.filesOnly");
    if (!mayWrite) return t("blocked.readOnly");
    if (lockedHere(e)) return t("blocked.locked");
    if (e.pinnedLocal === true) return t("blocked.pinned");
    if (e.capability !== "config" && !permissions.includes(`${e.capability}:write`)) return t("blocked.capability", { permission: `${e.capability}:write` });
    if (e.ownerOnly === true && !permissions.includes("config:security")) return t("blocked.capability", { permission: "config:security" });
    return null;
  };

  function failureText(f: Exclude<WriteFailure, { kind: "stale" }>): string {
    if (f.kind === "invalid") return t("error.invalid", { errors: f.messages.join("; ") });
    if (f.kind === "cross-check") return t("error.cross-check", { problems: f.messages.join("; ") });
    if (f.kind === "other" || f.kind === "permission") return t("error.other", { message: f.message });
    if (f.kind === "would-lock-out") {
      if (f.lockout === "trustedApps") return t("lockout.trustedAppsOne", { appId: f.appId ?? PORTAL_APP_ID, origin: f.origin, message: f.message });
      if (f.lockout === "secondFactor") return t("lockout.secondFactorOne", { message: f.message });
      return t("lockout.one", { origin: f.origin, message: f.message });
    }
    if (f.kind === "lengthen-only") return t("error.lengthen-only", { current: keyValueText(f.key, f.current, tr) });
    if (f.kind === "in-use") return t("error.in-use", { message: f.message });
    if (f.kind === "names-in-use") {
      if (f.names.length === 0) return t("error.other", { message: f.message });
      // A holder this release does not know (or none) is said generically.
      const holderOf = (by: string) => (["account", "core", "dns-name"].includes(by) ? t(`namesInUse.${by}`) : t("namesInUse.other"));
      const held = f.names.map((n) => t("namesInUse.name", { name: n.name, holder: holderOf(n.heldBy) }));
      return t("error.names-in-use", { names: held.join(", ") });
    }
    if (f.kind === "wrong-core" || f.kind === "hosting-unknown" || f.kind === "boot-required") return t("error.other", { message: f.message });
    if (f.kind === "secret-bound") return t("error.secret-bound", { key: f.key, secrets: f.secrets.join(", ") });
    if (f.kind === "secret-invalid") return f.paths.length > 0 ? t("error.secret-invalid-at", { paths: f.paths.join(", ") }) : t("error.secret-invalid", { message: f.message });
    if (f.kind === "use-acts") return t("error.use-acts", { key: f.key !== "" ? f.key : SIGNING_KEYS_KEY });
    if (f.kind === "key-root-change") return t("error.key-root-change", { message: f.message });
    if (f.kind === "key-root-unset" || f.kind === "secrets-key-missing" || f.kind === "secrets-off") return t(`error.${f.kind}`, { core: coreId ?? "" });
    return t(`error.${f.kind}`);
  }

  /**
   * Set or replace a secret: one write with the typed value (no dry run, and
   * the second factor asked for before it, so the value is sent once), with
   * the revision read; the core answers its fingerprint, never the value. The
   * dialog drops what was typed.
   */
  async function saveSecret(entry: ConfigEntry, value: unknown, force = false): Promise<SecretSubmit> {
    if (list == null) return { error: t("stale") };
    setMessage(null);
    setLockout(null);
    setInUse(null);
    try {
      if (entry.stepUp === true) await api.stepUp?.();
      const body = { value, ifRev: list.rev, ...(force ? { force: true } : {}) };
      const raw = await api.admin(keyPath(entry.key), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, { once: true });
      const answer = parseWriteAnswer(raw);
      setSecretEditing(null);
      setMessage({
        tone: "success",
        text: (
          <span data-testid="secret-done">
            {t("secret.done.set", { key: entry.key })}
            <NewFingerprint fp={answer.fingerprint} /> {t(appliesKey(entry))}
            {warningLines(warningsOf(raw))}
          </span>
        ),
      });
      setRound((r) => r + 1);
      return { done: true };
    } catch (err) {
      const f = writeFailure(err);
      if (f.kind === "stale") {
        setSecretEditing(null);
        setStale(true);
        return { done: true };
      }
      if (f.kind === "use-acts") {
        setSecretEditing(null);
        failed(f);
        return { done: true };
      }
      // A change of the key root is declared: the owner may write it anyway, knowingly (sent again with `force`).
      if (f.kind === "key-root-change" && !force && permissions.includes("config:security")) {
        const anyway = await confirm({
          title: t("keyRootChange.title", { key: entry.key }),
          message: (
            <div className="text-sm" data-testid="key-root-change">
              <p className="mb-2">{t("keyRootChange.body")}</p>
              <p className="mb-2">{t("keyRootChange.cores")}</p>
              <p className="mb-2">{t("keyRootChange.next")}</p>
              <p className="mb-2 text-muted">{t("keyRootChange.core", { message: f.message })}</p>
              <p>{t("confirm.cannotUndo")}</p>
            </div>
          ),
          confirmLabel: t("keyRootChange.confirm"),
          tone: "danger",
          // The same gate as a forced act on the signing keys: the key is typed.
          typeToConfirm: entry.key,
        });
        if (anyway) return saveSecret(entry, value, true);
      }
      return { error: failureText(f) };
    }
  }

  /** Remove a stored secret, confirmed first: each core uses its files' one again, or none. */
  async function unsetSecret(entry: ConfigEntry) {
    const v = secretView(entry);
    if (v == null) return;
    setLockout(null);
    setInUse(null);
    const ok = await confirm({
      title: t("secret.confirm.unsetTitle", { key: entry.key }),
      message: (
        <div className="text-sm" data-testid="secret-removal">
          <p className="mb-2">
            {t("secret.confirm.unsetBody")} {v.fingerprint != null && <Fingerprint fp={v.fingerprint} />}
          </p>
          <p className="mb-2">{v.local != null ? t("secret.confirm.thenFiles", { core: coreId ?? "" }) : t("secret.confirm.thenNone", { core: coreId ?? "" })}</p>
          <p>{t("confirm.undoSecret")}</p>
        </div>
      ),
      confirmLabel: t("secret.action.remove"),
      tone: "danger",
    });
    if (ok) await write("DELETE", entry);
  }

  const lockoutOf = (f: Extract<WriteFailure, { kind: "would-lock-out" }>, cores: string[]) => ({
    kind: f.lockout,
    origin: f.origin,
    ...(f.appId != null ? { appId: f.appId } : {}),
    cores,
    message: f.message,
  });

  /** A refusal of a write: in the open form when it was sent from it (`inForm`), else in the page. */
  function failed(f: WriteFailure, inForm = false) {
    if (f.kind === "stale") {
      // The form would hide the notice and its Reload button.
      setEditing(null);
      setStale(true);
      return;
    }
    if (f.kind === "would-lock-out") {
      setLockout(lockoutOf(f, [coreId ?? ""]));
      return;
    }
    if (f.kind === "in-use") {
      setInUse(f);
      return;
    }
    // The signing keys are written by their acts: the refusal points there.
    if (f.kind === "use-acts") {
      setEditing(null);
      setMessage({
        tone: "danger",
        text: (
          <span data-testid="use-acts">
            {failureText(f)}{" "}
            <Link to={SIGNING_KEYS_LINK} className="text-primary underline">
              {t("signingKeys.open")}
            </Link>
          </span>
        ),
      });
      return;
    }
    if (inForm) setEditing((prev) => (prev == null ? prev : { ...prev, error: failureText(f) }));
    else setMessage({ tone: "danger", text: failureText(f) });
  }

  /** The warnings of a write's answer (or of the core's dry run), as lines of the done message. */
  const warningLines = (warnings: string[]): ReactNode[] =>
    warnings.map((w, i) => (
      <p key={`w${i}`} className="mt-1 text-sm" data-testid="answer-warning">
        {t("warnings.line", { warning: w })}
      </p>
    ));

  /**
   * The core's checks of a value before the confirmation (`validateOnly`):
   * the notes to show in the confirmation when the write may be asked, else
   * null. A refusal is shown where the value was typed (the form), else in
   * the page; a revision that moved marks the page stale. A portal key is
   * checked on every core: the cores that would no longer accept this
   * portal's origin refuse it, the others' refusals become notes.
   */
  async function checkFirst(entry: ConfigEntry, value: unknown, inForm: boolean): Promise<Checked | null> {
    if (list == null) return null;
    setBusy(true);
    setLockout(null);
    setInUse(null);
    // A portal key may lock this portal out of another core; a sign-in policy value may not apply on another core;
    // a row merged with each core's files is judged against each core's files (a site of its files, a route's upstream).
    const everyCore = PORTAL_ORIGIN_KEYS.includes(entry.key) || floorOf(entry) != null || entry.key === TRUSTED_APPS_KEY || MERGED_ROW_KEYS.includes(entry.key);
    let answers: Array<CoreAnswer<DryRun>>;
    try {
      answers = await validateOnCores([here, ...(everyCore ? others : [])], entry.key, value, list.rev);
    } finally {
      setBusy(false);
    }
    const failures = answers.flatMap((a) => ("failure" in a ? [{ coreId: a.coreId, f: a.failure }] : []));
    if (failures.some((x) => x.f.kind === "stale")) {
      failed({ kind: "stale" });
      return null;
    }
    const lockedOut = failures.flatMap((x) => (x.f.kind === "would-lock-out" ? [{ coreId: x.coreId, f: x.f }] : []));
    if (lockedOut.length > 0) {
      setLockout(lockoutOf(lockedOut[0].f, lockedOut.map((x) => x.coreId)));
      return null;
    }
    let mine = answers[0];
    // A destination of stored secrets: checked again with their removal, which the confirmation then says.
    let bound: Checked["bound"];
    if ("failure" in mine && mine.failure.kind === "secret-bound") {
      const refused = mine.failure;
      setBusy(true);
      const again = await validateWrite(here.admin, entry.key, value, list.rev, true).finally(() => setBusy(false));
      if ("failure" in again && again.failure.kind === "stale") {
        failed({ kind: "stale" });
        return null;
      }
      if ("ok" in again) bound = { clears: again.ok.wouldClearSecrets ?? refused.secrets, left: again.ok.leftSecrets ?? refused.left };
      mine = { coreId: mine.coreId, ...again };
      answers = [mine, ...answers.slice(1)];
    }
    if ("failure" in mine && mine.failure.kind === "in-use") {
      setInUse(mine.failure);
      return null;
    }
    if ("failure" in mine) {
      const text = failureText(mine.failure as Exclude<WriteFailure, { kind: "stale" }>);
      if (inForm && editing != null) setEditing({ ...editing, error: text });
      else setMessage({ tone: "danger", text });
      return null;
    }
    const checked: Checked = { notes: [], notApplied: [], warnings: [], ...(bound != null ? { bound } : {}) };
    const shown = (v: unknown) => show(entry, v);
    // The cores where the value would not apply: its own stricter value, or another reason the core gives.
    const notHere = (coreLabel: string | null, d: DryRun) => {
      if (d.wouldApplyHere !== false) return;
      const params = { core: coreLabel ?? "", value: shown(value), reason: d.notApplied ?? "" };
      if (d.clampedBy != null) checked.notApplied.push(t(coreLabel == null ? "floorNote.clampedHere" : "floorNote.clampedOn", { ...params, local: shown(d.clampedBy.local) }));
      else checked.notApplied.push(t(coreLabel == null ? "state.notApplied" : "state.notAppliedOn", params));
    };
    // Each warning once, with the cores that gave it when not all of them did.
    const byWarning = new Map<string, string[]>();
    const asked = answers.filter((a) => "ok" in a).length;
    for (const a of answers) {
      if ("skipped" in a) {
        checked.notes.push(t("cores.notJoined", { core: a.coreId }));
        continue;
      }
      if ("failure" in a) {
        // A core of an earlier release does not know a sign-in policy key (404): it does not apply the value.
        checked.notes.push(
          a.failure.kind === "not-here"
            ? t("cores.notChecked", { core: a.coreId, why: notHereWhy(a.coreId) })
            : t("cores.refused", { core: a.coreId, reason: failureText(a.failure as Exclude<WriteFailure, { kind: "stale" }>) }),
        );
        continue;
      }
      notHere(a === mine ? null : a.coreId, a.ok);
      for (const w of a.ok.warnings) byWarning.set(w, [...(byWarning.get(w) ?? []), a.coreId]);
    }
    for (const [w, ids] of byWarning) checked.warnings.push(ids.length === asked ? w : t("warnings.onCores", { cores: ids.join(", "), warning: w }));
    return checked;
  }

  /**
   * Before the removal of a portal key's store value (no dry run of a
   * removal): what each core reads once it is removed, from its files.
   */
  async function removalByCore(entry: ConfigEntry): Promise<ReactNode | null> {
    if (!PORTAL_ORIGIN_KEYS.includes(entry.key) && entry.key !== TRUSTED_APPS_KEY && floorOf(entry) == null) return null;
    setBusy(true);
    let answers: Array<CoreAnswer<ConfigEntry>>;
    try {
      answers = await readOnCores([here, ...others], keyPath(entry.key), (b) => (b as { entry: ConfigEntry }).entry);
    } finally {
      setBusy(false);
    }
    return (
      <div className="mt-2 text-sm" data-testid="removal-by-core">
        <p className="font-medium">{t("removal.title")}</p>
        <ul className="list-disc pl-6">
          {answers.map((a) => {
            if (!("ok" in a) || a.ok == null) {
              if ("skipped" in a) return <li key={a.coreId}>{t("cores.notJoined", { core: a.coreId })}</li>;
              // Not read: a core that did not answer (404) is told by the core list's releases; another failure as it is.
              const why =
                "failure" in a && a.failure.kind !== "not-here" && a.failure.kind !== "stale" ? failureText(a.failure) : notHereWhy(a.coreId);
              return <li key={a.coreId}>{t("removal.unread", { core: a.coreId, why })}</li>;
            }
            const after = valueAfterRemoval(a.ok);
            if (after === "same") return <li key={a.coreId}>{t("removal.same", { core: a.coreId })}</li>;
            const differs = JSON.stringify(after.value) !== JSON.stringify(entry.effective);
            return (
              <li key={a.coreId} className={differs ? "text-danger" : undefined}>
                {t(differs ? "removal.differs" : "removal.files", { core: a.coreId, value: show(entry, after.value) })}
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-muted">{t("removal.hint")}</p>
      </div>
    );
  }

  /** Offer to add the origin to `portal.cors.allowedOrigins`: its editor opens with the origin added. */
  function addOrigin(origin: string) {
    const cors = entries.find((e) => e.key === PORTAL_CORS_KEY);
    if (cors == null) return;
    const listed = toDraft(editorFor(cors.key, cors.effective), cors.effective) as string[];
    setLockout(null);
    setMessage(null);
    setEditing({ key: cors.key, draft: listed.includes(origin) ? listed : [...listed, origin], error: null });
  }

  /**
   * The removal of a key the cores' boot checks require was refused (409
   * `core-config-boot-required`): the core's words in the portal's own
   * confirmation, with what each core reads once it is removed (`preview`, read
   * for the first confirmation, when there was one); true when the
   * administrator removes it anyway.
   */
  const confirmBootRequired = (key: string, f: Extract<WriteFailure, { kind: "boot-required" }>, preview: ReactNode) =>
    confirm({
      title: t("bootRequired.title", { key: f.key !== "" ? f.key : key }),
      message: (
        <div data-testid="boot-required">
          <p className="mb-2">{f.message}</p>
          <p className="text-sm text-muted">{t("bootRequired.hint")}</p>
          {preview}
          <p className="mt-2 text-sm">{t("confirm.undoHistory")}</p>
        </div>
      ),
      confirmLabel: t("bootRequired.confirm"),
      tone: "danger",
    });

  /**
   * The lines of a write's answer about the stored secrets bound to the key: the ones it removed, the ones it
   * failed to remove, the rows of other cores it left (not applied there), the platform secrets no longer applied here.
   */
  function boundLines(answer: ReturnType<typeof parseWriteAnswer>): ReactNode[] {
    const out: ReactNode[] = [];
    if (answer.clearedSecrets.length > 0) out.push(t("secretBound.cleared", { secrets: answer.clearedSecrets.join(", ") }));
    if (answer.notClearedSecrets.length > 0) out.push(t("secretBound.notCleared", { secrets: answer.notClearedSecrets.join(", ") }));
    if (answer.leftSecrets.length > 0) out.push(t("secretBound.left", { rows: leftText(answer.leftSecrets) }));
    if (answer.wouldNotApplySecrets.length > 0) out.push(t("secretBound.notApplied", { secrets: answer.wouldNotApplySecrets.join(", "), core: coreId ?? "" }));
    return out.map((l, i) => (
      <p key={`b${i}`} className="mt-1 text-sm" data-testid="bound-secrets">
        {l}
      </p>
    ));
  }

  async function write(method: "PUT" | "DELETE", entry: ConfigEntry, value?: unknown, force = false, preview: ReactNode = null, clearSecrets = false) {
    if (list == null) return;
    const rev = list.rev;
    setBusy(true);
    setMessage(null);
    setLockout(null);
    setInUse(null);
    try {
      // Always with the revision read: a write never replaces a change made since (409 instead).
      const answer =
        method === "PUT"
          ? await api.admin(keyPath(entry.key), {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ value, ifRev: rev, ...(clearSecrets ? { clearSecrets: true } : {}) }),
            })
          : await api.admin(`${keyPath(entry.key)}?ifRev=${rev}${force ? "&force=true" : ""}${clearSecrets ? "&clearSecrets=true" : ""}`, { method: "DELETE" });
      const parsed = parseWriteAnswer(answer);
      setMessage({
        tone: parsed.notClearedSecrets.length > 0 ? "danger" : "success",
        text: (
          <>
            {t(method === "PUT" ? "done.set" : "done.unset", { key: entry.key }) + " " + t(appliesKey(entry))}
            {boundLines(parsed)}
            {warningLines(warningsOf(answer))}
          </>
        ),
      });
      setEditing(null);
      setRound((r) => r + 1);
    } catch (err) {
      const f = writeFailure(err);
      // A key the boot checks require: said in the core's words, removed only once confirmed (`force`).
      if (f.kind === "boot-required" && method === "DELETE" && !force) {
        setBusy(false);
        if (await confirmBootRequired(entry.key, f, preview)) await write("DELETE", entry, undefined, true, null, clearSecrets);
        return;
      }
      // A destination of stored secrets: removed only once the removal of those secrets is confirmed (`clearSecrets`).
      if (f.kind === "secret-bound" && method === "DELETE" && !clearSecrets) {
        setBusy(false);
        const anyway = await confirm({
          title: t("secretBound.removeTitle", { key: entry.key }),
          message: (
            <div className="text-sm" data-testid="secret-bound">
              <p className="mb-2">{t("secretBound.removeBody", { key: entry.key, secrets: f.secrets.join(", ") })}</p>
              {f.left.length > 0 && <p className="mb-2">{t("secretBound.leaves", { rows: leftText(f.left) })}</p>}
              <p>{t("confirm.undoBound")}</p>
            </div>
          ),
          confirmLabel: t("secretBound.removeConfirm"),
          tone: "danger",
        });
        if (anyway) await write("DELETE", entry, undefined, force, preview, true);
        return;
      }
      // A change sent from the form is refused in the form (it stays open over the page's notices).
      failed(f, method === "PUT" && editing != null);
    } finally {
      setBusy(false);
    }
  }

  async function save(entry: ConfigEntry) {
    if (editing == null) return;
    const editor = editorFor(entry.key, entry.effective);
    const parsed = fromDraft(editor, editing.draft);
    if ("error" in parsed) {
      setEditing({ ...editing, error: draftErrorText(editor, parsed, tr) });
      return;
    }
    const checked = await checkFirst(entry, parsed.value, true);
    if (checked == null) return;
    const ok = await confirm({
      title: t("confirm.setTitle", { key: entry.key }),
      message: (
        <>
          <WriteSummary entry={entry} after={parsed.value} checked={checked} />
          <p className="mt-2 text-sm">{t(checked.bound != null ? "confirm.undoBound" : "confirm.undoHistory")}</p>
        </>
      ),
      confirmLabel: t("confirm.set"),
      ...(checked.bound != null ? { tone: "danger" as const } : {}),
    });
    if (ok) await write("PUT", entry, parsed.value, false, null, checked.bound != null);
  }

  async function unset(entry: ConfigEntry) {
    setLockout(null);
    setInUse(null);
    const byCore = await removalByCore(entry);
    const ok = await confirm({
      title: t("confirm.unsetTitle", { key: entry.key }),
      message: (
        <>
          <p className="mb-2">{t("confirm.unsetBody")}</p>
          <WriteSummary entry={entry} after={undefined} />
          {byCore}
          <p className="mt-2 text-sm">{t("confirm.undoHistory")}</p>
        </>
      ),
      confirmLabel: t("confirm.unset"),
    });
    if (ok) await write("DELETE", entry, undefined, false, byCore);
  }

  /** Write back the value a change replaced (or remove the store value when there was none), confirmed first. */
  async function revert(change: HistoryChange, rev: number) {
    const entry = list?.entries.find((e) => e.key === change.key);
    if (entry == null || (change.before != null && !("value" in change.before))) return;
    const before = change.before;
    setLockout(null);
    setInUse(null);
    const checked = before != null ? await checkFirst(entry, before.value, false) : NOTHING_CHECKED;
    if (checked == null) return;
    const byCore = before == null ? await removalByCore(entry) : null;
    const ok = await confirm({
      title: t("history.confirmTitle", { key: entry.key, rev }),
      message: (
        <>
          <p className="mb-2">{t(before == null ? "history.confirmUnset" : "history.confirmSet")}</p>
          <WriteSummary entry={entry} after={before == null ? undefined : before.value} checked={checked} />
          {byCore}
          <p className="mt-2 text-sm">{t(checked.bound != null ? "confirm.undoBound" : "confirm.undoHistory")}</p>
        </>
      ),
      confirmLabel: t("history.confirm"),
    });
    if (!ok) return;
    if (before == null) await write("DELETE", entry, undefined, false, byCore);
    else await write("PUT", entry, before.value, false, null, checked.bound != null);
  }

  const offered = context?.capabilities ?? [];
  // A key of a capability this core does not offer (the managed store not mounted here) is not listed.
  const entries = (shownList?.entries ?? []).filter((e) => !LISTED_WHEN_OFFERED.includes(e.capability) || offered.includes(e.capability));
  const sectionsShown: readonly SectionId[] = section == null ? ALL_SECTIONS : (SECTION_GROUPS[section] ?? [section as SectionId]);
  // The keys this core lists in the store: a shown section leaves them out (they are edited above).
  const storeKeys = entries.map((e) => e.key);
  const restartKeys = (lastList?.entries ?? []).filter((e) => e.appliesAt === "restart" && e.source === "platform-db").map((e) => e.key);

  /** What a key does: the portal's text for a store key, else the core's configuration comment. */
  const aboutOf = (key: string): string | null => {
    const level = /^oauth\.clientRegistration\.levels\.[^.]+\.(consent|scopeTemplate|maxGrants)$/.exec(key);
    const own = t(level != null ? `about.level.${level[1]}` : `about.${key}`, { defaultValue: "" });
    return own !== "" ? own : (docs?.[key] ?? null);
  };

  // Four columns, each cell one block (stacked below `md`, the column's name before it): what a key is and does,
  // its value with what the core says of it, its state as short badges, the acts.
  const columns: Column<ConfigEntry>[] = [
    {
      key: "key",
      header: t("col.key"),
      className: "md:min-w-48",
      render: (e) => {
        const about = aboutOf(e.key);
        const open = opened.includes(e.key);
        return (
          <div className="min-w-0">
            <span className="flex items-start gap-1">
              <span className="font-medium">{t(`label.${e.key}`, { defaultValue: e.key })}</span>
              {about != null && (
                <AboutButton
                  label={t("about.label", { key: e.key })}
                  text={about}
                  open={open}
                  onToggle={() => setOpened((prev) => (open ? prev.filter((x) => x !== e.key) : [...prev, e.key]))}
                />
              )}
            </span>
            <code className="block text-sm text-muted">
              <KeyName name={e.key} />
            </code>
            {about != null && open && <p className="mt-1 max-w-prose text-sm text-muted">{about}</p>}
          </div>
        );
      },
    },
    {
      key: "value",
      header: t("col.value"),
      className: "w-full",
      render: (e) => {
        const secret = secretView(e);
        return (
          <div className="min-w-0">
            {secret != null ? (
              <SecretState view={secret} family="platform" />
            ) : MERGED_ROW_KEYS.includes(e.key) ? (
              <MergedValue entry={e} show={(v) => show(e, v)} />
            ) : (
              <>
                <span className="wrap-anywhere">{show(e, e.effective)}</span>
                {e.localOverride != null && <span className="block text-sm text-muted">{t("state.localOverride", { value: show(e, e.localOverride.value) })}</span>}
              </>
            )}
            <KeyNotes entry={e} here={coreId ?? ""} perCoreTab={perCoreOffered} elsewhere={entriesElsewhere(e.key)} show={(v) => show(e, v)} />
            <span className="mt-1 block text-sm text-muted">
              {t("col.source")}: <span>{t(e.source === "platform-db" ? "source.store" : "source.local")}</span>
              {e.updatedBy != null && (
                <span className="block">
                  {t(`updatedBy.${e.updatedBy.kind}`, {
                    defaultValue: e.updatedBy.kind,
                    userId: e.updatedBy.userId ?? "",
                    coreId: e.updatedBy.coreId,
                    at: formatTime(e.updatedAt, { fallback: "" }),
                  })}
                </span>
              )}
            </span>
          </div>
        );
      },
    },
    {
      key: "state",
      header: t("col.state"),
      render: (e) => <KeyBadges entry={e} locked={lockedHere(e)} />,
    },
    {
      key: "actions",
      header: t("col.actions"),
      render: (e) => <div className="min-w-0">{actionsOf(e)}</div>,
    },
  ];

  /** The acts of a key's row, or why there is none. */
  function actionsOf(e: ConfigEntry): ReactNode {
    // The signing keys are rotated by their acts (their section), never written whole.
    if (ROTATED_KEYS.includes(e.key)) {
      return (
        <span className="text-sm text-muted" data-testid="rotated-key">
          {t("signingKeys.rowHint")}{" "}
          <Link to={SIGNING_KEYS_LINK} className="text-primary underline">
            {t("signingKeys.open")}
          </Link>
        </span>
      );
    }
    const why = blocked(e);
    if (why != null) return <span className="text-sm text-muted">{why}</span>;
    const secret = secretView(e);
    if (secret != null) {
      // A secret this portal has no form for is set from a core's shell.
      if (secretFormOf(e.key) == null) return <span className="text-sm text-muted">{t("secret.shellOnly")}</span>;
      return (
        <span className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy || stale || list == null} aria-label={t(secret.set ? "secret.action.replaceKey" : "secret.action.setKey", { key: e.key })} onClick={() => setSecretEditing(e.key)}>
            {t(secret.set ? "secret.action.replace" : "secret.action.set")}
          </Button>
          {secret.set && (
            <Button variant="secondary" disabled={busy || stale || list == null} aria-label={t("secret.action.removeKey", { key: e.key })} onClick={() => void unsetSecret(e)}>
              {t("secret.action.remove")}
            </Button>
          )}
        </span>
      );
    }
    return (
      <span className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={busy || stale || list == null}
          aria-label={t("action.editKey", { key: e.key })}
          // A sensitive key's value is never put in the form: a new one is typed. A row merged with
          // the files' entries is edited alone (what a core reads holds its files' entries too).
          onClick={() => {
            const editor = editorFor(e.key, e.effective);
            const draft = e.sensitive === true ? "" : toDraft(editor, MERGED_ROW_KEYS.includes(e.key) ? e.value : e.effective);
            // Save waits for a change of what the store holds: a sensitive value must be typed, a stored value changed.
            // A key read from the files has no stored value yet: saving the value shown writes one.
            const initial = e.sensitive === true ? "" : e.source === "platform-db" && e.value !== undefined ? toDraft(editor, e.value) : undefined;
            setEditing({ key: e.key, draft, ...(initial !== undefined ? { initial } : {}), error: null });
          }}
        >
          {t("action.edit")}
        </Button>
        {e.source === "platform-db" && (
          <Button variant="secondary" disabled={busy || stale || list == null} aria-label={t("action.unsetKey", { key: e.key })} onClick={() => unset(e)}>
            {t("action.unset")}
          </Button>
        )}
      </span>
    );
  }

  const editedEntry = editing == null ? null : (entries.find((e) => e.key === editing.key) ?? null);
  /** The cores this portal lists, with the hosting their files name (the hostings editor shows them beside each hosting). */
  const hostingCores: HostingCore[] = (cores ?? []).map((c) => ({ id: c.id, hosting: c.hosting }));

  /**
   * The keys of a section "Take over from the files" may copy: no store value, a local value, writable by this
   * administrator. Not a row merged with the files' entries: it only adds to them (a copy of this core's own
   * sites or routes would name entries of its files, which the core does not apply).
   */
  const takeOverKeys = (rows: ConfigEntry[]) =>
    rows.filter(
      (e) =>
        // A secret is never copied out of a core's files through the API (set it again, or seed it from that core's shell).
        e.secret !== true && e.value === undefined && e.source === "local" && blocked(e) == null && e.effective != null && e.effective !== "" && !MERGED_ROW_KEYS.includes(e.key),
    );
  const secretEntry = secretEditing == null ? null : (entries.find((e) => e.key === secretEditing && e.secret === true) ?? null);
  const secretForm = secretEntry == null ? null : secretFormOf(secretEntry.key);

  function tookOver(result: SeedResult) {
    setTakeOver(null);
    const lines: ReactNode[] = [
      <p key="written">{result.written.length > 0 ? t("takeOver.written", { keys: result.written.join(", ") }) : t("takeOver.none")}</p>,
      ...result.skipped.map((s) => <p key={s.key}>{t("takeOver.skipped", { key: s.key, reason: s.reason })}</p>),
      ...warningLines(result.warnings),
    ];
    setMessage({ tone: result.written.length > 0 ? "success" : "danger", text: <>{lines}</> });
    setRound((r) => r + 1);
  }

  const cors = entries.find((e) => e.key === PORTAL_CORS_KEY);
  const lockoutNotice =
    lockout == null ? null : (
      <Notice tone="danger">
        <div data-testid="lockout">
          <p className="mb-1">
            {lockout.kind === "trustedApps"
              ? t("lockout.trustedAppsTitle", { appId: lockout.appId ?? PORTAL_APP_ID, origin: lockout.origin })
              : lockout.kind === "secondFactor"
                ? t("lockout.secondFactorTitle")
                : t("lockout.title", { origin: lockout.origin })}
          </p>
          <ul className="mb-1 list-disc pl-6">
            {lockout.cores.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="mb-2 text-sm">{lockout.message}</p>
          {lockout.kind === "origin" && cors != null && blocked(cors) == null && lockout.origin !== "" && !(Array.isArray(cors.effective) && cors.effective.includes(lockout.origin)) && (
            <Button variant="secondary" onClick={() => addOrigin(lockout.origin)}>
              {t("lockout.add", { origin: lockout.origin })}
            </Button>
          )}
        </div>
      </Notice>
    );
  const inUseNotice = inUse == null ? null : <InUseNotice failure={inUse} rolesLink={permissions.includes("roles:read")} />;

  const tabs = perCoreOffered && (
    <nav aria-label={t("tabs.label")} className="mb-3 flex gap-4 border-b border-divider">
      <Link to="?" aria-current={perCoreTab ? undefined : "page"} className={perCoreTab ? "pb-1 text-primary underline" : "border-b-2 border-primary pb-1 font-medium"}>
        {t("tabs.platform")}
      </Link>
      <Link to="?tab=per-core" aria-current={perCoreTab ? "page" : undefined} className={perCoreTab ? "border-b-2 border-primary pb-1 font-medium" : "pb-1 text-primary underline"}>
        {t("tabs.perCore")}
      </Link>
    </nav>
  );
  if (perCoreTab) {
    return (
      <section>
        <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
        {tabs}
        <PerCoreTab />
      </section>
    );
  }

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-3 text-muted">{t("intro", { core: coreId ?? "" })}</p>
      {tabs}
      <Button variant="secondary" className="mb-3" onClick={() => setHistoryOpen(true)}>
        {t("history.open")}
      </Button>
      <nav aria-label={t("sections")} className="mb-4 flex flex-wrap gap-3">
        {NAV_SECTIONS.map((s) => (
          <Link key={s} to={`?section=${s}`} aria-current={section === s ? "page" : undefined} className={section === s ? "font-medium" : "text-primary underline"}>
            {t(`section.${s}`)}
          </Link>
        ))}
        <Link to={`?section=${ALL_SECTIONS_PARAM}`} aria-current={section == null ? "page" : undefined} className={section == null ? "font-medium" : "text-primary underline"}>
          {t("section.all")}
        </Link>
      </nav>
      <StateLegend />
      {!readOnly && !permissions.includes("config:write") && <Notice>{t("noWrite")}</Notice>}
      {stale && (
        <Notice tone="danger">
          <p className="mb-2">{t("stale")}</p>
          <Button onClick={reload}>{t("action.reload")}</Button>
        </Notice>
      )}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {editing == null && !historyOpen && lockoutNotice}
      {editing == null && !historyOpen && inUseNotice}
      {current?.error != null && <Notice tone="danger">{t("error.load", { message: current.error })}</Notice>}
      {/* Read again under a list already drawn: said to screen readers only, the page does not move. */}
      {current == null && (
        <p role="status" className={lastList != null ? "sr-only" : undefined}>
          {t("loading")}
        </p>
      )}
      {lastList?.restartPending != null && (
        <RestartBanner pending={lastList.restartPending} hostPending={lastList.hostRestartPending ?? []} onDone={() => setRound((r) => r + 1)} />
      )}
      {shownList != null && shownList.coresBehind.length > 0 && (
        <Notice tone="warning">
          <div className="mb-1" data-testid="cores-behind">
            <p>{t("behind.title", { rev: shownList.rev })}</p>
            <ul className="list-disc pl-6">
              {shownList.coresBehind.map((c) => (
                <li key={c.coreId}>{c.rev == null ? t("behind.never", { core: c.coreId }) : t("behind.core", { core: c.coreId, rev: c.rev })}</li>
              ))}
            </ul>
            <p className="text-sm">{t("behind.hint")}</p>
          </div>
        </Notice>
      )}
      {/* A core of an earlier release does not say whether a restart is owed: information, not a warning. */}
      {shownList != null && shownList.restartPending == null && restartKeys.length > 0 && (
        <Notice tone="info">
          <p data-testid="restart-keys">{t("restart", { keys: restartKeys.join(", ") })}</p>
        </Notice>
      )}
      {shownList != null &&
        sectionsShown.map((s) => {
          if ((SHOWN_SECTIONS as readonly string[]).includes(s)) return <ShownSection key={s} section={s as (typeof SHOWN_SECTIONS)[number]} exclude={storeKeys} />;
          const rows = entries.filter((e) => sectionOf(e.key) === s);
          // A core of an earlier release lists none of a section's keys: the section is left out (its files part shows them).
          if (rows.length === 0 && (section == null || inGroup || s === "other")) return null;
          const open = !folded.includes(s);
          const copyable = takeOverKeys(rows);
          // A core that lists the signing keys has their acts: the section of the keys holds them.
          const signingEntry = rows.find((e) => e.key === SIGNING_KEYS_KEY) ?? null;
          return (
            <div key={s} className="mb-6" data-section={s}>
              {/* A section is the root of its keys: it folds away. */}
              <h2 className="mb-1 text-lg font-medium">
                <button
                  type="button"
                  aria-expanded={open}
                  className="hover:text-primary"
                  onClick={() => setFolded((prev) => (open ? [...prev, s] : prev.filter((x) => x !== s)))}
                >
                  <span aria-hidden="true" className="inline-block w-5 text-muted">
                    {open ? "▾" : "▸"}
                  </span>
                  {t(`section.${s}`)}
                </button>
              </h2>
              <p className="mb-2 text-sm text-muted">{t(`sectionHint.${s}`)}</p>
              {open && copyable.length > 0 && (
                <Button
                  variant="secondary"
                  className="mb-2"
                  disabled={busy || stale || list == null}
                  aria-label={t("takeOver.openSection", { section: t(`section.${s}`) })}
                  onClick={() => setTakeOver({ section: s, keys: copyable, secrets: rows.filter((e) => e.set !== true && secretView(e)?.local != null).map((e) => e.key) })}
                >
                  {t("takeOver.open")}
                </Button>
              )}
              {open && signingEntry != null && <SigningKeys blocked={blocked(signingEntry)} onChanged={() => setRound((r) => r + 1)} />}
              {open && <Table columns={columns} rows={rows} rowKey={(e) => e.key} empty={t("sectionEmpty")} />}
            </div>
          );
        })}
      {/* The editor opens over the list (below a long list it would be out of sight). */}
      <Modal
        wide
        open={editing != null && editedEntry != null}
        title={editing == null ? "" : t("editTitle", { name: t(`label.${editing.key}`, { defaultValue: editing.key }) })}
        onClose={() => setEditing(null)}
      >
      {editing != null && editedEntry != null && (
        <form
          aria-label={t("action.editKey", { key: editing.key })}
          onSubmit={(ev) => {
            ev.preventDefault();
            void save(editedEntry);
          }}
        >
          <p className="-mt-2 mb-3 font-mono text-sm text-muted" data-testid="edit-key">
            {editing.key}
          </p>
          <ValueField
            editor={editorFor(editedEntry.key, editedEntry.effective)}
            stored={editedEntry.value === undefined ? undefined : keyValueText(editedEntry.key, editedEntry.value, tr)}
            label={t(`label.${editedEntry.key}`, { defaultValue: editedEntry.key })}
            draft={editing.draft}
            error={editing.error}
            portalOrigin={portalOrigin}
            cores={hostingCores}
            files={MERGED_ROW_KEYS.includes(editedEntry.key) ? mergedParts(editedEntry).files : undefined}
            onChange={(draft) => setEditing({ ...editing, draft, error: null })}
          />
          {editedEntry.key === TRUSTED_APPS_KEY && (
            <TrustedAppsNotes entry={editedEntry} pinnedOn={[...(editedEntry.pinnedLocal === true ? [coreId ?? ""] : []), ...entriesElsewhere(TRUSTED_APPS_KEY).filter((x) => x.entry.pinnedLocal === true).map((x) => x.coreId)]} />
          )}
          {ADMIN_MFA_KEYS.includes(editedEntry.key) && withoutSecondFactor && (
            <Notice tone="warning">
              <span data-testid="second-factor-warning">{t("secondFactor.missing")}</span>
            </Notice>
          )}
          {editedEntry.stepUp === true && <p className="mb-2 text-sm text-muted">{t("state.stepUp")}</p>}
          {lockoutNotice}
          {inUseNotice}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t("action.cancel")}
            </Button>
            <Button type="submit" disabled={busy || stale || list == null || !draftChanged(editing)}>
              {t("action.save")}
            </Button>
          </div>
        </form>
      )}
      </Modal>
      {secretEntry != null && secretForm != null && (
        <SecretDialog
          title={t(secretEntry.set === true ? "secret.dialog.replaceTitle" : "secret.dialog.setTitle", { name: t(`label.${secretEntry.key}`, { defaultValue: secretEntry.key }) })}
          keyName={secretEntry.key}
          form={secretForm}
          replacing={secretEntry.set === true}
          busy={stale}
          notes={
            <ul className="mb-2 text-sm text-muted">
              <li>{t("secret.dialog.everyCore")}</li>
              {secretEntry.perCore === true && <li>{t("secret.dialog.perCore")}</li>}
              {secretForm === "json" && <li>{t("secret.json.note")}</li>}
              {secretEntry.appliesAt !== "live" && <li data-testid="secret-applies">{t(appliesKey(secretEntry))}</li>}
              <li>{t("secret.dialog.stepUp")}</li>
            </ul>
          }
          onSubmit={(value) => saveSecret(secretEntry, value)}
          onClose={() => setSecretEditing(null)}
        />
      )}
      <Modal wide open={historyOpen} title={t("history.title")} onClose={() => setHistoryOpen(false)}>
        <p className="mb-3 text-sm text-muted">{t("history.intro")}</p>
        {stale && (
          <Notice tone="danger">
            <p className="mb-2">{t("stale")}</p>
            <Button onClick={reload}>{t("action.reload")}</Button>
          </Notice>
        )}
        {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
        {editing == null && lockoutNotice}
        {editing == null && inUseNotice}
        {historyOpen && <HistoryPanel round={round} entries={entries} blocked={blocked} busy={busy || stale || list == null} onRevert={(c, rev) => void revert(c, rev)} />}
        <div className="mt-2 flex justify-end">
          <Button variant="secondary" onClick={() => setHistoryOpen(false)}>
            {t("history.close")}
          </Button>
        </div>
      </Modal>
      {takeOver != null && (
        <TakeOver
          section={takeOver.section}
          keys={takeOver.keys}
          secrets={takeOver.secrets}
          others={others}
          show={show}
          failureText={failureText}
          onClose={() => setTakeOver(null)}
          onDone={tookOver}
          onStale={() => {
            setTakeOver(null);
            setStale(true);
          }}
        />
      )}
      {/* After the editor and the history, so its confirmation shows over them. */}
      {dialog}
    </section>
  );
}

/**
 * A hostings hierarchy the core refused (409 `platform-config-in-use`): the
 * cores whose hosting it would no longer list and the administrator grants
 * whose scope it would no longer know, as the core counts them.
 */
function InUseNotice(props: { failure: Extract<WriteFailure, { kind: "in-use" }>; rolesLink: boolean }) {
  const { t } = useTranslation("config");
  const f = props.failure;
  return (
    <Notice tone="danger">
      <div data-testid="in-use">
        <p className="mb-1 font-medium">{t("inUse.title")}</p>
        {f.coresTotal > 0 && (
          <>
            <p>{t("inUse.cores", { count: f.coresTotal })}</p>
            <ul className="mb-1 list-disc pl-6" aria-label={t("inUse.coresList")}>
              {f.cores.map((c) => (
                <li key={c.id}>{t("inUse.core", { core: c.id, hosting: c.hosting })}</li>
              ))}
              {f.coresTotal > f.cores.length && <li>{t("inUse.more", { count: f.coresTotal - f.cores.length })}</li>}
            </ul>
          </>
        )}
        {f.grantsTotal > 0 && (
          <>
            <p>{t("inUse.grants", { count: f.grantsTotal })}</p>
            <ul className="mb-1 list-disc pl-6" aria-label={t("inUse.grantsList")}>
              {f.grants.map((g, i) => (
                <li key={`${g.userId}-${g.role}-${g.scope}-${i}`}>{t("inUse.grant", { role: g.role, scope: g.scope, userId: g.userId })}</li>
              ))}
              {f.grantsTotal > f.grants.length && <li>{t("inUse.more", { count: f.grantsTotal - f.grants.length })}</li>}
            </ul>
            {props.rolesLink && (
              <p className="mb-1">
                <Link to="/roles" className="text-primary underline">
                  {t("inUse.openRoles")}
                </Link>
              </p>
            )}
          </>
        )}
        <p className="text-sm">{t("inUse.hint")}</p>
      </div>
    </Notice>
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

/** What the confirmation of a write says besides before / after: the other cores' refusals, where it would not apply, the warnings. */
/**
 * What the core's dry run found. `bound`: the key says where stored secrets are sent and the change moves it: the
 * write goes with `clearSecrets` (the secrets it removes, and the rows of other cores it leaves, not applied there).
 */
type Checked = { notes: ReactNode[]; notApplied: ReactNode[]; warnings: ReactNode[]; bound?: { clears: string[]; left: LeftSecret[] } };
const NOTHING_CHECKED: Checked = { notes: [], notApplied: [], warnings: [] };

/** Rows of other cores, as the page names them: `<key> (<core>)`. */
const leftText = (rows: LeftSecret[]) => rows.map((r) => `${r.key} (${r.coreId})`).join(", ");

/** The text of a floor order (`config:floor.*`). */
const floorText = (f: FloorOrder) => (f.stricter === "lower" ? (f.zeroIsOff === true ? "floor.lowerZeroOff" : "floor.lower") : `floor.${String(f.stricter)}`);

/** Whether the edited value differs from the one the form opened with. */
function draftChanged(editing: { draft: string | string[]; initial?: string | string[] }): boolean {
  return editing.initial === undefined || JSON.stringify(editing.draft) !== JSON.stringify(editing.initial);
}

/** A configuration key that breaks only after its dots, never inside a word (its text stays the key, whole). */
function KeyName(props: { name: string }) {
  return (
    <>
      {props.name.split(".").map((p, i) => (
        <Fragment key={i}>
          {i > 0 && "."}
          {i > 0 && <wbr />}
          {p}
        </Fragment>
      ))}
    </>
  );
}

/**
 * A state of a key as a short badge: the short word shown, the whole sentence as its tooltip and for screen
 * readers (the same sentence the page said in full before).
 */
function StateBadge(props: { short: ReactNode; full: string; tone?: "info" | "warning" | "neutral" }) {
  return (
    <Badge tone={props.tone ?? "neutral"} title={props.full}>
      <span aria-hidden="true">{props.short}</span>
      <span className="sr-only">{props.full}</span>
    </Badge>
  );
}

/** The one line above the tables that says what the state badges mean. */
function StateLegend() {
  const { t } = useTranslation("config");
  return (
    <p className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted" data-testid="state-legend">
      <span>{t("legend.label")}</span>
      <Badge tone="info">{t("badge.stepUp")}</Badge>
      <span>{t("legend.stepUp")}</span>
      <Badge tone="info">{t("badge.ownerOnly")}</Badge>
      <span>{t("legend.ownerOnly")}</span>
      <Badge>{t("badge.restart")}</Badge>
      <span>{t("legend.restart")}</span>
      <Badge>{t("badge.perCore")}</Badge>
      <span>{t("legend.perCore")}</span>
      <span>{t("legend.none")}</span>
    </p>
  );
}

/** What a key's state is, as short badges (each with its sentence as a tooltip): who may change it, when it applies. */
function KeyBadges(props: { entry: ConfigEntry; locked: boolean }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const badges: Array<{ key: string; node: ReactNode }> = [];
  if (props.locked) {
    badges.push({
      key: "locked",
      node: (
        <StateBadge
          tone="warning"
          short={
            <>
              <LockIcon label={t("state.lockedIcon")} />
              {t("badge.locked")}
            </>
          }
          full={t("state.locked")}
        />
      ),
    });
  }
  if (e.pinnedLocal === true) badges.push({ key: "pinned", node: <StateBadge tone="warning" short={t("badge.pinned")} full={t("state.pinned")} /> });
  if (e.secret === true) badges.push({ key: "secret", node: <StateBadge short={t("badge.secret")} full={t("state.secret")} /> });
  else if (e.sensitive === true) badges.push({ key: "sensitive", node: <StateBadge short={t("badge.sensitive")} full={t("state.sensitive")} /> });
  if (e.stepUp === true) badges.push({ key: "stepUp", node: <StateBadge tone="info" short={t("badge.stepUp")} full={t("state.stepUp")} /> });
  if (e.ownerOnly === true) badges.push({ key: "ownerOnly", node: <StateBadge tone="info" short={t("badge.ownerOnly")} full={t("state.ownerOnly")} /> });
  if (e.perCore === true) badges.push({ key: "perCore", node: <StateBadge short={t("badge.perCore")} full={t("state.perCore")} /> });
  if (e.early === true) badges.push({ key: "early", node: <EarlyBadge /> });
  if (e.appliesAt === "restart" || e.appliesAt === "host-restart") badges.push({ key: "applies", node: <StateBadge short={t(`badge.${e.appliesAt}`)} full={t(`state.${e.appliesAt}`)} /> });
  return (
    <ul className="flex flex-wrap gap-1 text-sm" data-testid="key-badges">
      {badges.map((b) => (
        <li key={b.key}>{b.node}</li>
      ))}
      {/* No badge: applies at once, said to screen readers. */}
      {e.appliesAt !== "restart" && e.appliesAt !== "host-restart" && <li className="sr-only">{t("state.live")}</li>}
    </ul>
  );
}

/** What the core says about a key's value, as short lines under it: per-core rows, the stricter values of cores, why it does not apply. */
function KeyNotes(props: {
  entry: ConfigEntry;
  /** The current core. */
  here: string;
  /** The per-core tab is offered (a key's rows of one core are edited there). */
  perCoreTab: boolean;
  elsewhere: Array<{ coreId: string; entry: ConfigEntry }>;
  show: (v: unknown) => string;
}) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const secret = e.secret === true;
  const lines: ReactNode[] = [];
  // What a core's own row is, as shown: its value, or for a secret its fingerprint (never a value).
  const overrideText = (o: NonNullable<ConfigEntry["coreOverride"]>) => {
    if ("value" in o) return props.show(o.value);
    const fp = fingerprintOf(o);
    return fp != null ? t("secret.fingerprintShort", { fingerprint: fingerprintText(fp) }) : t("secret.set").toLowerCase();
  };
  // A key that also takes a row of one core: the cores whose own row hides the platform value.
  if (e.perCore === true) {
    const overridden = [
      ...(e.coreOverride != null ? [{ coreId: props.here, text: overrideText(e.coreOverride) }] : []),
      ...props.elsewhere.flatMap((o) => (o.entry.coreOverride != null ? [{ coreId: o.coreId, text: overrideText(o.entry.coreOverride) }] : [])),
    ];
    lines.push(
      <span key="perCore" data-testid="per-core-override">
        {overridden.length === 0 ? (
          props.perCoreTab ? (
            <Link to="?tab=per-core" className="text-primary underline">
              {t("perCore.alsoPerCore")}
            </Link>
          ) : (
            t("perCore.alsoPerCore")
          )
        ) : (
          <>
            {t("perCore.overriddenOn", { cores: overridden.map((o) => t("perCore.overriddenCore", { core: o.coreId, value: o.text })).join(", ") })}
            {props.perCoreTab && (
              <>
                {" "}
                <Link to="?tab=per-core" className="text-primary underline">
                  {t("perCore.openTab")}
                </Link>
              </>
            )}
          </>
        )}
      </span>,
    );
  }
  // A sign-in policy key: which way is stricter, and each core's own value (a laxer store value does not apply there).
  const floor = floorOf(e);
  if (floor != null) lines.push(<span key="floor">{t(floorText(floor))}</span>);
  if (e.clampedBy != null) {
    lines.push(
      <span key="clamped" data-testid="clamped-here">
        {t("floorNote.clampedHere", { local: props.show(e.clampedBy.local), value: props.show(e.value) })}
      </span>,
    );
  } else if (e.localFloor != null) {
    lines.push(<span key="own">{t("floorNote.ownHere", { value: props.show(e.localFloor.value) })}</span>);
  }
  for (const o of props.elsewhere) {
    const there = o.entry;
    if (secret) {
      // A secret: the cores that keep their own (pinned to their files), and those where the stored one does not apply.
      if (there.pinnedLocal === true) {
        lines.push(
          <span key={`pin-${o.coreId}`} data-testid={`secret-pinned-${o.coreId}`}>
            {t("secret.pinnedOn", { core: o.coreId })}
          </span>,
        );
      } else if (there.set === true && typeof there.notAppliedReason === "string") {
        const reason = secretReasonKey(there.notAppliedReason, "platform");
        lines.push(
          <span key={`na-${o.coreId}`} className="text-danger">
            {t("secret.notAppliedOn", { core: o.coreId, reason: reason != null ? t(reason) : (there.notApplied ?? there.notAppliedReason) })}
          </span>,
        );
      }
      continue;
    }
    if (there.clampedBy != null) {
      lines.push(
        <span key={`na-${o.coreId}`} data-testid={`clamped-${o.coreId}`}>
          {t("floorNote.clampedOn", { core: o.coreId, local: props.show(there.clampedBy.local), value: props.show(there.value) })}
        </span>,
      );
    } else if (there.notApplied != null) {
      lines.push(<span key={`na-${o.coreId}`}>{t("state.notAppliedOn", { core: o.coreId, reason: there.notApplied })}</span>);
    } else if (there.localFloor != null) {
      lines.push(<span key={`own-${o.coreId}`}>{t("floorNote.ownOn", { core: o.coreId, value: props.show(there.localFloor.value) })}</span>);
    }
  }
  // A secret's reason is said in its state (the value's lines).
  if (!secret && e.notApplied != null && e.clampedBy == null) lines.push(<span key="notApplied">{t("state.notApplied", { reason: e.notApplied })}</span>);
  if (lines.length === 0) return null;
  return (
    <ul className="mt-1 text-sm">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

/**
 * What a core reads of a row merged with its files' entries, by name: the
 * row's, its files' own, and the row's routes it does not serve.
 */
function MergedValue(props: { entry: ConfigEntry; show: (v: unknown) => string }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const parts = mergedParts(e);
  return (
    <span className="block text-sm" data-testid="merged-value">
      <span className="block break-all">{e.value === undefined ? t("merged.noRow") : t("merged.row", { value: props.show(e.value) })}</span>
      <span className="block text-muted">{parts.files.length === 0 ? t(`merged.noFiles.${e.key}`) : t(`merged.files.${e.key}`, { names: parts.files.join(", ") })}</span>
      {parts.notServed.length > 0 && <span className="block text-danger">{t("merged.notServed", { names: parts.notServed.join(", ") })}</span>}
    </span>
  );
}

/** Before / after of a write, and when it applies. */
function WriteSummary(props: { entry: ConfigEntry; after: unknown; checked?: Checked }) {
  const notes = props.checked?.notes ?? [];
  const notApplied = props.checked?.notApplied ?? [];
  const warnings = props.checked?.warnings ?? [];
  const { t } = useTranslation("config");
  const e = props.entry;
  const hidden = t("state.hidden");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const show = (v: unknown) => shownValue(e, v, (x) => keyValueText(e.key, x, tr), hidden);
  // A row merged with each core's files: before and after are the row's (the cores keep their files' entries).
  const merged = MERGED_ROW_KEYS.includes(e.key);
  const rowOf = (v: unknown) => (v === undefined ? t("merged.noRow") : show(v));
  return (
    <dl className="text-sm">
      <dt className="font-medium">{t("confirm.before")}</dt>
      <dd className="mb-1 break-all">{merged ? rowOf(e.value) : show(e.effective)}</dd>
      <dt className="font-medium">{t("confirm.after")}</dt>
      <dd className="mb-1 break-all">
        {merged ? rowOf(props.after) : props.after === undefined ? (e.localOverride != null ? show(e.localOverride.value) : t("confirm.filesValue")) : show(props.after)}
      </dd>
      {merged && <dd className="mb-1">{t(`merged.adds.${e.key}`)}</dd>}
      <dd className="mb-1">{t("confirm.everyCore")}</dd>
      <dd className="mb-1">{t(appliesKey(e))}</dd>
      {e.stepUp === true && <dd>{t("state.stepUp")}</dd>}
      {Object.prototype.hasOwnProperty.call(WARN_WHEN, e.key) && props.after !== undefined && JSON.stringify(props.after) === JSON.stringify(WARN_WHEN[e.key]) && (
        <dd className="mt-1 text-danger" data-testid="write-warning">
          {t(`warn.${e.key}`)}
        </dd>
      )}
      {props.checked?.bound != null && (
        <dd className="mt-1 text-danger" data-testid="clears-secrets">
          <p>{t("secretBound.clears", { key: e.key, secrets: props.checked.bound.clears.join(", ") })}</p>
          {props.checked.bound.left.length > 0 && <p>{t("secretBound.leaves", { rows: leftText(props.checked.bound.left) })}</p>}
        </dd>
      )}
      {notApplied.length > 0 && (
        <dd className="mt-1" data-testid="not-applied-cores">
          <p>{t("floorNote.title")}</p>
          <ul className="list-disc pl-6">
            {notApplied.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </dd>
      )}
      {warnings.length > 0 && (
        <dd className="mt-1 text-danger" data-testid="write-warnings">
          <p>{t("warnings.title")}</p>
          <ul className="list-disc pl-6">
            {warnings.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </dd>
      )}
      {notes.length > 0 && (
        <dd className="mt-1 text-danger" data-testid="other-cores">
          <p>{t("cores.notesTitle")}</p>
          <ul className="list-disc pl-6">
            {notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </dd>
      )}
    </dl>
  );
}

/** Beside the trusted applications' form: how to start (take over from the files), and the cores that keep their own list. */
function TrustedAppsNotes(props: { entry: ConfigEntry; pinnedOn: string[] }) {
  const { t } = useTranslation("config");
  return (
    <div className="mb-2 text-sm">
      {props.entry.value === undefined && <p className="mb-2 text-muted">{t("trustedApps.noRow")}</p>}
      {props.pinnedOn.length > 0 && (
        <Notice tone="warning">
          <span data-testid="trusted-pinned">{t("trustedApps.pinned", { cores: props.pinnedOn.join(", ") })}</span>
        </Notice>
      )}
    </div>
  );
}
