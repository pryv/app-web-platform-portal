import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Button, Modal, Notice, usePortal, useWhyNotHere } from "../../contract";
import { parseList, parseSeed, readOnCores, writeFailure, type ConfigEntry, type CoreAnswer, type ConfigList, type SeedResult, type WriteFailure } from "./api";
import { coreListPath } from "./coreConfig";

/** A core the page can call: the current one through `api.admin`, another through `api.adminOn`. */
export interface CoreTarget {
  id: string;
  /** False: the core has not joined the platform (not asked). A core closed to new accounts is asked. */
  joined: boolean;
  admin: (path: string, init?: RequestInit) => Promise<unknown>;
}

/**
 * "Take over from the files" of a section: this core's own values of the
 * keys without a store value are copied to the platform store
 * (`POST /system/admin/platform-config/seed`, body `{ keys }`, a recent
 * second factor). Only keys the administrator may write are offered (one
 * refused key refuses the whole request). Before the copy, the other cores
 * are read: a key one of them reads with another value is shown, as the
 * copy changes it there too. The core's answer says what it copied and
 * why it skipped the others.
 */
export default function TakeOver(props: {
  section: string;
  keys: Array<Pick<ConfigEntry, "key" | "effective" | "sensitive">>;
  /**
   * The rows of one core instead of the platform rows (the per-core tab):
   * this core's values are copied to its own rows (`POST
   * admin/core-config/<coreId>/seed`, called through `admin`, that core's
   * address); `others` is then empty (each core holds its own rows).
   */
  core?: { id: string; admin: (path: string, init?: RequestInit) => Promise<unknown> };
  /** The other cores of the platform. */
  others: CoreTarget[];
  show: (entry: Pick<ConfigEntry, "key" | "sensitive">, value: unknown) => string;
  failureText: (f: Exclude<WriteFailure, { kind: "stale" }>) => string;
  onClose: () => void;
  /** After the copy (the page reloads), with what the core answered. */
  onDone: (result: SeedResult) => void;
  onStale: () => void;
  /** Secrets of the section that the files hold and the store does not: never copied through the API, named so. */
  secrets?: string[];
}) {
  const { t } = useTranslation("config");
  const { api, core } = usePortal();
  const notHereWhy = useWhyNotHere();
  const [selected, setSelected] = useState<string[]>(() => props.keys.map((e) => e.key));
  const [others, setOthers] = useState<Array<CoreAnswer<ConfigList>> | null>(props.others.length === 0 ? [] : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { others: targets } = props;

  useEffect(() => {
    if (targets.length === 0) return;
    let live = true;
    void readOnCores(targets, "admin/platform-config", parseList).then((answers) => live && setOthers(answers));
    return () => {
      live = false;
    };
  }, [targets]);

  /** The other cores that read another value of the key now. */
  const differences = (e: Pick<ConfigEntry, "key" | "effective">): Array<{ coreId: string; value: unknown }> => {
    const out: Array<{ coreId: string; value: unknown }> = [];
    for (const a of others ?? []) {
      if (!("ok" in a)) continue;
      const there = a.ok.entries.find((x) => x.key === e.key);
      if (there != null && JSON.stringify(there.effective) !== JSON.stringify(e.effective)) out.push({ coreId: a.coreId, value: there.effective });
    }
    return out;
  };
  const unread = (others ?? []).filter((a) => !("ok" in a));

  async function takeOver() {
    setBusy(true);
    setError(null);
    try {
      const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: selected }) };
      const body = props.core != null ? await props.core.admin(`${coreListPath(props.core.id)}/seed`, init) : await api.admin("admin/platform-config/seed", init);
      props.onDone(parseSeed(body));
    } catch (err) {
      const f = writeFailure(err);
      if (f.kind === "stale") props.onStale();
      else if (f.kind === "not-here" && err instanceof ApiError && err.status === 404) setError(t(props.core != null ? "perCore.takeOver.notHere" : "takeOver.notHere", { core: props.core?.id ?? "", why: notHereWhy(props.core?.id ?? core) }));
      else setError(props.failureText(f));
    } finally {
      setBusy(false);
    }
  }

  const title =
    props.core != null ? t("perCore.takeOver.title", { core: props.core.id }) : t("takeOver.title", { section: t(`section.${props.section}`) });
  return (
    <Modal wide open title={title} onClose={props.onClose}>
      <p className="mb-2 text-sm">{props.core != null ? t("perCore.takeOver.intro", { core: props.core.id }) : t("takeOver.intro")}</p>
      {others == null && <p role="status">{t("takeOver.reading")}</p>}
      <fieldset className="mb-3">
        <legend className="sr-only">{t("takeOver.keys")}</legend>
        <ul>
          {props.keys.map((e) => {
            const diff = differences(e);
            return (
              <li key={e.key} className="mb-2" data-take-over={e.key}>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(e.key)}
                    onChange={(ev) => setSelected((prev) => (ev.target.checked ? [...prev, e.key] : prev.filter((k) => k !== e.key)))}
                  />
                  <code>{e.key}</code>
                </label>
                <span className="block pl-6 text-sm break-all">{t("takeOver.value", { value: props.show(e, e.effective) })}</span>
                {diff.map((d) => (
                  <span key={d.coreId} className="block pl-6 text-sm text-danger break-all">
                    {t("takeOver.differs", { core: d.coreId, value: props.show(e, d.value) })}
                  </span>
                ))}
              </li>
            );
          })}
        </ul>
      </fieldset>
      {(props.secrets ?? []).length > 0 && (
        <Notice>
          <span data-testid="take-over-secrets">{t("takeOver.secrets", { keys: (props.secrets ?? []).join(", ") })}</span>
        </Notice>
      )}
      {unread.length > 0 && (
        <Notice tone="warning">
          {unread.map((a) => (
            <p key={a.coreId}>
              {"skipped" in a
                ? t("cores.notJoined", { core: a.coreId })
                : t("takeOver.unread", {
                    core: a.coreId,
                    why: "failure" in a && a.failure.kind !== "not-here" && a.failure.kind !== "stale" ? props.failureText(a.failure) : notHereWhy(a.coreId),
                  })}
            </p>
          ))}
        </Notice>
      )}
      <p className="mb-2 text-sm text-muted">{t("takeOver.stepUp")}</p>
      {error != null && <Notice tone="danger">{error}</Notice>}
      <div className="flex gap-2">
        <Button disabled={busy || others == null || selected.length === 0} onClick={() => void takeOver()}>
          {t("takeOver.confirm", { count: selected.length })}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          {t("action.cancel")}
        </Button>
      </div>
    </Modal>
  );
}
