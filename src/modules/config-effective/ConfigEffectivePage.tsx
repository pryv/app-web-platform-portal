import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, FanOut, FormField, Notice, Table, TextInput, useFanOut, usePortal, type CoreRef } from "../../contract";
import { docFor, short, valueText, type ConfigMeta, type EffectiveConfig, type KeyDocs, type KeyEntry } from "./api";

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
      <FanOut results={results}>
        {(data, c) => <CoreConfig core={c} meta={data.configMeta} reference={c.id === core?.id ? null : referenceMeta} referenceId={core?.id ?? ""} />}
      </FanOut>
    </section>
  );
}

function CoreConfig(props: { core: CoreRef; meta: ConfigMeta; reference: ConfigMeta | null; referenceId: string }) {
  const { t } = useTranslation("config-effective");
  const { meta, reference } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">{t("meta.version")}</dt>
        <dd>{meta.apiVersion}</dd>
        <dt className="font-medium">{t("meta.snapshotAt")}</dt>
        <dd>{meta.snapshotAt}</dd>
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
      {open ? (
        <CoreKeys core={props.core} />
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("showKeys")}
        </Button>
      )}
    </>
  );
}

function CoreKeys(props: { core: CoreRef }) {
  const { t } = useTranslation("config-effective");
  const { api } = usePortal();
  const [doc, setDoc] = useState<EffectiveConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [docs, setDocs] = useState<KeyDocs | null>(null);
  const [opened, setOpened] = useState<string[]>([]);
  const { core } = props;

  // What each key does: the core's configuration comments, loaded with the keys (a chunk of its own).
  useEffect(() => {
    let live = true;
    import("./config-docs.json").then(
      (m) => live && setDocs((m.default as { keys: KeyDocs }).keys),
      () => live && setDocs({}),
    );
    return () => {
      live = false;
    };
  }, []);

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

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return Object.entries(doc?.keys ?? {})
      .filter(([k]) => needle === "" || k.toLowerCase().includes(needle))
      .sort(([a], [b]) => (a < b ? -1 : 1));
  }, [doc, filter]);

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
          <FormField label={t("filter")}>
            <TextInput value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" />
          </FormField>
        </div>
        <Button variant="secondary" className="mb-3" onClick={download}>
          {t("download")}
        </Button>
      </div>
      <Table<[string, KeyEntry]>
        rows={rows}
        rowKey={([k]) => k}
        empty={t("noKey")}
        columns={[
          {
            key: "key",
            header: t("col.key"),
            className: "w-[40%]",
            render: ([k]) => {
              const about = docs != null ? docFor(docs, k) : null;
              const open = opened.includes(k);
              return (
                <>
                  <code className="[overflow-wrap:anywhere]">{k}</code>
                  {about != null && (
                    <button
                      type="button"
                      className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-divider align-middle text-xs text-muted hover:text-ink"
                      aria-label={t("about.label", { key: k })}
                      aria-expanded={open}
                      title={about.text}
                      onClick={() => setOpened((prev) => (open ? prev.filter((x) => x !== k) : [...prev, k]))}
                    >
                      i
                    </button>
                  )}
                  {about != null && open && (
                    <p className="mt-1 text-sm text-muted">
                      {about.key !== k && <span className="font-medium">{t("about.parent", { key: about.key })} </span>}
                      {about.text}
                    </p>
                  )}
                </>
              );
            },
          },
          { key: "value", header: t("col.value"), className: "w-[40%]", render: ([, e]) => <span className="[overflow-wrap:anywhere]">{valueText(e, t)}</span> },
          { key: "source", header: t("col.source"), className: "whitespace-nowrap", render: ([, e]) => e.source },
          { key: "scope", header: t("col.scope"), className: "whitespace-nowrap", render: ([, e]) => t(`scope.${e.scope}`) },
        ]}
      />
    </>
  );
}
