import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, FormField, Notice, Table, TextInput, usePortal, type Column } from "../../contract";
import { EVENT_TYPES, getPublisher, isGenuineNotice, requestPublisher, SPACE_STREAM_ID, streamEvents, type DevEvent, type EventWindow, type PublisherAnswer } from "../my-apps/devApi";
import { devErrorText, formatTime, isUnavailable, NS as DEV, useLoad } from "../my-apps/logic";
import { DeveloperGate, DevError, Loading, WindowFull } from "../my-apps/parts";

/**
 * The account as a publisher: its validation by the platform's reviewers,
 * the developer terms it accepted, the policy and limits in force, and the
 * request for a validation (with the name it asks to be shown under, and the
 * current terms version). The reviewers' decisions come from the publisher
 * row (`oauthPublisher.get`); the decision notices the core wrote in the
 * account are listed only when genuine (`createdBy` and `modifiedBy` both
 * `system`).
 */

const NS = "publisher";

export default function PublisherPage() {
  return (
    <DeveloperGate>
      <Publisher />
    </DeveloperGate>
  );
}

function Publisher() {
  const { t } = useTranslation(NS);
  const { api, publisher } = usePortal();
  const loaded = useLoad(() => getPublisher(api), []);
  const notices = useLoad(() => streamEvents(api, SPACE_STREAM_ID, EVENT_TYPES.publisherDecision), []);
  const [done, setDone] = useState<string | null>(null);

  if (loaded.loading) return <Loading />;
  if (loaded.error != null) {
    return (
      <section>
        <h1 className="mb-2 text-2xl font-medium">{t("title")}</h1>
        <DevError error={loaded.error} />
      </section>
    );
  }
  const answer = loaded.data as PublisherAnswer;
  const p = answer.publisher;
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-3 text-muted">{t("intro")}</p>
      {publisher?.acting == null && (
        <p className="mb-3 text-sm text-muted" data-testid="delegate-hint">
          {t("delegateHint")}
        </p>
      )}
      {done != null && <Notice tone="success">{done}</Notice>}
      <dl className="mb-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">{t("status.label")}</dt>
        <dd data-testid="publisher-status">{t(`status.${p.status}`)}</dd>
        <dt className="font-medium">{t("name")}</dt>
        <dd>{p.displayName ?? "-"}</dd>
        <dt className="font-medium">{t("regions")}</dt>
        <dd>{p.regions?.length ? p.regions.join(", ") : t("regionsEvery")}</dd>
        <dt className="font-medium">{t("agreement")}</dt>
        <dd>{p.agreement != null ? t("agreementValue", { version: p.agreement.version, when: formatTime(p.agreement.acceptedAt) }) : t("agreementNone")}</dd>
      </dl>
      <p className="mb-1 text-sm text-muted">
        {/* Acting for another account: its applications, named, never "your". */}
        {publisher?.acting != null ? t(`status.hintFor.${p.status}`, { account: publisher.username }) : t(`status.hint.${p.status}`)}
      </p>

      <h2 className="mb-2 mt-4 text-lg font-medium">{t("policy.title")}</h2>
      <p className="mb-1">{t(`policy.who.${answer.policy.whoMayRegister}`, { defaultValue: answer.policy.whoMayRegister })}</p>
      <p className="mb-3 text-sm text-muted">{t("policy.limits", { apps: answer.limits.appsPerAccount, perDay: answer.limits.creationsPerDay })}</p>

      <RequestForm
        key={`${p.status}:${p.agreement?.version ?? ""}:${p.displayName ?? ""}`}
        answer={answer}
        onDone={(text) => {
          setDone(text);
          loaded.reload();
          notices.reload();
        }}
      />

      <Decisions decisions={p.decisions} />
      <Notices loading={notices.loading} error={isUnavailable(notices.error) ? null : notices.error} window={notices.data ?? null} />
    </section>
  );
}

function RequestForm(props: { answer: PublisherAnswer; onDone: (text: string) => void }) {
  const { t } = useTranslation(NS);
  const dev = useTranslation(DEV);
  const { api, publisher } = usePortal();
  const acting = publisher?.acting != null ? { account: publisher.username, delegate: publisher.acting.delegateUsername } : null;
  const { publisher: p, terms } = props.answer;
  const validated = p.status === "validated";
  const acceptedCurrent = terms == null || p.agreement?.version === terms.version;
  const [name, setName] = useState(p.displayName ?? "");
  const [accept, setAccept] = useState(acceptedCurrent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (p.status === "suspended") return <Notice tone="warning">{t("request.suspended")}</Notice>;
  // Nothing to ask: validated, with the current terms accepted.
  if (validated && acceptedCurrent) return <p className="mb-3">{t("request.nothing")}</p>;
  const trimmed = name.trim();
  const nameProblem = trimmed.length > 128 ? t("request.nameTooLong") : null;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (nameProblem != null || (terms != null && !accept)) return;
    setBusy(true);
    setError(null);
    try {
      const params: { displayName?: string; termsVersion?: string } = {};
      if (!validated && trimmed !== "" && trimmed !== p.displayName) params.displayName = trimmed;
      if (terms != null) params.termsVersion = terms.version;
      await requestPublisher(api, params);
      props.onDone(t(validated ? "request.doneTerms" : "request.done"));
    } catch (err) {
      setError(devErrorText(dev.t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={t("request.title")} onSubmit={submit} className="mb-4 rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t(validated ? "request.titleTerms" : "request.title")}</h2>
      <p className="mb-3 text-sm text-muted">{t(validated ? "request.introTerms" : "request.intro")}</p>
      {acting != null && (
        <p className="mb-3 font-medium" data-testid="acting-request">
          {t(validated ? "request.actingTerms" : "request.acting", acting)}
        </p>
      )}
      {error != null && <Notice tone="danger">{error}</Notice>}
      {!validated && (
        <FormField label={t("request.name")} hint={t("request.nameHint")} error={nameProblem ?? undefined}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" disabled={busy} />
        </FormField>
      )}
      {terms != null && (
        <div className="mb-3">
          <p className="mb-1">
            {t("request.terms", { version: terms.version })}{" "}
            {terms.url != null ? (
              <a href={terms.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                {t("request.readTerms")}
              </a>
            ) : (
              <span className="text-muted">{t("request.noTermsLink")}</span>
            )}
          </p>
          {acting != null && (
            <p className="mb-1 text-sm" data-testid="acting-terms">
              {t("request.acceptActing", acting)}
            </p>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} disabled={busy} />
            <span>{t("request.accept", { version: terms.version })}</span>
          </label>
        </div>
      )}
      <Button type="submit" disabled={busy || nameProblem != null || (terms != null && !accept)}>
        {t(validated ? "request.submitTerms" : "request.submit")}
      </Button>
    </form>
  );
}

function Decisions(props: { decisions: PublisherAnswer["publisher"]["decisions"] }) {
  const { t } = useTranslation(NS);
  const { publisher } = usePortal();
  const request = publisher?.acting != null ? t("decisions.accountRequest", { account: publisher.username }) : t("decisions.yourRequest");
  const rows = [...props.decisions].reverse().map((d, i) => ({ ...d, key: String(i) }));
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "at", header: t("decisions.at"), render: (d) => formatTime(d.at) },
    { key: "change", header: t("decisions.change"), render: (d) => `${t(`status.${d.from}`, { defaultValue: d.from })} -> ${t(`status.${d.to}`, { defaultValue: d.to })}` },
    { key: "reason", header: t("decisions.reason"), render: (d) => (d.reason === "request" ? request : d.reason) },
  ];
  return (
    <>
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("decisions.title")}</h2>
      <Table columns={columns} rows={rows} rowKey={(d) => d.key} empty={t("decisions.empty")} />
    </>
  );
}

/**
 * The decision notices of the account: genuine ones only. The core writes
 * them on the developer space stream: events of this type on an app stream
 * below it (where team members write) are look-alikes, counted with the
 * others left out.
 */
function Notices(props: { loading: boolean; error: unknown; window: EventWindow | null }) {
  const { t } = useTranslation(NS);
  const events: DevEvent[] = props.window?.events ?? [];
  const genuine = events.filter(isGenuineNotice);
  const ignored = events.length - genuine.length + (props.window?.others ?? 0);
  return (
    <>
      <h2 className="mb-2 mt-4 text-lg font-medium">{t("notices.title")}</h2>
      {props.loading && <Loading />}
      {props.error != null && <DevError error={props.error} />}
      {!props.loading && genuine.length === 0 && <p className="text-muted">{t("notices.none")}</p>}
      <ul className="space-y-1">
        {genuine.map((e) => {
          const c = (e.content ?? {}) as { status?: unknown; reason?: unknown };
          return (
            <li key={e.id} data-testid="publisher-notice">
              <span className="text-muted">{formatTime(e.time * 1000)}</span>{" "}
              {t("notices.item", { status: t(`status.${String(c.status)}`, { defaultValue: String(c.status) }) })}
              {typeof c.reason === "string" && c.reason !== "" && <span>: {c.reason}</span>}
            </li>
          );
        })}
      </ul>
      <WindowFull full={props.window?.full === true} />
      {ignored > 0 && <p className="mt-2 text-sm text-muted">{t("notices.ignored", { count: ignored })}</p>}
    </>
  );
}
