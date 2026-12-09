import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { Button, FormField, Modal, Notice, Select, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";
import {
  keyPath,
  parseList,
  readOnCores,
  shownValue,
  validateOnCores,
  valueAfterRemoval,
  writeFailure,
  type ConfigEntry,
  type ConfigList,
  type CoreAnswer,
  type HistoryChange,
  type SeedResult,
  type WriteFailure,
} from "./api";
import {
  ALL_SECTIONS,
  DURATION_UNITS,
  FILES_ONLY_KEYS,
  LISTED_WHEN_OFFERED,
  PORTAL_CORS_KEY,
  PORTAL_ORIGIN_KEYS,
  SHOWN_SECTIONS,
  WARN_WHEN,
  boundText,
  editorFor,
  fromDraft,
  hintKey,
  hintParams,
  keyValueText,
  sectionOf,
  toDraft,
  type DraftError,
  type Editor,
  type SectionId,
  type Translate,
} from "./keys";
import ShownSection from "./ShownSection";
import RestartBanner from "./RestartBanner";
import HistoryPanel from "./HistoryPanel";
import TakeOver, { type CoreTarget } from "./TakeOver";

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
  const [params] = useSearchParams();
  const asked = params.get("section");
  const section = ALL_SECTIONS.includes(asked as SectionId) ? (asked as SectionId) : null;
  const coreId = core?.id;

  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ round: number; core: string | undefined; list?: ConfigList; error?: string } | null>(null);
  const [editing, setEditing] = useState<{ key: string; draft: string | string[]; error: string | null } | null>(null);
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
        .map((c) => ({ id: c.id, available: c.available, admin: (path: string, init?: RequestInit) => api.adminOn(c, path, init) })),
    [api, cores, coreId],
  );
  const here = useMemo<CoreTarget>(() => ({ id: coreId ?? "", available: true, admin: (path, init) => api.admin(path, init) }), [api, coreId]);
  const [elsewhere, setElsewhere] = useState<{ round: number; core: string | undefined; answers: Array<CoreAnswer<ConfigList>> } | null>(null);
  useEffect(() => {
    if (others.length === 0) return;
    let live = true;
    void readOnCores(others, "admin/platform-config", parseList).then((answers) => live && setElsewhere({ round, core: coreId, answers }));
    return () => {
      live = false;
    };
  }, [others, coreId, round]);
  /** The other cores where the key's store value does not apply, and why. */
  const notAppliedElsewhere = (key: string): Array<{ coreId: string; reason: string }> => {
    if (elsewhere == null || elsewhere.core !== coreId) return [];
    const out: Array<{ coreId: string; reason: string }> = [];
    for (const a of elsewhere.answers) {
      if (!("ok" in a)) continue;
      const e = a.ok.entries.find((x) => x.key === key);
      if (e?.notApplied != null) out.push({ coreId: a.coreId, reason: e.notApplied });
    }
    return out;
  };

  // Cores that would no longer accept this portal's origin after a change of a portal key.
  const [lockout, setLockout] = useState<{ origin: string; cores: string[]; message: string } | null>(null);
  const [takeOver, setTakeOver] = useState<{ section: string; keys: ConfigEntry[] } | null>(null);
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
    if (f.kind === "would-lock-out") return t("lockout.one", { origin: f.origin, message: f.message });
    if (f.kind === "lengthen-only") return t("error.lengthen-only", { current: keyValueText(f.key, f.current, tr) });
    return t(`error.${f.kind}`);
  }

  function failed(f: WriteFailure) {
    if (f.kind === "stale") {
      setStale(true);
      return;
    }
    if (f.kind === "would-lock-out") {
      setLockout({ origin: f.origin, cores: [coreId ?? ""], message: f.message });
      return;
    }
    setMessage({ tone: "danger", text: failureText(f) });
  }

  /**
   * The core's checks of a value before the confirmation (`validateOnly`):
   * the notes to show in the confirmation when the write may be asked, else
   * null. A refusal is shown where the value was typed (the form), else in
   * the page; a revision that moved marks the page stale. A portal key is
   * checked on every core: the cores that would no longer accept this
   * portal's origin refuse it, the others' refusals become notes.
   */
  async function checkFirst(entry: ConfigEntry, value: unknown, inForm: boolean): Promise<ReactNode[] | null> {
    if (list == null) return null;
    setBusy(true);
    setLockout(null);
    let answers: Array<CoreAnswer<null>>;
    try {
      answers = await validateOnCores([here, ...(PORTAL_ORIGIN_KEYS.includes(entry.key) ? others : [])], entry.key, value, list.rev);
    } finally {
      setBusy(false);
    }
    const failures = answers.flatMap((a) => ("failure" in a ? [{ coreId: a.coreId, f: a.failure }] : []));
    if (failures.some((x) => x.f.kind === "stale")) {
      setStale(true);
      return null;
    }
    const lockedOut = failures.flatMap((x) => (x.f.kind === "would-lock-out" ? [{ coreId: x.coreId, f: x.f }] : []));
    if (lockedOut.length > 0) {
      setLockout({ origin: lockedOut[0].f.origin, cores: lockedOut.map((x) => x.coreId), message: lockedOut[0].f.message });
      return null;
    }
    const mine = answers[0];
    if ("failure" in mine) {
      const text = failureText(mine.failure as Exclude<WriteFailure, { kind: "stale" }>);
      if (inForm && editing != null) setEditing({ ...editing, error: text });
      else setMessage({ tone: "danger", text });
      return null;
    }
    return answers.slice(1).flatMap((a) => {
      if ("skipped" in a) return [t("cores.unavailable", { core: a.coreId })];
      if ("failure" in a) return [t("cores.refused", { core: a.coreId, reason: failureText(a.failure as Exclude<WriteFailure, { kind: "stale" }>) })];
      return [];
    });
  }

  /**
   * Before the removal of a portal key's store value (no dry run of a
   * removal): what each core reads once it is removed, from its files.
   */
  async function removalByCore(entry: ConfigEntry): Promise<ReactNode | null> {
    if (!PORTAL_ORIGIN_KEYS.includes(entry.key)) return null;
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
              return <li key={a.coreId}>{"skipped" in a ? t("cores.unavailable", { core: a.coreId }) : t("removal.unread", { core: a.coreId })}</li>;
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

  async function write(method: "PUT" | "DELETE", entry: ConfigEntry, value?: unknown) {
    if (list == null) return;
    const rev = list.rev;
    setBusy(true);
    setMessage(null);
    setLockout(null);
    try {
      // Always with the revision read: a write never replaces a change made since (409 instead).
      if (method === "PUT") {
        await api.admin(keyPath(entry.key), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value, ifRev: rev }) });
      } else {
        await api.admin(`${keyPath(entry.key)}?ifRev=${rev}`, { method: "DELETE" });
      }
      setMessage({
        tone: "success",
        text: t(method === "PUT" ? "done.set" : "done.unset", { key: entry.key }) + " " + t(appliesKey(entry)),
      });
      setEditing(null);
      setRound((r) => r + 1);
    } catch (err) {
      failed(writeFailure(err));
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
    const notes = await checkFirst(entry, parsed.value, true);
    if (notes == null) return;
    const ok = await confirm({
      title: t("confirm.setTitle", { key: entry.key }),
      message: <WriteSummary entry={entry} after={parsed.value} notes={notes} />,
      confirmLabel: t("confirm.set"),
    });
    if (ok) await write("PUT", entry, parsed.value);
  }

  async function unset(entry: ConfigEntry) {
    setLockout(null);
    const byCore = await removalByCore(entry);
    const ok = await confirm({
      title: t("confirm.unsetTitle", { key: entry.key }),
      message: (
        <>
          <p className="mb-2">{t("confirm.unsetBody")}</p>
          <WriteSummary entry={entry} after={undefined} />
          {byCore}
        </>
      ),
      confirmLabel: t("confirm.unset"),
    });
    if (ok) await write("DELETE", entry);
  }

  /** Write back the value a change replaced (or remove the store value when there was none), confirmed first. */
  async function revert(change: HistoryChange, rev: number) {
    const entry = list?.entries.find((e) => e.key === change.key);
    if (entry == null || (change.before != null && !("value" in change.before))) return;
    const before = change.before;
    setLockout(null);
    const notes = before != null ? await checkFirst(entry, before.value, false) : [];
    if (notes == null) return;
    const byCore = before == null ? await removalByCore(entry) : null;
    const ok = await confirm({
      title: t("history.confirmTitle", { key: entry.key, rev }),
      message: (
        <>
          <p className="mb-2">{t(before == null ? "history.confirmUnset" : "history.confirmSet")}</p>
          <WriteSummary entry={entry} after={before == null ? undefined : before.value} notes={notes} />
          {byCore}
        </>
      ),
      confirmLabel: t("history.confirm"),
    });
    if (!ok) return;
    if (before == null) await write("DELETE", entry);
    else await write("PUT", entry, before.value);
  }

  const offered = context?.capabilities ?? [];
  // A key of a capability this core does not offer (the managed store not mounted here) is not listed.
  const entries = (list?.entries ?? []).filter((e) => !LISTED_WHEN_OFFERED.includes(e.capability) || offered.includes(e.capability));
  const sectionsShown = section == null ? ALL_SECTIONS : [section];
  const restartKeys = (lastList?.entries ?? []).filter((e) => e.appliesAt === "restart" && e.source === "platform-db").map((e) => e.key);

  /** What a key does: the portal's text for a store key, else the core's configuration comment. */
  const aboutOf = (key: string): string | null => {
    const level = /^oauth\.clientRegistration\.levels\.[^.]+\.(consent|scopeTemplate|maxGrants)$/.exec(key);
    const own = t(level != null ? `about.level.${level[1]}` : `about.${key}`, { defaultValue: "" });
    return own !== "" ? own : (docs?.[key] ?? null);
  };

  const columns: Column<ConfigEntry>[] = [
    {
      key: "key",
      header: t("col.key"),
      className: "whitespace-nowrap",
      render: (e) => {
        const about = opened.includes(e.key) ? aboutOf(e.key) : null;
        return (
          <>
            <span className="font-medium">{t(`label.${e.key}`, { defaultValue: e.key })}</span>
            <code className="block text-sm text-muted">{e.key}</code>
            {about != null && <p className="mt-1 max-w-prose text-sm whitespace-normal text-muted">{about}</p>}
          </>
        );
      },
    },
    {
      key: "about",
      header: <span className="sr-only">{t("about.column")}</span>,
      className: "w-8",
      render: (e) => {
        const about = aboutOf(e.key);
        if (about == null) return null;
        const open = opened.includes(e.key);
        return (
          <AboutButton
            label={t("about.label", { key: e.key })}
            text={about}
            open={open}
            onToggle={() => setOpened((prev) => (open ? prev.filter((x) => x !== e.key) : [...prev, e.key]))}
          />
        );
      },
    },
    {
      key: "value",
      header: t("col.value"),
      className: "w-full",
      render: (e) => (
        <>
          <span className="break-all">{show(e, e.effective)}</span>
          {e.localOverride != null && <span className="block text-sm text-muted">{t("state.localOverride", { value: show(e, e.localOverride.value) })}</span>}
        </>
      ),
    },
    {
      key: "source",
      header: t("col.source"),
      render: (e) => (
        <>
          {t(e.source === "platform-db" ? "source.store" : "source.local")}
          {e.updatedBy != null && (
            <span className="block text-sm text-muted">
              {t(`updatedBy.${e.updatedBy.kind}`, {
                defaultValue: e.updatedBy.kind,
                userId: e.updatedBy.userId ?? "",
                coreId: e.updatedBy.coreId,
                at: e.updatedAt != null ? new Date(e.updatedAt).toLocaleString() : "",
              })}
            </span>
          )}
        </>
      ),
    },
    { key: "state", header: t("col.state"), render: (e) => <KeyState entry={e} locked={lockedHere(e)} elsewhere={notAppliedElsewhere(e.key)} /> },
    {
      key: "actions",
      header: t("col.actions"),
      render: (e) => {
        const why = blocked(e);
        if (why != null) return <span className="text-sm text-muted">{why}</span>;
        return (
          <span className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy || stale}
              aria-label={t("action.editKey", { key: e.key })}
              // A sensitive key's value is never put in the form: a new one is typed.
              onClick={() => setEditing({ key: e.key, draft: e.sensitive === true ? "" : toDraft(editorFor(e.key, e.effective), e.effective), error: null })}
            >
              {t("action.edit")}
            </Button>
            {e.source === "platform-db" && (
              <Button variant="secondary" disabled={busy || stale} aria-label={t("action.unsetKey", { key: e.key })} onClick={() => unset(e)}>
                {t("action.unset")}
              </Button>
            )}
          </span>
        );
      },
    },
  ];

  const editedEntry = editing == null ? null : (entries.find((e) => e.key === editing.key) ?? null);

  /** The keys of a section "Take over from the files" may copy: no store value, a local value, writable by this administrator. */
  const takeOverKeys = (rows: ConfigEntry[]) =>
    rows.filter((e) => e.value === undefined && e.source === "local" && blocked(e) == null && e.effective != null && e.effective !== "");

  function tookOver(result: SeedResult) {
    setTakeOver(null);
    const lines: ReactNode[] = [
      <p key="written">{result.written.length > 0 ? t("takeOver.written", { keys: result.written.join(", ") }) : t("takeOver.none")}</p>,
      ...result.skipped.map((s) => <p key={s.key}>{t("takeOver.skipped", { key: s.key, reason: s.reason })}</p>),
    ];
    setMessage({ tone: result.written.length > 0 ? "success" : "danger", text: <>{lines}</> });
    setRound((r) => r + 1);
  }

  const cors = entries.find((e) => e.key === PORTAL_CORS_KEY);
  const lockoutNotice =
    lockout == null ? null : (
      <Notice tone="danger">
        <div data-testid="lockout">
          <p className="mb-1">{t("lockout.title", { origin: lockout.origin })}</p>
          <ul className="mb-1 list-disc pl-6">
            {lockout.cores.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="mb-2 text-sm">{lockout.message}</p>
          {cors != null && blocked(cors) == null && lockout.origin !== "" && !(Array.isArray(cors.effective) && cors.effective.includes(lockout.origin)) && (
            <Button variant="secondary" onClick={() => addOrigin(lockout.origin)}>
              {t("lockout.add", { origin: lockout.origin })}
            </Button>
          )}
        </div>
      </Notice>
    );

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-3 text-muted">{t("intro", { core: coreId ?? "" })}</p>
      <Button variant="secondary" className="mb-3" onClick={() => setHistoryOpen(true)}>
        {t("history.open")}
      </Button>
      <nav aria-label={t("sections")} className="mb-4 flex flex-wrap gap-3">
        <Link to="?" className={section == null ? "font-medium" : "text-primary underline"}>
          {t("section.all")}
        </Link>
        {ALL_SECTIONS.map((s) => (
          <Link key={s} to={`?section=${s}`} className={section === s ? "font-medium" : "text-primary underline"}>
            {t(`section.${s}`)}
          </Link>
        ))}
      </nav>
      {!readOnly && !permissions.includes("config:write") && <Notice>{t("noWrite")}</Notice>}
      {stale && (
        <Notice tone="danger">
          <p className="mb-2">{t("stale")}</p>
          <Button onClick={reload}>{t("action.reload")}</Button>
        </Notice>
      )}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {editing == null && !historyOpen && lockoutNotice}
      {current?.error != null && <Notice tone="danger">{t("error.load", { message: current.error })}</Notice>}
      {current == null && <p role="status">{t("loading")}</p>}
      {lastList?.restartPending != null && (
        <RestartBanner pending={lastList.restartPending} hostPending={lastList.hostRestartPending ?? []} keys={restartKeys} onDone={() => setRound((r) => r + 1)} />
      )}
      {list != null && (list.coresBehind.length > 0 || (list.restartPending == null && restartKeys.length > 0)) && (
        <Notice tone="warning">
          {list.coresBehind.length > 0 && (
            <div className="mb-1" data-testid="cores-behind">
              <p>{t("behind.title", { rev: list.rev })}</p>
              <ul className="list-disc pl-6">
                {list.coresBehind.map((c) => (
                  <li key={c.coreId}>{c.rev == null ? t("behind.never", { core: c.coreId }) : t("behind.core", { core: c.coreId, rev: c.rev })}</li>
                ))}
              </ul>
              <p className="text-sm">{t("behind.hint")}</p>
            </div>
          )}
          {list.restartPending == null && restartKeys.length > 0 && <p data-testid="restart-keys">{t("restart", { keys: restartKeys.join(", ") })}</p>}
        </Notice>
      )}
      {list != null &&
        sectionsShown.map((s) => {
          if ((SHOWN_SECTIONS as readonly string[]).includes(s)) return <ShownSection key={s} section={s as (typeof SHOWN_SECTIONS)[number]} />;
          const rows = entries.filter((e) => sectionOf(e.key) === s);
          if (rows.length === 0 && (section == null || s === "other")) return null;
          const open = !folded.includes(s);
          const copyable = takeOverKeys(rows);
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
                  disabled={busy || stale}
                  aria-label={t("takeOver.openSection", { section: t(`section.${s}`) })}
                  onClick={() => setTakeOver({ section: s, keys: copyable })}
                >
                  {t("takeOver.open")}
                </Button>
              )}
              {open && <Table columns={columns} rows={rows} rowKey={(e) => e.key} empty={t("sectionEmpty")} />}
            </div>
          );
        })}
      {/* The editor opens over the list (below a long list it would be out of sight). */}
      <Modal wide open={editing != null && editedEntry != null} title={editing == null ? "" : t("editTitle", { key: editing.key })} onClose={() => setEditing(null)}>
      {editing != null && editedEntry != null && (
        <form
          aria-label={t("editTitle", { key: editing.key })}
          onSubmit={(ev) => {
            ev.preventDefault();
            void save(editedEntry);
          }}
        >
          <ValueField
            editor={editorFor(editedEntry.key, editedEntry.effective)}
            stored={editedEntry.value === undefined ? undefined : keyValueText(editedEntry.key, editedEntry.value, tr)}
            label={t(`label.${editedEntry.key}`, { defaultValue: editedEntry.key })}
            draft={editing.draft}
            error={editing.error}
            onChange={(draft) => setEditing({ ...editing, draft, error: null })}
          />
          {editedEntry.stepUp === true && <p className="mb-2 text-sm text-muted">{t("state.stepUp")}</p>}
          {lockoutNotice}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || stale}>
              {t("action.save")}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t("action.cancel")}
            </Button>
          </div>
        </form>
      )}
      </Modal>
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

function LockIcon(props: { label: string }) {
  return (
    <svg role="img" aria-label={props.label} viewBox="0 0 16 16" className="mr-1 inline h-4 w-4 fill-current">
      <title>{props.label}</title>
      <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm-2 6V4.5a2 2 0 1 1 4 0V7H6Z" />
    </svg>
  );
}

/** What the core says about a key, as short lines. */
function KeyState(props: { entry: ConfigEntry; locked: boolean; elsewhere: Array<{ coreId: string; reason: string }> }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const lines: ReactNode[] = [];
  for (const o of props.elsewhere) lines.push(<span key={`na-${o.coreId}`}>{t("state.notAppliedOn", { core: o.coreId, reason: o.reason })}</span>);
  if (props.locked) {
    lines.push(
      <span key="locked">
        <LockIcon label={t("state.lockedIcon")} />
        {t("state.locked")}
      </span>,
    );
  }
  if (e.pinnedLocal === true) lines.push(<span key="pinned">{t("state.pinned")}</span>);
  if (e.notApplied != null) lines.push(<span key="notApplied">{t("state.notApplied", { reason: e.notApplied })}</span>);
  if (e.sensitive === true) lines.push(<span key="sensitive">{t("state.sensitive")}</span>);
  if (e.stepUp === true) lines.push(<span key="stepUp">{t("state.stepUp")}</span>);
  if (e.ownerOnly === true) lines.push(<span key="ownerOnly">{t("state.ownerOnly")}</span>);
  lines.push(<span key="applies">{t(e.appliesAt === "restart" ? "state.restart" : e.appliesAt === "host-restart" ? "state.host-restart" : "state.live")}</span>);
  return (
    <ul className="text-sm">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

/** Before / after of a write, and when it applies. */
function WriteSummary(props: { entry: ConfigEntry; after: unknown; notes?: ReactNode[] }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const hidden = t("state.hidden");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const show = (v: unknown) => shownValue(e, v, (x) => keyValueText(e.key, x, tr), hidden);
  return (
    <dl className="text-sm">
      <dt className="font-medium">{t("confirm.before")}</dt>
      <dd className="mb-1 break-all">{show(e.effective)}</dd>
      <dt className="font-medium">{t("confirm.after")}</dt>
      <dd className="mb-1 break-all">
        {props.after === undefined ? (e.localOverride != null ? show(e.localOverride.value) : t("confirm.filesValue")) : show(props.after)}
      </dd>
      <dd className="mb-1">{t("confirm.everyCore")}</dd>
      <dd className="mb-1">{t(appliesKey(e))}</dd>
      {e.stepUp === true && <dd>{t("state.stepUp")}</dd>}
      {Object.prototype.hasOwnProperty.call(WARN_WHEN, e.key) && props.after !== undefined && JSON.stringify(props.after) === JSON.stringify(WARN_WHEN[e.key]) && (
        <dd className="mt-1 text-danger" data-testid="write-warning">
          {t(`warn.${e.key}`)}
        </dd>
      )}
      {props.notes != null && props.notes.length > 0 && (
        <dd className="mt-1 text-danger" data-testid="other-cores">
          <p>{t("cores.notesTitle")}</p>
          <ul className="list-disc pl-6">
            {props.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </dd>
      )}
    </dl>
  );
}

/** The message of a value the form refuses, with the bounds it names. */
function draftErrorText(editor: Editor, e: DraftError, t: Translate): string {
  if (e.line != null) return t(e.error, { line: e.line });
  if (e.bounds == null) return t(e.error);
  const bound = (n: number) => (e.error === "invalid.listSize" ? String(n) : boundText(editor, n, t));
  return t(e.error, { min: bound(e.bounds.min), max: bound(e.bounds.max) });
}

function ValueField(props: {
  editor: Editor;
  label: string;
  /** The store value in force, as shown (undefined: no store value). */
  stored?: string;
  draft: string | string[];
  error: string | null;
  onChange: (draft: string | string[]) => void;
}) {
  const { t } = useTranslation("config");
  const tr: Translate = (k, o) => t(k, o ?? {});
  const { editor, draft, onChange } = props;
  const base = t(hintKey(editor), hintParams(editor, tr));
  // A key that only lengthens: the value in force is the floor of a write (the core refuses below it, no pre-check here).
  const hint =
    editor.kind === "number" && editor.lengthenOnly === true
      ? `${base} ${props.stored == null ? t("hint.lengthenOnlyNone") : t("hint.lengthenOnly", { current: props.stored })}`
      : base;
  if (editor.kind === "boolean") {
    return (
      <div className="mb-3">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={draft === "true"} onChange={(ev) => onChange(ev.target.checked ? "true" : "false")} />
          <span className="font-medium">{props.label}</span>
        </label>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </div>
    );
  }
  if (editor.kind === "duration") {
    const [amount = "", unit = "s"] = Array.isArray(draft) ? draft : [draft, "s"];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        <span className="flex gap-2">
          <TextInput type="text" inputMode="decimal" aria-label={t("duration.amount")} value={amount} onChange={(ev) => onChange([ev.target.value, unit])} />
          <Select aria-label={t("duration.unit")} value={unit} onChange={(ev) => onChange([amount, ev.target.value])}>
            {DURATION_UNITS.map((u) => (
              <option key={u.id} value={u.id}>
                {t(`duration.${u.id}`)}
              </option>
            ))}
          </Select>
        </span>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  if (editor.kind === "terms") {
    const [url = "", version = ""] = Array.isArray(draft) ? draft : [draft, ""];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        <FormField label={t("terms.url")}>
          <TextInput type="text" inputMode="url" value={url} onChange={(ev) => onChange([ev.target.value, version])} />
        </FormField>
        <FormField label={t("terms.version")}>
          <TextInput type="text" value={version} onChange={(ev) => onChange([url, ev.target.value])} />
        </FormField>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  if (editor.kind === "list" && editor.options != null) {
    const selected = Array.isArray(draft) ? draft : [];
    return (
      <fieldset className="mb-3">
        <legend className="font-medium">{props.label}</legend>
        {editor.options.map((o) => (
          <label key={o} className="mr-4 inline-flex items-center gap-1">
            <input
              type="checkbox"
              checked={selected.includes(o)}
              onChange={(ev) => onChange(ev.target.checked ? [...selected, o] : selected.filter((x) => x !== o))}
            />
            {o}
          </label>
        ))}
        {props.error != null && (
          <span role="alert" className="mt-1 block text-sm text-danger">
            {props.error}
          </span>
        )}
      </fieldset>
    );
  }
  let control: ReactNode;
  if (editor.kind === "enum") {
    const options = editor.options;
    control = (
      <Select value={String(draft)} onChange={(ev) => onChange(ev.target.value)}>
        {!options.includes(String(draft)) && <option value={String(draft)}>{String(draft)}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  } else if (editor.kind === "list" || editor.kind === "numberList" || editor.kind === "peers" || editor.kind === "json") {
    control = (
      <TextArea
        rows={editor.kind === "json" ? 6 : 4}
        value={Array.isArray(draft) ? draft.join("\n") : draft}
        onChange={(ev) => onChange(editor.kind === "json" ? ev.target.value : ev.target.value.split("\n"))}
      />
    );
  } else {
    const unit = editor.kind === "number" ? editor.unit : undefined;
    const input = (
      <TextInput
        // The core checks the value against the key's schema and says why it refuses one.
        type="text"
        inputMode={editor.kind === "url" ? "url" : editor.kind === "number" ? "numeric" : editor.kind === "text" && editor.format === "email" ? "email" : "text"}
        value={String(draft)}
        onChange={(ev) => onChange(ev.target.value)}
      />
    );
    control =
      unit == null ? (
        input
      ) : (
        <span className="flex items-center gap-2">
          {input}
          <span className="mt-1 text-muted">{t(`unitName.${unit}`)}</span>
        </span>
      );
  }
  return (
    <FormField label={props.label} hint={hint} error={props.error}>
      {control}
    </FormField>
  );
}
