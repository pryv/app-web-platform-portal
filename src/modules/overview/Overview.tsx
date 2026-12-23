import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Button, Notice, Table, TableScroll, compareRelease, coresBehind, useConfirm, usePortal } from "../../contract";
import { AVAILABILITY_PERMISSIONS, availabilityAct, availabilityAnswer, availabilityState, warningsOf, type CoreAvailability } from "./availability";
import { anyPublished, secretDrift, type DriftRow } from "./drift";
import { hostingKeys } from "../config/hostings";
import HostingChange from "./HostingChange";

/** A cell of the cores table: a table cell from md, a "column: value" line below (same as the kit's stacked tables). */
const STACKED_CELL =
  "py-1 pr-3 max-md:flex max-md:gap-2 max-md:py-0.5 max-md:pr-0 max-md:before:min-w-28 max-md:before:shrink-0 max-md:before:font-medium max-md:before:text-muted max-md:before:content-[attr(data-label)]";

/** Changing a core's hosting (a row of that core): both held on the current core (each core's own refusal is said in words). */
const HOSTING_PERMISSIONS = ["coreConfig:write", "config:security"] as const;

interface CoreRow extends CoreAvailability {
  id: string;
  url: string;
  hosting: string | null;
  userCount?: number;
  /** The core's release, when it publishes it. */
  release?: string | null;
  /** First 8 hex of a keyed hash of each platform-wide secret (owner's `config:security` only). */
  secretFingerprints?: unknown;
  /** Where the hostings hierarchy the answering core reads places the core's hosting (null: not listed, or no hierarchy). */
  place?: { region: string; zone: string } | null;
  /** Whether there is a hierarchy at all (absent: a core of an earlier release). */
  hierarchy?: boolean;
  /** The core can seal its own secrets: its files set `core.secretsKey` (absent: a core of an earlier release). */
  secretsKey?: unknown;
  /** The other cores holding the same `core.secretsKey` (the owner's `config:security` only; `[]` for others). */
  secretsKeySharedWith?: unknown;
}

/** What a row says of the core's own secrets key: set, not set, shared with other cores, or not said. */
function coreKeyState(r: CoreRow): { state: "set" | "notSet" | "unknown" } | { state: "shared"; cores: string[] } {
  if (typeof r.secretsKey !== "boolean") return { state: "unknown" };
  if (!r.secretsKey) return { state: "notSet" };
  const shared = Array.isArray(r.secretsKeySharedWith) ? r.secretsKeySharedWith.filter((c): c is string => typeof c === "string") : [];
  return shared.length > 0 ? { state: "shared", cores: shared } : { state: "set" };
}

/** The place of a row, when the answer gives one of the right shape. */
function placeOf(r: CoreRow): { region: string; zone: string } | null {
  const p = r.place as { region?: unknown; zone?: unknown } | null | undefined;
  return p != null && typeof p.region === "string" && typeof p.zone === "string" ? { region: p.region, zone: p.zone } : null;
}

/**
 * The platform's cores, as the current core lists them (`GET /system/admin/cores`),
 * with their hosting and its place in the hostings hierarchy, whether each one
 * takes new accounts (closed and reopened here by a holder of `cores:write`,
 * with a recent second factor), their release, and whether they hold the same
 * platform-wide secrets (shown to the owner: the core sends the fingerprints
 * to `config:security` only).
 */
export default function Overview() {
  const { t } = useTranslation("overview");
  const { api, core, cores, context, readOnly, servedUnder } = usePortal();
  // Tagged with the core it was read from, so a core switch shows "loading" again (a reload keeps the rows meanwhile).
  const [result, setResult] = useState<{ core: string | undefined; rows?: CoreRow[]; error?: string } | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string; warnings?: string[] } | null>(null);
  const [dialog, confirm] = useConfirm();
  const coreId = core?.id;

  useEffect(() => {
    let live = true;
    api
      .admin<{ cores: CoreRow[] }>("admin/cores")
      .then((body) => live && setResult({ core: coreId, rows: body.cores }))
      .catch((err: unknown) => live && setResult({ core: coreId, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [api, coreId, round]);
  const current = result?.core === coreId ? result : null;
  const rows = current?.rows ?? null;
  // Cores of an earlier release than the newest listed: the shell says it above every page; the column marks them here.
  const { newest } = coresBehind(rows ?? []);
  const error = current?.error ?? null;
  const permissions = context?.permissions ?? [];
  const owner = permissions.includes("config:security");
  // Opening or closing a core is an act of the `cores` capability, under `cores:write` and `cores:availability`
  // (platform scope); the operator may refuse `cores:availability` alone (the `gitops` lockdown does).
  const refused = context?.refusedPermissions ?? [];
  const mayWrite =
    !readOnly &&
    context?.lockdown.cores !== "readonly" &&
    AVAILABILITY_PERMISSIONS.every((p) => permissions.includes(p) && !refused.includes(p));
  // A core's hosting is a row of that core (capability `coreConfig`): `coreConfig:write`, and `config:security` at
  // scope platform (the core checks the scope). The lockdown that counts is the core's own: the form reads it from
  // that core's list (a lockdown of the current core does not hide the change of another core's hosting).
  const mayMove = (context?.capabilities ?? []).includes("coreConfig") && HOSTING_PERMISSIONS.every((p) => permissions.includes(p));
  const [moving, setMoving] = useState<string | null>(null);
  // The hostings of the hierarchy (as this core reads it): the choices of a core's hosting.
  const [hostings, setHostings] = useState<{ core: string | undefined; keys: string[] } | null>(null);
  useEffect(() => {
    if (!mayMove || !permissions.includes("config:read")) return;
    let live = true;
    api
      .admin<{ entry?: { effective?: unknown } }>("admin/platform-config/hostings")
      .then((b) => live && setHostings({ core: coreId, keys: hostingKeys(b?.entry?.effective) }))
      .catch(() => live && setHostings({ core: coreId, keys: [] }));
    return () => {
      live = false;
    };
    // `permissions` is read with `mayMove`, which stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, coreId, mayMove, round]);
  const hostingChoices = hostings != null && hostings.core === coreId ? hostings.keys : [];

  function failureText(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.id === "core-closed-in-files") return t("availability.error.closedInFiles");
      if (err.id === "core-not-joined") return t("availability.error.notJoined");
      if (err.id === "step-up-cancelled" || err.stepUpRequired) return t("availability.error.stepUp");
      if (err.status === 403 && err.id != null && err.id.startsWith("admin-lockdown")) return t("availability.error.locked");
      if (err.status === 403 && (err.data as { permission?: unknown } | null)?.permission === "cores:availability") return t("availability.error.permission");
      if (err.status === 404) return t("availability.error.notHere");
    }
    return t("availability.error.other", { message: err instanceof Error ? err.message : String(err) });
  }

  async function setAvailability(r: CoreRow, available: boolean) {
    const ok = await confirm({
      title: t(available ? "availability.openTitle" : "availability.closeTitle", { core: r.id }),
      message: <p>{t(available ? "availability.openBody" : "availability.closeBody", { core: r.id })}</p>,
      confirmLabel: t(available ? "availability.open" : "availability.close"),
      ...(available ? {} : { tone: "danger" as const }),
    });
    if (!ok) return;
    setBusy(r.id);
    setMessage(null);
    try {
      const body = await api.admin(`admin/cores/${encodeURIComponent(r.id)}/availability`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ available }),
      });
      const nowOpen = availabilityAnswer(body)?.available ?? available;
      const warnings = warningsOf(body);
      setMessage({ tone: "success", text: t(nowOpen ? "availability.opened" : "availability.closedDone", { core: r.id }), warnings });
      setRound((x) => x + 1);
    } catch (err) {
      setMessage({ tone: "danger", text: failureText(err) });
    } finally {
      setBusy(null);
    }
  }

  function statusCell(r: CoreRow): ReactNode {
    const state = availabilityState(r);
    const act = mayWrite ? availabilityAct(state) : null;
    // Who closed it and when, as the list says (`closedAt`, `closedBy`).
    const closure = typeof r.closedAt === "number" && typeof r.closedBy === "string" ? { at: r.closedAt, by: r.closedBy } : null;
    return (
      <>
        <span className={state === "open" || state === "legacy-open" ? undefined : "text-danger"} data-testid={`availability-${r.id}`}>
          {t(`availability.state.${state}`)}
        </span>
        {state === "closed" && closure != null && (
          <span className="block text-sm text-muted">{t("availability.closedBy", { by: closure.by, at: new Date(closure.at).toLocaleString() })}</span>
        )}
        {state === "closedInFiles" && <span className="block text-sm text-muted">{t("availability.closedInFilesHint")}</span>}
        {state === "joining" && <span className="block text-sm text-muted">{t("availability.joiningHint")}</span>}
        {act != null && (
          <Button
            variant="secondary"
            className="mt-1 block"
            disabled={busy != null}
            aria-label={t(act === "close" ? "availability.closeCore" : "availability.openCore", { core: r.id })}
            onClick={() => void setAvailability(r, act === "open")}
          >
            {t(act === "close" ? "availability.close" : "availability.open")}
          </Button>
        )}
      </>
    );
  }

  function hostingCell(r: CoreRow): ReactNode {
    const place = placeOf(r);
    // The core as the portal reaches it (a core it does not list, or not joined, is not changed from here).
    const target = cores.find((c) => c.id === r.id && c.joined !== false) ?? null;
    return (
      <>
        {r.hosting ?? <span className="text-muted">{t("hosting.none")}</span>}
        {place != null && <span className="block text-sm text-muted">{t("hosting.place", { region: place.region, zone: place.zone })}</span>}
        {r.hierarchy === true && place == null && (
          <span className="block text-sm text-danger" data-testid={`unplaced-${r.id}`}>
            {t("hosting.notListed")}
          </span>
        )}
        {mayMove && target != null && hostingChoices.length > 0 && moving !== r.id && (
          <Button variant="secondary" className="mt-1 block" disabled={moving != null} aria-label={t("hostingChange.openOn", { core: r.id })} onClick={() => {
            setMessage(null);
            setMoving(r.id);
          }}>
            {t("hostingChange.open")}
          </Button>
        )}
        {moving === r.id && target != null && (
          <HostingChange
            core={target}
            hostings={hostingChoices}
            // The current core's own lockdown, from its context (the list says the capabilities' lockdown too).
            locked={r.id === coreId && (context?.lockdown.coreConfig === "readonly" || refused.includes("coreConfig:write"))}
            onCancel={() => setMoving(null)}
            onDone={(text) => {
              setMoving(null);
              setMessage({ tone: "success", text });
              setRound((x) => x + 1);
            }}
          />
        )}
      </>
    );
  }

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro", { core: core?.id ?? "" })}</p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {message != null && (
        <Notice tone={message.tone}>
          <p>{message.text}</p>
          {(message.warnings ?? []).map((w, i) => (
            <p key={i} className="mt-1 text-sm" data-testid="availability-warning">
              {t("availability.warning", { warning: w })}
            </p>
          ))}
        </Notice>
      )}
      {servedUnder != null && permissions.includes("config:read") && <SharedOrigin site={servedUnder} />}
      {rows == null && error == null && <p role="status">{t("loading")}</p>}
      {/* Below md each core is a block of "column: value" lines (the column name from data-label). */}
      {rows && (
        <TableScroll>
          <table className="w-full border-collapse text-left max-md:block">
            <thead className="max-md:sr-only">
              <tr className="border-b border-divider">
                <th className="py-1 pr-3">{t("col.id")}</th>
                <th className="py-1 pr-3">{t("col.hosting")}</th>
                <th className="py-1 pr-3">{t("col.status")}</th>
                <th className="py-1 pr-3">{t("col.release")}</th>
                <th className="py-1 pr-3">{t("col.users")}</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-divider align-top max-md:block max-md:py-2">
                  <td data-label={t("col.id")} className={`font-medium md:font-normal ${STACKED_CELL}`}>{r.id}</td>
                  <td data-label={t("col.hosting")} className={STACKED_CELL}><div>{hostingCell(r)}</div></td>
                  <td data-label={t("col.status")} className={STACKED_CELL}><div>{statusCell(r)}</div></td>
                  <td data-label={t("col.release")} className={`whitespace-nowrap ${STACKED_CELL}`}>
                    {typeof r.release === "string" ? r.release : "-"}
                    {typeof r.release === "string" && newest != null && compareRelease(r.release, newest) < 0 && (
                      <span className="block text-sm text-danger md:whitespace-normal" data-testid={`release-behind-${r.id}`}>{t("releases.behind", { newest })}</span>
                    )}
                  </td>
                  <td data-label={t("col.users")} className={STACKED_CELL}>{r.userCount ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {rows && (
        <p className="mt-2 text-sm text-muted">
          {t(mayMove ? "hosting.noteRow" : "hosting.note")}
          {permissions.includes("config:read") && (
            <>
              {" "}
              <Link to="/config?section=hostings" className="text-primary underline">
                {t("hosting.edit")}
              </Link>
            </>
          )}
        </p>
      )}
      {rows && (
        <section aria-label={t("secrets.title")} className="mt-6">
          <h2 className="mb-1 text-lg font-medium">{t("secrets.title")}</h2>
          <p className="mb-2 text-sm text-muted">{t("secrets.intro")}</p>
          {!owner ? (
            <p className="text-muted">{t("secrets.ownerOnly")}</p>
          ) : !anyPublished(rows) ? (
            <p className="text-muted">{t("secrets.noneSent")}</p>
          ) : (
            <SecretDrift rows={secretDrift(rows)} />
          )}
        </section>
      )}
      {rows && (
        <section aria-label={t("coreKey.title")} className="mt-6">
          <h2 className="mb-1 text-lg font-medium">{t("coreKey.title")}</h2>
          <p className="mb-2 text-sm text-muted">{t("coreKey.intro")}</p>
          <ul className="text-sm">
            {rows.map((r) => {
              const k = coreKeyState(r);
              return (
                <li
                  key={r.id}
                  data-testid={`core-key-${r.id}`}
                  className={k.state === "notSet" || k.state === "shared" ? "text-danger" : k.state === "unknown" ? "text-muted" : undefined}
                  title={k.state === "shared" ? t("coreKey.sharedTip") : undefined}
                >
                  {k.state === "shared" ? t("coreKey.shared", { core: r.id, cores: k.cores.join(", ") }) : t(`coreKey.${k.state}`, { core: r.id })}
                </li>
              );
            })}
          </ul>
          {!owner && <p className="mt-1 text-sm text-muted">{t("coreKey.ownerOnly")}</p>}
        </section>
      )}
      {dialog}
    </section>
  );
}

/**
 * The portal is served under a path of a core's own origin (`<publicUrl>/<site>/`): when that core hosts other
 * sites there (its `hostedSites`, files and platform row merged, as it reads them), their pages share the
 * portal's origin, and with it the session this tab keeps. Said with the names; nothing when the core hosts no
 * other site, or when its list cannot be read.
 */
function SharedOrigin(props: { site: string }) {
  const { t } = useTranslation("overview");
  const { api, core } = usePortal();
  const coreId = core?.id;
  const [others, setOthers] = useState<{ core: string | undefined; names: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    api
      .admin<{ entry?: { effective?: unknown } }>("admin/platform-config/hostedSites")
      .then((b) => {
        const sites = b?.entry?.effective;
        const names = sites != null && typeof sites === "object" && !Array.isArray(sites) ? Object.keys(sites) : [];
        if (live) setOthers({ core: coreId, names: names.filter((n) => n.toLowerCase() !== props.site.toLowerCase()) });
      })
      .catch(() => live && setOthers({ core: coreId, names: [] }));
    return () => {
      live = false;
    };
  }, [api, coreId, props.site]);
  const names = others != null && others.core === coreId ? others.names : [];
  if (names.length === 0) return null;
  return (
    <Notice tone="warning">
      <p data-testid="shared-origin">{t("sharedOrigin.body", { count: names.length, site: props.site, core: coreId ?? "", sites: names.join(", ") })}</p>
      <p className="mt-1 text-sm">{t("sharedOrigin.fix")}</p>
    </Notice>
  );
}

function SecretDrift(props: { rows: DriftRow[] }) {
  const { t } = useTranslation("overview");
  const differs = props.rows.filter((r) => r.state === "differs");
  return (
    <>
      {differs.length > 0 ? (
        <Notice tone="danger">{t("secrets.differs", { keys: differs.map((r) => r.key).join(", ") })}</Notice>
      ) : (
        <Notice tone="success">{t("secrets.allSame")}</Notice>
      )}
      <Table<DriftRow>
        rows={props.rows}
        rowKey={(r) => r.key}
        columns={[
          { key: "key", header: t("secrets.col.key"), className: "whitespace-nowrap", render: (r) => <code>{r.key}</code> },
          {
            key: "state",
            header: t("secrets.col.state"),
            className: "whitespace-nowrap",
            render: (r) => <span className={r.state === "differs" ? "text-danger" : undefined}>{t(`secrets.state.${r.state}`)}</span>,
          },
          {
            key: "detail",
            header: t("secrets.col.detail"),
            className: "w-full",
            render: (r) => (
              <ul className="text-sm">
                {r.groups.map((g) => (
                  <li key={g.fingerprint}>
                    {r.state === "differs" ? (
                      t("secrets.group", { fingerprint: g.fingerprint, cores: g.cores.join(", ") })
                    ) : (
                      <code>{g.fingerprint}</code>
                    )}
                  </li>
                ))}
                {r.unpublished.length > 0 && r.state !== "unpublished" && <li className="text-muted">{t("secrets.notPublished", { cores: r.unpublished.join(", ") })}</li>}
              </ul>
            ),
          },
        ]}
      />
    </>
  );
}
