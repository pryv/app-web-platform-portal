import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, Badge, Button, CoreSection, FormField, Notice, Select, Table, TextInput, Time, usePortal, useWhyNotHere, type CoreRef } from "../../contract";
import { KNOWN_ACTS, MAX_SKIP, actKey, isUnreachable, methodOf, secondsOf, subjectOf, targetParts, type TrailEvent, type TrailFilters, type TrailPage } from "./api";

/** An act: its readable name when the portal knows it, the method id under it in small monospace. */
function Act(props: { id: string }) {
  const { t } = useTranslation("audit");
  const key = actKey(props.id);
  if (key == null) return <code className="text-sm break-all">{props.id}</code>;
  return (
    <>
      {t(key)}
      <code className="block text-xs text-muted break-all">{props.id}</code>
    </>
  );
}

/** What an act names, one key and value per chip. */
function Target(props: { event: TrailEvent }) {
  const parts = targetParts(props.event);
  if (parts.length === 0) return <>-</>;
  return (
    <span className="flex flex-wrap gap-1">
      {parts.map(([k, v], i) => (
        <span key={i} className="inline-flex max-w-full gap-1 rounded border border-divider px-1 text-sm" data-testid="target-chip">
          {k != null && <span className="text-muted">{k}</span>}
          <code className="break-all">{v}</code>
        </span>
      ))}
    </span>
  );
}

const EMPTY: TrailFilters = { fromTime: null, toTime: null, methodId: "", subject: "", target: "", targetUsername: "", limit: 50 };

/**
 * The platform trail of administration acts, one section per core (each core
 * keeps its own trail: `GET /system/admin/audit`, most recent first). Search
 * by account name only for administrators who may read accounts on the
 * current core: the name is matched by its keyed hash on each core, never
 * stored nor answered.
 */
export default function AuditPage() {
  const { t } = useTranslation("audit");
  const { cores, context } = usePortal();
  const mayName = context?.permissions.includes("users:read") ?? false;
  const [filters, setFilters] = useState<TrailFilters>(EMPTY);
  const [draft, setDraft] = useState({ from: "", to: "", methodId: "", subject: "", target: "", targetUsername: "", limit: "50" });
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: e.target.value });
  const actsList = useId();

  function apply(e: FormEvent) {
    e.preventDefault();
    setFilters({
      fromTime: secondsOf(draft.from),
      toTime: secondsOf(draft.to),
      methodId: draft.methodId.trim(),
      subject: draft.subject.trim(),
      target: draft.target.trim(),
      targetUsername: mayName ? draft.targetUsername.trim().toLowerCase() : "",
      limit: Number(draft.limit),
    });
  }

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 max-w-prose text-muted">{t("intro")}</p>
      <datalist id={actsList}>
        {KNOWN_ACTS.map((id) => (
          <option key={id} value={id} label={t(actKey(id) ?? id)} />
        ))}
      </datalist>
      <form onSubmit={apply} className="mb-4 grid gap-x-4 sm:grid-cols-2" aria-label={t("filters.title")}>
        <FormField label={t("filters.from")}>
          <TextInput type="datetime-local" value={draft.from} onChange={set("from")} />
        </FormField>
        <FormField label={t("filters.to")}>
          <TextInput type="datetime-local" value={draft.to} onChange={set("to")} />
        </FormField>
        <FormField label={t("filters.methodId")} hint={t("filters.methodIdHint")}>
          <TextInput value={draft.methodId} onChange={set("methodId")} autoComplete="off" maxLength={128} list={actsList} />
        </FormField>
        <FormField label={t("filters.subject")} hint={t("filters.subjectHint")}>
          <TextInput value={draft.subject} onChange={set("subject")} autoComplete="off" maxLength={256} />
        </FormField>
        <FormField label={t("filters.target")} hint={t("filters.targetHint")}>
          <TextInput value={draft.target} onChange={set("target")} autoComplete="off" maxLength={256} />
        </FormField>
        {mayName && (
          <FormField label={t("filters.targetUsername")} hint={t("filters.targetUsernameHint")}>
            <TextInput value={draft.targetUsername} onChange={set("targetUsername")} autoComplete="off" maxLength={256} />
          </FormField>
        )}
        <FormField label={t("filters.limit")}>
          <Select value={draft.limit} onChange={set("limit")}>
            {["25", "50", "100", "200"].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="flex items-end pb-3">
          <Button type="submit">{t("filters.apply")}</Button>
        </div>
      </form>
      {cores.map((core) => (
        <CoreSection key={core.id} core={core}>
          {core.joined !== false ? <CoreTrail core={core} filters={filters} key={JSON.stringify(filters)} /> : <p className="text-muted">{t("unavailable")}</p>}
        </CoreSection>
      ))}
    </section>
  );
}

/** Where a core's page starts: `skip` under the filters' `toTime`, or a later `toTime` after a stopped scan. */
interface Position {
  skip: number;
  toTime: number | null;
  /** Records already shown at the boundary time, dropped when they come again (`toTime` is inclusive). */
  seen: string[];
}

function CoreTrail(props: { core: CoreRef; filters: TrailFilters }) {
  const { t } = useTranslation("audit");
  const { api } = usePortal();
  const notHereWhy = useWhyNotHere();
  const { core, filters } = props;
  const [position, setPosition] = useState<Position>({ skip: 0, toTime: filters.toTime, seen: [] });
  const [state, setState] = useState<{ key: string; page?: TrailPage; error?: string; retry?: boolean } | null>(null);
  const [round, setRound] = useState(0);
  const key = `${round}:${JSON.stringify(position)}`;

  useEffect(() => {
    let live = true;
    const query = new URLSearchParams({ limit: String(filters.limit), skip: String(position.skip) });
    if (filters.fromTime != null) query.set("fromTime", String(filters.fromTime));
    if (position.toTime != null) query.set("toTime", String(position.toTime));
    for (const k of ["methodId", "subject", "target", "targetUsername"] as const) if (filters[k] !== "") query.set(k, filters[k]);
    api
      .adminOn<TrailPage>(core, `admin/audit?${query.toString()}`)
      .then((page) => live && setState({ key, page }))
      .catch((err: unknown) => {
        if (!live) return;
        if (isUnreachable(err)) {
          setState({ key, error: t("unreachable", { core: core.id }), retry: true });
          return;
        }
        const text = err instanceof ApiError && err.notHere ? t("notHere", { why: notHereWhy(core) }) : err instanceof Error ? err.message : String(err);
        setState({ key, error: text, retry: !(err instanceof ApiError && err.notHere) });
      });
    return () => {
      live = false;
    };
    // `key` stands for the position; the filters key the component itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, core, key]);

  const current = state?.key === key ? state : null;
  if (current == null) return <p role="status">{t("loading")}</p>;
  if (current.error != null) {
    return (
      <>
        <p className="text-muted">{current.error}</p>
        {current.retry === true && (
          <Button variant="secondary" className="mt-2" onClick={() => setRound((r) => r + 1)}>
            {t("retry")}
          </Button>
        )}
      </>
    );
  }
  const page = current.page as TrailPage;
  const rows = page.auditEvents.filter((e) => !position.seen.includes(e.id));
  const olderSkip = position.skip + filters.limit;

  return (
    <>
      {page.scanLimitReached === true && <Notice tone="warning">{t("scanLimit")}</Notice>}
      <Table<TrailEvent>
        rows={rows}
        rowKey={(e) => e.id}
        empty={t("empty")}
        columns={[
          { key: "time", header: t("col.time"), className: "whitespace-nowrap", render: (e) => <Time ms={e.time * 1000} seconds /> },
          { key: "method", header: t("col.method"), render: (e) => <Act id={methodOf(e)} /> },
          { key: "subject", header: t("col.subject"), render: (e) => subjectOf(e) },
          { key: "target", header: t("col.target"), render: (e) => <Target event={e} /> },
          {
            key: "outcome",
            header: t("col.outcome"),
            render: (e) => (e.content?.id != null ? <Badge tone="danger">{t("refused", { id: e.content.id })}</Badge> : t("done")),
          },
          {
            key: "details",
            header: t("col.details"),
            render: (e) => (
              <details>
                <summary className="cursor-pointer">{t("show")}</summary>
                <pre className="max-w-md overflow-x-auto text-xs">{JSON.stringify({ source: e.content?.source, record: e.content?.record }, null, 2)}</pre>
              </details>
            ),
          },
        ]}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={position.skip === 0} onClick={() => setPosition({ ...position, skip: Math.max(0, position.skip - filters.limit), seen: [] })}>
          {t("newer")}
        </Button>
        {page.scanLimitReached === true && page.scannedToTime != null ? (
          <Button
            variant="secondary"
            onClick={() =>
              setPosition({
                skip: 0,
                toTime: page.scannedToTime ?? null,
                seen: page.auditEvents.filter((e) => e.time === page.scannedToTime).map((e) => e.id),
              })
            }
          >
            {t("continue")}
          </Button>
        ) : (
          <Button variant="secondary" disabled={!page.hasMore || olderSkip > MAX_SKIP} onClick={() => setPosition({ ...position, skip: olderSkip, seen: [] })}>
            {t("older")}
          </Button>
        )}
      </div>
      {page.hasMore && olderSkip > MAX_SKIP && <p className="mt-2 text-sm text-muted">{t("tooDeep")}</p>}
    </>
  );
}
