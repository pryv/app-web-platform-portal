import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal, TextInput } from "../../contract";
import { headersOf, MAX_HEADERS, type HeaderRow } from "./api";

/** Password managers' opt-outs on every field: this is not a sign-in, nothing typed here is to be saved or filled in. */
const NOT_A_LOGIN = { "data-1p-ignore": "true", "data-lpignore": "true", "data-bwignore": "true", "data-form-type": "other" } as const;

/**
 * Set or replace the OTLP headers (the telemetry backend's credential): the
 * whole map, typed in name and password-value rows, never prefilled (the core
 * answers neither names nor values), sent once on Save, dropped when the
 * dialog closes (mounted while open only, its state goes with it). The core
 * binds them to the stored endpoint.
 */
export default function HeadersDialog(props: {
  /** The endpoint this core sends to (as the core shows it), or null. */
  endpoint: string | null;
  /** Headers are stored: the new map replaces them. */
  replacing: boolean;
  /** The write: null when done (the dialog closes), else why it was refused (the rows stay). */
  onSubmit: (headers: Record<string, string>) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation("observability");
  const fields = useId();
  const [rows, setRows] = useState<HeaderRow[]>([{ name: "", value: "" }]);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const set = (i: number, patch: Partial<HeaderRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const title = t(props.replacing ? "headersDialog.replaceTitle" : "headersDialog.setTitle");
  // Not closed while the write is on its way: its answer belongs to this dialog.
  const close = () => {
    if (!sending) props.onClose();
  };

  async function submit() {
    const v = headersOf(rows);
    if ("error" in v) {
      setError(t(v.error, { row: v.row ?? 0, max: MAX_HEADERS }));
      return;
    }
    setSending(true);
    setError(null);
    try {
      const refused = await props.onSubmit(v.headers);
      if (refused != null) setError(refused);
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal wide open title={title} onClose={close}>
      <form
        aria-label={title}
        autoComplete="off"
        {...NOT_A_LOGIN}
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <p className="mb-2 text-sm text-muted">{t(props.replacing ? "headersDialog.replaceIntro" : "headersDialog.setIntro")}</p>
        <p className="mb-2 text-sm">{props.endpoint != null ? t("headersDialog.bound", { endpoint: props.endpoint }) : t("headersDialog.noEndpoint")}</p>
        <div id={fields}>
          {rows.map((r, i) => (
            <span key={i} className="mb-1 flex gap-2" data-testid="header-row">
              <TextInput
                aria-label={t("headersDialog.name", { n: i + 1 })}
                name={`otlp-header-${i + 1}`}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={r.name}
                onChange={(ev) => set(i, { name: ev.target.value })}
                {...NOT_A_LOGIN}
              />
              <TextInput
                aria-label={t("headersDialog.value", { n: i + 1 })}
                name={`otlp-header-${i + 1}-value`}
                type={show ? "text" : "password"}
                autoComplete="new-password"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={r.value}
                onChange={(ev) => set(i, { value: ev.target.value })}
                {...NOT_A_LOGIN}
              />
              <Button variant="secondary" aria-label={t("headersDialog.removeRow", { n: i + 1 })} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                {t("headersDialog.removeShort")}
              </Button>
            </span>
          ))}
        </div>
        {rows.length < MAX_HEADERS && (
          <Button variant="secondary" className="mb-2" onClick={() => setRows([...rows, { name: "", value: "" }])}>
            {t("headersDialog.add")}
          </Button>
        )}
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" aria-controls={fields} checked={show} onChange={(ev) => setShow(ev.target.checked)} />
          {t("headersDialog.show")}
        </label>
        <ul className="mb-2 text-sm text-muted">
          <li>{t("headersDialog.whole")}</li>
          <li>{t("headersDialog.restart")}</li>
          <li>{t("headersDialog.release")}</li>
          <li>{t("headersDialog.stepUp")}</li>
        </ul>
        {error != null && (
          <p role="alert" className="mb-2 text-sm text-danger" data-testid="headers-error">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={sending}>
            {t(props.replacing ? "headersDialog.replaceSave" : "headersDialog.setSave")}
          </Button>
          <Button variant="secondary" disabled={sending} onClick={close}>
            {t("headersDialog.cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
