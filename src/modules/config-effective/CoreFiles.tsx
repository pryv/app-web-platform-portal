import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Notice, Table, usePortal, type CoreRef } from "../../contract";
import { fileGroups, FILE_STATUSES, type EffectiveConfig, type FileLine } from "./api";

/**
 * "Configuration files": the keys this core's operator layers set (override
 * file, bootstrap file, host configuration, command line, environment, base
 * file), from the `files` report of its effective configuration, grouped by
 * what can be done with each line: removed (the core reads the same value
 * without it), moved to the platform store, or kept. Read-only: the files are
 * changed on the core's host. No value is shown.
 */
export function CoreFiles(props: { core: CoreRef }) {
  const { t } = useTranslation("config-effective");
  const { api } = usePortal();
  const { core } = props;
  const [doc, setDoc] = useState<EffectiveConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .adminOn<EffectiveConfig>(core, "admin/config/effective")
      .then((d) => live && setDoc(d))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
    // Read once per opening; a step-up or renewal changes `api` and must not read it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.id]);

  if (error != null) return <Notice tone="danger">{error}</Notice>;
  if (doc == null) return <p role="status">{t("loading")}</p>;
  if (doc.files == null) return <Notice>{t("files.notReported")}</Notice>;
  const groups = fileGroups(doc.files);
  const total = FILE_STATUSES.reduce((n, s) => n + groups[s].length, 0);
  if (total === 0) return <p className="text-muted">{t("files.none")}</p>;
  const layer = (l: string) => t(`files.layer.${l}`, { defaultValue: l });
  return (
    <div data-testid={`files-${core.id}`}>
      <p className="mb-2">{t("files.summary", { removable: groups.removable.length, movable: groups.movable.length, floor: groups.floor.length })}</p>
      {FILE_STATUSES.map((status) =>
        groups[status].length === 0 ? null : (
          <section key={status} aria-label={t(`files.status.${status}`)} className="mb-3">
            <h3 className="font-medium">
              {t(`files.status.${status}`)} ({groups[status].length})
            </h3>
            <p className="mb-1 text-sm text-muted">{t(`files.hint.${status}`)}</p>
            <Table<FileLine & { key: string; kept?: true }>
              rows={groups[status]}
              rowKey={(r) => r.key}
              columns={[
                { key: "key", header: t("col.key"), className: "whitespace-nowrap", render: (r) => <code>{r.key}</code> },
                {
                  key: "reason",
                  header: t("files.col.reason"),
                  className: "w-full",
                  render: (r) =>
                    r.kept === true ? (
                      <>
                        {r.reason} <span data-testid="kept-minimum">{t("files.keptMinimum")}</span>
                      </>
                    ) : (
                      r.reason
                    ),
                },
                { key: "layers", header: t("files.col.layers"), className: "whitespace-nowrap", render: (r) => r.layers.map(layer).join(", ") },
              ]}
            />
          </section>
        ),
      )}
    </div>
  );
}
