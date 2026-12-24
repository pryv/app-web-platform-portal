import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { ApiError, Button, Notice, Table, formatTime, useConfirm, usePortal, useWhyNotHere, type Column, type CoreRef } from "../../contract";
import { Fingerprint } from "./SecretField";
import {
  LIFTABLE,
  SIGNING_KEYS_MAX,
  SIGNING_KEYS_PATH,
  actBody,
  actRefusal,
  behindCores,
  countdownText,
  generateState,
  keyState,
  notReading,
  parseActAnswer,
  parseSigningKeys,
  promoteState,
  publication,
  readJwks,
  retireState,
  safeText,
  type ActRefusal,
  type ActState,
  type JwksRead,
  type SigningAct,
  type SigningKeysView,
  type StoredKey,
} from "./signingKeysApi";

/** The anchor of the section (`#signing-keys`): a link to it scrolls it into view. */
export const SIGNING_KEYS_ANCHOR = "signing-keys";
/** How often the keys are read again while a core has not followed (ms): the cores' poll of the platform store. */
const POLL_MS = 15_000;
/** What is typed to confirm a forced generate (there is no key to name yet). */
export const FORCE_GENERATE_WORD = "generate";

/** Another core's own view of the row, as read on it. */
type OtherRead = { status: "ok"; view: SigningKeysView } | { status: "not-here" } | { status: "error"; error: string };

/**
 * The OpenID Connect signing keys of the platform, a section of the platform
 * configuration page: the stored keys (kid, thumbprint, which signs, which is
 * published or retiring), what each core uses and publishes (its own view of
 * the row, read on each core as the per-core tab does, and its public JWK
 * Set), and the three acts. A key is generated on the core called, never
 * typed nor shown: no private key reaches the page. Each act is confirmed and
 * offered once its wait is over (a countdown before) and, for a promote, once
 * every core whose JWK Set was read publishes the key; `force` lifts the waits
 * and the guards, behind a confirmation that says what breaks and asks for the
 * key's id to be typed. While a change of the key root is declared, every act
 * is refused unless forced: said above the keys, offered forced, and named in
 * the confirmation. The keys, the cores and the JWK Sets are read again
 * when a countdown ends, while a core has not followed, and on "Read again".
 * The owner acts (`config:security` and `oauthClients:write`); the others read.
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
  /** How often the keys are read again while a core has not followed (ms). */
  pollMs?: number;
}) {
  const { t } = useTranslation("config");
  const { api, core, cores } = usePortal();
  const notHereWhy = useWhyNotHere();
  const location = useLocation();
  const clock = props.clock ?? Date.now;
  const pollMs = props.pollMs ?? POLL_MS;
  const ids = useId();
  const [round, setRound] = useState(0);
  const coreId = core?.id ?? "";
  const key = `${coreId}:${round}`;
  const [result, setResult] = useState<{ key: string; view?: SigningKeysView; error?: string } | null>(null);
  // The outcome of the last act (or its refusal): kept across the reads that follow.
  const [message, setMessage] = useState<{ tone: "success" | "danger" | "warning"; text: ReactNode; stale?: boolean } | null>(null);
  // A refusal the core would take with `force`: the act to send again.
  const [liftable, setLiftable] = useState<{ act: SigningAct; kid: string | null; refusal: ActRefusal } | null>(null);
  // Waits the core answered (`secondsLeft`), by act and kid: the countdown follows the core's clock.
  const [answeredWaits, setAnsweredWaits] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  // The acts (by act and kid) whose forced act the administrator asked to see ("Cannot wait?").
  const [cannotWait, setCannotWait] = useState<string[]>([]);
  const focusForced = useRef<string | null>(null);
  const [dialog, confirm] = useConfirm();
  // The time the countdowns count from. It moves at each tick while a wait runs, and is set again whenever a view
  // arrives or an act is clicked: a view read after a while with no wait running (no tick) must not count from then.
  const [now, setNow] = useState(clock);
  const clockRef = useRef(clock);
  useEffect(() => {
    clockRef.current = clock;
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  // Bumped when an act ends: the focus moves to its outcome.
  const [outcomeShown, setOutcomeShown] = useState(0);
  const refresh = () => setRound((r) => r + 1);

  useEffect(() => {
    let live = true;
    api
      .admin(SIGNING_KEYS_PATH)
      .then((body) => {
        if (!live) return;
        setNow(clockRef.current());
        setResult({ key, view: parseSigningKeys(body) });
      })
      // A read that fails keeps the last view on screen, with the error above it.
      .catch((err: unknown) => live && setResult((prev) => ({ key, error: safeText(err instanceof Error ? err.message : String(err)) ?? "", ...(prev?.view != null ? { view: prev.view } : {}) })));
    return () => {
      live = false;
    };
  }, [api, key]);
  const current = result?.key === key ? result : null;
  // The last view read, kept while a newer one loads.
  const view = current?.view ?? result?.view ?? null;
  // The keys are being read (again): an act sent now would hold the last view's revision and be refused as stale.
  const reading = current == null;
  const readingId = `${ids}-reading`;

  // Each other core's own view of the row (what it uses, whether it applies it, pinned), as the per-core tab reads
  // them; the last answer of each core stays while it is read again.
  const others = useMemo(() => cores.filter((c) => c.id !== coreId && c.joined !== false), [cores, coreId]);
  const [elsewhere, setElsewhere] = useState<Record<string, OtherRead>>({});
  useEffect(() => {
    let live = true;
    for (const c of others) {
      api.adminOn(c, SIGNING_KEYS_PATH).then(
        (body) => live && setElsewhere((prev) => ({ ...prev, [c.id]: { status: "ok", view: parseSigningKeys(body) } })),
        (err: unknown) =>
          live &&
          setElsewhere((prev) => ({
            ...prev,
            [c.id]: err instanceof ApiError && err.notHere ? { status: "not-here" } : { status: "error", error: safeText(err instanceof Error ? err.message : String(err)) ?? "" },
          })),
      );
    }
    return () => {
      live = false;
    };
  }, [api, others, key]);

  // Each core's public JWK Set: the kids it publishes. Each core settles alone (one slow core holds no other back);
  // the last read of each stays while it is read again.
  const jwksRef = useRef(props.jwksOf ?? readJwks);
  useEffect(() => {
    jwksRef.current = props.jwksOf ?? readJwks;
  });
  const [jwks, setJwks] = useState<Record<string, JwksRead>>({});
  useEffect(() => {
    let live = true;
    for (const c of cores) {
      if (c.joined === false) continue;
      void jwksRef.current(c)
        .catch((err: unknown): JwksRead => ({ failed: safeText(err instanceof Error ? err.message : String(err)) ?? "" }))
        .then((read) => live && setJwks((prev) => ({ ...prev, [c.id]: read })));
    }
    return () => {
      live = false;
    };
  }, [cores, key]);

  const otherView = (id: string): SigningKeysView | null => {
    const r = elsewhere[id];
    return r != null && r.status === "ok" ? r.view : null;
  };
  const pinnedOn = (id: string) => (id === coreId ? view?.pinnedLocal === true : otherView(id)?.pinnedLocal === true);
  const earlier = view == null ? [] : notReading(view);
  const behind = view == null ? [] : behindCores(view);
  // The cores that should publish a stored key: neither pinned to their files nor of an earlier release.
  const publishers = cores.filter((c) => c.joined !== false && !pinnedOn(c.id) && !earlier.includes(c.id)).map((c) => c.id);
  const publicationOf = (kid: string) => publication(kid, publishers, jwks);

  // The countdowns move while a wait is running; when one ends, everything is read again (the cores may have followed).
  const waitSig = view == null ? "" : waitingKeys(view, answeredWaits, now).join("|");
  const waiting = waitSig !== "";
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => setNow(clock()), props.tickMs ?? 1000);
    return () => clearInterval(id);
  }, [waiting, clock, props.tickMs]);
  const lastWaits = useRef(waitSig);
  useEffect(() => {
    const ended = lastWaits.current.split("|").filter((w) => w !== "" && !waitSig.split("|").includes(w));
    lastWaits.current = waitSig;
    if (ended.length > 0) setRound((r) => r + 1);
  }, [waitSig]);
  // While a core has not loaded the current revision, or a core's JWK Set lacks a stored key: read again at each poll.
  const following = view != null && (behind.length > 0 || (view.stored ?? []).some((k) => publicationOf(k.kid).missing.length > 0));
  useEffect(() => {
    if (!following) return;
    const id = setInterval(() => setRound((r) => r + 1), pollMs);
    return () => clearInterval(id);
  }, [following, pollMs]);

  // The outcome of an act takes the focus (and stays in view): the page does not move under it.
  useEffect(() => {
    if (outcomeShown === 0) return;
    const el = outcomeRef.current;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: "nearest" });
  }, [outcomeShown]);

  // A link to the section (`#signing-keys`) brings it into view once it is drawn.
  const loaded = view != null;
  useEffect(() => {
    if (loaded && location.hash === `#${SIGNING_KEYS_ANCHOR}`) rootRef.current?.scrollIntoView?.({ block: "start" });
  }, [loaded, location.hash, location.key]);

  /** After a refusal for a revision that moved: read again, the refusal goes. */
  const readAgainAfterStale = () => {
    setLiftable(null);
    setMessage(null);
    refresh();
  };
  /** "Read again": the keys, the cores and the JWK Sets; an outcome stays, a stale refusal goes. */
  const readAgain = () => {
    if (message?.stale === true) readAgainAfterStale();
    else refresh();
  };

  /**
   * The state of an act at `at` (default: the countdowns' time): the view's, the wait the core answered when it is
   * longer, and for a promote the JWK Sets read.
   */
  function stateOf(act: SigningAct, k: StoredKey | null, at = now): ActState {
    if (view == null) return { state: "never", why: "unreadable" };
    const base = act === "generate" ? generateState(view) : act === "promote" ? promoteState(view, k as StoredKey, at) : retireState(view, k as StoredKey, at);
    const until = answeredWaits[waitKey(act, k?.kid ?? null)];
    if (until != null && until > at && (base.state === "ready" || (base.state === "wait" && base.secondsLeft * 1000 < until - at))) {
      return { state: "wait", secondsLeft: Math.ceil((until - at) / 1000) };
    }
    if (act === "promote" && k != null && base.state === "ready") {
      const p = publicationOf(k.kid);
      if (p.missing.length > 0) return { state: "unpublished", cores: p.missing };
      if (p.pending) return { state: "checking" };
    }
    return base;
  }

  /** What breaks when the act is forced at `at`: from the view, the JWK Sets read and the refusal (the confirmation of `force`). */
  function forceLines(act: SigningAct, k: StoredKey | null, refusal: ActRefusal | null, at: number): ReactNode[] {
    const lines: ReactNode[] = [];
    const kid = k?.kid ?? "";
    const refusedCores = refusal != null && "cores" in refusal ? refusal.cores : [];
    const earlierAll = uniq([...earlier, ...(refusal?.kind === "cores-behind" ? refusedCores : [])]);
    const behindAll = uniq([...behind, ...(refusal?.kind === "not-published" || refusal?.kind === "in-use" ? refusedCores : [])]);
    const s = stateOf(act, k, at);
    const answeredLeft = refusal != null && "secondsLeft" in refusal && refusal.secondsLeft != null ? refusal.secondsLeft : 0;
    const left = Math.max(s.state === "wait" ? s.secondsLeft : 0, answeredLeft);
    // During a declared change of the key root, the same force also writes the row under this core's key root.
    if (refusal?.kind === "key-root-change" || view?.keyRootChangeDeclared === true) lines.push(t("signingKeys.force.keyRootChange"));
    if (act === "generate") {
      // On an empty row, the stored row replaces the keys of the cores' own files (pinned cores keep theirs).
      if (view?.stored?.length === 0) {
        const files: string[] = [];
        const own = (view.effective ?? []).filter((e) => e.source === "files").length;
        const ownCount = Math.max(own, refusal?.kind === "files-not-adopted" ? refusal.count : 0);
        if (ownCount > 0 && view.pinnedLocal !== true) files.push(`${coreId} (${ownCount})`);
        for (const c of others) {
          const v = otherView(c.id);
          const n = v == null || v.pinnedLocal ? 0 : v.effective.filter((e) => e.source === "files").length;
          if (n > 0) files.push(`${c.id} (${n})`);
        }
        if (files.length > 0) lines.push(t("signingKeys.force.filesNotAdopted", { cores: files.join(", ") }));
      } else if (refusal?.kind === "files-not-adopted") {
        lines.push(t("signingKeys.force.filesNotAdopted", { cores: `${coreId} (${refusal.count})` }));
      }
      if (earlierAll.length > 0) lines.push(t("signingKeys.force.earlier", { cores: earlierAll.join(", ") }));
    } else if (act === "promote") {
      lines.push(t("signingKeys.force.promote", { kid }));
      if (left > 0) lines.push(t("signingKeys.force.waitPromote", { left: countdownText(left) }));
      if (behindAll.length > 0) lines.push(t("signingKeys.force.behind", { cores: behindAll.join(", ") }));
      if (earlierAll.length > 0) lines.push(t("signingKeys.force.earlier", { cores: earlierAll.join(", ") }));
      const p = publicationOf(kid);
      if (p.missing.length > 0) lines.push(t("signingKeys.force.unpublished", { kid, cores: p.missing.join(", ") }));
      if (p.unread.length > 0) lines.push(t("signingKeys.force.unread", { cores: p.unread.join(", ") }));
    } else if (view?.stored?.length === 1) {
      lines.push(t("signingKeys.force.last"));
    } else {
      lines.push(t("signingKeys.force.retire", { kid }));
      if (left > 0) lines.push(t("signingKeys.force.waitRetire", { left: countdownText(left) }));
      if (behindAll.length > 0) lines.push(t("signingKeys.force.behindRetire", { kid, cores: behindAll.join(", ") }));
    }
    lines.push(t("signingKeys.force.all"));
    lines.push(t("signingKeys.force.recorded"));
    return lines;
  }

  async function confirmAct(act: SigningAct, k: StoredKey | null, force: boolean, refusal: ActRefusal | null, at: number): Promise<boolean> {
    const first = act === "generate" && view?.stored?.length === 0;
    const kid = k?.kid ?? "";
    const unread = act === "promote" && !force ? publicationOf(kid).unread : [];
    // The last key: its retirement turns OpenID Connect off where a core has no key of its own.
    const last = act === "retire" && view?.stored?.length === 1;
    const forceName = last ? "last" : act;
    // What undoes it, said last: a retired key never comes back (it is never typed nor uploaded).
    const undo = act === "retire" ? t("signingKeys.confirm.retireUndo") : force ? t(`signingKeys.confirm.${act}Undo`) : null;
    return confirm({
      title: force ? t(`signingKeys.force.title.${forceName}`, { kid }) : t(`signingKeys.confirm.${act}Title`, { kid }),
      message: (
        <div className="text-sm" data-testid={force ? "force-dialog" : "act-dialog"}>
          {force ? (
            <>
              <p className="mb-2 font-medium">{t("signingKeys.force.intro")}</p>
              <ul className="mb-2 list-disc pl-6">
                {forceLines(act, k, refusal, at).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mb-2">{t(`signingKeys.confirm.${act}Body`, { kid })}</p>
          )}
          {unread.length > 0 && (
            <p className="mb-2" data-testid="jwks-unread">
              {t("signingKeys.confirm.unread", { cores: unread.join(", ") })}
            </p>
          )}
          {first && (
            <p className="mb-2 font-medium" data-testid="first-key">
              {t("signingKeys.firstKey")}
            </p>
          )}
          <p className={undo != null ? "mb-2 text-muted" : "text-muted"}>{t("signingKeys.confirm.stepUp")}</p>
          {undo != null && <p data-testid="act-undo">{undo}</p>}
        </div>
      ),
      confirmLabel: force ? t(`signingKeys.force.confirm.${forceName}`) : t(`signingKeys.action.${act}`),
      // A retirement cannot be undone: always the danger tone.
      ...(force || act === "retire" ? { tone: "danger" as const } : {}),
      // A forced act is confirmed by typing what it acts on: the key's id (a forced generate: the word).
      ...(force ? { typeToConfirm: act === "generate" ? FORCE_GENERATE_WORD : kid } : {}),
    });
  }

  /** Text of a refusal, in the portal's words. */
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
      case "key-root-change":
        return t("signingKeys.refused.keyRootChange");
      case "no-answer":
        return t("signingKeys.refused.noAnswer");
      default:
        return t("signingKeys.refused.other", { message: r.message });
    }
  }

  async function runAct(act: SigningAct, k: StoredKey | null, force: boolean, refusal: ActRefusal | null = null) {
    if (view == null || reading) return;
    // The confirmation and the rows count from the same time: the clock at the click.
    const at = clock();
    setNow(at);
    if (!(await confirmAct(act, k, force, refusal, at))) return;
    setMessage(null);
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
      setNow(clock());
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
      const text = refusalText(r);
      setMessage({
        tone: "danger",
        stale: r.kind === "stale",
        text: (
          <div data-testid="act-refused">
            <p>{text}</p>
            {/* The core's own words, unless the portal's text already holds them. */}
            {r.kind !== "stale" && r.message !== "" && !text.includes(r.message) && <p className="mt-1 text-sm text-muted">{t("signingKeys.refused.core", { message: r.message })}</p>}
            {r.kind === "stale" && (
              <Button variant="secondary" className="mt-2" onClick={readAgainAfterStale}>
                {t("action.reload")}
              </Button>
            )}
          </div>
        ),
      });
      // No answer: the act may have been applied; what the core holds now is read.
      if (r.kind === "no-answer") refresh();
    } finally {
      setBusy(false);
      setOutcomeShown((n) => n + 1);
    }
  }

  const mayAct = props.blocked == null;

  /** Why an act waits, as said beside its button. */
  function whyText(s: ActState): string | null {
    switch (s.state) {
      case "wait":
        return t("signingKeys.why.wait", { left: countdownText(s.secondsLeft), at: whenText(now + s.secondsLeft * 1000) });
      case "behind":
        return t("signingKeys.why.behind", { cores: s.cores.join(", ") });
      case "earlier":
        return t("signingKeys.why.earlier", { cores: s.cores.join(", ") });
      case "unpublished":
        return t("signingKeys.why.unpublished", { cores: s.cores.join(", ") });
      case "checking":
        return t("signingKeys.why.checking");
      default:
        return null;
    }
  }

  /** An act's button, with its countdown or why not, and the forced act ("... now") where the core would take it. */
  function actButton(act: SigningAct, k: StoredKey | null): ReactNode {
    const s = stateOf(act, k);
    const kid = k?.kid ?? null;
    const label = act === "generate" ? t("signingKeys.action.generate") : t(`signingKeys.action.${act}`);
    const aria = act === "generate" ? label : t(`signingKeys.action.${act}Key`, { kid: kid ?? "" });
    const reasonId = `${ids}-${act}-${kid ?? ""}`;
    if (s.state === "never") {
      if (act !== "generate" && s.why === "signs") return act === "promote" ? null : <span className="text-sm text-muted">{t("signingKeys.why.signs")}</span>;
      return <span className="text-sm text-muted">{t(`signingKeys.why.${s.why}`, { max: SIGNING_KEYS_MAX })}</span>;
    }
    // The core refused this very act with a guard `force` lifts.
    const refused = liftable != null && liftable.act === act && liftable.kid === kid ? liftable.refusal : null;
    // While a change of the key root is declared, the core refuses the normal act every time: only the forced one is offered.
    const rootChange = view?.keyRootChangeDeclared === true;
    const why = s.state === "forceOnly" ? t("signingKeys.why.last") : rootChange ? t("signingKeys.why.keyRootChange") : whyText(s);
    // The forced act is shown at once only where the normal one cannot be had (the last key, a declared change of the
    // key root) or the core just refused it; during an ordinary wait it waits behind "Cannot wait?".
    const forceable = (s.state !== "ready" && s.state !== "checking") || refused != null || rootChange;
    const forceShown = s.state === "forceOnly" || refused != null || rootChange;
    const disclosureKey = waitKey(act, kid);
    const disclosed = forceShown || cannotWait.includes(disclosureKey);
    // While the keys are read again the acts are held: the line saying so describes them too.
    const describedBy = [reading ? readingId : null, why != null ? reasonId : null].filter((x) => x != null).join(" ") || undefined;
    const forceButton = (
      <span
        // Opened from "Cannot wait?": the focus moves to the forced act that replaced it.
        ref={(el) => {
          if (el != null && focusForced.current === disclosureKey) {
            focusForced.current = null;
            el.querySelector("button")?.focus();
          }
        }}
      >
        <Button
          variant="danger-link"
          disabled={busy || reading}
          aria-label={t(`signingKeys.action.force${cap(act)}`, { kid: kid ?? "" })}
          aria-describedby={describedBy}
          onClick={() => void runAct(act, k, true, refused)}
        >
          {t(`signingKeys.action.now.${act}`)}
        </Button>
      </span>
    );
    return (
      <span className="flex flex-col items-start gap-1">
        <span className="flex flex-wrap items-center gap-2">
          {s.state !== "forceOnly" && (
            <Button
              variant="secondary"
              disabled={busy || reading || s.state !== "ready" || rootChange}
              aria-label={aria}
              aria-describedby={describedBy}
              onClick={() => void runAct(act, k, false)}
            >
              {label}
            </Button>
          )}
          {why != null && (
            <span id={reasonId} className="text-sm text-muted" data-testid={`${s.state === "wait" ? "wait" : "why"}-${act}${kid != null ? `-${kid}` : ""}`}>
              {why}
            </span>
          )}
        </span>
        {forceable &&
          (disclosed ? (
            forceButton
          ) : (
            <button
              type="button"
              className="rounded px-1 py-0.5 text-sm text-muted underline"
              aria-label={t(`signingKeys.cannotWaitAct.${act}`, { kid: kid ?? "" })}
              onClick={() => {
                focusForced.current = disclosureKey;
                setCannotWait((prev) => [...prev, disclosureKey]);
              }}
            >
              {t("signingKeys.cannotWait")}
            </button>
          ))}
      </span>
    );
  }

  /** A time of the rotation, in UTC as every time of the portal: the hour on the same day, with the date another day. */
  function whenText(ms: number): string {
    const full = formatTime(ms);
    return full.slice(0, 10) === formatTime(now).slice(0, 10) ? full.slice(11) : full;
  }
  const columns: Column<StoredKey>[] = [
    { key: "kid", header: t("signingKeys.col.kid"), render: (k) => <code className="whitespace-nowrap">{k.kid}</code> },
    { key: "thumbprint", header: t("signingKeys.col.thumbprint"), render: (k) => (k.thumbprint == null ? "-" : <code className="break-all text-sm">{k.thumbprint}</code>) },
    {
      key: "state",
      header: t("signingKeys.col.state"),
      render: (k) => {
        const s = view == null ? { state: "published" as const } : keyState(view, k);
        return (
          <span data-testid={`key-state-${k.kid}`}>
            {s.state === "retiring" ? t(s.until > now ? "signingKeys.state.retiring" : "signingKeys.state.retirable", { time: whenText(s.until) }) : t(`signingKeys.state.${s.state}`)}
            {k.createdAt != null && <span className="block text-sm text-muted">{t("signingKeys.state.created", { at: formatTime(k.createdAt) })}</span>}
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
    if (c.joined === false) return { core: c, view: null, status: "unavailable" };
    const r = elsewhere[c.id];
    if (r == null) return { core: c, view: null, status: "loading" };
    if (r.status === "ok") return { core: c, view: r.view, status: "ok" };
    if (r.status === "error") return { core: c, view: null, status: "error", error: r.error };
    return { core: c, view: null, status: "not-here" };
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
        if (r.status === "not-here") {
          // This core's view lists each core's release: one that does not read the row is an earlier release, one that
          // reads it refused the roles; a core it does not list is told apart by the core list's releases.
          const listed = view?.cores.find((x) => x.coreId === r.core.id);
          const text = listed == null ? t("signingKeys.cores.notHere", { why: notHereWhy(r.core) }) : listed.readsRow ? t("signingKeys.cores.notHereRoles") : t("signingKeys.cores.notHereRelease");
          return <span className="text-sm text-muted">{text}</span>;
        }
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
        const read = jwks[r.core.id];
        if (read == null) return <span className="text-sm text-muted">{r.core.joined === false ? "-" : t("loading")}</span>;
        if ("notRead" in read) return <span className="text-sm text-muted">{t("signingKeys.cores.jwksNotRead")}</span>;
        if ("noAnswer" in read) return <span className="text-sm text-danger">{t("signingKeys.cores.jwksNoAnswer", { seconds: 10 })}</span>;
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

  return (
    // Busy while the keys are read (again): the last view stays on screen meanwhile, its acts hold the revision it was read at.
    <div ref={rootRef} id={SIGNING_KEYS_ANCHOR} className="mb-4 scroll-mt-4 rounded border border-divider p-3" data-testid="signing-keys" aria-busy={reading}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-medium">{t("signingKeys.title")}</h3>
        <Button variant="secondary" disabled={busy} onClick={readAgain}>
          {t("signingKeys.readAgain")}
        </Button>
      </div>
      <p className="mb-2 text-sm text-muted">{t("signingKeys.intro")}</p>
      {dialog}
      {result == null && <p role="status">{t("loading")}</p>}
      {current?.error != null && <Notice tone="danger">{t("signingKeys.loadError", { message: current.error })}</Notice>}
      {/* The outcome of the last act: it takes the focus once the act ends. */}
      <div ref={outcomeRef} tabIndex={-1} className="outline-none" data-testid="act-outcome">
        {message != null && <Notice tone={message.tone}>{message.text}</Notice>}
      </div>
      {view != null && (
        <>
          {/* The last view stays on screen while the keys are read again; its acts wait for the new one. */}
          {reading && (
            <p id={readingId} role="status" className="mb-2 text-sm text-muted" data-testid="signing-keys-reading">
              {t("signingKeys.reading")}
            </p>
          )}
          <p className="mb-2 text-sm" data-testid="oidc-state">
            {t(view.oidc ? "signingKeys.oidcOn" : "signingKeys.oidcOff")}
            {view.fingerprint != null && (
              <>
                {" "}
                {t("secret.fingerprintWord")}{" "}
                <span className="whitespace-nowrap">
                  <Fingerprint fp={view.fingerprint} />.
                </span>
              </>
            )}
          </p>
          {view.storedNotOpened != null && <Notice tone="danger">{t("signingKeys.notOpened", { reason: view.storedNotOpened.detail || view.storedNotOpened.reason })}</Notice>}
          {view.keyRootChangeDeclared && (
            <Notice tone="warning">
              <p data-testid="signing-keys-key-root-change">{t("signingKeys.keyRootChange")}</p>
            </Notice>
          )}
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
const uniq = (xs: string[]) => [...new Set(xs)];
const waitKey = (act: SigningAct, kid: string | null) => `${act}:${kid ?? ""}`;

/** The waits running now (a wait of the view, or one the core answered), by act and kid. */
function waitingKeys(v: SigningKeysView, answered: Record<string, number>, now: number): string[] {
  const out = Object.entries(answered)
    .filter(([, until]) => until > now)
    .map(([k]) => k);
  for (const k of v.stored ?? []) {
    if (promoteState(v, k, now).state === "wait") out.push(waitKey("promote", k.kid));
    if (retireState(v, k, now).state === "wait") out.push(waitKey("retire", k.kid));
  }
  return uniq(out).sort();
}
