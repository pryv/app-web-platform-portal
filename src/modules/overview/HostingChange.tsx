import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select, releaseOf, useConfirm, usePortal, useWhyNotHere, type CoreRef } from "../../contract";
import { writeFailure, type WriteFailure } from "../config/api";
import { coreListPath, parseCoreList, removeCoreRow, validateCoreWrite, writeCoreRow, type CoreConfigEntry } from "../config/coreConfig";

const HOSTING_KEY = "core.hosting";

/**
 * The hosting of one core (`core.hosting`), chosen among the hostings of the
 * hierarchy: a row of that core in the platform store, written through that
 * core (`PUT /system/admin/core-config/<coreId>/core.hosting`) after its dry
 * run. The core asks `config:security` from a role granted at scope platform
 * and a recent second factor (the hosting decides which scoped grants cover
 * the core); a hosting the hierarchy does not list is refused (409
 * `core-hosting-unknown`). Removing the row gives the files' hosting back.
 */
export default function HostingChange(props: {
  core: CoreRef;
  hostings: string[];
  /** The operator of that core refuses its rows (the current core's lockdown, from its context). */
  locked?: boolean;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("overview");
  const { api } = usePortal();
  const notHereWhy = useWhyNotHere();
  const admin = (path: string, init?: RequestInit) => api.adminOn(props.core, path, init);
  const [read, setRead] = useState<{ rev: number; entry: CoreConfigEntry } | { error: string } | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The core's list is read when the form opens, and again after a revision moved (the hosting chosen is kept).
  const [readRound, setReadRound] = useState(0);
  const [dialog, confirm] = useConfirm();
  const coreId = props.core.id;

  useEffect(() => {
    let live = true;
    api
      .adminOn(props.core, coreListPath(props.core.id))
      .then((body) => {
        if (!live) return;
        const list = parseCoreList(body);
        const entry = list.entries.find((e) => e.key === HOSTING_KEY);
        if (entry == null) {
          // The core answered its list without the key: its release has no such row (roles are not the cause here).
          const release = releaseOf(props.core);
          setRead({ error: t("hostingChange.notHere", { core: props.core.id, why: release != null ? t("hostingChange.noRow", { release }) : notHereWhy(props.core) }) });
          return;
        }
        setRead({ rev: list.rev, entry });
        const initial = typeof entry.effective === "string" ? entry.effective : (props.hostings[0] ?? "");
        setValue((prev) => (readRound === 0 || prev === "" ? initial : prev));
      })
      .catch((err: unknown) => live && setRead({ error: failureText(writeFailure(err)) }));
    return () => {
      live = false;
    };
    // The core is read when the form opens and after a stale refusal (`readRound`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, props.core, readRound]);

  /** A refusal said in the form; a revision that moved reads the core again, so that a second Save goes through. */
  function refused(f: WriteFailure) {
    setError(failureText(f));
    if (f.kind === "stale") setReadRound((r) => r + 1);
  }

  function failureText(f: WriteFailure): string {
    switch (f.kind) {
      case "hosting-unknown":
        return f.hostings.length > 0 ? t("hostingChange.error.unknown", { core: coreId, hostings: f.hostings.join(", ") }) : t("hostingChange.error.noHierarchy");
      case "wrong-core":
        return t("hostingChange.error.wrongCore", { core: coreId, answered: f.answered });
      case "owner-only":
        return t("hostingChange.error.platformScope");
      case "permission":
        return t("hostingChange.error.permission", { permission: f.permission ?? "coreConfig:write", core: coreId });
      case "locked":
        return t("hostingChange.error.locked", { core: coreId });
      case "pinned":
        return t("hostingChange.error.pinned", { core: coreId });
      case "step-up":
        return t("hostingChange.error.stepUp");
      case "not-here":
        return t("hostingChange.notHere", { core: coreId, why: notHereWhy(props.core) });
      case "stale":
        return t("hostingChange.error.stale");
      case "invalid":
        return t("hostingChange.error.other", { message: f.messages.join("; ") });
      case "cross-check":
        return t("hostingChange.error.other", { message: f.messages.join("; ") });
      default:
        return t("hostingChange.error.other", { message: f.message });
    }
  }

  /** How to undo a change of the core's hosting row: it is not listed under History of changes (a row of one core). */
  function undoLine(entry: CoreConfigEntry): string {
    return typeof entry.effective === "string" && entry.effective !== ""
      ? t("hostingChange.undo", { core: coreId, hosting: entry.effective })
      : t("hostingChange.undoNone", { core: coreId });
  }

  async function save() {
    if (read == null || "error" in read) return;
    setError(null);
    setBusy(true);
    const check = await validateCoreWrite(admin, coreId, HOSTING_KEY, value, read.rev).finally(() => setBusy(false));
    if ("failure" in check) {
      refused(check.failure);
      return;
    }
    const ok = await confirm({
      title: t("hostingChange.confirmTitle", { core: coreId, hosting: value }),
      message: (
        <>
          <p>{t("hostingChange.confirmBody", { core: coreId, hosting: value })}</p>
          <p className="mt-2 text-sm">{undoLine(read.entry)}</p>
        </>
      ),
      confirmLabel: t("hostingChange.confirm"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await writeCoreRow(admin, coreId, HOSTING_KEY, value, read.rev);
      props.onDone(t("hostingChange.done", { core: coreId, hosting: value }));
    } catch (err) {
      refused(writeFailure(err));
    } finally {
      setBusy(false);
    }
  }

  async function backToFiles() {
    if (read == null || "error" in read) return;
    setError(null);
    const ok = await confirm({
      title: t("hostingChange.unsetTitle", { core: coreId }),
      message: (
        <>
          <p>{t("hostingChange.unsetBody", { core: coreId })}</p>
          <p className="mt-2 text-sm">{undoLine(read.entry)}</p>
        </>
      ),
      confirmLabel: t("hostingChange.unset"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await removeCoreRow(admin, coreId, HOSTING_KEY, read.rev);
      props.onDone(t("hostingChange.unsetDone", { core: coreId }));
    } catch (err) {
      refused(writeFailure(err));
    } finally {
      setBusy(false);
    }
  }

  if (read == null) return <span role="status" className="block text-sm text-muted">{t("hostingChange.reading", { core: coreId })}</span>;
  if ("error" in read) {
    return (
      <span className="mt-1 block text-sm">
        <span role="alert" className="block text-danger">
          {read.error}
        </span>
        <Button variant="secondary" className="mt-1" onClick={props.onCancel}>
          {t("hostingChange.cancel")}
        </Button>
      </span>
    );
  }
  const entry = read.entry;
  const blocked =
    entry.locked || props.locked === true
      ? t("hostingChange.error.locked", { core: coreId })
      : entry.pinnedLocal === true
        ? t("hostingChange.error.pinned", { core: coreId })
        : null;
  // The hosting it already reads: nothing to write (a row equal to its files' value would only hide the files).
  const same = value === entry.effective;
  const options = [...props.hostings];
  if (typeof entry.effective === "string" && entry.effective !== "" && !options.includes(entry.effective)) options.unshift(entry.effective);
  return (
    <form
      className="mt-1 block"
      aria-label={t("hostingChange.form", { core: coreId })}
      onSubmit={(ev) => {
        ev.preventDefault();
        void save();
      }}
    >
      {blocked != null ? (
        <span className="block text-sm text-muted">{blocked}</span>
      ) : (
        <>
          <Select aria-label={t("hostingChange.select", { core: coreId })} value={value} onChange={(ev) => setValue(ev.target.value)}>
            {options.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </Select>
          <span className="mt-1 block text-sm text-muted">
            {t(entry.source === "core-db" ? "hostingChange.fromRow" : "hostingChange.fromFiles")} {t("hostingChange.hint")}
          </span>
          {same && <span className="mt-1 block text-sm text-muted">{t(entry.source === "core-db" ? "hostingChange.sameRow" : "hostingChange.sameFiles", { hosting: value })}</span>}
        </>
      )}
      {error != null && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {error}
        </span>
      )}
      <span className="mt-1 flex flex-wrap gap-2">
        {blocked == null && (
          <Button type="submit" disabled={busy || value === "" || same}>
            {t("hostingChange.save")}
          </Button>
        )}
        {blocked == null && entry.value !== undefined && (
          <Button variant="secondary" disabled={busy} onClick={() => void backToFiles()}>
            {t("hostingChange.unset")}
          </Button>
        )}
        <Button variant="secondary" onClick={props.onCancel}>
          {t("hostingChange.cancel")}
        </Button>
      </span>
      {dialog}
    </form>
  );
}
