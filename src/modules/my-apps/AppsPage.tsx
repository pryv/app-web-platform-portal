import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, Notice, Table, usePortal, type Column } from "../../contract";
import { appName, createApp, getPublisher, listApps, type App, type Creation } from "./devApi";
import { creationBlock, devErrorText, formatTime, ID_CELL, isUnavailable, NS, paths, useLoad } from "./logic";
import { DeveloperGate, DevError, LevelBadge, Loading, SecretPanel } from "./parts";
import { emptyForm, formProblems, registrationFromForm } from "./registration";
import RegistrationFields from "./RegistrationFields";

/**
 * The developer's applications: the list (level, status, review state) and
 * the creation of a new one. A `client_secret_basic` application's secret is
 * answered once, at creation: it is shown in a panel held in this page's
 * state, and gone when the developer closes it or leaves.
 */
export default function AppsPage() {
  return (
    <DeveloperGate>
      <Apps />
    </DeveloperGate>
  );
}

function Apps() {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const apps = useLoad(() => listApps(api), []);
  const publisher = useLoad(() => getPublisher(api), []);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ clientId: string; secret: string } | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  if (isUnavailable(apps.error) || isUnavailable(publisher.error)) return <DevError error={apps.error ?? publisher.error} />;
  const block = creationBlock(publisher.data);
  const limits = publisher.data?.limits;
  const columns: Column<App>[] = [
    {
      key: "name",
      header: t("apps.col.name"),
      render: (a) => (
        <Link to={paths.app(a.clientId)} className="text-primary underline">
          {appName(a)}
        </Link>
      ),
    },
    { key: "clientId", header: t("apps.col.clientId"), render: (a) => <code className={ID_CELL}>{a.clientId}</code> },
    { key: "level", header: t("apps.col.level"), render: (a) => <LevelBadge level={a.validation.level} /> },
    { key: "status", header: t("apps.col.status"), render: (a) => t(`status.${a.status}`, { defaultValue: a.status }) },
    {
      key: "review",
      header: t("apps.col.review"),
      render: (a) => (a.pending != null ? <strong>{t("review.pending")}</strong> : a.reviewStands ? t("review.stands") : t("review.none")),
    },
    { key: "updatedAt", header: t("apps.col.updatedAt"), render: (a) => formatTime(a.updatedAt) },
  ];
  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("apps.title")}</h1>
      <p className="mb-3 text-muted">{t("apps.intro")}</p>
      {secret != null && (
        <SecretPanel
          clientId={secret.clientId}
          secret={secret.secret}
          onClose={() => setSecret(null)}
        />
      )}
      {created != null && <Notice tone="success">{created}</Notice>}
      {publisher.error != null && <DevError error={publisher.error} />}
      {block != null && (
        <Notice tone="warning">
          {t(block, { version: publisher.data?.terms?.version ?? "" })}{" "}
          <Link to={paths.publisher()} className="text-primary underline">
            {t("apps.blocked.open")}
          </Link>
        </Notice>
      )}
      {apps.loading && <Loading />}
      {apps.error != null && <DevError error={apps.error} />}
      {apps.data != null && (
        <>
          <Table columns={columns} rows={apps.data} rowKey={(a) => a.clientId} empty={t("apps.none")} />
          {limits != null && <p className="mt-2 text-sm text-muted">{t("apps.limits", { count: apps.data.length, max: limits.appsPerAccount, perDay: limits.creationsPerDay })}</p>}
        </>
      )}
      <div className="mt-4">
        {!creating ? (
          <Button disabled={block != null || secret != null} onClick={() => setCreating(true)}>
            {t("apps.new")}
          </Button>
        ) : (
          <CreateForm
            audienceChoices={publisher.data?.audiences ?? null}
            onCancel={() => setCreating(false)}
            onCreated={(c) => {
              setCreating(false);
              setCreated(c.app != null ? t("apps.created", { name: appName(c.app) }) : t("apps.createdUnread"));
              if (c.clientSecret != null) setSecret({ clientId: c.clientId ?? "", secret: c.clientSecret });
              apps.reload();
            }}
          />
        )}
      </div>
    </section>
  );
}

function CreateForm(props: { audienceChoices: readonly string[] | null; onCancel: () => void; onCreated: (creation: Creation) => void }) {
  const { t } = useTranslation(NS);
  const { api } = usePortal();
  const [form, setForm] = useState(emptyForm());
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = formProblems(form);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      props.onCreated(await createApp(api, registrationFromForm(form)));
    } catch (err) {
      setError(devErrorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={t("apps.form.title")} onSubmit={submit} className="rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">{t("apps.form.title")}</h2>
      <p className="mb-3 text-sm text-muted">{t("apps.form.intro")}</p>
      {error != null && <Notice tone="danger">{error}</Notice>}
      <RegistrationFields form={form} onChange={setForm} problems={problems} shown={shown} disabled={busy} audienceChoices={props.audienceChoices} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {t("apps.form.create")}
        </Button>
        <Button variant="secondary" onClick={props.onCancel} disabled={busy}>
          {t("apps.form.cancel")}
        </Button>
      </div>
    </form>
  );
}
