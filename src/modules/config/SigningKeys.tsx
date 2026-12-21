import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice, Table, useConfirm, useFanOut, usePortal, type Column, type CoreRef } from "../../contract";
import { Fingerprint } from "./SecretField";
import {
  LIFTABLE,
  SIGNING_KEYS_MAX,
  SIGNING_KEYS_PATH,
  actBody,
  actRefusal,
  countdownText,
  generateState,
  keyState,
  parseActAnswer,
  parseSigningKeys,
  promoteState,
  readJwks,
  retireState,
  type ActRefusal,
  type ActState,
  type JwksRead,
  type SigningAct,
  type SigningKeysView,
  type StoredKey,
} from "./signingKeysApi";

/**
 * The OpenID Connect signing keys of the platform, a section of the platform
 * configuration page: the stored keys (kid, thumbprint, which signs, which is
 * published or retiring), what each core uses and publishes (its own view of
 * the row, read on each core as the per-core tab does, and its public JWK
 * Set), and the three acts. A key is generated on the core called, never
 * typed nor shown: no private key reaches the page. Each act is confirmed and
 * offered once its wait is over (a countdown before); `force` lifts the waits
 * and the release guards, behind a confirmation that says what breaks. The
 * owner acts (`config:security` and `oauthClients:write`); the others read.
 */
export default function SigningKeys(props: {
  /** Why this administrator cannot act on the key here (read only, locked, pinned, a permission), or null. */
  blocked: string | null;
  /** After an act: the page reads its list again (the row's fingerprint and revision). */
  onChanged?: () => void;
  /** Reads a core's public JWK Set (tests); default: `<core>/oauth2/jwks`. */
  jwksOf?: (core: CoreRef) => Promise<JwksRead>;
  /** The clock (tests). */
  clock?: () => number;
  /** How often the countdowns move (ms). */
  tickMs?: number;
}) {
  const { t } = useTranslation("config");
  const { api, core, cores } = usePortal();
  const clock = props.clock ?? Date.now;
  const jwksOf = props.jwksOf ?? readJwks;
  const [round, setRound] = useState(0);
  const coreId = core?.id ?? "";
  const key = `${coreId}:${round}`;
  const [result, setResult] = useState<{ key: string; view?: SigningKeysView; error?: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger" | "warning"; text: ReactNode } | null>(null);
  // A refusal the core would take with `force`: the act to send again.
  const [liftable, setLiftable] = useState<{ act: SigningAct; kid: string | null; refusal: ActRefusal } | null>(null);
  // Waits the core answered (`secondsLeft`), by act and kid: the countdown follows the core's clock.
  const [answeredWaits, setAnsweredWaits] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [dialog, confirm] = useConfirm();
  const [now, setNow] = useState(clock);

  useEffect(() => {
    let live = true;
    api
      .admin(SIGNING_KEYS_PATH)
      .then((body) => live && setResult({ key, view: parseSigningKeys(body) }))
      .catch((err: unknown) => live && setResult({ key, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      live = false;
    };
  }, [api, key]);
  const current = result?.key === key ? result : null;
  // The last view read, kept while a newer one loads.
  const view = current?.view ?? result?.view ?? null;

  // Each other core's own view of the row (what it uses, whether it applies it, pinned), as the per-core tab reads them.
  const others = useMemo(() => cores.filter((c) => c.id !== coreId && c.joined !== false).map((c) => c.id), [cores, coreId]);
  const { results: elsewhere } = useFanOut((c) => api.adminOn(c, SIGNING_KEYS_PATH).then(parseSigningKeys), [round], others);

  // Each core's public JWK Set: the kids it publishes.
  const [jwks, setJwks] = useState<{ key: string; byCore: Record<string, JwksRead> } | null>(null);
  useEffect(() => {
    let live = true;
    const listed = cores.filter((c) => c.joined !== false);
    void Promise.all(listed.map(async (c) => [c.id, await jwksOf(c)] as const)).then((pairs) => live && setJwks({ key, byCore: Object.fromEntries(pairs) }));
    return () => {
      live = false;
    };
    // `jwksOf` is a prop the page passes once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cores, key]);

  // The countdowns move while a wait is running.
  const waiting = view != null && waitsRunning(view, answeredWaits, now);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => setNow(clock()), props.tickMs ?? 1000);
    return () => clearInterval(id);
  }, [waiting, clock, props.tickMs]);

  const reload = () => {
    setLiftable(null);
    setRound((r) => r + 1);
  };

  /** The state of an act now: the view's, or the wait the core answered when it is longer. */
  function stateOf(act: SigningAct, k: StoredKey | null): ActState {
    if (view == null) return { state: "never", why: "unreadable" };
    const base = act === "generate" ? generateState(view) : act === "promote" ? promoteState(view, k as StoredKey, now) : retireState(view, k as StoredKey, now);
    const until = answeredWaits[waitKey(act, k?.kid ?? null)];
    if (until != null && until > now && (base.state === "ready" || (base.state === "wait" && base.secondsLeft * 1000 < until - now))) {
      return { state: "wait", secondsLeft: Math.ceil((until - now) / 1000) };
    }
    return base;
  }

  /** What breaks when the act is forced now (the confirmation of `force`). */
  function forceLines(act: SigningAct, k: StoredKey | null, refusal: ActRefusal | null): ReactNode[] {
    const lines: ReactNode[] = [];
    const behind = refusal != null && "cores" in refusal ? refusal.cores : [];
    if (act === "generate") {
      if (refusal?.kind === "files-not-adopted") lines.push(t("signingKeys.force.filesNotAdopted", { count: refusal.count }));
      const earlier = view?.cores.filter((c) => !c.readsRow).map((c) => c.coreId) ?? [];
      if (earlier.length > 0 || refusal?.kind === "cores-behind") lines.push(t("signingKeys.force.earlier", { cores: (earlier.length > 0 ? earlier : behind).join(", ") }));
    } else if (act === "promote") {
      lines.push(t("signingKeys.force.promote", { kid: k?.kid ?? "" }));
      if (behind.length > 0) lines.push(t("signingKeys.force.behind", { cores: behind.join(", ") }));
    } else if (view?.stored?.length === 1) {
      lines.push(t("signingKeys.force.last"));
    } else {
      lines.push(t("signingKeys.force.retire", { kid: k?.kid ?? "" }));
      if (behind.length > 0) lines.push(t("signingKeys.force.behindRetire", { cores: behind.join(", ") }));
    }
    lines.push(t("signingKeys.force.recorded"));
    return lines;
  }

  async function confirmAct(act: SigningAct, k: StoredKey | null, force: boolean, refusal: ActRefusal | null): Promise<boolean> {
    const first = act === "generate" && view?.stored?.length === 0;
    return confirm({
      title: force ? t(`signingKeys.force.title.${act}`, { kid: k?.kid ?? "" }) : t(`signingKeys.confirm.${act}Title`, { kid: k?.kid ?? "" }),
      message: (
        <div className="text-sm" data-testid={force ? "force-dialog" : "act-dialog"}>
          {force ? (
            <>
              <p className="mb-2 font-medium">{t("signingKeys.force.intro")}</p>
              <ul className="mb-2 list-disc pl-6">
                {forceLines(act, k, refusal).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mb-2">{t(`signingKeys.confirm.${act}Body`, { kid: k?.kid ?? "" })}</p>
          )}
          {first && (
            <p className="mb-2 font-medium" data-testid="first-key">
              {t("signingKeys.firstKey")}
            </p>
          )}
          <p className="text-muted">{t("signingKeys.confirm.stepUp")}</p>
        </div>
      ),
      confirmLabel: force ? t("signingKeys.force.confirm") : t(`signingKeys.action.${act}`),
      ...(force || (act === "retire" && view?.stored?.length === 1) ? { tone: "danger" as const } : {}),
    });
  }

  /** Text of a refusal, the core's words beside the portal's. */
  function refusalText(r: ActRefusal): string {
    switch (r.kind) {
      case "not-published":
        return r.secondsLeft > 0 ? t("signingKeys.refused.notPublishedWait", { kid: r.kid, left: countdownText(r.secondsLeft) }) : t("signingKeys.refused.notPublishedCores", { kid: r.kid, cores: r.cores.join(", ") });
      case "in-use":
        if (r.last) return t("signingKeys.refused.last", { kid: r.kid });
        return r.secondsLeft != null && r.secondsLeft > 0 ? t("signingKeys.refused.inUseWait", { kid: r.kid, left: countdownText(r.secondsLeft) }) : t("signingKeys.refused.inUseCores", { kid: r.kid, cores: r.cores.join(", ") });
      case "cores-behind":
        return t("signingKeys.refused.coresBehind", { cores: r.cores.join(", ") });
      case "files-not-adopted":
        return t("signingKeys.refused.filesNotAdopted", { count: r.count });
      case "full":
        return t("signingKeys.refused.full", { max: r.max });
      case "unreadable":
        return t("signingKeys.refused.unreadable", { message: r.message });
      case "stale":
        return t("signingKeys.refused.stale");
      case "step-up":
        return t("signingKeys.refused.stepUp");
      default:
        return t("signingKeys.refused.other", { message: r.message });
    }
  }

  async function runAct(act: SigningAct, k: StoredKey | null, force: boolean, refusal: ActRefusal | null = null) {
    if (view == null) return;
    setMessage(null);
    if (!(await confirmAct(act, k, force, refusal))) return;
    setBusy(true);
    setLiftable(null);
    try {
      const answer = parseActAnswer(
        await api.admin(`${SIGNING_KEYS_PATH}/${act}`, { method: "POST", headers: { "content-type": "application/json" }, body: actBody(act, k?.kid ?? null, view.rev, force) }),
      );
      setMessage({
        tone: "success",
        text: (
          <div data-testid="act-done">
            <p>{t(`signingKeys.done.${act}`, { kid: answer.kid ?? k?.kid ?? "" })}</p>
            {answer.overridden.length > 0 && <p className="mt-1 text-sm">{t("signingKeys.done.overridden", { guards: answer.overridden.map((g) => t(`signingKeys.guard.${g}`, { defaultValue: g })).join(", ") })}</p>}
            {answer.warnings.map((w, i) => (
              <p key={i} className="mt-1 text-sm" data-testid="act-warning">
                {t("warnings.line", { warning: w })}
              </p>
            ))}
          </div>
        ),
      });
      setAnsweredWaits({});
      setResult({ key: `${coreId}:${round + 1}`, view: answer.view });
      setRound((r) => r + 1);
      props.onChanged?.();
    } catch (err) {
      const r = actRefusal(err);
      const left = "secondsLeft" in r && r.secondsLeft != null && r.secondsLeft > 0 ? r.secondsLeft : null;
      if (left != null) {
        const until = clock() + left * 1000;
        setNow(clock());
        setAnsweredWaits((prev) => ({ ...prev, [waitKey(act, k?.kid ?? null)]: until }));
      }
      if (LIFTABLE.includes(r.kind) && !force) setLiftable({ act, kid: k?.kid ?? null, refusal: r });
      setMessage({
        tone: "danger",
        text: (
          <div data-testid="act-refused">
            <p>{refusalText(r)}</p>
            {r.kind !== "stale" && r.message !== "" && <p className="mt-1 text-sm text-muted">{t("signingKeys.refused.core", { message: r.message })}</p>}
            {r.kind === "stale" && (
              <Button variant="secondary" className="mt-2" onClick={reload}>
                {t("action.reload")}
              </Button>
            )}
          </div>
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  const mayAct = props.blocked == null;

  /** An act's button, with its countdown or why not, and "Force" where the core would take it forced. */
  function actButton(act: SigningAct, k: StoredKey | null): ReactNode {
    const s = stateOf(act, k);
    const label = act === "generate" ? t("signingKeys.action.generate") : t(`signingKeys.action.${act}`);
    const aria = act === "generate" ? label : t(`signingKeys.action.${act}Key`, { kid: k?.kid ?? "" });
    if (s.state === "never") {
      if (act !== "generate" && s.why === "signs") return act === "promote" ? null : <span className="text-sm text-muted">{t("signingKeys.why.signs")}</span>;
      return <span className="text-sm text-muted">{t(`signingKeys.why.${s.why}`, { max: SIGNING_KEYS_MAX })}</span>;
    }
    // The core refused this very act with a guard `force` lifts.
    const refused = liftable != null && liftable.act === act && liftable.kid === (k?.kid ?? null) ? liftable.refusal : null;
    const forceButton = (
      <Button variant="danger" disabled={busy} aria-label={t(`signingKeys.action.force${cap(act)}`, { kid: k?.kid ?? "" })} onClick={() => void runAct(act, k, true, refused)}>
        {t("signingKeys.action.force")}
      </Button>
    );
    return (
      <span className="flex flex-wrap items-center gap-2">
        {s.state === "forceOnly" ? (
          <span className="text-sm text-muted">{t("signingKeys.why.last")}</span>
        ) : (
          <Button variant="secondary" disabled={busy || s.state !== "ready"} aria-label={aria} onClick={() => void runAct(act, k, false)}>
            {label}
          </Button>
        )}
        {s.state === "wait" && (
          <span className="text-sm text-muted" data-testid={`wait-${act}${k != null ? `-${k.kid}` : ""}`}>
            {t("signingKeys.why.wait", { left: countdownText(s.secondsLeft) })}
          </span>
        )}
        {s.state === "behind" && <span className="text-sm text-muted">{t("signingKeys.why.behind", { cores: s.cores.join(", ") })}</span>}
        {(s.state !== "ready" || refused != null) && forceButton}
      </span>
    );
  }

  const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const columns: Column<StoredKey>[] = [
    { key: "kid", header: t("signingKeys.col.kid"), render: (k) => <code className="break-all">{k.kid}</code> },
    { key: "thumbprint", header: t("signingKeys.col.thumbprint"), render: (k) => (k.thumbprint == null ? "-" : <code className="break-all text-sm">{k.thumbprint}</code>) },
    {
      key: "state",
      header: t("signingKeys.col.state"),
      render: (k) => {
        const s = view == null ? { state: "published" as const } : keyState(view, k);
        return (
          <span data-testid={`key-state-${k.kid}`}>
            {s.state === "retiring" ? t("signingKeys.state.retiring", { time: timeOf(s.until) }) : t(`signingKeys.state.${s.state}`)}
            {k.createdAt != null && <span className="block text-sm text-muted">{t("signingKeys.state.created", { at: new Date(k.createdAt).toLocaleString() })}</span>}
          </span>
        );
      },
    },
    {
      key: "actions",
      header: t("col.actions"),
      render: (k) =>
        mayAct ? (
          <span className="flex flex-col gap-2">
            {actButton("promote", k)}
            {actButton("retire", k)}
          </span>
        ) : null,
    },
  ];

  /** One core: what it uses, what it publishes, why it differs. */
  type CoreRow = { core: CoreRef; view: SigningKeysView | null; status: "here" | "ok" | "loading" | "not-here" | "unavailable" | "error"; error?: string };
  const coreRows: CoreRow[] = cores.map((c) => {
    if (c.id === coreId) return { core: c, view, status: "here" };
    const r = elsewhere.find((x) => x.core.id === c.id);
    if (c.joined === false) return { core: c, view: null, status: "unavailable" };
    if (r == null || r.status === "loading") return { core: c, view: null, status: "loading" };
    if (r.status === "ok") return { core: c, view: r.data, status: "ok" };
    if (r.status === "error") return { core: c, view: null, status: "error", error: r.error.message };
    return { core: c, view: null, status: r.status };
  });
  const storedKids = new Set((view?.stored ?? []).map((k) => k.kid));
  const coreColumns: Column<CoreRow>[] = [
    { key: "core", header: t("signingKeys.cores.core"), render: (r) => <>{r.core.id}{r.core.id === coreId && <span className="block text-sm text-muted">{t("signingKeys.cores.thisCore")}</span>}</> },
    {
      key: "release",
      header: t("signingKeys.cores.release"),
      render: (r) => {
        const ready = view?.cores.find((x) => x.coreId === r.core.id);
        if (ready == null) return <span className="text-sm text-muted">{t("signingKeys.cores.notListed")}</span>;
        return (
          <span className="text-sm">
            {ready.release ?? "-"}
            {!ready.readsRow && <span className="block text-danger">{t("signingKeys.cores.notReading")}</span>}
            {ready.behind && <span className="block text-danger">{t("signingKeys.cores.behind", { rev: ready.rev ?? "-" })}</span>}
          </span>
        );
      },
    },
    {
      key: "uses",
      header: t("signingKeys.cores.uses"),
      render: (r) => {
        if (r.status === "loading") return <span className="text-sm text-muted">{t("loading")}</span>;
        if (r.status === "unavailable") return <span className="text-sm text-muted">{t("cores.notJoined", { core: r.core.id })}</span>;
        if (r.status === "not-here") return <span className="text-sm text-muted">{t("signingKeys.cores.notHere")}</span>;
        if (r.status === "error" || r.view == null) return <span className="text-sm text-danger">{t("signingKeys.cores.error", { message: r.error ?? "" })}</span>;
        const v = r.view;
        return (
          <span className="block text-sm" data-testid={`core-uses-${r.core.id}`}>
            {v.effective.length === 0 ? t("signingKeys.cores.none") : v.effective.map((k) => `${k.kid}${k.signing ? ` (${t("signingKeys.state.signs")})` : ""}`).join(", ")}
            {v.effective.length > 0 && <span className="block text-muted">{t(v.effective[0].source === "store" ? "signingKeys.cores.fromStore" : "signingKeys.cores.fromFiles")}</span>}
            {v.pinnedLocal && <span className="block text-danger">{t("signingKeys.cores.pinned")}</span>}
            {!v.pinnedLocal && v.notApplied != null && <span className="block text-danger">{t("signingKeys.cores.notApplied", { reason: v.notApplied })}</span>}
            {v.effectiveProblem != null && <span className="block text-danger">{t("signingKeys.cores.problem", { problem: v.effectiveProblem })}</span>}
          </span>
        );
      },
    },
    {
      key: "publishes",
      header: t("signingKeys.cores.publishes"),
      render: (r) => {
        const read = jwks?.key === key ? jwks.byCore[r.core.id] : undefined;
        if (read == null) return <span className="text-sm text-muted">{r.core.joined === false ? "-" : t("loading")}</span>;
        if ("notRead" in read) return <span className="text-sm text-muted">{t("signingKeys.cores.jwksNotRead")}</span>;
        if ("failed" in read) return <span className="text-sm text-danger">{t("signingKeys.cores.jwksFailed", { reason: read.failed })}</span>;
        if ("none" in read) return <span className="text-sm" data-testid={`core-jwks-${r.core.id}`}>{t("signingKeys.cores.jwksNone")}</span>;
        const missing = [...storedKids].filter((kid) => !read.kids.includes(kid));
        return (
          <span className="block text-sm" data-testid={`core-jwks-${r.core.id}`}>
            {read.kids.length === 0 ? t("signingKeys.cores.none") : read.kids.join(", ")}
            {missing.length > 0 && <span className="block text-danger">{t("signingKeys.cores.missing", { kids: missing.join(", ") })}</span>}
          </span>
        );
      },
    },
  ];

  const pinnedCores = coreRows.filter((r) => r.view?.pinnedLocal === true).map((r) => r.core.id);
  const behind = view?.cores.filter((c) => c.behind).map((c) => c.coreId) ?? [];
  const earlier = view?.cores.filter((c) => !c.readsRow).map((c) => c.coreId) ?? [];

  return (
    <div id="signing-keys" className="mb-4 rounded border border-divider p-3" data-testid="signing-keys">
      <h3 className="mb-1 text-base font-medium">{t("signingKeys.title")}</h3>
      <p className="mb-2 text-sm text-muted">{t("signingKeys.intro")}</p>
      {dialog}
      {current == null && result == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{t("signingKeys.loadError", { message: current.error })}</Notice>}
      {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      {view != null && (
        <>
          <p className="mb-2 text-sm" data-testid="oidc-state">
            {t(view.oidc ? "signingKeys.oidcOn" : "signingKeys.oidcOff")}
            {view.fingerprint != null && (
              <>
                {" "}
                {t("secret.fingerprintWord")} <Fingerprint fp={view.fingerprint} />.
              </>
            )}
          </p>
          {view.storedNotOpened != null && <Notice tone="danger">{t("signingKeys.notOpened", { reason: view.storedNotOpened.detail || view.storedNotOpened.reason })}</Notice>}
          {(pinnedCores.length > 0 || behind.length > 0 || earlier.length > 0) && (
            <Notice tone="warning">
              <div data-testid="cores-summary">
                {pinnedCores.length > 0 && <p>{t("signingKeys.summary.pinned", { cores: pinnedCores.join(", ") })}</p>}
                {behind.length > 0 && <p>{t("signingKeys.summary.behind", { cores: behind.join(", ") })}</p>}
                {earlier.length > 0 && <p>{t("signingKeys.summary.earlier", { cores: earlier.join(", ") })}</p>}
              </div>
            </Notice>
          )}
          {view.stored != null && (
            <>
              <Table columns={columns} rows={view.stored} rowKey={(k) => k.kid} empty={t("signingKeys.empty")} />
              <p className="mt-1 mb-2 text-sm text-muted">{t("signingKeys.waits", { publish: countdownText(view.waits.publishSeconds), retire: countdownText(view.waits.retireSeconds) })}</p>
            </>
          )}
          {mayAct ? (
            <div className="mb-3">
              {actButton("generate", null)}
              {view.stored?.length === 0 && <p className="mt-1 text-sm">{t("signingKeys.firstKey")}</p>}
            </div>
          ) : (
            <p className="mb-3 text-sm text-muted" data-testid="signing-keys-read-only">
              {props.blocked}
            </p>
          )}
          <h4 className="mb-1 text-sm font-medium">{t("signingKeys.cores.title")}</h4>
          <p className="mb-1 text-sm text-muted">{t("signingKeys.cores.intro")}</p>
          <Table columns={coreColumns} rows={coreRows} rowKey={(r) => r.core.id} empty="-" />
        </>
      )}
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const waitKey = (act: SigningAct, kid: string | null) => `${act}:${kid ?? ""}`;

/** Whether a countdown is running (a wait of the view, or one the core answered). */
function waitsRunning(v: SigningKeysView, answered: Record<string, number>, now: number): boolean {
  if (Object.values(answered).some((until) => until > now)) return true;
  for (const k of v.stored ?? []) {
    const p = promoteState(v, k, now);
    const r = retireState(v, k, now);
    if (p.state === "wait" || r.state === "wait") return true;
  }
  return false;
}
