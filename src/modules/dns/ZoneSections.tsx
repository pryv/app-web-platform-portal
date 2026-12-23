import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice, Table, useWhyNotHere, type CoreRef, type FanOutResult } from "../../contract";
import { describeValues, RECORD_TYPES, servingOf, type Records, type ZoneView } from "./api";

/**
 * The parts of the DNS page read from every core's zone answer: where the
 * records are applied, the domain each core serves, the static entries of
 * each core's configuration files, and the names the platform answers itself.
 */

/** The values of a record, one line per type. */
export function RecordValues(props: { records: Records }) {
  const { t } = useTranslation("dns");
  return (
    <ul>
      {RECORD_TYPES.filter((type) => props.records[type] != null).map((type) => (
        <li key={type} className="break-all">
          <span className="text-muted">{t(`type.${type}`)}</span> {describeValues(type, props.records).join(", ")}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Applied on": each core's digest of the store rows it serves, compared with
 * the current core's (the one writes go through). A core is ticked only when
 * its DNS server answered with that digest.
 */
export function AppliedOn(props: { zones: FanOutResult<ZoneView>[]; writer: string | null; onRetry: (core: CoreRef) => Promise<void> }) {
  const { t } = useTranslation("dns");
  const notHereWhy = useWhyNotHere();
  const [retrying, setRetrying] = useState<string | null>(null);
  const writer = props.zones.find((r) => r.core.id === props.writer);
  const reference = writer?.status === "ok" ? writer.data.digest : null;

  async function retry(core: CoreRef) {
    setRetrying(core.id);
    try {
      await props.onRetry(core);
    } finally {
      setRetrying(null);
    }
  }

  const retryButton = (core: CoreRef) => (
    <Button variant="secondary" className="ml-2 px-2 py-0.5 text-sm" disabled={retrying != null} onClick={() => retry(core)} aria-label={t("applied.retryId", { core: core.id })}>
      {t("applied.retry")}
    </Button>
  );

  return (
    <section aria-labelledby="dns-applied" className="mb-4 rounded border border-divider bg-card p-3">
      <h2 id="dns-applied" className="mb-1 font-medium">
        {t("applied.title")}
      </h2>
      <ul className="text-sm">
        {props.zones.map((r) => {
          const id = r.core.id;
          let text: string;
          let tone = "";
          let canRetry = false;
          let digest: string | null = null;
          if (r.status === "loading") text = t("applied.loading", { core: id });
          else if (r.status === "unavailable") text = t("applied.unavailable", { core: id });
          else if (r.status === "not-here") text = t("applied.notHere", { core: id, why: notHereWhy(r.core) });
          else if (r.status === "error") {
            text = t("applied.error", { core: id, message: r.error.message });
            tone = "text-danger";
            canRetry = true;
          } else {
            digest = r.data.digest;
            const serving = servingOf(r.data);
            if (serving === "no-dns-server") text = t("applied.noDnsServer", { core: id });
            else if (serving === "no-answer") {
              text = t("applied.noAnswer", { core: id });
              tone = "text-danger";
              canRetry = true;
            } else if (reference == null) text = t("applied.served", { core: id });
            else if (r.data.digest === reference) {
              text = t("applied.current", { core: id });
              tone = "font-medium";
            } else {
              text = t("applied.previous", { core: id });
              tone = "text-danger";
              canRetry = true;
            }
          }
          return (
            <li key={id} className="mt-1" data-core={id}>
              <span className={tone}>{text}</span>
              {digest != null && <code className="ml-2 text-muted" title={t("applied.digest")}>{digest.slice(0, 12)}</code>}
              {canRetry && retryButton(r.core)}
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-sm text-muted">{t("applied.hint")}</p>
    </section>
  );
}

/** A core whose own `dns.domain` is not the platform's recorded one, in red. */
export function DomainMismatch(props: { zones: FanOutResult<ZoneView>[] }) {
  const { t } = useTranslation("dns");
  return (
    <>
      {props.zones.flatMap((r) =>
        r.status === "ok" && r.data.domainMismatch
          ? [
              <Notice key={r.core.id} tone="danger">
                {t("mismatch", { core: r.core.id, domain: r.data.domain, recorded: r.data.recordedDomain ?? "" })}
              </Notice>,
            ]
          : [],
      )}
    </>
  );
}

type StaticEntry = ZoneView["staticEntries"][number];

/** The static entries of each core's configuration files that has some, with their state in the platform store. */
export function FromFiles(props: { zones: FanOutResult<ZoneView>[]; mayMove: boolean; busy: boolean; onMove: (core: CoreRef, entry: StaticEntry) => void }) {
  const { t } = useTranslation("dns");
  const withEntries = props.zones.flatMap((r) => (r.status === "ok" && r.data.staticEntries.length > 0 ? [{ core: r.core, entries: r.data.staticEntries }] : []));
  if (withEntries.length === 0) return null;
  return (
    <section aria-labelledby="dns-files" className="mb-4">
      <h2 id="dns-files" className="mb-1 text-lg font-medium">
        {t("files.title")}
      </h2>
      <p className="mb-2 text-sm text-muted">{t("files.intro")}</p>
      {withEntries.map(({ core, entries }) => (
        <section key={core.id} aria-label={t("files.coreLabel", { core: core.id })} className="mb-3 rounded border border-divider bg-card p-3">
          <h3 className="mb-1 font-medium">{core.id}</h3>
          <Table<StaticEntry>
            rows={entries}
            rowKey={(e) => e.subdomain}
            columns={[
              { key: "subdomain", header: t("col.name"), render: (e) => <code>{e.subdomain}</code> },
              { key: "records", header: t("col.records"), render: (e) => <RecordValues records={e.records} /> },
              { key: "state", header: t("col.state"), render: (e) => <span className={e.inStore === "different" ? "text-danger" : ""}>{t(`files.${e.inStore}`, { core: core.id })}</span> },
              ...(props.mayMove
                ? [
                    {
                      key: "actions",
                      header: t("col.actions"),
                      render: (e: StaticEntry) =>
                        e.inStore === "same" ? null : (
                          <Button variant="secondary" disabled={props.busy} onClick={() => props.onMove(core, e)} aria-label={t("files.moveId", { name: e.subdomain, core: core.id })}>
                            {t("files.move")}
                          </Button>
                        ),
                    },
                  ]
                : []),
            ]}
          />
        </section>
      ))}
    </section>
  );
}

const KINDS = ["core", "service", "site", "issuer"] as const;

/** The names the platform answers itself (read-only). */
export function AnsweredByPlatform(props: { zone: ZoneView }) {
  const { t } = useTranslation("dns");
  const { zone } = props;
  if (zone.generated.length === 0) return null;
  return (
    <section aria-labelledby="dns-generated" className="mb-4">
      <h2 id="dns-generated" className="mb-1 text-lg font-medium">
        {t("generated.title")}
      </h2>
      <p className="mb-2 text-sm text-muted">{t("generated.intro", { domain: zone.domain })}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {KINDS.filter((kind) => zone.generated.some((g) => g.kind === kind)).map((kind) => (
          <div key={kind} className="contents">
            <dt className="text-muted">{t(`generated.${kind}`)}</dt>
            <dd>
              {zone.generated
                .filter((g) => g.kind === kind)
                .map((g) => (
                  <code key={g.name} className="mr-2">
                    {g.name}
                  </code>
                ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
