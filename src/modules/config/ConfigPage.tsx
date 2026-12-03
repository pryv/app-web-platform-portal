import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { Button, FormField, Modal, Notice, Select, Table, TextArea, TextInput, useConfirm, usePortal, type Column } from "../../contract";
import { keyPath, parseList, shownValue, validateWrite, writeFailure, type ConfigEntry, type ConfigList, type HistoryChange, type WriteFailure } from "./api";
import { ALL_SECTIONS, editorFor, fromDraft, sectionOf, showValue, toDraft, type Editor, type SectionId } from "./keys";
import ShownSection from "./ShownSection";
import RestartBanner from "./RestartBanner";
import HistoryPanel from "./HistoryPanel";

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
  const { api, core, context, readOnly } = usePortal();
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
  const reload = useCallback(() => {
    setStale(false);
    setEditing(null);
    setRound((r) => r + 1);
  }, []);

  const permissions = context?.permissions ?? [];
  const mayWrite = !readOnly && permissions.includes("config:write");
  const lockedHere = (e: ConfigEntry) => e.locked || (context?.lockdownKeys ?? []).includes(e.key);
  /** Why a key cannot be written through this core, or null. */
  const blocked = (e: ConfigEntry): string | null => {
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
    return t(`error.${f.kind}`);
  }

  function failed(f: WriteFailure) {
    if (f.kind === "stale") {
      setStale(true);
      return;
    }
    setMessage({ tone: "danger", text: failureText(f) });
  }

  /**
   * The core's checks of a value before the confirmation (`validateOnly`):
   * true when the write may be asked. A refusal is shown where the value was
   * typed (the form), else in the page; a revision that moved marks the page
   * stale.
   */
  async function checkFirst(entry: ConfigEntry, value: unknown, inForm: boolean): Promise<boolean> {
    if (list == null) return false;
    setBusy(true);
    let f: WriteFailure | null;
    try {
      f = await validateWrite(api.admin, entry.key, value, list.rev);
    } finally {
      setBusy(false);
    }
    if (f == null) return true;
    if (f.kind === "stale") setStale(true);
    else if (inForm && editing != null) setEditing({ ...editing, error: failureText(f) });
    else setMessage({ tone: "danger", text: failureText(f) });
    return false;
  }

  async function write(method: "PUT" | "DELETE", entry: ConfigEntry, value?: unknown) {
    if (list == null) return;
    const rev = list.rev;
    setBusy(true);
    setMessage(null);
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
      setEditing({ ...editing, error: t(parsed.error) });
      return;
    }
    if (!(await checkFirst(entry, parsed.value, true))) return;
    const ok = await confirm({
      title: t("confirm.setTitle", { key: entry.key }),
      message: <WriteSummary entry={entry} after={parsed.value} />,
      confirmLabel: t("confirm.set"),
    });
    if (ok) await write("PUT", entry, parsed.value);
  }

  async function unset(entry: ConfigEntry) {
    const ok = await confirm({
      title: t("confirm.unsetTitle", { key: entry.key }),
      message: (
        <>
          <p className="mb-2">{t("confirm.unsetBody")}</p>
          <WriteSummary entry={entry} after={undefined} />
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
    if (before != null && !(await checkFirst(entry, before.value, false))) return;
    const ok = await confirm({
      title: t("history.confirmTitle", { key: entry.key, rev }),
      message: (
        <>
          <p className="mb-2">{t(before == null ? "history.confirmUnset" : "history.confirmSet")}</p>
          <WriteSummary entry={entry} after={before == null ? undefined : before.value} />
        </>
      ),
      confirmLabel: t("history.confirm"),
    });
    if (!ok) return;
    if (before == null) await write("DELETE", entry);
    else await write("PUT", entry, before.value);
  }

  const entries = list?.entries ?? [];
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
          <span className="break-all">{shownValue(e, e.effective, showValue, t("state.hidden"))}</span>
          {e.localOverride != null && (
            <span className="block text-sm text-muted">{t("state.localOverride", { value: shownValue(e, e.localOverride.value, showValue, t("state.hidden")) })}</span>
          )}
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
    { key: "state", header: t("col.state"), render: (e) => <KeyState entry={e} locked={lockedHere(e)} /> },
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
          if (s === "registration" || s === "account-policy") return <ShownSection key={s} section={s} />;
          const rows = entries.filter((e) => sectionOf(e.key) === s);
          if (rows.length === 0 && (section == null || s === "other")) return null;
          const open = !folded.includes(s);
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
            label={t(`label.${editedEntry.key}`, { defaultValue: editedEntry.key })}
            draft={editing.draft}
            error={editing.error}
            onChange={(draft) => setEditing({ ...editing, draft, error: null })}
          />
          {editedEntry.stepUp === true && <p className="mb-2 text-sm text-muted">{t("state.stepUp")}</p>}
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
        {historyOpen && <HistoryPanel round={round} entries={entries} blocked={blocked} busy={busy || stale || list == null} onRevert={(c, rev) => void revert(c, rev)} />}
        <div className="mt-2 flex justify-end">
          <Button variant="secondary" onClick={() => setHistoryOpen(false)}>
            {t("history.close")}
          </Button>
        </div>
      </Modal>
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
function KeyState(props: { entry: ConfigEntry; locked: boolean }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const lines: ReactNode[] = [];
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
function WriteSummary(props: { entry: ConfigEntry; after: unknown }) {
  const { t } = useTranslation("config");
  const e = props.entry;
  const hidden = t("state.hidden");
  return (
    <dl className="text-sm">
      <dt className="font-medium">{t("confirm.before")}</dt>
      <dd className="mb-1 break-all">{shownValue(e, e.effective, showValue, hidden)}</dd>
      <dt className="font-medium">{t("confirm.after")}</dt>
      <dd className="mb-1 break-all">
        {props.after === undefined
          ? e.localOverride != null
            ? shownValue(e, e.localOverride.value, showValue, hidden)
            : t("confirm.filesValue")
          : shownValue(e, props.after, showValue, hidden)}
      </dd>
      <dd className="mb-1">{t("confirm.everyCore")}</dd>
      <dd className="mb-1">{t(appliesKey(e))}</dd>
      {e.stepUp === true && <dd>{t("state.stepUp")}</dd>}
    </dl>
  );
}

function ValueField(props: { editor: Editor; label: string; draft: string | string[]; error: string | null; onChange: (draft: string | string[]) => void }) {
  const { t } = useTranslation("config");
  const { editor, draft, onChange } = props;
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
  if (editor.kind === "enum" || editor.kind === "boolean") {
    const options = editor.kind === "enum" ? editor.options : ["true", "false"];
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
  } else if (editor.kind === "list" || editor.kind === "json") {
    control = (
      <TextArea
        rows={editor.kind === "json" ? 6 : 4}
        value={Array.isArray(draft) ? draft.join("\n") : draft}
        onChange={(ev) => onChange(editor.kind === "list" ? ev.target.value.split("\n") : ev.target.value)}
      />
    );
  } else {
    control = (
      <TextInput
        // The core checks the value against the key's schema and says why it refuses one.
        type="text"
        inputMode={editor.kind === "url" ? "url" : editor.kind === "number" ? "numeric" : "text"}
        value={String(draft)}
        onChange={(ev) => onChange(ev.target.value)}
      />
    );
  }
  return (
    <FormField label={props.label} hint={t(`hint.${editor.kind}`)} error={props.error}>
      {control}
    </FormField>
  );
}
