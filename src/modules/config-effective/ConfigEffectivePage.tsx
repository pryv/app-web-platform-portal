import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, FanOut, FormField, Notice, Table, TextInput, Time, useFanOut, usePortal, type CoreRef } from "../../contract";
import { groupsOf, short, treeRows, valueText, type ConfigMeta, type EffectiveConfig, type TreeRow } from "./api";
import { AboutButton } from "./AboutButton";
import { CoreFiles } from "./CoreFiles";
import { useKeyDocs } from "./keyDocs";

/**
 * Each core's effective configuration (secrets redacted by the core): first
 * the digests only (`?digest=true`), compared between cores, then a core's
 * keys on request, with a filter, a JSON download and what each key does
 * (an "i" button opens the description).
 */
export default function ConfigEffectivePage() {
  const { t } = useTranslation("config-effective");
  const { api, core } = usePortal();
  const { results, reload } = useFanOut((c) => api.adminOn<{ configMeta: ConfigMeta }>(c, "admin/config/effective?digest=true"));
  const reference = results.find((r) => r.core.id === core?.id);
  const referenceMeta = reference?.status === "ok" ? reference.data.configMeta : null;
  const answered = results.filter((r) => r.status === "ok").map((r) => (r.status === "ok" ? r.data.configMeta.digests.platform : ""));
  const allSame = answered.length > 1 && answered.every((d) => d === answered[0]);

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro")}</p>
      {allSame && <Notice tone="success">{t("allSame")}</Notice>}
      <Button variant="secondary" className="mb-4" onClick={reload}>
        {t("reload")}
      </Button>
      <FanOut results={results} onRetry={reload}>
        {(data, c) => <CoreConfig core={c} meta={data.configMeta} reference={c.id === core?.id ? null : referenceMeta} referenceId={core?.id ?? ""} />}
      </FanOut>
    </section>
  );
}

function CoreConfig(props: { core: CoreRef; meta: ConfigMeta; reference: ConfigMeta | null; referenceId: string }) {
  const { t } = useTranslation("config-effective");
  const { meta, reference } = props;
  const [open, setOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  return (
    <>
      <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">{t("meta.version")}</dt>
        <dd>{meta.apiVersion}</dd>
        <dt className="font-medium">{t("meta.snapshotAt")}</dt>
        <dd data-testid="snapshot-at">
          {/* The core's ISO time, in the portal's one format (a value that is not a time is shown as given). */}
          <Time ms={Date.parse(meta.snapshotAt)} fallback={meta.snapshotAt} />
        </dd>
        <dt className="font-medium">{t("meta.platformDigest")}</dt>
        <dd>
          <code title={meta.digests.platform}>{short(meta.digests.platform)}</code>
          {reference != null && (
            <span className={reference.digests.platform === meta.digests.platform ? "ml-2 text-muted" : "ml-2 text-danger"}>
              {t(reference.digests.platform === meta.digests.platform ? "meta.sameAs" : "meta.differs", { core: props.referenceId })}
            </span>
          )}
        </dd>
        <dt className="font-medium">{t("meta.fullDigest")}</dt>
        <dd>
          <code title={meta.digests.full}>{short(meta.digests.full)}</code>
        </dd>
      </dl>
      {meta.unknownTopLevelKeys.length > 0 && <Notice tone="warning">{t("meta.unknownKeys", { keys: meta.unknownTopLevelKeys.join(", ") })}</Notice>}
      <div className="mb-2 flex flex-wrap gap-2">
        <Button variant="secondary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {t(open ? "hideKeys" : "showKeys")}
        </Button>
        <Button variant="secondary" aria-expanded={filesOpen} onClick={() => setFilesOpen((v) => !v)}>
          {t(filesOpen ? "files.hide" : "files.show")}
        </Button>
      </div>
      {filesOpen && (
        <div className="mb-3">
          <h3 className="mb-1 text-base font-medium">{t("files.title")}</h3>
          <p className="mb-2 text-sm text-muted">{t("files.intro")}</p>
          <CoreFiles core={props.core} />
        </div>
      )}
      {open && <CoreKeys core={props.core} />}
    </>
  );
}

function CoreKeys(props: { core: CoreRef }) {
  const { t } = useTranslation("config-effective");
  const { api } = usePortal();
  const [doc, setDoc] = useState<EffectiveConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [onlyKeys, setOnlyKeys] = useState(false);
  // What each key does: the core's configuration comments (a chunk of its own).
  const docs = useKeyDocs();
  const [opened, setOpened] = useState<string[]>([]);
  // Groups of keys open in the tree (without a filter).
  const [expanded, setExpanded] = useState<string[]>([]);
  const { core } = props;

  // Read once when shown (the component is mounted on request).
  useEffect(() => {
    let live = true;
    api
      .adminOn<EffectiveConfig>(core, "admin/config/effective")
      .then((d) => live && setDoc(d))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
    // The keys are read once per opening; a step-up or renewal changes `api` and must not read them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.id]);

  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => {
    // A key matches by its name, or (unless "only keys") by its description or a group's above it.
    const described = (k: string) => [k, ...groupsOf([k])].some((p) => docs?.[p]?.toLowerCase().includes(needle) === true);
    const matches = Object.keys(doc?.keys ?? {}).filter((k) => needle === "" || k.toLowerCase().includes(needle) || (!onlyKeys && described(k)));
    // A filter opens every group holding a matching key.
    const open = new Set(needle === "" ? expanded : groupsOf(matches));
    return treeRows(matches, (p) => open.has(p));
  }, [doc, docs, needle, onlyKeys, expanded]);
  const allGroups = useMemo(() => groupsOf(Object.keys(doc?.keys ?? {})), [doc]);

  function download() {
    if (doc == null || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `effective-config-${core.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (error != null) return <Notice tone="danger">{error}</Notice>;
  if (doc == null) return <p role="status">{t("loading")}</p>;
  return (
    <>
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <div className="grow">
          <FormField label={t("filter.label")} hint={t(onlyKeys ? "filter.hintKeys" : "filter.hint")}>
            <TextInput value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" />
          </FormField>
        </div>
        <Checkbox className="mb-3 py-1.5 text-sm" label={t("filter.onlyKeys")} checked={onlyKeys} onChange={(e) => setOnlyKeys(e.target.checked)} />
        <Button variant="secondary" className="mb-3" onClick={download}>
          {t("download")}
        </Button>
      </div>
      <div className="mb-2 flex gap-2">
        <Button variant="secondary" disabled={needle !== ""} onClick={() => setExpanded(allGroups)}>
          {t("tree.expandAll")}
        </Button>
        <Button variant="secondary" disabled={needle !== ""} onClick={() => setExpanded([])}>
          {t("tree.collapseAll")}
        </Button>
      </div>
      <Table<TreeRow>
        rows={rows}
        rowKey={(r) => r.path}
        empty={t("noKey")}
        columns={[
          {
            key: "key",
            header: t("col.key"),
            // A name never breaks inside: the column is as wide as its longest indented name.
            className: "whitespace-nowrap",
            render: (r) => {
              const entry = doc.keys[r.path];
              const group = r.count > 0;
              const open = needle !== "" || expanded.includes(r.path);
              const about = docs?.[r.path];
              const aboutOpen = opened.includes(r.path);
              return (
                // The description, once opened with the "i" of its line, reads under the name.
                <div style={{ paddingLeft: `${r.depth * 1.25}rem` }}>
                  {group ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      disabled={needle !== ""}
                      title={r.path}
                      className="font-mono hover:text-primary"
                      onClick={() => setExpanded((prev) => (open ? prev.filter((x) => x !== r.path && !x.startsWith(`${r.path}.`)) : [...prev, r.path]))}
                    >
                      <span aria-hidden="true" className="inline-block w-4 text-muted">
                        {open ? "▾" : "▸"}
                      </span>
                      {r.name}
                    </button>
                  ) : (
                    <code title={r.path} className="ml-4">
                      {r.name}
                    </code>
                  )}
                  {entry == null && group && <span className="ml-2 text-sm text-muted">{t("tree.count", { count: r.count })}</span>}
                  {about != null && aboutOpen && <p className="mt-1 ml-4 max-w-prose text-sm whitespace-normal text-muted">{about}</p>}
                </div>
              );
            },
          },
          {
            key: "about",
            header: <span className="sr-only">{t("col.about")}</span>,
            className: "w-8",
            render: (r) => {
              const about = docs?.[r.path];
              if (about == null) return null;
              const aboutOpen = opened.includes(r.path);
              return (
                <AboutButton
                  label={t("about.label", { key: r.path })}
                  text={about}
                  open={aboutOpen}
                  onToggle={() => setOpened((prev) => (aboutOpen ? prev.filter((x) => x !== r.path) : [...prev, r.path]))}
                />
              );
            },
          },
          {
            key: "value",
            header: t("col.value"),
            // The rest of the width.
            className: "w-full",
            render: (r) => {
              const entry = doc.keys[r.path];
              return entry != null ? <span className="[overflow-wrap:anywhere]">{valueText(entry, t)}</span> : null;
            },
          },
          { key: "source", header: t("col.source"), className: "whitespace-nowrap", render: (r) => doc.keys[r.path]?.source ?? null },
          {
            key: "scope",
            header: t("col.scope"),
            className: "whitespace-nowrap",
            render: (r) => {
              const entry = doc.keys[r.path];
              return entry != null ? t(`scope.${entry.scope}`) : null;
            },
          },
        ]}
      />
    </>
  );
}
