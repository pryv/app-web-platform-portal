import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, Table, usePortal, type Column } from "../../contract";
import { registrationMode, showValue, type EffectiveEntry as KeyEntry } from "./keys";
import { AboutButton } from "../config-effective/AboutButton";
import { useKeyDocs } from "../config-effective/keyDocs";

/**
 * A section decided by each core's configuration files, not by the platform
 * store: shown from this core's effective configuration
 * (`GET /system/admin/config/effective`, `configEffective:read`).
 */

type Row = { key: string; entry: KeyEntry };

/**
 * The account policy a core reads from its files. A core that lists the
 * sign-in policy keys in the platform store (they are edited in the sections
 * above) leaves them out here: what stays is the legacy SMS-only selector,
 * the authenticator and SMS settings, the pending second-factor sessions and
 * the password check queue. A core of an earlier release shows it all here.
 */
const ACCOUNT_POLICY = [/^auth\.password/, /^auth\.sessionMaxAge$/, /^auth\.trustedApps$/, /^services\.mfa\./, /^admin\.session\./];
// Registration while the setup is pending is a store key since the services keys (section "setup");
// the hostings hierarchy is shown here only from a core that does not list it in the store (section "hostings").
const REGISTRATION = [/^hostings\./];
/**
 * Data policy the platform store never holds, by design: the record of the
 * administrators' own acts and the proof of erasures (an administration
 * session could weaken them on every core), and what the core reads before
 * the platform store answers.
 */
const DATA_FILES = [
  /^audit\.(active|onUserDelete)$/,
  /^audit\.platformTrail\.(retentionDays|pruneOnlyExported)$/,
  /^accountErasure\.ledger\.enabled$/,
  /^integrity\.(isActive\.|algorithm$)/,
  /^storages\.contentIndexes/,
  // Where the core may call (an allow-list of private webhook receivers).
  /^webhooks\.allowedPrivateHosts/,
];
/**
 * The services settings each core keeps in its files: the mail transport and
 * its credentials, the certificates' local parts and secret, the OAuth
 * settings read before the platform store answers or by other processes, the
 * messaging's private network and retry loop, the delegation guards.
 */
const SERVICES_FILES = [
  /^services\.email\.(method|url|key|smtp\.|mergeLanguage$|defaultLang$|templatesRootDir$)/,
  /^letsEncrypt\.(atRestKey|certRenewer|tlsDir|onRotateScript|directoryUrl)$/,
  /^oauth\.(issuer|perUserIssuer|refreshTokenAbsoluteTTL|clientRevokeCheckSeconds|extensionHookTimeoutMs|grantTypesSupported|audienceBoundSessions)$/,
  /^oauth\.dpop\./,
  /^oauth\.clientMetadataDocuments\.client\.(scope|allowedAudiences)$/,
  /^cmc\.(allowedPrivateHosts|retryLoop\.|memberAccess\.(maxInFlightPerMembership|sweepIntervalMs)$)/,
  /^delegation\.active$/,
];
type Shown = "registration" | "account-policy-files" | "data-files" | "services-files";
const PATTERNS: Record<Shown, RegExp[]> = {
  registration: REGISTRATION,
  "account-policy-files": ACCOUNT_POLICY,
  "data-files": DATA_FILES,
  "services-files": SERVICES_FILES,
};

/** `exclude`: the keys this core holds in the platform store (edited in their own section, not shown here). */
export default function ShownSection(props: { section: Shown; exclude?: readonly string[] }) {
  const { t } = useTranslation("config");
  const { api, core, context } = usePortal();
  const coreId = core?.id;
  const allowed = (context?.permissions ?? []).includes("configEffective:read");
  const [result, setResult] = useState<{ core: string | undefined; keys?: Record<string, KeyEntry>; error?: string } | null>(null);
  const docs = useKeyDocs();
  const [opened, setOpened] = useState<string[]>([]);
  const [unfolded, setUnfolded] = useState(true);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    api
      .admin<{ keys?: Record<string, KeyEntry> }>("admin/config/effective")
      .then((body) => live && setResult({ core: coreId, keys: body?.keys ?? {} }))
      .catch((err: unknown) => {
        if (!live) return;
        const notHere = err instanceof ApiError && err.notHere;
        setResult({ core: coreId, error: notHere ? t("shown.notHere") : err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [api, coreId, allowed, t]);
  const current = result?.core === coreId ? result : null;

  const patterns = PATTERNS[props.section];
  const keys = current?.keys ?? {};
  // A store key that holds an object (`hostings`) leaves out its leaves too.
  const excluded = (k: string) => (props.exclude ?? []).some((x) => k === x || k.startsWith(`${x}.`));
  const rows: Row[] = Object.keys(keys)
    .filter((k) => patterns.some((p) => p.test(k)) && !excluded(k))
    .sort()
    .map((key) => ({ key, entry: keys[key] }));
  const mode = registrationMode(keys.invitationTokens);
  const permissions = context?.permissions ?? [];
  const manageTokens = (context?.capabilities ?? []).includes("invitations") && permissions.includes("invitations:read");

  const columns: Column<Row>[] = [
    {
      key: "key",
      header: t("col.key"),
      className: "whitespace-nowrap",
      render: (r) => (
        <>
          <code>{r.key}</code>
          {opened.includes(r.key) && docs?.[r.key] != null && <p className="mt-1 max-w-prose text-sm whitespace-normal text-muted">{docs[r.key]}</p>}
        </>
      ),
    },
    {
      key: "about",
      header: <span className="sr-only">{t("about.column")}</span>,
      className: "w-8",
      render: (r) => {
        const about = docs?.[r.key];
        if (about == null) return null;
        const open = opened.includes(r.key);
        return (
          <AboutButton
            label={t("about.label", { key: r.key })}
            text={about}
            open={open}
            onToggle={() => setOpened((prev) => (open ? prev.filter((x) => x !== r.key) : [...prev, r.key]))}
          />
        );
      },
    },
    { key: "value", header: t("col.value"), className: "w-full", render: (r) => (r.entry.redacted === true ? t("shown.redacted") : showValue(r.entry.value)) },
    { key: "source", header: t("col.source"), className: "whitespace-nowrap", render: (r) => r.entry.source ?? "" },
  ];

  return (
    <div className="mb-6" data-section={props.section}>
      <h2 className="mb-1 text-lg font-medium">
        <button type="button" aria-expanded={unfolded} className="hover:text-primary" onClick={() => setUnfolded(!unfolded)}>
          <span aria-hidden="true" className="inline-block w-5 text-muted">
            {unfolded ? "▾" : "▸"}
          </span>
          {t(`section.${props.section}`)}
        </button>
      </h2>
      <p className="mb-2 text-sm text-muted">{t(`sectionHint.${props.section}`)}</p>
      {unfolded && !allowed && <p className="text-muted">{t("shown.noPermission")}</p>}
      {unfolded && allowed && current == null && <p role="status">{t("loading")}</p>}
      {unfolded && current?.error != null && <p className="text-muted">{t("shown.error", { message: current.error })}</p>}
      {unfolded && current?.keys != null && (
        <>
          {props.section === "registration" && (
            <>
              <p className="mb-1" data-testid="registration-mode">
                {t(`shown.registration.${mode}`)}
              </p>
              <p className="mb-2 text-sm text-muted">{t("shown.registrationFiles")}</p>
              {manageTokens && (
                <p className="mb-2">
                  <Link to="/invitations" className="text-primary underline">
                    {t("shown.manageInvitations")}
                  </Link>
                </p>
              )}
            </>
          )}
          <Table columns={columns} rows={rows} rowKey={(r) => r.key} empty={t("shown.empty")} />
          {props.section === "data-files" && (
            <p className="mt-2 text-sm text-muted" data-testid="data-files-note">
              {t("shown.dataFiles")}
            </p>
          )}
          {props.section === "services-files" && (
            <p className="mt-2 text-sm text-muted" data-testid="services-files-note">
              {t("shown.servicesFiles")}
            </p>
          )}
          {props.section === "account-policy-files" && (
            <p className="mt-2 text-sm text-muted">
              {t("shown.policyFiles")}{" "}
              <Link to="/cli-only" className="text-primary underline">
                {t("shown.openCliOnly")}
              </Link>
            </p>
          )}
        </>
      )}
    </div>
  );
}
